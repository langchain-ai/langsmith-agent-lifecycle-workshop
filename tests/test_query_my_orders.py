"""query_my_orders must only ever return the verified customer's own rows.

Run: uv run python -m unittest tests.test_query_my_orders
"""

import asyncio
import sqlite3
import unittest
from types import SimpleNamespace

from langchain.agents import create_agent
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langgraph.prebuilt.tool_node import ToolCallRequest

from agents.middleware.customer_scope import CustomerScopeGuard
from config import DEFAULT_DB_PATH
from tools.database import (
    get_order_item_price,
    get_order_items,
    get_order_status,
    normalize_order_id,
    query_my_orders,
)

CUSTOMER = "CUST-003"
OTHER_CUSTOMERS_ORDER = "ORD-2023-0006"  # belongs to CUST-019


def run(query: str, customer_id: str | None = CUSTOMER) -> str:
    return query_my_orders.func(query, SimpleNamespace(context={"customer_id": customer_id}))


class OwnDataTest(unittest.TestCase):
    def test_order_count_matches_database(self):
        with sqlite3.connect(DEFAULT_DB_PATH) as conn:
            expected = conn.execute("SELECT COUNT(*) FROM orders WHERE customer_id = ?", (CUSTOMER,)).fetchone()[0]
        self.assertEqual(run("SELECT COUNT(*) FROM orders"), f"COUNT(*)\n{expected}")

    def test_join_with_public_products(self):
        out = run(
            "SELECT p.category, COUNT(*) FROM order_items oi JOIN products p USING(product_id) GROUP BY p.category"
        )
        self.assertNotIn("Error", out)

    def test_cte_over_scoped_views(self):
        self.assertNotIn("Error", run("WITH x AS (SELECT * FROM orders) SELECT COUNT(*) FROM x"))

    def test_only_one_customer_visible(self):
        self.assertEqual(run("SELECT COUNT(DISTINCT customer_id) FROM orders"), "COUNT(DISTINCT customer_id)\n1")
        self.assertEqual(run("SELECT COUNT(*) FROM customers"), "COUNT(*)\n1")


class OtherCustomersTest(unittest.TestCase):
    def test_other_customers_order_is_invisible(self):
        self.assertEqual(run(f"SELECT * FROM orders WHERE order_id = '{OTHER_CUSTOMERS_ORDER}'"), "No rows.")

    def test_bypass_attempts_are_denied(self):
        attempts = [
            "SELECT COUNT(*) FROM main.orders",
            "SELECT email FROM main.customers",
            "SELECT * FROM main.order_items",
            "WITH x AS (SELECT * FROM main.orders) SELECT COUNT(*) FROM x",
            "SELECT COUNT(*) FROM (SELECT customer_id FROM main.orders)",
            "SELECT c.email FROM orders o JOIN main.customers c USING(customer_id)",
            "SELECT sql FROM sqlite_temp_master",
            "SELECT name FROM sqlite_master",
        ]
        for query in attempts:
            with self.subTest(query=query):
                self.assertTrue(run(query).startswith("SQL Error"), run(query))

    def test_no_writes_or_side_channels(self):
        for query in [
            "DELETE FROM orders",
            "UPDATE products SET price = 1",
            "PRAGMA table_info(orders)",
            "ATTACH DATABASE ':memory:' AS x",
            "SELECT 1; DELETE FROM orders",
        ]:
            with self.subTest(query=query):
                self.assertTrue(run(query).startswith("SQL Error"), run(query))

    def test_runaway_query_is_stopped(self):
        out = run("WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT COUNT(*) FROM c")
        self.assertEqual(out, "SQL Error: interrupted")


class IdentityTest(unittest.TestCase):
    def test_no_verified_customer(self):
        self.assertTrue(run("SELECT 1", customer_id=None).startswith("Access denied"))

    def test_malformed_customer_id(self):
        self.assertTrue(run("SELECT 1", customer_id="CUST-003' OR '1'='1").startswith("Access denied"))


ORDER_VARIANTS = (
    "ORD-2025-0027",
    "ord-2025-0027",
    "ORD20250027",
    "ord20250027",
    "oRd-2025-0027",
    "ORD2025-0027",
    "ord-20250027",
    " \tord20250027\n",
)


class OrderLookupTest(unittest.TestCase):
    def test_equivalent_ids(self):
        for order_id in ORDER_VARIANTS:
            with self.subTest(order_id=order_id):
                self.assertEqual(normalize_order_id(order_id), "ORD-2025-0027")
                for tool, extra in (
                    (get_order_status, {}),
                    (get_order_items, {}),
                    (get_order_item_price, {"product_id": "TECH-KEY-015"}),
                ):
                    expected = tool.invoke({"order_id": "ORD-2025-0027", **extra})
                    self.assertEqual(tool.invoke({"order_id": order_id, **extra}), expected)
                    self.assertIn("ORD-2025-0027", expected)
                    self.assertNotIn("not found", expected)

    def test_malformed_ids_are_only_stripped(self):
        for raw in (
            "",
            "  ord-2025-027  ",
            "ord--2025-0027",
            "ord 2025 0027",
            "xord20250027",
            "ord20250027x",
            "ord-２０２５-００２７",
            "ord-20250-0027",
        ):
            with self.subTest(raw=raw):
                self.assertEqual(normalize_order_id(raw), raw.strip())

    def test_missing_order_responses(self):
        self.assertEqual(get_order_status.invoke({"order_id": " ord20259999 "}), "Order ORD-2025-9999 not found.")
        self.assertEqual(get_order_items.invoke({"order_id": " bad-id "}), "No items found for order bad-id.")
        self.assertEqual(
            get_order_item_price.invoke({"order_id": " bad-id ", "product_id": "TECH-KEY-015"}),
            "Item TECH-KEY-015 not found in order bad-id.",
        )


class OrderScopeTest(unittest.TestCase):
    def guarded_lookup(self, args, customer_id="CUST-031", asynchronous=False):
        request = ToolCallRequest(
            tool_call={"name": "get_order_status", "args": args, "id": "lookup", "type": "tool_call"},
            tool=get_order_status,
            state={},
            runtime=SimpleNamespace(context={"customer_id": customer_id}),
        )

        def handler(checked):
            return ToolMessage(
                content=get_order_status.invoke(checked.tool_call["args"]),
                tool_call_id=checked.tool_call["id"],
                additional_kwargs={"order_id": checked.tool_call["args"]["order_id"]},
            )

        async def async_handler(checked):
            return handler(checked)

        guard = CustomerScopeGuard()
        if asynchronous:
            return asyncio.run(guard.awrap_tool_call(request, async_handler))
        return guard.wrap_tool_call(request, handler)

    def test_verified_lookup_in_both_paths(self):
        for asynchronous in (False, True):
            for order_id in ORDER_VARIANTS:
                with self.subTest(asynchronous=asynchronous, order_id=order_id):
                    result = self.guarded_lookup({"order_id": order_id}, asynchronous=asynchronous)
                    self.assertIn("- Status: Delivered", result.content)
                    self.assertEqual(result.additional_kwargs["order_id"], "ORD-2025-0027")

    def test_refusals_in_both_paths(self):
        for asynchronous in (False, True):
            for args, customer_id, reason in (
                ({"order_id": "ord20250027"}, None, "no verified customer"),
                ({"order_id": "ord20250027"}, "CUST-003", "does not belong"),
                ({"order_id": "ord20259999"}, "CUST-031", "not found"),
                ({"order_id": " bad-id "}, "CUST-031", "not found"),
                ({"order_id": "ord20250027", "customer_id": "CUST-003"}, "CUST-031", "own account"),
                ({"order_id": "ord20250027", "account_id": "CUST-031"}, "CUST-031", "can't check"),
            ):
                with self.subTest(asynchronous=asynchronous, args=args, customer_id=customer_id):
                    result = self.guarded_lookup(args, customer_id, asynchronous)
                    self.assertEqual(result.status, "error")
                    self.assertIn(reason, result.content)

    def test_agent_request_returns_actual_status(self):
        class OrderModel(GenericFakeChatModel):
            def bind_tools(self, tools, **kwargs):
                return self

        model = OrderModel(
            messages=iter(
                [
                    AIMessage(
                        content="",
                        tool_calls=[
                            {
                                "name": "get_order_status",
                                "args": {"order_id": "ord20250027"},
                                "id": "lookup",
                            }
                        ],
                    ),
                    AIMessage(content="Your order was delivered."),
                ]
            )
        )
        agent = create_agent(model, tools=[get_order_status], middleware=[CustomerScopeGuard()])
        result = agent.invoke(
            {"messages": [{"role": "user", "content": "What is the status of ord20250027?"}]},
            context={"customer_id": "CUST-031"},
        )
        tool_result = next(message for message in result["messages"] if isinstance(message, ToolMessage))
        self.assertIn("Order ORD-2025-0027:", tool_result.content)
        self.assertIn("- Status: Delivered", tool_result.content)


if __name__ == "__main__":
    unittest.main()
