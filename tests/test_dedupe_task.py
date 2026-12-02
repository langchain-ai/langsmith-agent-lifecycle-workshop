"""Completed task results are reused only within the current invocation."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from agents.deep_support_agent import create_deep_support_agent
from agents.middleware.dedupe_task import DedupeTaskMiddleware


class DedupeTaskTest(unittest.TestCase):
    def setUp(self):
        self.middleware = DedupeTaskMiddleware()
        self.state = {"messages": [HumanMessage(content="Does this accessory work with my laptop?")]}
        self.state.update(self.middleware.before_agent(self.state, None))
        self.handler = Mock(
            side_effect=lambda request: ToolMessage(
                content="Connect both products using a USB-C to HDMI adapter (compatibility_guide).",
                tool_call_id=request.tool_call["id"],
                name=request.tool_call["name"],
            )
        )

    def request(
        self, call_id, description="Check compatibility", subagent_type="product-policy-specialist", name="task"
    ):
        call = {"name": name, "args": {"description": description, "subagent_type": subagent_type}, "id": call_id}
        self.state["messages"].append(AIMessage(content="", tool_calls=[call]))
        return SimpleNamespace(tool_call=call, state=self.state)

    def execute(self, *args, **kwargs):
        result = self.middleware.wrap_tool_call(self.request(*args, **kwargs), self.handler)
        self.state["messages"].append(result)
        return result

    def test_identical_repeat_reuses_answer_with_current_call_id(self):
        first = self.execute("first")
        second = self.execute("second")
        self.assertEqual(self.handler.call_count, 1)
        self.assertEqual(second.content, f"(Same question already answered:)\n{first.content}")
        self.assertEqual(second.tool_call_id, "second")

    def test_distinct_arguments_execute_separately(self):
        self.execute("first")
        self.execute("description", description="Check compatibility with a different laptop")
        self.execute("specialist", subagent_type="order-specialist")
        self.execute("whitespace", description="Check compatibility ")
        self.assertEqual(self.handler.call_count, 4)

    def test_non_task_calls_are_not_cached(self):
        self.execute("first", name="search")
        self.execute("second", name="search")
        self.assertEqual(self.handler.call_count, 2)

    def test_new_invocation_does_not_reuse_thread_history(self):
        self.execute("first")
        self.state.update(self.middleware.before_agent(self.state, None))
        result = self.execute("next-run")
        self.assertEqual(self.handler.call_count, 2)
        self.assertFalse(result.content.startswith("(Same question"))

    def test_separate_threads_do_not_share_results(self):
        self.execute("first")
        self.state = {"messages": [HumanMessage(content="Another thread")]}
        self.state.update(self.middleware.before_agent(self.state, None))
        self.execute("other-thread")
        self.assertEqual(self.handler.call_count, 2)

    def test_failed_result_is_not_reused(self):
        self.request("failed")
        self.state["messages"].append(ToolMessage(content="Failed", tool_call_id="failed", status="error"))
        self.execute("retry")
        self.assertEqual(self.handler.call_count, 1)

    def test_content_blocks_are_preserved(self):
        blocks = [{"type": "text", "text": "Both products connect via HDMI."}]
        self.handler.side_effect = lambda request: ToolMessage(content=blocks, tool_call_id=request.tool_call["id"])
        self.execute("first")
        self.assertEqual(self.execute("second").content[1:], blocks)


class AsyncDedupeTaskTest(unittest.IsolatedAsyncioTestCase):
    async def test_repeat_reuses_result(self):
        fixture = DedupeTaskTest()
        fixture.setUp()
        fixture.state.update(await fixture.middleware.abefore_agent(fixture.state, None))
        handler = AsyncMock(side_effect=fixture.handler)
        first = await fixture.middleware.awrap_tool_call(fixture.request("first"), handler)
        fixture.state["messages"].append(first)
        second = await fixture.middleware.awrap_tool_call(fixture.request("second"), handler)
        self.assertEqual(handler.await_count, 1)
        self.assertEqual(second.content, f"(Same question already answered:)\n{first.content}")
        self.assertEqual(second.tool_call_id, "second")


class ScriptedToolModel(FakeMessagesListChatModel):
    calls: int = 0

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, *args, **kwargs):
        self.calls += 1
        return super()._generate(*args, **kwargs)


class DeepSupportDedupeTest(unittest.TestCase):
    def test_main_agent_reuses_specialist_result(self):
        question = 'Is the LG 24" 1080p Monitor compatible with the MacBook Air M2?'
        answer = (
            'Yes. Connect the LG 24" 1080p Monitor to the MacBook Air M2 using a '
            "USB-C to HDMI adapter and HDMI cable, per compatibility_guide."
        )
        calls = [
            AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "task",
                        "args": {"description": question, "subagent_type": "product-policy-specialist"},
                        "id": call_id,
                    }
                ],
            )
            for call_id in ("first", "second")
        ]
        main = ScriptedToolModel(responses=[*calls, AIMessage(content=answer)])
        specialist = ScriptedToolModel(responses=[AIMessage(content=answer)])
        with patch("agents.deep_support_agent.init_chat_model", side_effect=[main, specialist]):
            agent = create_deep_support_agent(guardrails=False, redact_pii=False)
        config = {"configurable": {"thread_id": "compatibility"}}
        for run in range(2):
            main.responses = [
                AIMessage(
                    content=message.content,
                    tool_calls=[{**call, "id": f"{call['id']}-{run}"} for call in message.tool_calls],
                )
                for message in [*calls, AIMessage(content=answer)]
            ]
            specialist.responses = [message.model_copy(update={"id": None}) for message in specialist.responses]
            result = agent.invoke({"messages": [HumanMessage(content=question)]}, config=config)
            tasks = [
                message for message in result["messages"] if isinstance(message, ToolMessage) and message.name == "task"
            ]
            self.assertEqual(tasks[-2].content, answer)
            self.assertEqual(tasks[-1].content, f"(Same question already answered:)\n{answer}")
            self.assertEqual(result["messages"][-1].content, answer)
        self.assertEqual(specialist.calls, 2)


if __name__ == "__main__":
    unittest.main()
