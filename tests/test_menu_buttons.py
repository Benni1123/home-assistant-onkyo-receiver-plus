"""Menu entry points are available on the native receiver device page."""

from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock

from aioonkyo import Code, status
from aioonkyo.instruction import RawInstruction
from homeassistant.exceptions import HomeAssistantError

from custom_components.onkyo_receiver_plus.button import OnkyoMenuButton


class MenuButtonTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.manager = SimpleNamespace(
            info=SimpleNamespace(identifier="receiver"), device_info={},
            connected=True, write=AsyncMock(),
        )

    async def test_setup_and_quick_menu_are_distinct(self):
        for key, parameter in (("setup", b"MENU"), ("quick_menu", b"QUICK")):
            button = OnkyoMenuButton(self.manager, key)
            button.async_write_ha_state = Mock()
            await button._update(status.Power(Code.PWR, b"01", status.Power.Param.ON))
            await button.async_press()
            self.manager.write.assert_awaited_with(RawInstruction(b"OSD", parameter))

    async def test_reported_alternate_setup_key_is_used(self):
        button = OnkyoMenuButton(self.manager, "setup")
        button.async_write_ha_state = Mock()
        await button._update(status.Power(Code.PWR, b"01", status.Power.Param.ON))
        await button._update(status.Raw(
            b"NRI",
            b'<response><device><controllist>'
            b'<control id="Home" value="1" code="HOME"/>'
            b'</controllist></device></response>',
        ))
        await button.async_press()
        self.manager.write.assert_awaited_with(RawInstruction(b"OSD", b"HOME"))

    async def test_standby_or_disconnected_does_not_send_menu(self):
        button = OnkyoMenuButton(self.manager, "setup")
        button.async_write_ha_state = Mock()
        with self.assertRaises(HomeAssistantError):
            await button.async_press()
        self.manager.write.assert_not_awaited()
        await button._update(status.Power(Code.PWR, b"01", status.Power.Param.ON))
        self.manager.connected = False
        with self.assertRaises(HomeAssistantError):
            await button.async_press()
        self.manager.write.assert_not_awaited()
