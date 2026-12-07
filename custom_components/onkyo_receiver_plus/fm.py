"""A Home Assistant maintained FM station book.

The independent station book keeps custom names and frequencies in Home
Assistant. The receiver's shared tuner presets are read separately.
"""

import asyncio
import logging
from urllib.parse import quote, unquote

from aioonkyo import Zone, command, status
from aioonkyo.instruction import RawInstruction

from homeassistant.components.media_player import BrowseMedia, MediaClass
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.storage import Store

from .const import DOMAIN, InputSource
from .dab import _clean_name
from .receiver import ReceiverManager
from .source_names import parse_presets

_LOGGER = logging.getLogger(__name__)

FM = InputSource.FM
CONTENT_TYPE = "onkyo_fm"
ROOT_ID = "fm"
STORE_VERSION = 1
MIN_FREQUENCY = 87.5
MAX_FREQUENCY = 108.0
FREQUENCY_STEP = 0.05
MAX_STATIONS = 60
MAX_NAME_LENGTH = 64
TUNE_CONFIRM_TIMEOUT = 5
SCAN_CONFIRM_TIMEOUT = 60
MAIN = Zone.MAIN


def normalize_frequency(frequency: float) -> float:
    """Validate and snap an FM frequency to the 50 kHz grid."""
    if not MIN_FREQUENCY <= frequency <= MAX_FREQUENCY:
        raise ServiceValidationError(
            f"FM frequency must be between {MIN_FREQUENCY} and {MAX_FREQUENCY} MHz."
        )
    return round(round(frequency / FREQUENCY_STEP) * FREQUENCY_STEP, 2)


def _read_frequency(message) -> int | None:
    if isinstance(message, status.Raw) and message.raw_code == b"TUN":
        if message.parameter.isdigit():
            frequency = int(message.parameter)
            if MIN_FREQUENCY * 100 <= frequency <= MAX_FREQUENCY * 100:
                return frequency
    return None


def _preset_frequency(preset: dict) -> float | None:
    # NRI can represent frequency in kHz; TUN uses hundredths of MHz.
    raw = preset.get("freq", 0)
    if MIN_FREQUENCY * 1000 <= raw <= MAX_FREQUENCY * 1000:
        return raw / 1000
    if MIN_FREQUENCY * 100 <= raw <= MAX_FREQUENCY * 100:
        return raw / 100
    return None


def _preset_band(preset: dict) -> str | None:
    if preset["band"] == "2":
        return "DAB"
    if _preset_frequency(preset) is not None:
        return "FM"
    return None


def _empty_preset(preset: dict) -> bool:
    return preset["band"] == "0" and not preset["freq"] and not preset["name"]


def _preset_identity(preset: dict) -> str:
    return f"{preset['band']}:{preset['freq']}:{preset['name']}"


class FmStations:
    """Persistent FM station book with browsing and direct tuning."""

    def __init__(
        self, hass: HomeAssistant, entry_id: str, manager: ReceiverManager
    ) -> None:
        self._hass = hass
        self._manager = manager
        self._store: Store = Store(
            hass, STORE_VERSION, f"{DOMAIN}_{entry_id}_fm_stations"
        )
        self.stations: list[dict[str, str | float]] = []
        self.edit_name = ""
        self.edit_frequency = 89.0
        self.listeners = []
        self._play_lock = asyncio.Lock()
        self._save_lock = asyncio.Lock()

    def notify(self) -> None:
        """Refresh device controls after station-book changes."""
        for listener in tuple(self.listeners):
            listener()

    async def async_load(self) -> None:
        """Load the saved stations."""
        if (data := await self._store.async_load()) and isinstance(
            data.get("stations"), list
        ):
            self.stations = [
                entry
                for entry in data["stations"]
                if isinstance(entry, dict)
                and isinstance(entry.get("name"), str)
                and isinstance(entry.get("freq"), (int, float))
            ]

    async def async_save_station(self, name: str, frequency: float) -> None:
        """Add or replace a station; the name is the unique key."""
        clean = name.strip()
        if not clean or len(clean) > MAX_NAME_LENGTH:
            raise ServiceValidationError(
                f"Station name must be 1 to {MAX_NAME_LENGTH} characters."
            )
        freq = normalize_frequency(frequency)
        async with self._save_lock:
            stations = self.stations.copy()
            for index, entry in enumerate(stations):
                if str(entry["name"]).casefold() == clean.casefold():
                    stations[index] = {"name": entry["name"], "freq": freq}
                    break
            else:
                if len(stations) >= MAX_STATIONS:
                    raise ServiceValidationError(
                        f"At most {MAX_STATIONS} FM stations are supported."
                    )
                stations.append({"name": clean, "freq": freq})
            await self._store.async_save({"stations": stations})
            self.stations = stations
        self.notify()

    async def async_delete_station(self, name: str) -> None:
        """Remove a station by name."""
        clean = name.strip().casefold()
        async with self._save_lock:
            stations = [entry for entry in self.stations if str(entry["name"]).casefold() != clean]
            if len(stations) == len(self.stations):
                raise ServiceValidationError(f"No FM station named {name!r} is saved.")
            await self._store.async_save({"stations": stations})
            self.stations = stations
        self.notify()

    async def _write(self, message, matches, timeout: float = 3):
        if not self._manager.connected:
            raise HomeAssistantError("The receiver is not connected.")
        future = asyncio.get_running_loop().create_future()

        async def callback(incoming) -> None:
            if not future.done() and matches(incoming):
                future.set_result(incoming)

        self._manager.callbacks.update.append(callback)
        try:
            await self._manager.write(message)
            async with asyncio.timeout(timeout):
                return await future
        except TimeoutError as err:
            raise HomeAssistantError("The receiver did not answer in time.") from err
        finally:
            try:
                self._manager.callbacks.update.remove(callback)
            except ValueError:
                pass

    async def _current_source(self):
        reply = await self._write(
            RawInstruction(b"SLI", b"QSTN"),
            lambda message: (
                isinstance(message, status.InputSource) and message.zone is MAIN
            ),
        )
        return reply.param

    async def _ensure_fm(self) -> None:
        def source_matches(message) -> bool:
            return (
                isinstance(message, status.InputSource)
                and message.zone is MAIN and message.param == FM
            )

        if await self._current_source() != FM:
            await self._write(command.InputSource(MAIN, FM), source_matches)

    async def async_play(self, index: int | str) -> None:
        """Tune a saved station; the frequency is verified afterwards."""
        if isinstance(index, str):
            name = unquote(index.removeprefix("station:"))
            index = next(
                (i for i, station in enumerate(self.stations) if station["name"] == name), -1
            )
        if not 0 <= index < len(self.stations):
            raise HomeAssistantError("This FM station is not saved anymore.")
        await self.async_tune(float(self.stations[index]["freq"]))

    async def async_tune(self, frequency: float) -> float:
        """Tune a frequency directly and wait for confirmation."""
        target = normalize_frequency(frequency)
        expected = round(target * 100)
        async with self._play_lock:
            await self._ensure_fm()
            # Source switching and parallel status queries may still report the
            # old frequency. Only the requested frequency confirms this tune.
            last_frequency = None

            def tuned(message):
                nonlocal last_frequency
                received = _read_frequency(message)
                if received is None:
                    return False
                last_frequency = received
                return last_frequency == expected

            try:
                await self._write(
                    RawInstruction(b"TUN", f"{expected:05d}".encode()),
                    tuned,
                    timeout=TUNE_CONFIRM_TIMEOUT,
                )
            except HomeAssistantError as err:
                detail = (
                    f" Last reported frequency: {last_frequency / 100:g} MHz."
                    if last_frequency is not None else ""
                )
                raise HomeAssistantError(
                    f"The receiver did not confirm FM {target:g} MHz.{detail}"
                ) from err
        return target

    async def _frequency(self) -> int:
        reply = await self._write(
            RawInstruction(b"TUN", b"QSTN"),
            lambda message: _read_frequency(message) is not None,
        )
        return int(reply.parameter)

    async def async_search_direction(self, up: bool) -> float:
        """Seek in Auto mode or step in Manual mode, as set on the receiver."""
        async with self._play_lock:
            await self._ensure_fm()
            # During Auto seek FLD reports intermediate frequencies; TUN
            # reports the result, which may be the starting station after a wrap.
            reply = await self._write(
                RawInstruction(b"TUN", b"UP" if up else b"DOWN"),
                lambda message: _read_frequency(message) is not None,
                timeout=SCAN_CONFIRM_TIMEOUT,
            )
            return int(reply.parameter) / 100

    async def _read_presets(self) -> dict:
        reply = await self._write(
            RawInstruction(b"NRI", b"QSTN"),
            lambda message: isinstance(message, status.Raw) and message.raw_code == b"NRI",
            timeout=6,
        )
        presets = parse_presets(reply.parameter)
        if not presets:
            raise HomeAssistantError("The receiver did not report a preset table.")
        self._manager.presets = presets
        return presets

    async def async_preset_list(self) -> dict:
        """Return the shared AVR table, with free slots listed separately."""
        presets = await self._read_presets()
        return {
            "presets": [
                {"number": number, "name": preset["name"], "band": _preset_band(preset),
                 "freq": _preset_frequency(preset) if _preset_band(preset) == "FM" else None,
                 "identity": _preset_identity(preset)}
                for number, preset in sorted(presets.items())
                if not _empty_preset(preset)
            ],
            "free_presets": sorted(number for number, preset in presets.items() if _empty_preset(preset)),
        }

    async def async_info(self) -> dict:
        """Read FM information without changing the receiver input."""
        result = {"stations": self.stations, "frequency": None, "presets": None}
        async with self._play_lock:
            try:
                if await self._current_source() == FM:
                    result["frequency"] = await self._frequency() / 100
                result.update(await self.async_preset_list())
            except HomeAssistantError as err:
                result["receiver_error"] = str(err)
        return result

    async def async_play_preset(self, number: int) -> float:
        """Recall an actual FM preset without changing the preset table."""
        async with self._play_lock:
            preset = (await self._read_presets()).get(number)
            if preset is None or _preset_band(preset) != "FM":
                raise ServiceValidationError("This receiver FM preset is no longer saved.")
            await self._ensure_fm()
            await self._manager.write(command.TunerPreset(MAIN, number))
            await self._write(
                RawInstruction(b"PRS", b"QSTN"),
                lambda message: isinstance(message, status.TunerPreset)
                and message.zone is MAIN and message.param == number,
            )
            return await self._frequency() / 100

    async def async_store_preset(
        self, number: int, frequency: float | None = None, station: str | None = None,
        replace: str | None = None,
    ) -> None:
        """Store the current station, checking the selected slot before writing."""
        async with self._play_lock:
            preset = (await self._read_presets()).get(number)
            if preset is None or (
                replace != (None if _empty_preset(preset) else _preset_identity(preset))
            ):
                raise ServiceValidationError("The receiver preset slot has changed. Refresh the list.")
            if frequency is not None:
                frequency = normalize_frequency(frequency)
            if station is not None:
                if await self._current_source() != InputSource.DAB:
                    raise ServiceValidationError("Select DAB before saving a preset.")
                reply = await self._write(
                    RawInstruction(b"DSN", b"QSTN"),
                    lambda message: isinstance(message, status.Raw) and message.raw_code == b"DSN",
                )
                if _clean_name(reply.parameter) != station:
                    raise ServiceValidationError("The current DAB station has changed.")
            elif (frequency is None or await self._current_source() != FM
                  or await self._frequency() != round(frequency * 100)):
                raise ServiceValidationError("Tune this FM frequency before saving it to the receiver.")

            await self._manager.write(RawInstruction(b"PRM", f"{number:02X}".encode()))
            for attempt in range(3):
                saved = (await self._read_presets()).get(number)
                if saved and (
                    (_preset_band(saved) == "DAB" and saved["name"] == station)
                    if station is not None
                    else (_preset_band(saved) == "FM" and _preset_frequency(saved) == frequency)
                ):
                    return
                if attempt < 2:
                    await asyncio.sleep(0.35)
            raise HomeAssistantError("The receiver did not confirm the stored preset. Refresh the list.")

    async def async_browse(self) -> BrowseMedia:
        """List the saved stations."""
        children = [
            BrowseMedia(
                media_class=MediaClass.MUSIC,
                media_content_id=f"{ROOT_ID}:station:{quote(str(entry['name']), safe='')}",
                media_content_type=CONTENT_TYPE,
                title=f"{entry['name']} ({float(entry['freq']):g} MHz)",
                can_play=True,
                can_expand=False,
            )
            for index, entry in enumerate(self.stations)
        ]
        return BrowseMedia(
            media_class=MediaClass.DIRECTORY,
            media_content_id=ROOT_ID,
            media_content_type=CONTENT_TYPE,
            title="FM Radio (own list)",
            can_play=False,
            can_expand=True,
            can_search=bool(children),
            children=children,
        )

    async def async_search(self, words: str) -> BrowseMedia:
        """Filter saved stations by name."""
        needle = words.strip().casefold()
        matches = [
            (index, entry)
            for index, entry in enumerate(self.stations)
            if needle in str(entry["name"]).casefold()
        ]
        return BrowseMedia(
            media_class=MediaClass.DIRECTORY,
            media_content_id=ROOT_ID,
            media_content_type=CONTENT_TYPE,
            title=f"FM: {words}",
            can_play=False,
            can_expand=True,
            children=[
                BrowseMedia(
                    media_class=MediaClass.MUSIC,
                    media_content_id=f"{ROOT_ID}:station:{quote(str(entry['name']), safe='')}",
                    media_content_type=CONTENT_TYPE,
                    title=f"{entry['name']} ({float(entry['freq']):g} MHz)",
                    can_play=True,
                    can_expand=False,
                )
                for index, entry in matches
            ],
        )
