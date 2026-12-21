"""Controls are offered on any eISCP model once the receiver reports them."""

from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

from aioonkyo import status

from custom_components.onkyo_receiver_plus.extra_entity import async_add_supported_entities
from custom_components.onkyo_receiver_plus.extras import (
    VERIFIED_KEYS,
    ReceiverExtras,
    integer_parameter,
    raw_value,
)
from custom_components.onkyo_receiver_plus.number import OnkyoReceiverNumber
from custom_components.onkyo_receiver_plus.subwoofer import decode_half_db, encode_half_db

EXTRAS = "custom_components.onkyo_receiver_plus.extras"


def make_manager(model: str) -> SimpleNamespace:
    return SimpleNamespace(
        entry=SimpleNamespace(entry_id="entry", async_on_unload=Mock()),
        callbacks=SimpleNamespace(update=[], disconnect=[]),
        hass=Mock(),
        info=SimpleNamespace(identifier="receiver", model_name=model),
        device_info={},
        connected=True,
        write=AsyncMock(),
    )


class LevelCodecTest(unittest.TestCase):
    def test_center_level_round_trip(self):
        self.assertEqual(encode_half_db(-1.5, -12, 12), b"-03")
        self.assertEqual(encode_half_db(12, -12, 12), b"+18")
        self.assertEqual(decode_half_db(b"-18", -12, 12), -12)
        self.assertEqual(decode_half_db(b"000", -12, 12), 0)
        self.assertIsNone(decode_half_db(b"+1A", -12, 12))
        with self.assertRaises(ValueError):
            encode_half_db(12.5, -12, 12)

    def test_raw_levels(self):
        self.assertEqual(raw_value(b"CTL", b"000"), ("center_level", 0))
        self.assertEqual(raw_value(b"CTL", b"+05"), ("center_level", 2.5))
        self.assertEqual(raw_value(b"SWL", b"-1E"), ("subwoofer_level", -15))
        self.assertIsNone(raw_value(b"CTL", b"N/A"))
        self.assertEqual(integer_parameter("center_level", -1.5, -12, 12, 0.5), b"-03")
        with self.assertRaises(ValueError):
            integer_parameter("center_level", 0.25, -12, 12, 0.5)


class CapabilityTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        patches = (
            patch(f"{EXTRAS}.async_track_time_interval"),
            patch(f"{EXTRAS}.async_dispatcher_send"),
            patch(f"{EXTRAS}.Store"),
        )
        self.track, self.send, self.store_cls = (p.start() for p in patches)
        for p in patches:
            self.addCleanup(p.stop)
        self.store = self.store_cls.return_value
        self.store.async_load = AsyncMock(return_value=None)

    async def test_unverified_model_starts_empty_and_learns(self):
        extras = ReceiverExtras(make_manager("TX-RZ830"))
        await extras.async_load()
        self.assertFalse(extras.verified)
        self.assertEqual(extras.supported, set())
        extras.powered = True

        await extras._update(status.Raw(b"SLP", b"OFF"))
        self.send.assert_any_call(extras.manager.hass, extras.capability_signal, {"sleep_timer"})
        self.assertIn("sleep_timer", extras.supported)
        self.assertTrue(extras.available("sleep_timer"))

        await extras._update(status.Raw(b"CTL", b"-03"))
        self.assertEqual(extras.values["center_level"], -1.5)
        self.assertIn("center_level", extras.supported)

        save = self.store.async_delay_save
        self.assertEqual(save.call_count, 2)
        self.assertEqual(save.call_args.args[0](), {"keys": ["center_level", "sleep_timer"]})

    async def test_unanswered_or_unknown_values_are_not_learned(self):
        extras = ReceiverExtras(make_manager("TX-RZ830"))
        await extras.async_load()
        extras.powered = True
        await extras._update(status.Raw(b"HAO", b"02"))
        await extras._update(status.Raw(b"SLP", b"N/A"))
        self.assertEqual(extras.supported, set())
        self.store.async_delay_save.assert_not_called()

    async def test_reports_while_off_are_ignored(self):
        extras = ReceiverExtras(make_manager("TX-RZ830"))
        await extras.async_load()
        await extras._update(status.Raw(b"SLP", b"OFF"))
        self.assertEqual(extras.supported, set())

    async def test_learned_controls_survive_restart(self):
        self.store.async_load = AsyncMock(return_value={"keys": ["bass", 5, "dimmer"]})
        extras = ReceiverExtras(make_manager("TX-RZ830"))
        await extras.async_load()
        self.assertEqual(extras.supported, {"bass", "dimmer"})
        self.assertEqual(self.store_cls.call_args.args[2], "onkyo_receiver_plus_entry_capabilities")

    async def test_firmware_is_learned_from_device_info(self):
        extras = ReceiverExtras(make_manager("TX-RZ830"))
        await extras.async_load()
        await extras._update(status.Raw(
            b"NRI",
            b"<response><device><firmwareversion>1091-4000</firmwareversion></device></response>",
        ))
        self.assertIn("firmware_version", extras.supported)

    async def test_verified_model_keeps_all_controls_up_front(self):
        extras = ReceiverExtras(make_manager("tx-nr6050"))
        await extras.async_load()
        self.assertTrue(extras.verified)
        self.assertTrue(VERIFIED_KEYS <= extras.supported)
        self.assertNotIn("center_level", extras.supported)


class AddSupportedEntitiesTest(unittest.TestCase):
    def test_adds_known_controls_now_and_new_ones_once(self):
        connect = patch("custom_components.onkyo_receiver_plus.extra_entity.async_dispatcher_connect")
        mock_connect = connect.start()
        self.addCleanup(connect.stop)
        entry = SimpleNamespace(async_on_unload=Mock())
        extras = SimpleNamespace(
            supported={"bass"},
            capability_signal="signal",
            manager=SimpleNamespace(hass=Mock()),
        )
        bass, treble = Mock(name="bass"), Mock(name="treble")
        factories = {"bass": lambda: bass, "treble": lambda: treble}
        add_entities = Mock()

        async_add_supported_entities(entry, extras, factories, add_entities)
        add_entities.assert_called_once_with([bass])
        self.assertEqual(mock_connect.call_args.args[1], "signal")
        entry.async_on_unload.assert_called_once_with(mock_connect.return_value)

        on_new = mock_connect.call_args.args[2]
        on_new({"treble", "bass", "not_a_control"})
        add_entities.assert_called_with([treble])
        on_new({"treble"})
        self.assertEqual(add_entities.call_count, 2)


class CenterLevelEntityTest(unittest.IsolatedAsyncioTestCase):
    async def test_center_level_sends_half_db_steps(self):
        extras = SimpleNamespace(
            manager=SimpleNamespace(info=SimpleNamespace(identifier="receiver"), device_info={}),
            values={"center_level": 0.0},
            set=AsyncMock(),
        )
        number = OnkyoReceiverNumber(extras, "center_level", -12, 12, 0.5, "dB")
        self.assertEqual(number.native_value, 0.0)
        await number.async_set_native_value(-1.5)
        extras.set.assert_awaited_once_with("center_level", b"-03")
