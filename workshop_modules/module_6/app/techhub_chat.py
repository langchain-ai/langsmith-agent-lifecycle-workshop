"""TechHub support chat: a small web app on top of the deployed agent (Module 6, step 4).

It plays TechHub's own website. The website signs the customer in, so it, not the chat,
decides which customer the agent serves: it passes `customer_id` as run context, the
same way the notebooks do. When the agent asks to issue a refund, the run pauses and the
app shows Approve and Reject buttons, standing in for a support lead's console.

    uv run --with streamlit streamlit run workshop_modules/module_6/app/techhub_chat.py

Reads MDA_DEPLOYMENT_URL and LANGSMITH_API_KEY from the repo root .env. For a local
`mda dev` server, set MDA_DEPLOYMENT_URL=http://localhost:2024.
"""

import os
from pathlib import Path

import streamlit as st
from dotenv import load_dotenv
from langgraph_sdk import get_sync_client

load_dotenv(Path(__file__).resolve().parents[3] / ".env")

ASSISTANT = "techhub-support"
CUSTOMERS = {
    "CUST-003 (signed in)": "CUST-003",
    "CUST-019 (signed in)": "CUST-019",
    "Guest (not signed in)": None,
}
PROGRESS = {  # what the agent's two main nodes are doing, for the status line (middleware hooks are skipped)
    "model": "Thinking",
    "tools": "Running tools: asking a specialist, or working in the sandbox",
}


def text_of(message: dict) -> str:
    """An AI message's text, whether its content is a string or a list of content blocks."""
    content = message.get("content", "")
    if isinstance(content, str):
        return content
    return "".join(block.get("text", "") for block in content if isinstance(block, dict))


def pending_refund(client, thread_id: str) -> dict | None:
    """The action the thread waits on, if a run paused for approval."""
    state = client.threads.get_state(thread_id)
    interrupts = state.get("interrupts") or [i for task in state["tasks"] for i in task.get("interrupts", [])]
    return interrupts[0]["value"]["action_requests"][0] if interrupts else None


def run_turn(client, thread_id: str, context: dict, *, message: str | None = None, decision: dict | None = None):
    """Stream one run (a new message, or a resume decision) and show progress; return the final answer."""
    kwargs = {"command": {"resume": {"decisions": [decision]}}} if decision else {
        "input": {"messages": [{"role": "user", "content": message}]}}
    with st.status("Working…", expanded=False) as status:
        for chunk in client.runs.stream(thread_id, ASSISTANT, context=context, stream_mode="updates", **kwargs):
            if chunk.event == "updates" and isinstance(chunk.data, dict):
                for node in chunk.data:
                    if node in PROGRESS:
                        status.update(label=PROGRESS[node])
        status.update(label="Done", state="complete")
    messages = client.threads.get_state(thread_id)["values"]["messages"]
    return text_of(messages[-1]) if messages and messages[-1]["type"] == "ai" else ""


st.set_page_config(page_title="TechHub Support", page_icon="🛒")
st.title("TechHub Support")

url = os.environ.get("MDA_DEPLOYMENT_URL")
if not url:
    st.error("Set MDA_DEPLOYMENT_URL in the repo root .env (your Agent Server URL, or http://localhost:2024).")
    st.stop()
client = get_sync_client(url=url, api_key=os.environ.get("LANGSMITH_API_KEY"))

with st.sidebar:
    who = st.radio("Signed in as", list(CUSTOMERS), help="Set by the website's sign-in, never by the chat.")
    customer_id = CUSTOMERS[who]
    if st.button("New conversation") or st.session_state.get("who") != who:
        st.session_state.update(who=who, thread_id=client.threads.create()["thread_id"], history=[])
    st.caption(f"Agent Server: {url}")
    st.caption(f"Thread: {st.session_state.thread_id}")

context = {"customer_id": customer_id} if customer_id else {}
thread_id = st.session_state.thread_id

for role, text in st.session_state.history:
    st.chat_message(role).markdown(text)

action = pending_refund(client, thread_id)
if action:
    with st.chat_message("assistant"):
        st.warning(f"Waiting for a support lead to approve **{action['name']}** with `{action['args']}`")
        approve, reject = st.columns(2)
        decision = None
        if approve.button("Approve", type="primary"):
            decision = {"type": "approve"}
        if reject.button("Reject"):
            decision = {"type": "reject", "message": "Not approved: offer a warranty repair instead."}
    if decision:
        answer = run_turn(client, thread_id, context, decision=decision)
        st.session_state.history.append(("assistant", answer))
        st.rerun()

if prompt := st.chat_input("Ask about an order, a product, or a return", disabled=bool(action)):
    st.session_state.history.append(("user", prompt))
    st.chat_message("user").markdown(prompt)
    answer = run_turn(client, thread_id, context, message=prompt)
    if answer:
        st.session_state.history.append(("assistant", answer))
    st.rerun()
