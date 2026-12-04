"""Radio management buttons on the receiver device page."""

from aioonkyo import Zone, query, status
from aioonkyo.instruction import RawInstruction
from homeassistant.components.button import ButtonEntity
from homeassistant.exceptions import HomeAssistantError

from .radio_controls import RadioButton
from .source_names import DEVICE_INFO_CODE, parse_remote_menu_keys


async def async_setup_entry(hass, entry, async_add_entities):
    data = entry.runtime_data
    async_add_entities([
        OnkyoMenuButton(data.manager, "setup"),
        OnkyoMenuButton(data.manager, "quick_menu"),
    ])
    if data.fm is not None:
        actions = ["fm_station_save", "fm_station_delete"]
        if data.dab is not None:
            actions.append("dab_read_services")
        async_add_entities([RadioButton(data, action) for action in actions])


class OnkyoMenuButton(ButtonEntity):
    """Open AVR menus from the device page, separate from HA entity settings."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, manager, menu):
        self._manager = manager
        self._menu = menu
        self._parameter = b"MENU" if menu == "setup" else b"QUICK"
        self._powered = False
        self._attr_translation_key = f"open_{menu}"
        self._attr_unique_id = f"{manager.info.identifier}_open_{menu}"
        self._attr_device_info = manager.device_info
        self._attr_icon = "mdi:cog" if menu == "setup" else "mdi:menu-open"

    @property
    def available(self):
        return self._manager.connected and self._powered

    async def async_added_to_hass(self):
        for callbacks, handler in (
            (self._manager.callbacks.update, self._update),
            (self._manager.callbacks.disconnect, self._disconnect),
        ):
            callbacks.append(handler)
            self.async_on_remove(
                lambda callbacks=callbacks, handler=handler: (
                    callbacks.remove(handler) if handler in callbacks else None
                )
            )
        if self._manager.connected:
            await self._manager.write(query.Power(Zone.MAIN))

    async def _update(self, message):
        if isinstance(message, status.Raw) and message.raw_code == DEVICE_INFO_CODE:
            self._parameter = parse_remote_menu_keys(message.parameter).get(
                self._menu, self._parameter
            )
        elif isinstance(message, status.Power) and message.zone is Zone.MAIN:
            self._powered = message.param is status.Power.Param.ON
            self.async_write_ha_state()

    async def _disconnect(self):
        self._powered = False
        self.async_write_ha_state()

    async def async_press(self):
        if not self.available:
            raise HomeAssistantError("Turn on the receiver before opening its menu.")
        await self._manager.write(RawInstruction(b"OSD", self._parameter))
