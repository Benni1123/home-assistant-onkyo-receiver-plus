"""Expose the receiver's network remote in Home Assistant."""

import asyncio
from collections.abc import Iterable
from typing import TYPE_CHECKING, Any

from aioonkyo import Status, Zone, command, query, status
from aioonkyo.instruction import RawInstruction

from homeassistant.components.remote import (
    ATTR_DELAY_SECS,
    ATTR_HOLD_SECS,
    ATTR_NUM_REPEATS,
    DEFAULT_DELAY_SECS,
    DEFAULT_NUM_REPEATS,
    RemoteEntity,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .media_player import DATA_MP_ENTITIES, OnkyoMediaPlayer
from .receiver import ReceiverManager
from .source_names import DEVICE_INFO_CODE, parse_remote_menu_keys

if TYPE_CHECKING:
    from . import OnkyoConfigEntry

KEYS = {
    "up": (b"OSD", b"UP"),
    "down": (b"OSD", b"DOWN"),
    "left": (b"OSD", b"LEFT"),
    "right": (b"OSD", b"RIGHT"),
    "ok": (b"OSD", b"ENTER"),
    "back": (b"OSD", b"EXIT"),
    "setup": (b"OSD", b"MENU"),
    "quick_menu": (b"OSD", b"QUICK"),
    "mute": (b"AMT", b"TG"),
    "info": (b"DIF", b"TG"),
    "source_next": (b"SLI", b"UP"),
    "source_previous": (b"SLI", b"DOWN"),
    "movie_tv": (b"LMD", b"MOVIE"),
    "music": (b"LMD", b"MUSIC"),
    "game": (b"LMD", b"GAME"),
    "play": (b"NTC", b"PLAY"),
    "pause": (b"NTC", b"PAUSE"),
    "play_pause": (b"NTC", b"P/P"),
    "stop": (b"NTC", b"STOP"),
    "next_track": (b"NTC", b"TRUP"),
    "previous_track": (b"NTC", b"TRDN"),
    "net_tunein": (b"NSV", b"0E0"),
    "net_spotify": (b"NSV", b"0A0"),
    "net_deezer": (b"NSV", b"120"),
    "net_tidal": (b"NSV", b"1B0"),
    "net_amazon_music": (b"NSV", b"1C0"),
    "net_music_server": (b"NSV", b"000"),
    "net_usb_front": (b"NSV", b"F00"),
    "net_usb_rear": (b"NSV", b"F10"),
}
ALIASES = {"enter": "ok", "exit": "back", "menu": "setup", "quick": "quick_menu"}
ZONE_2_KEYS = {
    "mute": (b"ZMT", b"TG"),
    "source_next": (b"SLZ", b"UP"),
    "source_previous": (b"SLZ", b"DOWN"),
}
POWER_KEYS = {"power_on", "power_off", "standby"}
MEDIA_PLAYER_KEYS = {"volume_up", "volume_down", "input"}
MAIN_COMMANDS = KEYS.keys() | POWER_KEYS | MEDIA_PLAYER_KEYS
ZONE_2_COMMANDS = ZONE_2_KEYS.keys() | POWER_KEYS | MEDIA_PLAYER_KEYS
MAX_SEQUENCE_LENGTH = 32
MIN_DELAY = 0.12
MAX_DELAY = 10


async def async_setup_entry(
    hass: HomeAssistant,
    entry: OnkyoConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Expose the network remote for the configured eISCP receiver."""
    manager = entry.runtime_data.manager
    async_add_entities([OnkyoRemote(manager)])


class OnkyoRemote(RemoteEntity):
    """A virtual remote using the same connection as the AVR entities."""

    _attr_should_poll = False
    _attr_has_entity_name = True
    _attr_translation_key = "network_remote"
    _attr_icon = "mdi:remote"

    def __init__(self, manager: ReceiverManager) -> None:
        self._manager = manager
        self._attr_unique_id = f"{manager.info.identifier}_remote"
        self._attr_device_info = manager.device_info
        self._command_lock = asyncio.Lock()
        self._menu_keys: dict[str, bytes] = {}
        self._zone_2_is_on: bool | None = None

    @property
    def available(self) -> bool:
        return self._manager.connected

    @property
    def extra_state_attributes(self) -> dict[str, list[str]]:
        commands = (MAIN_COMMANDS - {"input"}) | {"input:<name>"}
        if self._zone_2_is_on is not None:
            commands |= {f"zone2:{key}" for key in ZONE_2_COMMANDS - {"input"}}
            commands.add("zone2:input:<name>")
        return {"commands": sorted(commands)}

    async def async_added_to_hass(self) -> None:
        for callbacks, handler in (
            (self._manager.callbacks.update, self._on_update),
            (self._manager.callbacks.disconnect, self._on_disconnect),
        ):
            callbacks.append(handler)
            self.async_on_remove(
                lambda callbacks=callbacks, handler=handler: (
                    callbacks.remove(handler) if handler in callbacks else None
                )
            )
        if self.available:
            await self._manager.write(query.Power(Zone.MAIN))
            await self._manager.write(query.Power(Zone.ZONE2))

    async def _on_update(self, message: Status) -> None:
        if isinstance(message, status.Raw) and message.raw_code == DEVICE_INFO_CODE:
            if keys := parse_remote_menu_keys(message.parameter):
                self._menu_keys = keys
            return
        if not isinstance(message, status.Power):
            return
        is_on = message.param is status.Power.Param.ON
        if message.zone is Zone.MAIN:
            if self._attr_is_on != is_on:
                self._attr_is_on = is_on
                self.async_write_ha_state()
        elif message.zone is Zone.ZONE2:
            first_update = self._zone_2_is_on is None
            self._zone_2_is_on = is_on
            if first_update:
                self.async_write_ha_state()

    async def _on_disconnect(self) -> None:
        self._attr_is_on = None
        self._zone_2_is_on = None
        self.async_write_ha_state()

    def _player(self, zone: Zone) -> OnkyoMediaPlayer | None:
        players = self.hass.data[DATA_MP_ENTITIES].get(self._manager.entry.entry_id, {})
        return players.get(zone)

    async def async_turn_on(self, **kwargs: Any) -> None:
        if not self.available:
            raise HomeAssistantError("Receiver is not connected.")
        await self._set_power(Zone.MAIN, True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        if not self.available:
            raise HomeAssistantError("Receiver is not connected.")
        await self._set_power(Zone.MAIN, False)

    async def async_send_command(
        self, command: Iterable[str] | str | None = None, **kwargs: Any
    ) -> None:
        """Validate the whole sequence before sending any network key."""
        # HA calls this entity service with keyword arguments from the service
        # data, so `command` (singular) arrives as a keyword by default.
        if command is None:
            command = kwargs.get("command")
        if kwargs.get(ATTR_HOLD_SECS):
            raise ServiceValidationError("Use num_repeats instead of hold_secs for this remote.")
        parsed: list[tuple[Zone, str, str | None]] = []
        if command is None:
            command = ()
        if isinstance(command, str):
            commands: Iterable[str] = (command,)
        else:
            commands = command
        for item in commands:
            key, colon, argument = item.strip().partition(":")
            zone = Zone.MAIN
            valid_keys = MAIN_COMMANDS
            if key.lower() == "zone2" and colon:
                key, colon, argument = argument.partition(":")
                zone = Zone.ZONE2
                valid_keys = ZONE_2_COMMANDS
            key = key.strip().lower()
            key = ALIASES.get(key, key)
            argument = argument.strip()
            if (key == "input" and not argument) or (
                key != "input" and (colon or key not in valid_keys)
            ):
                raise ServiceValidationError(f"Unknown receiver remote key: {key!r}.")
            parsed.append((zone, key, argument if colon else None))
        repeats = kwargs.get(ATTR_NUM_REPEATS, DEFAULT_NUM_REPEATS)
        if not parsed or not 1 <= repeats or repeats * len(parsed) > MAX_SEQUENCE_LENGTH:
            raise ServiceValidationError(f"Send between 1 and {MAX_SEQUENCE_LENGTH} remote keys.")
        delay = kwargs.get(ATTR_DELAY_SECS, DEFAULT_DELAY_SECS)
        if not 0 <= delay <= MAX_DELAY:
            raise ServiceValidationError(f"Delay must be between 0 and {MAX_DELAY} seconds.")
        delay = max(MIN_DELAY, delay)
        async with self._command_lock:
            for index, (zone, key, argument) in enumerate(parsed * repeats):
                if index:
                    await asyncio.sleep(delay)
                await self._send_key(zone, key, argument)

    async def _send_key(self, zone: Zone, key: str, argument: str | None) -> None:
        if not self.available:
            raise HomeAssistantError("Receiver is not connected.")
        is_on = self.is_on if zone is Zone.MAIN else self._zone_2_is_on
        if zone is Zone.ZONE2 and is_on is None:
            raise HomeAssistantError("Zone 2 is not available on the receiver.")
        if key in POWER_KEYS:
            if key == "standby":
                if is_on is None:
                    raise HomeAssistantError("The receiver power state is not known yet.")
                key = "power_off" if is_on else "power_on"
            await self._set_power(zone, key == "power_on")
        elif is_on is not True:
            raise HomeAssistantError("Turn on the selected receiver zone before sending remote keys.")
        elif key in MEDIA_PLAYER_KEYS:
            player = self._player(zone)
            if player is None or not player.enabled:
                raise HomeAssistantError("Enable the selected zone's media player first.")
            if key == "volume_up":
                await player.async_volume_up()
            elif key == "volume_down":
                await player.async_volume_down()
            elif argument is not None:
                await player.async_select_source(argument)
        else:
            keys = KEYS if zone is Zone.MAIN else ZONE_2_KEYS
            code, parameter = keys[key]
            await self._manager.write(
                RawInstruction(code, self._menu_keys.get(key, parameter))
            )

    async def _set_power(self, zone: Zone, turn_on: bool) -> None:
        if not turn_on and (player := self._player(zone)) is not None:
            await player.async_turn_off()
            return
        parameter = command.Power.Param.ON if turn_on else command.Power.Param.STANDBY
        await self._manager.write(command.Power(zone, parameter))
