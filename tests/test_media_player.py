"""Exercise core controls without sending anything to a real receiver."""

import asyncio
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

from aioonkyo import Code, Zone, command, query, status
from homeassistant.components.media_player import (
    BrowseMedia,
    MediaClass,
    MediaPlayerState,
)

from custom_components.onkyo_receiver_plus.const import InputSource
from custom_components.onkyo_receiver_plus.media_player import OnkyoMediaPlayer
from custom_components.onkyo_receiver_plus.sensor import LastPlayedTrack


class MediaPlayerTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.manager = SimpleNamespace(
            info=SimpleNamespace(model_name="TX-NR6050", identifier="test_receiver", host="rx.test"),
            device_info={"identifiers": {("onkyo_receiver_plus", "test_receiver")}},
            connected=True,
            write=AsyncMock(),
            callbacks=SimpleNamespace(update=[], disconnect=[]),
            entry=SimpleNamespace(
                entry_id="test_entry",
                async_create_background_task=lambda _hass, work, _name: asyncio.create_task(
                    work
                )
            ),
        )
        self.entity = OnkyoMediaPlayer(
            self.manager,
            Zone.MAIN,
            volume_resolution=100,
            max_volume=40,
            ramp_enabled=True,
            ramp_delay=0,
            sources={InputSource("10"): "Blu-ray"},
            sound_modes={},
        )
        self.entity.hass = Mock()
        self.entity._attr_state = MediaPlayerState.ON
        self.entity._device_volume = 37
        self.entity._attr_volume_level = 37 / 40
        self.entity.async_write_ha_state = Mock()
        dispatcher = patch("custom_components.onkyo_receiver_plus.media_player.async_dispatcher_send")
        self.dispatch = dispatcher.start()
        self.addCleanup(dispatcher.stop)

    def confirm(self, instruction):
        self.entity._device_volume = instruction.param
        self.entity._volume_reports.put_nowait(instruction.param)

    async def test_dab_station_name_is_title_fallback(self):
        self.entity._current_source = InputSource.DAB
        self.entity.update_tuner_media(b"DSN", b"ENERGY          ")
        self.assertEqual(self.entity.media_title, "ENERGY")
        self.entity._attr_media_title = "Real song title"
        self.assertEqual(self.entity.media_title, "Real song title")
        self.entity._attr_media_title = None
        self.assertEqual(self.entity.media_title, "ENERGY")

    async def test_fm_station_name_uses_actual_frequency(self):
        self.entity._current_source = InputSource.FM
        self.entity._fm = SimpleNamespace(stations=[
            {"name": "89.0 RTL", "freq": 89.0},
            {"name": "Another station", "freq": 94.45},
        ])
        self.entity.update_tuner_media(b"TUN", b"08900")
        self.assertEqual(self.entity.media_title, "89.0 RTL")
        self.entity.update_tuner_media(b"TUN", b"09445")
        self.assertEqual(self.entity.media_title, "Another station")
        self.entity.update_tuner_media(b"TUN", b"09000")
        self.assertEqual(self.entity.media_title, "FM 90 MHz")

    async def test_tuner_metadata_does_not_replace_net_title(self):
        self.entity._current_source = InputSource.NETWORK
        self.entity._attr_media_title = "Song"
        self.entity.update_tuner_media(b"DSN", b"Old station")
        self.entity.update_tuner_media(b"TUN", b"08900")
        self.assertEqual(self.entity.media_title, "Song")

    async def test_tuner_name_clears_on_source_change_and_standby(self):
        self.entity._current_source = InputSource.DAB
        self.entity.update_tuner_media(b"DSN", b"ENERGY")
        with patch("custom_components.onkyo_receiver_plus.media_player.async_call_later"):
            self.entity.process_update(status.InputSource(Code.SLI, b"10", InputSource("10")))
        self.assertEqual(self.entity.media_title, "Blu-ray")
        self.entity._current_source = InputSource.DAB
        self.entity.update_tuner_media(b"DSN", b"ENERGY")
        self.entity._attr_state = MediaPlayerState.OFF
        self.assertIsNone(self.entity.media_title)

    async def test_hdmi_label_is_visible_without_media_title(self):
        source = InputSource("10")
        self.entity.hass = None
        self.entity._current_source = source
        self.entity.update_source_names(
            {source: "HDMI 1 / Google TV"}, {source: "Google TV"}
        )
        self.assertEqual(self.entity.media_title, "HDMI 1 / Google TV")
        self.entity._attr_media_title = "Actual track"
        self.assertEqual(self.entity.media_title, "Actual track")
        self.entity._attr_media_title = None
        self.entity.update_source_names(
            {source: "HDMI 2 / Console"}, {source: "Console"}
        )
        self.assertEqual(self.entity.media_title, "HDMI 2 / Console")

    async def test_net_audio_is_music_so_frontend_shows_artist(self):
        from homeassistant.components.media_player import MediaType
        from custom_components.onkyo_receiver_plus.media_player import NET

        self.entity._current_source = NET
        self.assertIsNone(self.entity.media_content_type)
        for code, value in (
            (b"NTI", b"Google Cast"), (b"NAT", b""),
            (b"NTI", b"POLSKA JUMPSTYLE"),
            (b"NAT", b"Mr. Polska, Natte Visstick, & Vieze Asbak"),
        ):
            self.entity.update_net_media(code, value)
        self.assertEqual(self.entity.media_content_type, MediaType.MUSIC)
        self.assertEqual(
            self.entity.media_artist, "Mr. Polska, Natte Visstick, & Vieze Asbak"
        )
        self.entity._current_source = InputSource.DAB
        self.assertIsNone(self.entity.media_content_type)
        self.entity._current_source = NET
        self.entity._attr_state = MediaPlayerState.OFF
        self.assertIsNone(self.entity.media_content_type)

    async def test_browse_root_lists_tunein_dab_and_fm(self):
        from custom_components.onkyo_receiver_plus.dab import CONTENT_TYPE as DAB_TYPE
        from custom_components.onkyo_receiver_plus.fm import CONTENT_TYPE as FM_TYPE

        class StubRadio:
            async def async_browse(self, value=None):
                return BrowseMedia(
                    media_class=MediaClass.DIRECTORY, media_content_id="stub",
                    media_content_type="stub", title="stub", can_play=False,
                    can_expand=True, children=[],
                )

        self.entity = OnkyoMediaPlayer(
            self.manager,
            Zone.MAIN,
            volume_resolution=100,
            max_volume=40,
            ramp_enabled=True,
            ramp_delay=0,
            sources={InputSource("10"): "Blu-ray"},
            sound_modes={},
            tunein_supported=True,
            fm_stations=StubRadio(),
            dab_radio=StubRadio(),
        )
        self.entity.hass = Mock()
        self.entity._attr_state = MediaPlayerState.ON
        root = await self.entity.async_browse_media(None, None)
        children = {
            child.media_content_type: child.title for child in root.children
        }
        self.assertEqual(children.get("onkyo_tunein"), "TuneIn Radio")
        self.assertEqual(children.get(DAB_TYPE), "DAB+ Radio")
        self.assertEqual(children.get(FM_TYPE), "FM Radio (own list)")
        self.assertEqual(
            (await self.entity.async_browse_media(DAB_TYPE, "dab")).title, "stub"
        )
        self.assertEqual(
            (await self.entity.async_browse_media(FM_TYPE, "fm")).title, "stub"
        )
        self.entity._dab = self.entity._fm = None
        without = await self.entity.async_browse_media(None, None)
        self.assertEqual(
            [child.media_content_type for child in without.children], ["onkyo_tunein"]
        )

    async def test_ramp_steps_through_confirmed_levels(self):
        self.manager.write.side_effect = self.confirm
        await self.entity.async_set_volume_level(1)
        await self.entity._ramp_task
        self.assertEqual(
            [call.args[0].param for call in self.manager.write.await_args_list],
            [38, 39, 40],
        )
        await self.entity.async_volume_up()
        self.assertEqual(self.manager.write.await_count, 3)

    async def test_slider_resumes_live_feedback_after_protected_window(self):
        published = []
        self.entity.async_write_ha_state.side_effect = lambda: published.append(
            self.entity.volume_level
        )

        def reply(instruction):
            if instruction.param == 38:
                self.entity._volume_ui_feedback_after = float("inf")
            if instruction.param == 39:
                self.entity._volume_ui_feedback_after = 0
            self.entity.process_update(
                status.Volume(Code.MVL, instruction.parameter, instruction.param)
            )

        self.manager.write.side_effect = reply
        await self.entity.async_set_volume_level(1)
        await self.entity._ramp_task
        self.assertEqual(published, [37 / 40, 39 / 40, 1])

    async def test_slider_has_time_to_send_final_target_before_first_step(self):
        self.manager.write.side_effect = self.confirm
        await self.entity.async_set_volume_level(0.95)
        await asyncio.sleep(0.01)
        self.manager.write.assert_not_awaited()
        await self.entity.async_set_volume_level(1)
        await self.entity._ramp_task
        self.assertEqual(
            [call.args[0].param for call in self.manager.write.await_args_list],
            [38, 39, 40],
        )

    async def test_new_target_replaces_old_target(self):
        async def retarget(instruction):
            self.confirm(instruction)
            if instruction.param == 38:
                await self.entity.async_set_volume_level(0.9)

        self.manager.write.side_effect = retarget
        await self.entity.async_set_volume_level(1)
        await self.entity._ramp_task
        self.assertEqual(
            [call.args[0].param for call in self.manager.write.await_args_list],
            [38, 37, 36],
        )

    async def test_ramp_stops_on_unexpected_receiver_feedback(self):
        self.manager.write.side_effect = lambda _: self.entity._volume_reports.put_nowait(35)
        with (
            patch("custom_components.onkyo_receiver_plus.media_player.VOLUME_PUSH_TIMEOUT", 0.01),
            patch("custom_components.onkyo_receiver_plus.media_player.VOLUME_QUERY_TIMEOUT", 0.01),
            self.assertLogs(level="WARNING"),
        ):
            await self.entity.async_set_volume_level(1)
            await self.entity._ramp_task
        self.assertEqual(
            [call.args[0] for call in self.manager.write.await_args_list],
            [command.Volume(Zone.MAIN, 38), query.Volume(Zone.MAIN)],
        )

    async def test_ramp_rechecks_late_stale_report_after_confirmation(self):
        pending = None

        async def reply(instruction):
            nonlocal pending
            if isinstance(instruction, query.Volume):
                self.confirm(pending)
                return
            previous = self.entity._device_volume
            pending = instruction
            self.confirm(instruction)
            if instruction.param == 38:
                self.entity._device_volume = previous
                self.entity._volume_reports.put_nowait(previous)

        self.manager.write.side_effect = reply
        await self.entity.async_set_volume_level(1)
        await self.entity._ramp_task
        self.assertEqual(
            [call.args[0] for call in self.manager.write.await_args_list],
            [
                command.Volume(Zone.MAIN, 38),
                query.Volume(Zone.MAIN),
                command.Volume(Zone.MAIN, 39),
                command.Volume(Zone.MAIN, 40),
            ],
        )

    async def test_ramp_ignores_duplicates_and_queries_missing_push(self):
        pending = None

        def reply(instruction):
            nonlocal pending
            if isinstance(instruction, query.Volume):
                self.confirm(pending)
            else:
                self.entity._volume_reports.put_nowait(self.entity._device_volume)
                pending = instruction

        self.manager.write.side_effect = reply
        with patch(
            "custom_components.onkyo_receiver_plus.media_player.VOLUME_PUSH_TIMEOUT", 0.01
        ):
            await self.entity.async_set_volume_level(1)
            await self.entity._ramp_task
        expected = [
            message
            for step in (38, 39, 40)
            for message in (command.Volume(Zone.MAIN, step), query.Volume(Zone.MAIN))
        ]
        self.assertEqual(
            [call.args[0] for call in self.manager.write.await_args_list], expected
        )

    async def test_direct_mode_and_renamed_input(self):
        self.entity._ramp_enabled = False
        await self.entity.async_set_volume_level(1)
        self.manager.write.assert_awaited_once_with(command.Volume(Zone.MAIN, 40))
        await self.entity.async_select_source("Blu-ray")
        self.assertEqual(self.entity.source_list, ["Blu-ray"])
        self.assertEqual(
            self.manager.write.await_args.args[0], command.InputSource(Zone.MAIN, InputSource("10"))
        )

    async def test_imported_name_refreshes_active_source_and_keeps_alias(self):
        source = InputSource("10")
        self.entity._current_source = source
        self.entity.hass = None
        self.entity.update_source_names(
            {source: "HDMI 1 / Google TV"}, {source: "Google TV"}
        )
        self.assertEqual(self.entity.source, "HDMI 1 / Google TV")
        self.assertEqual(self.entity.source_list, ["HDMI 1 / Google TV"])
        for name in ("HDMI 1 / Google TV", "Google TV", "Blu-ray"):
            await self.entity.async_select_source(name)
            self.assertEqual(
                self.manager.write.await_args.args[0], command.InputSource(Zone.MAIN, source)
            )

    async def test_net_metadata_title_artist_album_and_artwork(self):
        with patch(
            "custom_components.onkyo_receiver_plus.media_player.async_call_later"
        ) as later:
            net = InputSource("2B")
            self.entity._current_source = net
            self.entity.update_net_media(b"NTI", b"Song Title ")
            self.entity.update_net_media(b"NAT", b"The Artist")
            self.entity.update_net_media(b"NAL", b"The Album")
            self.assertEqual(self.entity.media_title, "Song Title")
            self.assertEqual(self.entity.media_artist, "The Artist")
            self.assertEqual(self.entity.media_album_name, "The Album")
            self.assertEqual(
                self.entity.media_image_url, "http://rx.test/album_art.cgi"
            )
            later.assert_not_called()
            self.entity.update_net_media(b"NJA", b"http://art.example/cover.jpg")
            self.assertEqual(self.entity.media_image_url, "http://rx.test/album_art.cgi")
            self.entity.update_net_media(b"NJA", b"LINK")
            self.assertEqual(self.entity.media_image_url, "http://rx.test/album_art.cgi")

    async def test_net_service_is_reported_separately_and_clears_old_artwork(self):
        self.entity._current_source = InputSource("2B")
        self.entity.update_net_media(b"NLT", b"0E22000000000001000E00")
        self.entity.update_net_media(b"NTI", b"89.0 RTL Abriss")
        self.assertEqual(self.entity.extra_state_attributes, {"net_service": "TuneIn"})
        self.assertEqual(self.entity.media_title, "89.0 RTL Abriss")
        self.assertIsNotNone(self.entity.media_image_url)

        self.entity.update_net_media(b"NLT", b"0A22000000000001000E00")
        self.assertEqual(self.entity.extra_state_attributes, {"net_service": "Spotify"})
        self.assertIsNone(self.entity.media_image_url)

        self.entity.update_net_media(b"NLT", b"F322000000000001000E00")
        self.assertIsNone(self.entity.extra_state_attributes)
        self.entity.update_net_media(b"NDN", b"Casting YouTube Music")
        self.assertEqual(self.entity.extra_state_attributes, {"net_service": "YouTube Music"})

    async def test_last_track_keeps_title_on_source_change_and_never_reuses_old_artist(self):
        entry = self.manager.entry
        entry.runtime_data = SimpleNamespace(manager=self.manager)
        sensor = LastPlayedTrack(entry)
        sensor.hass = self.entity.hass
        sensor.async_write_ha_state = Mock()
        self.dispatch.side_effect = lambda _hass, _signal, code, text: sensor._receive(code, text)
        self.entity._current_source = InputSource("2B")
        with patch("custom_components.onkyo_receiver_plus.sensor.async_call_later") as later:
            self.entity.update_net_media(b"NTI", b"First Song")
            self.entity.update_net_media(b"NAT", b"First Artist")
            later.call_args.args[2](None)
            self.assertEqual(sensor.native_value, "First Song — First Artist")

            self.entity.update_net_media(b"NTI", b"Second Song")
            later.call_args.args[2](None)
            self.assertEqual(sensor.native_value, "Second Song")
            self.assertEqual(sensor.extra_state_attributes, {"title": "Second Song"})

            self.entity._clear_net_media()
            self.assertEqual(sensor.native_value, "Second Song")

            self.entity.update_net_media(b"NLT", b"0E22000000000001000E00")
            for label in (b"89.0 RTL Abriss (Techno)", b"89.0 RTL Abriss"):
                self.entity.update_net_media(b"NTI", label)
                later.call_args.args[2](None)
                self.assertEqual(sensor.native_value, "Second Song")
            self.entity.update_net_media(b"NTI", b"DJ Antoine & Jerome - Hardcore Life")
            later.call_args.args[2](None)
            self.assertEqual(sensor.native_value, "DJ Antoine & Jerome - Hardcore Life (TuneIn)")

            self.entity._set_track_station("89.0 RTL")
            self.entity.update_net_media(b"NTI", b"89.0 RTL Livestream")
            later.call_args.args[2](None)
            self.assertEqual(sensor.native_value, "DJ Antoine & Jerome - Hardcore Life (TuneIn)")
            self.entity.update_net_media(b"NTI", b"Third Song")
            later.call_args.args[2](None)
            self.assertEqual(sensor.native_value, "Third Song (89.0 RTL)")
            self.assertEqual(sensor.extra_state_attributes["source"], "89.0 RTL")

            self.entity.update_net_media(b"NLT", b"F322000000000001000E00")
            self.entity.update_net_media(b"NDN", b"Casting YouTube Music")
            self.entity.update_net_media(b"NTI", b"Fourth Song")
            later.call_args.args[2](None)
            self.assertEqual(sensor.native_value, "Fourth Song · YouTube Music (Cast)")

    async def test_leaving_net_clears_media_metadata(self):
        self.entity._attr_media_title = "Song"
        self.entity._attr_media_artist = "Artist"
        self.entity._attr_media_image_url = "http://rx.test/album_art.cgi"
        with patch(
            "custom_components.onkyo_receiver_plus.media_player.async_call_later"
        ):
            self.entity.process_update(
                status.InputSource(Code.SLI, b"10", InputSource("10"))
            )
        self.assertEqual(self.entity.media_title, "Blu-ray")
        self.assertIsNone(self.entity.media_artist)
        self.assertIsNone(self.entity.media_image_url)
