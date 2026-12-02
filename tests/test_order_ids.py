"""Order lookups and ownership checks must agree on customer-entered IDs."""

import asyncio
import sqlite3
import unittest
from types import SimpleNamespace

from agents.middleware.customer_scope import customer_scope_guard
from config import DEFAULT_DB_PATH
from tools.database import get_order_item_price, get_order_items, get_order_status, normalize_order_id

ORDER = "ORD-2025-0013"
FORMS = (ORDER, "ORD20250013", "ord20250013", "ord-2025-0013", "  ord2025-0013  ", "ORD-20250013")


def request(order_id, customer_id="CUST-050"):
    return SimpleNamespace(
        tool_call={"id": "order-status", "name": "get_order_status", "args": {"order_id": order_id}},
        runtime=SimpleNamespace(context={"customer_id": customer_id}),
    )


def lookup(req):
    return get_order_status.invoke(req.tool_call["args"])


class OrderLookupTest(unittest.TestCase):
    def test_equivalent_ids_return_the_same_order_items_and_price(self):
        with sqlite3.connect(DEFAULT_DB_PATH) as conn:
            product = conn.execute("SELECT product_id FROM order_items WHERE order_id = ?", (ORDER,)).fetchone()[0]
        for tool, extra in (
            (get_order_status, {}),
            (get_order_items, {}),
            (get_order_item_price, {"product_id": product}),
        ):
            expected = tool.invoke({"order_id": ORDER, **extra})
            self.assertIn(ORDER, expected)
            self.assertNotIn("not found", expected)
            for value in FORMS:
                with self.subTest(tool=tool.name, value=value):
                    self.assertEqual(normalize_order_id(value), ORDER)
                    self.assertEqual(tool.invoke({"order_id": value, **extra}), expected)

    def test_unrecognized_values_only_trim_and_uppercase(self):
        for value, expected in (
            ("  other-id  ", "OTHER-ID"),
            (" ord2025001 ", "ORD2025001"),
            ("ord202500130", "ORD202500130"),
            ("ord 2025 0013", "ORD 2025 0013"),
            ("ord--2025-0013", "ORD--2025-0013"),
            ("", ""),
        ):
            with self.subTest(value=value):
                self.assertEqual(normalize_order_id(value), expected)
                self.assertEqual(get_order_status.invoke({"order_id": value}), f"Order {expected} not found.")


class OrderScopeTest(unittest.TestCase):
    def test_guard_passes_normalized_order_to_lookup(self):
        expected = get_order_status.invoke({"order_id": ORDER})
        for value in FORMS:
            with self.subTest(value=value):
                req = request(value)
                self.assertEqual(customer_scope_guard.wrap_tool_call(req, lookup), expected)
                self.assertEqual(req.tool_call["args"]["order_id"], ORDER)

    def test_guard_blocks_another_customers_order_and_unverified_requests(self):
        for value in FORMS:
            for customer_id in ("CUST-003", None):
                with self.subTest(value=value, customer_id=customer_id):

                    def forbidden(req):
                        self.fail("An unauthorized lookup reached the tool")

                    result = customer_scope_guard.wrap_tool_call(request(value, customer_id), forbidden)
                    self.assertEqual(result.status, "error")
                    self.assertIn("Access denied", result.content)

    def test_unknown_order_is_still_refused(self):
        result = customer_scope_guard.wrap_tool_call(request("ord20999999"), lookup)
        self.assertEqual(result.status, "error")
        self.assertIn("ORD-2099-9999", result.content)

    def test_async_guard_normalizes_and_preserves_ownership(self):
        async def run():
            async def handler(req):
                return lookup(req)

            for value in FORMS:
                result = await customer_scope_guard.awrap_tool_call(request(value), handler)
                self.assertEqual(result, get_order_status.invoke({"order_id": ORDER}))
                denied = await customer_scope_guard.awrap_tool_call(request(value, "CUST-003"), handler)
                self.assertEqual(denied.status, "error")
                self.assertIn("does not belong", denied.content)

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
