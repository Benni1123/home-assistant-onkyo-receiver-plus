import unittest
from types import SimpleNamespace
from unittest.mock import Mock, PropertyMock, patch

from custom_components.onkyo_receiver_plus.config_flow import OnkyoOptionsFlowHandler
from custom_components.onkyo_receiver_plus.const import InputSource, OPTION_INPUT_ORDER
from custom_components.onkyo_receiver_plus.source_names import ordered_input_sources


class InputOrderTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.hdmi1 = InputSource("10")
        self.hdmi2 = InputSource("11")
        self.sources = {self.hdmi2: "Xbox", InputSource.FM: "Radio", self.hdmi1: "TV Box"}
        self.ports = {self.hdmi1: 1, self.hdmi2: 2}

    def test_auto_and_explicit_order(self):
        self.assertEqual(
            ordered_input_sources(self.sources, self.ports),
            [self.hdmi1, self.hdmi2, InputSource.FM],
        )
        self.assertEqual(
            ordered_input_sources(
                self.sources, self.ports, [InputSource.FM.value, self.hdmi2.value]
            ),
            [InputSource.FM, self.hdmi2, self.hdmi1],
        )

    async def test_options_default_save_validation_and_reset(self):
        flow = OnkyoOptionsFlowHandler()
        flow._input_sources = self.sources
        flow._input_catalog = ({}, self.ports)
        flow._data = {"other": True}
        flow.async_show_form = Mock(side_effect=lambda **result: result)
        flow.async_create_entry = Mock(side_effect=lambda **result: result)
        order = [InputSource.FM.value, self.hdmi2.value, self.hdmi1.value]
        rows = [{"source": code} for code in order]
        options = SimpleNamespace(options={OPTION_INPUT_ORDER: order})
        with patch.object(
            OnkyoOptionsFlowHandler, "config_entry", new_callable=PropertyMock,
            return_value=options,
        ):
            form = await flow.async_step_input_order()
            schema = form["data_schema"]
            defaults = schema({})
            self.assertEqual(defaults[OPTION_INPUT_ORDER], rows)
            self.assertEqual(
                (await flow.async_step_input_order(schema(defaults)))["data"],
                {"other": True, OPTION_INPUT_ORDER: order},
            )
            duplicate = {**defaults, OPTION_INPUT_ORDER: [rows[0]] * len(rows)}
            self.assertEqual(
                (await flow.async_step_input_order(schema(duplicate)))["errors"],
                {OPTION_INPUT_ORDER: "invalid_input_order"},
            )
            reset = {**defaults, "reset_input_order": True}
            self.assertEqual(
                (await flow.async_step_input_order(schema(reset)))["data"],
                {"other": True},
            )
