"""The onkyo component."""

from dataclasses import dataclass
import logging
from pathlib import Path

from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_HOST, Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .const import (
    DOMAIN,
    OPTION_INPUT_SOURCES,
    OPTION_LISTENING_MODES,
    InputSource,
    ListeningMode,
)
from .coordinator import ChannelMutingCoordinator
from .extras import ReceiverExtras, async_remove_capabilities
from .fm import FmStations
from .dab import DabRadio
from .receiver import ReceiverManager, async_interview
from .services import async_setup_services

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [
    Platform.BINARY_SENSOR, Platform.MEDIA_PLAYER, Platform.NUMBER, Platform.REMOTE, Platform.SELECT,
    Platform.SENSOR, Platform.SWITCH, Platform.TEXT, Platform.BUTTON,
]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
CARD_URL = f"/{DOMAIN}/onkyo-receiver-card.js"


@dataclass
class OnkyoData:
    """Config Entry data."""

    manager: ReceiverManager
    sources: dict[InputSource, str]
    sound_modes: dict[ListeningMode, str]
    channel_muting_coordinator: ChannelMutingCoordinator
    extras: ReceiverExtras | None
    fm: FmStations | None = None
    dab: DabRadio | None = None


type OnkyoConfigEntry = ConfigEntry[OnkyoData]


async def async_setup(hass: HomeAssistant, _: ConfigType) -> bool:
    """Set up Onkyo component."""
    async_setup_services(hass)
    if hass.http is not None and DATA_EXTRA_MODULE_URL in hass.data:
        card = Path(__file__).parent / "www" / "onkyo-receiver-card.js"
        await hass.http.async_register_static_paths(
            [StaticPathConfig(CARD_URL, str(card), cache_headers=False)]
        )
        add_extra_js_url(hass, CARD_URL)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: OnkyoConfigEntry) -> None:
    """Set up the Onkyo config entry."""
    host = entry.data[CONF_HOST]

    try:
        info = await async_interview(host)
    except TimeoutError as exc:
        raise ConfigEntryNotReady(
            translation_domain=DOMAIN,
            translation_key="interview_timeout",
            translation_placeholders={"host": host},
        ) from exc
    except OSError as exc:
        raise ConfigEntryNotReady(
            translation_domain=DOMAIN,
            translation_key="interview_error",
            translation_placeholders={"host": host},
        ) from exc

    manager = ReceiverManager(hass, entry, info)

    sources_store: dict[str, str] = entry.options[OPTION_INPUT_SOURCES]
    sources = {InputSource(k): v for k, v in sources_store.items()}

    sound_modes_store: dict[str, str] = entry.options.get(OPTION_LISTENING_MODES, {})
    sound_modes = {ListeningMode(k): v for k, v in sound_modes_store.items()}

    channel_muting_coordinator = ChannelMutingCoordinator(hass, entry, manager)

    entry.runtime_data = OnkyoData(
        manager,
        sources,
        sound_modes,
        channel_muting_coordinator,
        ReceiverExtras(manager),
    )
    await entry.runtime_data.extras.async_load()

    fm = FmStations(hass, entry.entry_id, manager)
    dab = DabRadio(hass, entry.entry_id, manager) if info.model_name.upper() == "TX-NR6050" else None
    await fm.async_load()
    if dab is not None:
        await dab.async_load()
    entry.runtime_data.fm = fm
    entry.runtime_data.dab = dab
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    if error := await manager.start():
        try:
            await error
        except OSError as exc:
            raise ConfigEntryNotReady(
                translation_domain=DOMAIN,
                translation_key="cannot_connect",
                translation_placeholders={"host": host},
            ) from exc


async def async_remove_entry(hass: HomeAssistant, entry: OnkyoConfigEntry) -> None:
    """Forget the controls the removed entry's receiver reported."""
    await async_remove_capabilities(hass, entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: OnkyoConfigEntry) -> None:
    """Unload Onkyo config entry."""
    if entry.runtime_data.dab is not None:
        await entry.runtime_data.dab.async_stop()
    await hass.config_entries.async_unload_platforms_or_raise(entry, PLATFORMS)
    await entry.runtime_data.manager.async_stop()
