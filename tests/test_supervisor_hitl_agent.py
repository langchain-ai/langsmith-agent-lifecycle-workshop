import unittest
from unittest.mock import patch

import httpx
from langchain_anthropic.chat_models import (
    AnthropicAuthenticationError,
    AnthropicPermissionDeniedError,
)
from langchain_core.messages import AIMessage, HumanMessage
from openai import AuthenticationError, PermissionDeniedError

from agents import supervisor_hitl_agent


class SupervisorHitlAgentTest(unittest.TestCase):
    def setUp(self):
        def answer(state):
            return {"messages": [AIMessage(content="Supervisor answer")]}

        with patch.object(
            supervisor_hitl_agent, "create_supervisor_agent", return_value=answer
        ):
            self.graph = supervisor_hitl_agent.create_supervisor_hitl_agent(
                db_agent=object(), docs_agent=object(), use_checkpointer=False
            )
        self.question = HumanMessage(content="What is your return policy?")

    def test_provider_access_errors_return_fallback_and_are_logged(self):
        for error_type, status_code in (
            (AnthropicAuthenticationError, 401),
            (AnthropicPermissionDeniedError, 403),
            (AuthenticationError, 401),
            (PermissionDeniedError, 403),
        ):
            with self.subTest(error_type=error_type):
                response = httpx.Response(
                    status_code, request=httpx.Request("POST", "https://example.com")
                )
                error = error_type(
                    "Provider access denied", response=response, body=None
                )
                with (
                    patch.object(
                        supervisor_hitl_agent,
                        "classify_query_intent",
                        side_effect=error,
                    ),
                    self.assertLogs(
                        supervisor_hitl_agent.__name__, level="ERROR"
                    ) as logs,
                ):
                    result = self.graph.invoke({"messages": [self.question]})

                original, reply = result["messages"]
                self.assertEqual(original, self.question)
                self.assertIsInstance(reply, AIMessage)
                self.assertIn("temporarily unavailable", reply.content)
                self.assertIn("Provider access denied", logs.output[0])

    def test_unrelated_classifier_error_propagates(self):
        with (
            patch.object(
                supervisor_hitl_agent,
                "classify_query_intent",
                side_effect=ValueError("Invalid classification"),
            ),
            self.assertRaisesRegex(ValueError, "Invalid classification"),
        ):
            self.graph.invoke({"messages": [self.question]})

    def test_successful_classification_routes_to_supervisor(self):
        with patch.object(
            supervisor_hitl_agent,
            "classify_query_intent",
            return_value={"requires_verification": False},
        ):
            result = self.graph.invoke({"messages": [self.question]})

        self.assertEqual(result["messages"][-1].content, "Supervisor answer")
