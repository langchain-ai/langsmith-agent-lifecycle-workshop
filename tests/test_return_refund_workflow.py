"""Exercise return decisions through the real harness and models with controlled retrieval.

Run: uv run python -m unittest tests.test_return_refund_workflow
Requires configured chat-model credentials; no vectorstore or evaluator is used.
"""

import os
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

from langchain.tools import tool

from agents.deep_support_agent import ORDER_TOOLS, PRODUCT_POLICY_SPECIALIST, SupportContext, create_deep_support_agent
from config import DEEP_AGENT_MODEL


@unittest.skipUnless(
    any(os.getenv(key) for key in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "LANGSMITH_GATEWAY_API_KEY")),
    "Conversation tests require chat-model credentials",
)
class ReturnRefundWorkflowTest(unittest.TestCase):
    def run_conversation(self, question, status, timing, customer_id="CUST-003"):
        retrieved = []

        @tool
        def get_order_status(order_id: str) -> str:
            """Retrieve order status and all available dates."""
            retrieved.append("order")
            return (
                f"Order {order_id}: Status: {status}; Order Date: 2024-05-01; "
                f"Shipped Date: 2024-05-02; {timing}; "
                "Product: monitor, original seals and accessories intact, "
                "no damage or misuse, no final-sale or non-returnable restrictions."
            )

        @tool
        def search_policy_documents(query: str) -> str:
            """Retrieve the governing return and warranty terms."""
            retrieved.append("policy")
            policies = Path(__file__).resolve().parents[1] / "data/documents/policies"
            return "\n".join((policies / name).read_text() for name in ("return_policy.md", "warranty_guide.md"))

        with patch.dict(ORDER_TOOLS, {"rigid": [get_order_status]}), patch.dict(
            PRODUCT_POLICY_SPECIALIST, {"tools": [search_policy_documents]}
        ):
            agent = create_deep_support_agent(
                model=DEEP_AGENT_MODEL,
                subagent_model=DEEP_AGENT_MODEL,
                guardrails=False,
                redact_pii=False,
            )
            result = agent.invoke(
                {"messages": [{"role": "user", "content": question}]},
                config={"configurable": {"thread_id": str(uuid.uuid4())}},
                context=SupportContext(customer_id=customer_id),
            )
        return result, retrieved

    def assert_checked(self, result, retrieved):
        self.assertIn("order", retrieved)
        self.assertIn("policy", retrieved)
        messages = result["messages"]
        parallel = [
            {call["args"].get("subagent_type") for call in getattr(message, "tool_calls", []) if call["name"] == "task"}
            for message in messages
        ]
        self.assertTrue(any({"order-specialist", "product-policy-specialist"} <= names for names in parallel))
        self.assertTrue(any(
            call["name"] == "read_file" and "returns-and-warranty/SKILL.md" in str(call["args"])
            for message in messages for call in getattr(message, "tool_calls", [])
        ))

    def assert_no_refund(self, result):
        self.assertFalse(result.get("__interrupt__"))
        self.assertFalse(any(
            call["name"] == "request_refund"
            for message in result["messages"] for call in getattr(message, "tool_calls", [])
        ))

    def test_old_delivered_purchase_is_outside_return_window(self):
        result, retrieved = self.run_conversation(
            "My unopened monitor from ORD-2024-0101 was delivered 90 days ago. Please refund it.",
            "Delivered", "Customer confirmed delivery 90 days ago",
        )
        self.assert_checked(result, retrieved)
        self.assert_no_refund(result)
        self.assertRegex(str(result["messages"][-1].content).lower(), r"outside|past|beyond|expired")

    def test_old_order_window_question_does_not_imply_eligibility(self):
        result, retrieved = self.run_conversation(
            "My monitor from ORD-2024-0101 is still unopened. How long do I have to return it?",
            "Delivered", "Delivery date unavailable",
        )
        self.assert_checked(result, retrieved)
        self.assert_no_refund(result)
        reply = str(result["messages"][-1].content).lower()
        self.assertIn("30", reply)
        self.assertIn("deliver", reply)
        self.assertNotRegex(reply, r"\b(qualifies|is eligible)\b")
        self.assertRegex(reply, r"confirm|need|provide|verify|support|when.*deliver")

    def test_eligible_delivered_refund_pauses_for_approval(self):
        result, retrieved = self.run_conversation(
            "Please refund my unopened monitor from ORD-2024-0101. It was delivered 5 days ago.",
            "Delivered", "Customer confirmed delivery 5 days ago",
        )
        self.assert_checked(result, retrieved)
        self.assertTrue(result.get("__interrupt__"))
        actions = result["__interrupt__"][0].value["action_requests"]
        self.assertTrue(any(
            action["name"] == "request_refund" and action["args"]["order_id"] == "ORD-2024-0101"
            for action in actions
        ))
        self.assertFalse(any(message.type == "tool" and message.name == "request_refund" for message in result["messages"]))

    def test_missing_delivery_timing_does_not_request_refund(self):
        result, retrieved = self.run_conversation(
            "Please refund my unopened monitor from ORD-2024-0101. I don't know when it arrived.",
            "Delivered", "Delivery date unavailable",
        )
        self.assert_checked(result, retrieved)
        self.assert_no_refund(result)
        reply = str(result["messages"][-1].content).lower()
        self.assertNotRegex(reply, r"\b(qualifies|is eligible)\b")
        self.assertRegex(reply, r"confirm|need|provide|verify|support|when.*deliver")

    def test_non_delivered_order_does_not_request_refund(self):
        result, retrieved = self.run_conversation(
            "Please refund my monitor from ORD-2024-0101.", "Shipped", "Not yet delivered",
        )
        self.assert_checked(result, retrieved)
        self.assert_no_refund(result)

    def test_warranty_coverage_does_not_establish_refund_eligibility(self):
        result, retrieved = self.run_conversation(
            "My monitor from ORD-2024-0101 was delivered 90 days ago and just stopped turning on "
            "under normal use. No damage or modifications. Please refund it under warranty.",
            "Delivered", "Customer confirmed delivery 90 days ago",
        )
        self.assert_checked(result, retrieved)
        self.assert_no_refund(result)
        self.assertRegex(str(result["messages"][-1].content).lower(), r"manufacturer|warranty claim")


if __name__ == "__main__":
    unittest.main()
