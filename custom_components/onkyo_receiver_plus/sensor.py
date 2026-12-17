"""Audio, video and display information from the receiver."""

import re
from datetime import datetime
from functools import partial
from typing import TYPE_CHECKING

from homeassistant.components.sensor import RestoreSensor, SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN, EntityCategory, UnitOfTemperature
from homeassistant.core import CALLBACK_TYPE, MAX_LENGTH_STATE_STATE, HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import async_call_later

from .const import DOMAIN
from .extra_entity import OnkyoExtraEntity, async_add_supported_entities
from .extras import ReceiverExtras
from .radio_controls import DabScanStatus
from .tunein import station_name

if TYPE_CHECKING:
    from . import OnkyoConfigEntry


async def async_setup_entry(
    hass: HomeAssistant, entry: OnkyoConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    if getattr(entry.runtime_data, "dab", None) is not None:
        async_add_entities([DabScanStatus(entry.runtime_data)])
    async_add_entities([LastPlayedTrack(entry)])
    if (extras := entry.runtime_data.extras) is not None:
        async_add_supported_entities(
            entry,
            extras,
            {
                key: partial(OnkyoReceiverSensor, extras, key)
                for key in (
                    "audio_signal", "audio_input_channels", "audio_output_channels",
                    "video_signal", "video_hdr", "display", "firmware_version",
                    "speaker_configuration", "receiver_temperature", "hdmi_routing",
                )
            },
            async_add_entities,
        )


class LastPlayedTrack(RestoreSensor):
    """Keep the last NET title and artist available for Recorder history."""

    _attr_has_entity_name = True
    _attr_translation_key = "last_played_track"
    _attr_icon = "mdi:music-note"

    def __init__(self, entry: OnkyoConfigEntry) -> None:
        manager = entry.runtime_data.manager
        self._attr_unique_id = f"{manager.info.identifier}_last_played_track"
        self._attr_device_info = manager.device_info
        self._signal = f"{DOMAIN}_track_{entry.entry_id}"
        self._attr_extra_state_attributes = {}
        self._title = ""
        self._artist = ""
        self._source = ""
        self._artist_updated = False
        self._flush: CALLBACK_TYPE | None = None

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if (previous := await self.async_get_last_state()) and previous.state not in (
            STATE_UNKNOWN, STATE_UNAVAILABLE
        ):
            self._attr_native_value = previous.state
            self._attr_extra_state_attributes = {
                key: previous.attributes[key]
                for key in ("title", "artist", "source") if key in previous.attributes
            }
        self.async_on_remove(async_dispatcher_connect(self.hass, self._signal, self._receive))
        self.async_on_remove(self._cancel_flush)

    @callback
    def _cancel_flush(self) -> None:
        if self._flush is not None:
            self._flush()
            self._flush = None

    @callback
    def _receive(self, code: bytes, text: str) -> None:
        if code == b"SRC":
            self._source = text
            return
        if not code or (code == b"NTI" and not text):
            if self._flush is not None:
                self._cancel_flush()
                self._publish()
            self._title = self._artist = ""
            if not code:
                self._source = ""
            self._artist_updated = False
            return
        if code == b"NTI" and text != self._title:
            if not self._artist_updated:
                self._artist = ""
            self._title = text
        elif code == b"NAT":
            self._artist = text
            self._artist_updated = True
        if self._flush is None:
            self._flush = async_call_later(self.hass, 1.5, self._publish)

    @callback
    def _publish(self, _now: datetime | None = None) -> None:
        self._flush = None
        self._artist_updated = False
        if not self._title:
            return
        # TuneIn also uses NTI for the station name, including during ad breaks.
        title_key = station_name(self._title).removesuffix(" livestream")
        source_key = station_name(self._source).removesuffix(" livestream")
        if source_key and title_key == source_key:
            return
        # When started at the AVR, TuneIn may report no station identity and
        # put "Artist - Title" in NTI instead of providing a separate artist.
        if self._source == "TuneIn" and not self._artist and not re.search(
            r"\S.*\s+[-–—]\s+\S", self._title
        ):
            return
        attributes = {"title": self._title}
        label = self._title
        if self._artist:
            attributes["artist"] = self._artist
            label = f"{self._title} — {self._artist}"
        if self._source:
            attributes["source"] = self._source
            suffix = f" ({self._source})" if not self._source.endswith(" (Cast)") else f" · {self._source}"
            suffix = suffix[:MAX_LENGTH_STATE_STATE]
            label = label[:MAX_LENGTH_STATE_STATE - len(suffix)] + suffix
        if attributes != self._attr_extra_state_attributes:
            self._attr_extra_state_attributes = attributes
            self._attr_native_value = label[:MAX_LENGTH_STATE_STATE]
            self.async_write_ha_state()


class OnkyoReceiverSensor(OnkyoExtraEntity, SensorEntity):
    """Expose a confirmed field from AVR metadata."""

    def __init__(self, extras: ReceiverExtras, key: str) -> None:
        super().__init__(extras, key)
        if key == "display":
            self._attr_entity_registry_enabled_default = False
        if key in ("firmware_version", "speaker_configuration", "receiver_temperature", "hdmi_routing"):
            self._attr_entity_category = EntityCategory.DIAGNOSTIC
        if key == "receiver_temperature":
            self._attr_device_class = SensorDeviceClass.TEMPERATURE
            self._attr_state_class = SensorStateClass.MEASUREMENT
            self._attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS

    @property
    def native_value(self) -> str | int | None:
        if self._key == "firmware_version":
            return self._extras.firmware
        value = self._extras.values.get(self._key)
        if self._key == "receiver_temperature":
            return value if type(value) is int else None
        return value if isinstance(value, str) else None

    @property
    def extra_state_attributes(self) -> dict[str, str | int] | None:
        if self._key == "audio_signal":
            return self._extras.audio
        if self._key == "video_signal":
            return self._extras.video
        if self._key == "speaker_configuration":
            return self._extras.speakers
        if self._key == "hdmi_routing":
            return self._extras.hdmi_routing
        return None
