"""Reuse completed identical delegations within one agent invocation."""

from typing import Annotated

from langchain.agents.middleware import AgentMiddleware
from langchain.agents.middleware.types import AgentState, PrivateStateAttr
from langchain_core.messages import AIMessage, ToolMessage
from typing_extensions import NotRequired


class DedupeTaskState(AgentState):
    task_dedupe_prior_ids: NotRequired[Annotated[list[str], PrivateStateAttr]]


class DedupeTaskMiddleware(AgentMiddleware):
    """Use the current invocation's completed task messages as a result cache."""

    state_schema = DedupeTaskState

    def before_agent(self, state, runtime):
        return {
            "task_dedupe_prior_ids": [
                message.tool_call_id for message in state["messages"] if isinstance(message, ToolMessage)
            ]
        }

    async def abefore_agent(self, state, runtime):
        return self.before_agent(state, runtime)

    def _cached(self, request):
        call = request.tool_call
        if call["name"] != "task" or not {"subagent_type", "description"} <= call["args"].keys():
            return None
        state = request.state
        if "task_dedupe_prior_ids" not in state:
            return None
        prior_ids = set(state["task_dedupe_prior_ids"])
        matching_ids = set()
        for message in state["messages"]:
            if isinstance(message, AIMessage):
                matching_ids.update(
                    previous["id"]
                    for previous in message.tool_calls
                    if previous["name"] == "task" and previous["args"] == call["args"]
                )
            elif (
                isinstance(message, ToolMessage)
                and message.tool_call_id in matching_ids - prior_ids
                and message.status == "success"
            ):
                content = message.content
                note = "(Same question already answered:)"
                content = (
                    f"{note}\n{content}" if isinstance(content, str) else [{"type": "text", "text": note}, *content]
                )
                return ToolMessage(content=content, tool_call_id=call["id"], name="task")
        return None

    def wrap_tool_call(self, request, handler):
        return self._cached(request) or handler(request)

    async def awrap_tool_call(self, request, handler):
        return self._cached(request) or await handler(request)
