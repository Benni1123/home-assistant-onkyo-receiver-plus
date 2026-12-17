"""Base for the auxiliary entities belonging to one Onkyo receiver."""

from collections.abc import Callable, Iterable

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .extras import ReceiverExtras


class OnkyoExtraEntity(Entity):
    """Expose auxiliary data using the shared push connection."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, extras: ReceiverExtras, key: str) -> None:
        self._extras = extras
        self._key = key
        self._attr_translation_key = key
        self._attr_unique_id = f"{extras.manager.info.identifier}_{key}"
        self._attr_device_info = extras.manager.device_info

    @property
    def available(self) -> bool:
        return self._extras.available(self._key)

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(
            async_dispatcher_connect(
                self.hass, self._extras.signal, self.async_write_ha_state
            )
        )


@callback
def async_add_supported_entities(
    entry: ConfigEntry,
    extras: ReceiverExtras,
    factories: dict[str, Callable[[], Entity]],
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add one platform's entities for the controls the receiver supports.

    Entities for controls already known are added now; the rest are added
    when the receiver first reports a value for them.
    """
    added: set[str] = set()

    @callback
    def add(keys: Iterable[str]) -> None:
        new = [key for key in factories if key in keys and key not in added]
        if new:
            added.update(new)
            async_add_entities([factories[key]() for key in new])

    add(extras.supported)
    entry.async_on_unload(
        async_dispatcher_connect(extras.manager.hass, extras.capability_signal, add)
    )
