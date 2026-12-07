"""Onkyo services."""

from functools import partial
from urllib.parse import quote

import probatio

from homeassistant.components.media_player import DOMAIN as MEDIA_PLAYER_DOMAIN
from homeassistant.const import ATTR_ENTITY_ID
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv

from .const import DOMAIN, LEGACY_REV_HDMI_OUTPUT_MAPPING
from .media_player import DATA_MP_ENTITIES, DATA_RADIO, OnkyoMediaPlayer

ATTR_HDMI_OUTPUT = "hdmi_output"
ATTR_NAME = "name"
ATTR_FREQUENCY = "frequency"
ONKYO_SELECT_OUTPUT_SCHEMA = probatio.Schema(
    {
        probatio.Required(ATTR_ENTITY_ID): cv.entity_ids,
        probatio.Required(ATTR_HDMI_OUTPUT): probatio.In(
            LEGACY_REV_HDMI_OUTPUT_MAPPING
        ),
    }
)
SERVICE_SELECT_HDMI_OUTPUT = "onkyo_receiver_plus_select_hdmi_output"
SERVICE_SAVE_FM_STATION = "save_fm_station"
SERVICE_DELETE_FM_STATION = "delete_fm_station"
SERVICE_RADIO_CONTROL = "radio_control"
RADIO_CONTROL_SCHEMA = probatio.Schema(
    {
        probatio.Required(ATTR_ENTITY_ID): cv.entity_ids,
        probatio.Required("action"): probatio.In(
            ("info", "tune", "up", "down", "preset", "store_preset", "save", "scan")
        ),
        probatio.Required("band"): probatio.In(("FM", "DAB")),
        probatio.Optional(ATTR_FREQUENCY): probatio.Coerce(float),
        probatio.Optional("preset"): probatio.All(int, probatio.Range(min=1, max=40)),
        probatio.Optional("preset_band"): probatio.In(("FM", "DAB")),
        probatio.Optional("replace"): cv.string,
        probatio.Optional("station"): cv.string,
        probatio.Optional(ATTR_NAME): cv.string,
    }
)
SAVE_FM_STATION_SCHEMA = probatio.Schema(
    {
        probatio.Required(ATTR_ENTITY_ID): cv.entity_ids,
        probatio.Required(ATTR_NAME): cv.string,
        probatio.Required(ATTR_FREQUENCY): probatio.Coerce(float),
    }
)
DELETE_FM_STATION_SCHEMA = probatio.Schema(
    {
        probatio.Required(ATTR_ENTITY_ID): cv.entity_ids,
        probatio.Required(ATTR_NAME): cv.string,
    }
)


def _resolve_radio(hass: HomeAssistant, entity_ids: list[str]):
    """Find the radio controls for one of the targeted media players."""
    for entry_id, zones in hass.data.get(DATA_MP_ENTITIES, {}).items():
        if any(entity.entity_id in entity_ids for entity in zones.values()):
            radio = hass.data.get(DATA_RADIO, {}).get(entry_id)
            if radio is not None and radio[0] is not None:
                return radio
    raise ServiceValidationError("No Onkyo Receiver Plus media player was targeted.")


async def _async_save_fm_station(hass: HomeAssistant, call: ServiceCall) -> None:
    fm, _ = _resolve_radio(hass, call.data[ATTR_ENTITY_ID])
    await fm.async_save_station(call.data[ATTR_NAME], call.data[ATTR_FREQUENCY])


async def _async_delete_fm_station(hass: HomeAssistant, call: ServiceCall) -> None:
    fm, _ = _resolve_radio(hass, call.data[ATTR_ENTITY_ID])
    await fm.async_delete_station(call.data[ATTR_NAME])


async def _async_radio_control(hass: HomeAssistant, call: ServiceCall) -> dict:
    data = call.data
    fm, dab = _resolve_radio(hass, data[ATTR_ENTITY_ID])
    action, band = data["action"], data["band"]
    preset, station = data.get("preset"), data.get("station")
    frequency = data.get(ATTR_FREQUENCY)
    if action in ("preset", "store_preset") and preset is None:
        raise ServiceValidationError("A receiver preset number is required.")
    if action not in ("info", "scan") and dab is not None and (
        dab.scan_task is not None and not dab.scan_task.done()
    ):
        raise ServiceValidationError("Wait until the DAB station list is ready.")
    if action == "preset":
        if data.get("preset_band", band) == "FM":
            return {"frequency": await fm.async_play_preset(preset)}
        if dab is None:
            raise ServiceValidationError("DAB is not available on this receiver.")
        await dab.async_play(f"preset:{preset}")
        return await dab.async_info()

    if band == "FM":
        if action == "info":
            return await fm.async_info()
        if action in ("up", "down"):
            return {"frequency": await fm.async_search_direction(action == "up")}
        if action == "tune" and frequency is not None:
            return {"frequency": await fm.async_tune(frequency)}
        if action == "store_preset" and frequency is not None:
            await fm.async_store_preset(preset, frequency=frequency, replace=data.get("replace"))
            return {}
    elif dab is not None:
        if action == "info":
            result = await dab.async_info()
            try:
                result.update(await fm.async_preset_list())
            except HomeAssistantError as err:
                result["receiver_error"] = str(err)
            return result
        if action == "scan":
            await dab.async_start_scan()
            return {}
        if action in ("up", "down"):
            return {"station": await dab.async_next_station(action == "up")}
        if action == "tune" and station:
            await dab.async_play(f"station:{quote(station, safe='')}")
            return {"station": station}
        if action == "save" and station and ATTR_NAME in data:
            await dab.async_save_favorite(data[ATTR_NAME], station)
            return {}
        if action == "store_preset" and station:
            await fm.async_store_preset(preset, station=station, replace=data.get("replace"))
            return {}
    raise ServiceValidationError("This radio action or its parameters are not available.")


@callback
def async_setup_services(hass: HomeAssistant) -> None:
    """Register Onkyo services."""

    hass.data.setdefault(DATA_MP_ENTITIES, {})

    async def async_service_handle(service: ServiceCall) -> None:
        """Handle for services."""
        entity_ids = service.data[ATTR_ENTITY_ID]

        targets: list[OnkyoMediaPlayer] = []
        for receiver_entities in hass.data[DATA_MP_ENTITIES].values():
            targets.extend(
                entity
                for entity in receiver_entities.values()
                if entity.entity_id in entity_ids
            )

        for target in targets:
            if service.service == SERVICE_SELECT_HDMI_OUTPUT:
                await target.async_select_output(service.data[ATTR_HDMI_OUTPUT])

    hass.services.async_register(
        MEDIA_PLAYER_DOMAIN,
        SERVICE_SELECT_HDMI_OUTPUT,
        async_service_handle,
        schema=ONKYO_SELECT_OUTPUT_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN, SERVICE_SAVE_FM_STATION, partial(_async_save_fm_station, hass), schema=SAVE_FM_STATION_SCHEMA
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_DELETE_FM_STATION,
        partial(_async_delete_fm_station, hass),
        schema=DELETE_FM_STATION_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_RADIO_CONTROL,
        partial(_async_radio_control, hass),
        schema=RADIO_CONTROL_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
