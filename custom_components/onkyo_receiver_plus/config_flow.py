"""Config flow for Onkyo."""

from collections.abc import Mapping
import logging
from typing import Any, override

from aioonkyo import ReceiverInfo
import probatio
from yarl import URL

from homeassistant.config_entries import (
    SOURCE_RECONFIGURE,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlowWithReload,
)
from homeassistant.const import CONF_DEVICE, CONF_HOST
from homeassistant.core import callback
from homeassistant.data_entry_flow import section
from homeassistant.helpers.selector import (
    BooleanSelector,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    ObjectSelector,
    ObjectSelectorConfig,
    Selector,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
)
from homeassistant.helpers.service_info.ssdp import SsdpServiceInfo

from . import OnkyoConfigEntry
from .const import (
    DOMAIN,
    OPTION_AUTO_INPUT_NAMES,
    OPTION_INPUT_ORDER,
    OPTION_INPUT_SOURCES,
    OPTION_LISTENING_MODES,
    OPTION_MAX_VOLUME,
    OPTION_MAX_VOLUME_DEFAULT,
    OPTION_SHOW_HDMI_PORTS,
    OPTION_VOLUME_MODE,
    OPTION_VOLUME_RESOLUTION,
    OPTION_VOLUME_RESOLUTION_DEFAULT,
    OPTION_VOLUME_STEP_DELAY,
    VOLUME_MODE_DIRECT,
    VOLUME_MODE_RAMP,
    VOLUME_RESOLUTION_ALLOWED,
    VOLUME_STEP_DELAY_DEFAULT,
    InputSource,
    ListeningMode,
)
from .receiver import async_discover, async_interview, async_read_input_catalog
from .source_names import add_hdmi_prefixes, apply_input_names, ordered_input_sources
from .util import get_meaning

_LOGGER = logging.getLogger(__name__)

INPUT_SOURCES_DEFAULT: list[InputSource] = []
LISTENING_MODES_DEFAULT: list[ListeningMode] = []
INPUT_SOURCES_ALL_MEANINGS = {
    get_meaning(input_source): input_source for input_source in InputSource
}
LISTENING_MODES_ALL_MEANINGS = {
    get_meaning(listening_mode): listening_mode for listening_mode in ListeningMode
}
STEP_MANUAL_SCHEMA = probatio.Schema({probatio.Required(CONF_HOST): str})
STEP_RECONFIGURE_SCHEMA = probatio.Schema(
    {
        probatio.Required(OPTION_VOLUME_RESOLUTION): probatio.In(
            VOLUME_RESOLUTION_ALLOWED
        ),
    }
)
STEP_CONFIGURE_SCHEMA = STEP_RECONFIGURE_SCHEMA.extend(
    {
        probatio.Required(OPTION_INPUT_SOURCES): SelectSelector(
            SelectSelectorConfig(
                options=list(INPUT_SOURCES_ALL_MEANINGS),
                multiple=True,
                mode=SelectSelectorMode.DROPDOWN,
            )
        ),
        probatio.Required(OPTION_LISTENING_MODES): SelectSelector(
            SelectSelectorConfig(
                options=list(LISTENING_MODES_ALL_MEANINGS),
                multiple=True,
                mode=SelectSelectorMode.DROPDOWN,
            )
        ),
    }
)


def receiver_input_selector(
    names: dict[InputSource, str],
    ports: dict[InputSource, int],
    configured: dict[InputSource, str],
) -> SelectSelector:
    """Present real names and port assignments while keeping stable selector values."""
    keys = dict.fromkeys((*names, *configured)) if names else dict.fromkeys(InputSource)
    stock = {source: configured.get(source, get_meaning(source)) for source in keys}
    labels = add_hdmi_prefixes(apply_input_names(stock, names), ports)
    return SelectSelector(
        SelectSelectorConfig(
            options=[
                {"value": get_meaning(source), "label": labels[source]}
                for source in ordered_input_sources(labels, ports)
            ],
            multiple=True,
            mode=SelectSelectorMode.DROPDOWN,
        )
    )


class OnkyoConfigFlow(ConfigFlow, domain=DOMAIN):
    """Onkyo config flow."""

    _receiver_info: ReceiverInfo
    _discovered_infos: dict[str, ReceiverInfo]
    _input_catalog: tuple[dict[InputSource, str], dict[InputSource, int]] | None = None

    @override
    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle a flow initialized by the user."""
        _LOGGER.debug("Config flow start user")
        return self.async_show_menu(
            step_id="user", menu_options=["manual", "eiscp_discovery"]
        )

    async def async_step_manual(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle manual device entry."""
        errors = {}

        if user_input is not None:
            host = user_input[CONF_HOST]
            _LOGGER.debug("Config flow manual: %s", host)
            try:
                info = await async_interview(host)
            except TimeoutError:
                _LOGGER.warning("Timed out interviewing: %s", host)
                errors["base"] = "cannot_connect"
            except OSError:
                _LOGGER.exception("Unexpected exception interviewing: %s", host)
                errors["base"] = "unknown"
            else:
                self._receiver_info = info

                await self.async_set_unique_id(info.identifier, raise_on_progress=False)
                if self.source == SOURCE_RECONFIGURE:
                    self._abort_if_unique_id_mismatch()
                else:
                    self._abort_if_unique_id_configured()

                return await self.async_step_configure_receiver()

        suggested_values = user_input
        if suggested_values is None and self.source == SOURCE_RECONFIGURE:
            suggested_values = {
                CONF_HOST: self._get_reconfigure_entry().data[CONF_HOST]
            }

        return self.async_show_form(
            step_id="manual",
            data_schema=self.add_suggested_values_to_schema(
                STEP_MANUAL_SCHEMA, suggested_values
            ),
            errors=errors,
        )

    async def async_step_eiscp_discovery(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Start eiscp discovery and handle user device selection."""
        if user_input is not None:
            self._receiver_info = self._discovered_infos[user_input[CONF_DEVICE]]
            await self.async_set_unique_id(
                self._receiver_info.identifier, raise_on_progress=False
            )
            self._abort_if_unique_id_configured(
                updates={CONF_HOST: self._receiver_info.host}
            )
            return await self.async_step_configure_receiver()

        _LOGGER.debug("Config flow start eiscp discovery")

        try:
            infos = list(await async_discover(self.hass))
        except OSError:
            _LOGGER.exception("Unexpected exception")
            return self.async_abort(reason="unknown")

        _LOGGER.debug("Discovered devices: %s", infos)

        self._discovered_infos = {}
        discovered_names = {}
        current_unique_ids = self._async_current_ids(include_ignore=False)
        for info in infos:
            if info.identifier in current_unique_ids:
                continue
            self._discovered_infos[info.identifier] = info
            device_name = f"{info.model_name} ({info.host})"
            discovered_names[info.identifier] = device_name

        _LOGGER.debug("Discovered new devices: %s", self._discovered_infos)

        if not discovered_names:
            return self.async_abort(reason="no_devices_found")

        return self.async_show_form(
            step_id="eiscp_discovery",
            data_schema=probatio.Schema(
                {probatio.Required(CONF_DEVICE): probatio.In(discovered_names)}
            ),
        )

    @override
    async def async_step_ssdp(
        self, discovery_info: SsdpServiceInfo
    ) -> ConfigFlowResult:
        """Handle flow initialized by SSDP discovery."""
        _LOGGER.debug("Config flow start ssdp: %s", discovery_info)

        if udn := discovery_info.ssdp_udn:
            udn_parts = udn.split(":")
            if len(udn_parts) == 2:
                uuid = udn_parts[1]
                last_uuid_section = uuid.split("-")[-1].upper()
                await self.async_set_unique_id(last_uuid_section)
                self._abort_if_unique_id_configured()

        if discovery_info.ssdp_location is None:
            _LOGGER.error("SSDP location is None")
            return self.async_abort(reason="unknown")

        host = URL(discovery_info.ssdp_location).host

        if host is None:
            _LOGGER.error("SSDP host is None")
            return self.async_abort(reason="unknown")

        try:
            info = await async_interview(host)
        except TimeoutError:
            _LOGGER.info("Timed out interviewing: %s", host)
            return self.async_abort(reason="cannot_connect")
        except OSError:
            _LOGGER.exception("Unexpected exception interviewing: %s", host)
            return self.async_abort(reason="unknown")

        await self.async_set_unique_id(info.identifier)
        self._abort_if_unique_id_configured(updates={CONF_HOST: info.host})

        self._receiver_info = info

        title_string = f"{info.model_name} ({info.host})"
        self.context["title_placeholders"] = {"name": title_string}
        return await self.async_step_configure_receiver()

    async def async_step_configure_receiver(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle the configuration of a single receiver."""
        errors = {}

        reconfigure_entry = None
        schema = STEP_CONFIGURE_SCHEMA
        if self.source == SOURCE_RECONFIGURE:
            schema = STEP_RECONFIGURE_SCHEMA
            reconfigure_entry = self._get_reconfigure_entry()
        else:
            if self._input_catalog is None:
                self._input_catalog = await async_read_input_catalog(self._receiver_info)
            names, ports = self._input_catalog
            schema = STEP_CONFIGURE_SCHEMA.extend(
                {probatio.Required(OPTION_INPUT_SOURCES): receiver_input_selector(names, ports, {})}
            )

        if user_input is not None:
            volume_resolution = user_input[OPTION_VOLUME_RESOLUTION]

            if reconfigure_entry is not None:
                entry_options = reconfigure_entry.options
                result = self.async_update_reload_and_abort(
                    reconfigure_entry,
                    data={
                        CONF_HOST: self._receiver_info.host,
                    },
                    options={
                        **entry_options,
                        OPTION_VOLUME_RESOLUTION: volume_resolution,
                    },
                )

                _LOGGER.debug("Reconfigured receiver, result: %s", result)
                return result

            input_source_meanings: list[str] = user_input[OPTION_INPUT_SOURCES]
            if not input_source_meanings:
                errors[OPTION_INPUT_SOURCES] = "empty_input_source_list"

            listening_modes: list[str] = user_input[OPTION_LISTENING_MODES]
            if not listening_modes:
                errors[OPTION_LISTENING_MODES] = "empty_listening_mode_list"

            if not errors:
                input_sources_store: dict[str, str] = {}
                for input_source_meaning in input_source_meanings:
                    input_source = INPUT_SOURCES_ALL_MEANINGS[input_source_meaning]
                    input_sources_store[input_source.value] = input_source_meaning

                listening_modes_store: dict[str, str] = {}
                for listening_mode_meaning in listening_modes:
                    listening_mode = LISTENING_MODES_ALL_MEANINGS[
                        listening_mode_meaning
                    ]
                    listening_modes_store[listening_mode.value] = listening_mode_meaning

                result = self.async_create_entry(
                    title=self._receiver_info.model_name,
                    data={
                        CONF_HOST: self._receiver_info.host,
                    },
                    options={
                        OPTION_VOLUME_RESOLUTION: volume_resolution,
                        OPTION_MAX_VOLUME: OPTION_MAX_VOLUME_DEFAULT,
                        OPTION_INPUT_SOURCES: input_sources_store,
                        OPTION_LISTENING_MODES: listening_modes_store,
                    },
                )

                _LOGGER.debug("Configured receiver, result: %s", result)
                return result

        _LOGGER.debug("Configuring receiver, info: %s", self._receiver_info)

        suggested_values = user_input
        if suggested_values is None:
            if reconfigure_entry is None:
                suggested_values = {
                    OPTION_VOLUME_RESOLUTION: OPTION_VOLUME_RESOLUTION_DEFAULT,
                    OPTION_INPUT_SOURCES: [
                        get_meaning(input_source)
                        for input_source in INPUT_SOURCES_DEFAULT
                    ],
                    OPTION_LISTENING_MODES: [
                        get_meaning(listening_mode)
                        for listening_mode in LISTENING_MODES_DEFAULT
                    ],
                }
            else:
                entry_options = reconfigure_entry.options
                suggested_values = {
                    OPTION_VOLUME_RESOLUTION: entry_options[OPTION_VOLUME_RESOLUTION],
                }

        return self.async_show_form(
            step_id="configure_receiver",
            data_schema=self.add_suggested_values_to_schema(schema, suggested_values),
            errors=errors,
            description_placeholders={
                "name": f"{self._receiver_info.model_name} ({self._receiver_info.host})"
            },
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle reconfiguration of the receiver."""
        _LOGGER.debug("Config flow start reconfigure")
        return await self.async_step_manual()

    @staticmethod
    @callback
    @override
    def async_get_options_flow(config_entry: OnkyoConfigEntry) -> OptionsFlowWithReload:
        """Return the options flow."""
        return OnkyoOptionsFlowHandler()


OPTIONS_STEP_INIT_SCHEMA = probatio.Schema(
    {
        probatio.Required(OPTION_AUTO_INPUT_NAMES): BooleanSelector(),
        probatio.Required(OPTION_SHOW_HDMI_PORTS): BooleanSelector(),
        probatio.Required(OPTION_MAX_VOLUME): NumberSelector(
            NumberSelectorConfig(min=1, max=100, mode=NumberSelectorMode.BOX)
        ),
        probatio.Required(OPTION_VOLUME_MODE): SelectSelector(
            SelectSelectorConfig(
                options=[VOLUME_MODE_DIRECT, VOLUME_MODE_RAMP],
                translation_key="volume_mode",
            )
        ),
        probatio.Required(OPTION_VOLUME_STEP_DELAY): NumberSelector(
            NumberSelectorConfig(min=0.15, max=2, step=0.05, mode=NumberSelectorMode.BOX)
        ),
        probatio.Required(OPTION_INPUT_SOURCES): SelectSelector(
            SelectSelectorConfig(
                options=list(INPUT_SOURCES_ALL_MEANINGS),
                multiple=True,
                mode=SelectSelectorMode.DROPDOWN,
            )
        ),
        probatio.Required(OPTION_LISTENING_MODES): SelectSelector(
            SelectSelectorConfig(
                options=list(LISTENING_MODES_ALL_MEANINGS),
                multiple=True,
                mode=SelectSelectorMode.DROPDOWN,
            )
        ),
    }
)


class OnkyoOptionsFlowHandler(OptionsFlowWithReload):
    """Handle an options flow for Onkyo."""

    _data: dict[str, Any]
    _input_sources: dict[InputSource, str]
    _listening_modes: dict[ListeningMode, str]
    _input_catalog: tuple[dict[InputSource, str], dict[InputSource, int]] | None = None

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Manage the options."""
        errors = {}

        entry_options: Mapping[str, Any] = self.config_entry.options
        entry_options = {
            OPTION_LISTENING_MODES: {
                listening_mode.value: get_meaning(listening_mode)
                for listening_mode in LISTENING_MODES_DEFAULT
            },
            **entry_options,
        }
        runtime = getattr(self.config_entry, "runtime_data", None)
        if self._input_catalog is None:
            self._input_catalog = (
                await runtime.manager.async_refresh_input_catalog()
                if runtime is not None else ({}, {})
            )
        names, ports = self._input_catalog
        configured = {
            InputSource(code): name
            for code, name in entry_options[OPTION_INPUT_SOURCES].items()
        }

        if user_input is not None:
            input_source_meanings: list[str] = user_input[OPTION_INPUT_SOURCES]
            if not input_source_meanings:
                errors[OPTION_INPUT_SOURCES] = "empty_input_source_list"

            listening_mode_meanings: list[str] = user_input[OPTION_LISTENING_MODES]
            if not listening_mode_meanings:
                errors[OPTION_LISTENING_MODES] = "empty_listening_mode_list"

            if not errors:
                self._input_sources = {}
                for input_source_meaning in input_source_meanings:
                    input_source = INPUT_SOURCES_ALL_MEANINGS[input_source_meaning]
                    input_source_name = entry_options[OPTION_INPUT_SOURCES].get(
                        input_source.value, input_source_meaning
                    )
                    self._input_sources[input_source] = input_source_name
                if user_input[OPTION_AUTO_INPUT_NAMES]:
                    self._input_sources = apply_input_names(self._input_sources, names)

                self._listening_modes = {}
                for listening_mode_meaning in listening_mode_meanings:
                    listening_mode = LISTENING_MODES_ALL_MEANINGS[
                        listening_mode_meaning
                    ]
                    listening_mode_name = entry_options[OPTION_LISTENING_MODES].get(
                        listening_mode.value, listening_mode_meaning
                    )
                    self._listening_modes[listening_mode] = listening_mode_name

                self._data = {
                    OPTION_VOLUME_RESOLUTION: entry_options[OPTION_VOLUME_RESOLUTION],
                    OPTION_MAX_VOLUME: user_input[OPTION_MAX_VOLUME],
                    OPTION_VOLUME_MODE: user_input[OPTION_VOLUME_MODE],
                    OPTION_VOLUME_STEP_DELAY: user_input[OPTION_VOLUME_STEP_DELAY],
                    OPTION_AUTO_INPUT_NAMES: user_input[OPTION_AUTO_INPUT_NAMES],
                    OPTION_SHOW_HDMI_PORTS: user_input[OPTION_SHOW_HDMI_PORTS],
                }

                return await self.async_step_names()

        suggested_values = user_input
        if suggested_values is None:
            suggested_values = {
                OPTION_MAX_VOLUME: entry_options[OPTION_MAX_VOLUME],
                OPTION_AUTO_INPUT_NAMES: entry_options.get(OPTION_AUTO_INPUT_NAMES, True),
                OPTION_SHOW_HDMI_PORTS: entry_options.get(OPTION_SHOW_HDMI_PORTS, True),
                OPTION_VOLUME_MODE: entry_options.get(
                    OPTION_VOLUME_MODE, VOLUME_MODE_DIRECT
                ),
                OPTION_VOLUME_STEP_DELAY: entry_options.get(
                    OPTION_VOLUME_STEP_DELAY, VOLUME_STEP_DELAY_DEFAULT
                ),
                OPTION_INPUT_SOURCES: [
                    get_meaning(source)
                    for source in ordered_input_sources(
                        configured, ports, entry_options.get(OPTION_INPUT_ORDER)
                    )
                ],
                OPTION_LISTENING_MODES: [
                    get_meaning(ListeningMode(listening_mode))
                    for listening_mode in entry_options[OPTION_LISTENING_MODES]
                ],
            }

        schema = OPTIONS_STEP_INIT_SCHEMA.extend(
            {probatio.Required(OPTION_INPUT_SOURCES): receiver_input_selector(names, ports, configured)}
        )
        return self.async_show_form(
            step_id="init",
            data_schema=self.add_suggested_values_to_schema(
                schema, suggested_values
            ),
            errors=errors,
        )

    async def async_step_names(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Configure names."""
        errors = {}
        if user_input is not None:
            input_sources_store: dict[str, str] = {}
            for input_source_meaning, input_source_name in user_input[
                OPTION_INPUT_SOURCES
            ].items():
                input_source = INPUT_SOURCES_ALL_MEANINGS[input_source_meaning]
                input_sources_store[input_source.value] = input_source_name.strip()
            self._input_sources = {
                InputSource(code): name for code, name in input_sources_store.items()
            }
            source_names = list(input_sources_store.values())
            if "" in source_names or len({n.casefold() for n in source_names}) != len(
                source_names
            ):
                errors["base"] = "invalid_input_source_names"

            listening_modes_store: dict[str, str] = {}
            for listening_mode_meaning, listening_mode_name in user_input[
                OPTION_LISTENING_MODES
            ].items():
                listening_mode = LISTENING_MODES_ALL_MEANINGS[listening_mode_meaning]
                listening_modes_store[listening_mode.value] = listening_mode_name

            self._listening_modes = {
                ListeningMode(code): name for code, name in listening_modes_store.items()
            }
            if not errors:
                self._data[OPTION_INPUT_SOURCES] = input_sources_store
                self._data[OPTION_LISTENING_MODES] = listening_modes_store
                return await self.async_step_input_order()

        input_sources_schema_dict: dict[Any, Selector] = {}
        for input_source, input_source_name in self._input_sources.items():
            input_sources_schema_dict[
                probatio.Required(get_meaning(input_source), default=input_source_name)
            ] = TextSelector()

        listening_modes_schema_dict: dict[Any, Selector] = {}
        for listening_mode, listening_mode_name in self._listening_modes.items():
            listening_modes_schema_dict[
                probatio.Required(
                    get_meaning(listening_mode), default=listening_mode_name
                )
            ] = TextSelector()

        return self.async_show_form(
            step_id="names",
            errors=errors,
            data_schema=probatio.Schema(
                {
                    probatio.Required(OPTION_INPUT_SOURCES): section(
                        probatio.Schema(input_sources_schema_dict)
                    ),
                    probatio.Required(OPTION_LISTENING_MODES): section(
                        probatio.Schema(listening_modes_schema_dict)
                    ),
                }
            ),
        )

    async def async_step_input_order(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Arrange the enabled inputs by their stable receiver IDs."""
        _, ports = self._input_catalog or ({}, {})
        automatic = ordered_input_sources(self._input_sources, ports)
        default_order = [source.value for source in automatic]
        errors = {}
        if user_input is not None:
            order = [row["source"] for row in user_input[OPTION_INPUT_ORDER]]
            if user_input["reset_input_order"]:
                order = default_order
            if len(order) == len(default_order) and set(order) == set(default_order):
                return self.async_create_entry(
                    data={
                        **self._data,
                        **({OPTION_INPUT_ORDER: order} if order != default_order else {}),
                    }
                )
            errors[OPTION_INPUT_ORDER] = "invalid_input_order"

        labels = add_hdmi_prefixes(self._input_sources, ports)
        order = ordered_input_sources(
            self._input_sources, ports, self.config_entry.options.get(OPTION_INPUT_ORDER)
        )
        return self.async_show_form(
            step_id="input_order",
            errors=errors,
            data_schema=probatio.Schema(
                {
                    probatio.Required(
                        OPTION_INPUT_ORDER,
                        default=[{"source": source.value} for source in order],
                    ): ObjectSelector(
                        ObjectSelectorConfig(
                            multiple=True,
                            label_field="source",
                            fields={
                                "source": {
                                    "required": True,
                                    "selector": SelectSelector(
                                        SelectSelectorConfig(
                                            options=[
                                                {"value": source.value, "label": labels[source]}
                                                for source in automatic
                                            ]
                                        )
                                    ),
                                }
                            },
                        )
                    ),
                    probatio.Required("reset_input_order", default=False): BooleanSelector(),
                }
            ),
        )
