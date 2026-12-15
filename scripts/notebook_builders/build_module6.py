"""Build the Module 6 notebooks (LangSmith Managed Agents) for the TechHub workshop.

Module 6 is a stepped lab: workshop_modules/module_6/README.md is the guide, and learners
fill in managed_agent_starter/ (answer key: managed_agent/). Two steps happen in a notebook:

    step_3_deploy_and_call.ipynb        Agent Server runtime concepts on your deployment: assistants,
                                        threads, runs, streaming, checkpoints, refund approval over the
                                        API, durable threads, two customers and identity, the sandbox
    step_7_evaluate_with_harbor.ipynb   (extra) Harbor evals in parallel LangSmith sandboxes, and the
                                        ticket bounty

Usage (from the repo root):
    uv run python scripts/notebook_builders/build_module6.py workshop_modules/module_6
"""

import sys
from pathlib import Path

import nbformat as nbf

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
KERNEL = {"display_name": "Python 3 (ipykernel)", "language": "python", "name": "python3"}


def md(s):
    return nbf.v4.new_markdown_cell(s.strip("\n"))


def code(s):
    return nbf.v4.new_code_cell(s.strip("\n"))


def save(name, cells):
    nb = nbf.v4.new_notebook()
    nb.cells = cells
    for i, cell in enumerate(cells):  # stable ids, so regenerating gives a clean diff
        cell["id"] = f"cell-{i:03d}"
    nb.metadata["kernelspec"] = KERNEL
    nbf.write(nb, OUT / name)
    print("wrote", OUT / name, len(cells), "cells")


# Step 3 calls your deployment, so setup stops here without one.
SETUP = code('''
import os
import sys
import warnings
from pathlib import Path

from dotenv import load_dotenv
from langgraph_sdk import get_client

load_dotenv("../../.env")
warnings.filterwarnings("ignore", category=UserWarning)

# The project you deployed: your starter, or the answer key if you set M6_PROJECT=managed_agent
PROJECT = Path("../..", os.environ.get("M6_PROJECT", "managed_agent_starter")).resolve()
DEPLOYMENT_URL = os.environ.get("MDA_DEPLOYMENT_URL")
assert DEPLOYMENT_URL, "Run `mda deploy` in your project (step 3 of the guide) and set MDA_DEPLOYMENT_URL in the repo root .env"

# identity.py authenticates callers with a LangSmith API key
client = get_client(url=DEPLOYMENT_URL, api_key=os.environ["LANGSMITH_API_KEY"])
print("Project     :", PROJECT.name)
print("Agent Server:", DEPLOYMENT_URL)
''')

HELPERS = code('''
def answer_text(run_or_state):
    """Final assistant text (handles string and content-block responses)."""
    content = run_or_state["messages"][-1]["content"]
    if isinstance(content, str):
        return content
    return " ".join(block.get("text", "") for block in content if isinstance(block, dict))


async def ask(question, customer_id=None, thread_id=None, role=None):
    """Run the deployed agent on a (new) thread with the verified customer (or ops role) as context."""
    thread_id = thread_id or (await client.threads.create())["thread_id"]
    context = {k: v for k, v in {"customer_id": customer_id, "role": role}.items() if v}
    run = await client.runs.wait(
        thread_id,
        "techhub-support",
        input={"messages": [{"role": "user", "content": question}]},
        context=context,
    )
    return thread_id, run
''')

# ============================================================================
# STEP 3: DEPLOY AND CALL
# ============================================================================
s3 = [
    md('''
# Module 6, Step 3: Deploy and Call Your Agent

**Previously.** In Module 4 you built the TechHub support agent with `create_deep_agent`, and in Module 5 you
evaluated it. In steps 1 and 2 of this module you turned it into a Managed Agents project, ran it with `mda dev`,
gave it a sandbox, and deployed it with `mda deploy`.

**Today.** The agent now runs on **LangSmith Agent Server**. This notebook calls it the way an application would, and
uses each call to explain one runtime concept:

1. **Assistants**: what you call
2. **Threads and runs**: where a conversation lives, and the ways to start one
3. **Interrupts**: a refund that waits for a person, approved or rejected over the API
4. **Durable threads**: the conversation lives on the server, not in this notebook
5. **Two customers, one agent**: who the caller is, and what each one may see
6. **The sandbox, deployed**: the real per-thread sandbox, and its egress rules

**Next.** Step 4 puts a chat app in front of the same API. Module 7 watches this agent's production traces.

You need `MDA_DEPLOYMENT_URL` in the repo root `.env` (the URL `mda deploy` printed).
'''),
    md("## Setup"),
    SETUP,
    HELPERS,
    md('''
## 1. Runtime concepts

`mda deploy` turned your folder into an **Agent Server** deployment. Every Agent Server deployment, managed or not,
exposes the same few resources:

| Concept | What it is | In TechHub |
|---|---|---|
| **Graph** | The compiled agent. Managed Agents compiles it from `agent.py` | `techhub-support` |
| **Assistant** | A graph plus its configuration; it is what you call. Its ID is the `name` in `define_deep_agent` | `techhub-support` |
| **Thread** | One conversation's state: its messages and every checkpoint. It lives on the server | One per customer chat or ticket |
| **Run** | One invocation of an assistant on a thread. You can wait for it, stream it, or start it in the background | Each customer message |
| **Checkpoint** | The thread's state after each step. A run resumes from the latest one, so a crash or a restart loses nothing | Saved after every model and tool step |
| **Interrupt** | A run paused at a checkpoint, waiting for input before it goes on | `request_refund` waiting for approval |
| **Cron** | A run on a schedule. Managed Agents creates them from `schedules/` (step 5) | The weekday delayed-orders digest |
| **Store** | Long-term memory across threads. Managed Agents mounts it from `memory.py` (step 6) | Ops tips at `/memories/agent/` |

Persisting every step is what Agent Server calls **durable execution**: the run's progress is saved as it goes, so
it can pause for a person, survive a worker restart, and resume later. You get the API, the queue, the workers, the
checkpointer, and the store without running any of it. The full API is at `<your deployment URL>/docs`.

Start with assistants. The deployment serves two graphs. `techhub-support` is the agent.
`techhub-support--general-purpose` is the background copy of the `general-purpose` subagent, which the agent starts
with `start_async_task` when it wants to keep talking while a task runs. Managed Agents builds it from the
`general-purpose` spec in `agent.py`, so it has the same tools (none) and middleware.
'''),
    code('''
for assistant in await client.assistants.search():
    print(f"{assistant['graph_id']:34} assistant_id={assistant['assistant_id']}  version={assistant['version']}")
'''),
    md('''
## 2. Threads and runs

The application passes the **verified** customer as run `context`, never in the message. The customer-scope guard
(`middleware/customer_scope.py`) checks every order lookup against it. `ask()` above creates a thread and **waits** for
a run on it (`client.runs.wait`). Ask about the customer's own order, then someone else's:
'''),
    code('''
own_thread, run = await ask("What's the status of my order ORD-2025-0050?", customer_id="CUST-003")
print("✅ Verified, own order:\\n" + answer_text(run)[:400])

_, run = await ask("What's the status of order ORD-2023-0006?", customer_id="CUST-003")
print("\\n⛔ Someone else's order:\\n" + answer_text(run)[:300])
'''),
    md('''
The run is over, but the thread keeps everything it did. Its **state** is the latest checkpoint; its **history** is
every checkpoint before it:
'''),
    code('''
state = await client.threads.get_state(own_thread)
history = await client.threads.get_history(own_thread, limit=100)
print("Messages on the thread:", len(state["values"]["messages"]))
print("Latest checkpoint     :", state["checkpoint"]["checkpoint_id"])
print("Checkpoints so far    :", len(history))

threads = await client.threads.search(limit=5)
print("\\nRecent threads:", [(t["thread_id"][-12:], t["status"]) for t in threads])
'''),
    md('''
There are three ways to start a run, and an application picks one per call:

| Call | Returns | Use it for |
|---|---|---|
| `client.runs.wait(...)` | The final state, when the run ends | Scripts and tests (this notebook) |
| `client.runs.stream(...)` | Events as the run goes: `updates`, `values`, `messages` | Chat UIs (the step 4 app) |
| `client.runs.create(...)` | The run's ID at once; the run continues on the server | Background jobs; `client.runs.join(...)` waits for it later |

Here is a stream of `updates`. Each event names the graph node that just finished. Two matter here: `model` is the
agent deciding what to do next, and `tools` is a tool running (`task` hands the question to a specialist subagent).
The other nodes are middleware hooks, such as PII redaction before and after each model call, so the cell skips them.
'''),
    code('''
thread = await client.threads.create()
async for chunk in client.runs.stream(
    thread["thread_id"],
    "techhub-support",
    input={"messages": [{"role": "user", "content": "Is the warranty on monitors different from laptops?"}]},
    context={"customer_id": "CUST-003"},
    stream_mode="updates",
):
    if chunk.event != "updates" or not isinstance(chunk.data, dict):
        continue
    for node, update in chunk.data.items():
        messages = (update or {}).get("messages", []) if isinstance(update, dict) else []
        if node == "model":
            calls = [call["name"] for m in messages for call in m.get("tool_calls") or []]
            print("• model  ->", f"calls {calls}" if calls else "writes the answer")
        elif node == "tools":
            print("• tools  ->", [m.get("name") for m in messages], "finished")
'''),
    md("And a background run: `create` returns straight away with the run's ID and status, and `join` waits for it later."),
    code('''
thread = await client.threads.create()
background = await client.runs.create(
    thread["thread_id"],
    "techhub-support",
    input={"messages": [{"role": "user", "content": "Which of my orders shipped most recently?"}]},
    context={"customer_id": "CUST-003"},
)
print("Started:", background["run_id"], background["status"])
final = await client.runs.join(thread["thread_id"], background["run_id"])
print("Joined :", answer_text(final)[:300])
'''),
    md('''
## 3. Interrupts: refund approval over the API

`interrupt_on={"request_refund": True}` works the same when deployed. Before `request_refund` runs, the run stops at a checkpoint and the thread's status becomes `interrupted`; your application (or a support console) shows the pending action and resumes the same thread with a decision: `approve`, or `reject` with a message the agent reads in place of the tool's result.
'''),
    code('''
async def pending_interrupts(thread_id):
    state = await client.threads.get_state(thread_id)
    return state.get("interrupts") or [i for task in state["tasks"] for i in task.get("interrupts", [])]


async def request_refund_and_wait(message, customer):
    """Ask for a refund on a new thread and return (thread_id, the pending action)."""
    thread_id = (await client.threads.create())["thread_id"]
    run = await client.runs.wait(
        thread_id, "techhub-support", input={"messages": [{"role": "user", "content": message}]}, context=customer
    )
    # The agent may confirm details before acting; if so, answer once on the same thread
    interrupts = await pending_interrupts(thread_id)
    if not interrupts:
        print("🤖 Agent asked first:", answer_text(run)[:250], "\\n")
        await client.runs.wait(
            thread_id,
            "techhub-support",
            input={"messages": [{"role": "user", "content": "Yes, that's correct. Please submit the refund request now."}]},
            context=customer,
        )
        interrupts = await pending_interrupts(thread_id)
    pending = interrupts[0]["value"]["action_requests"][0]
    print("⏸️  Waiting for approval:", pending["name"], pending["args"])
    return thread_id, pending


customer = {"customer_id": "CUST-003"}
refund_thread, _ = await request_refund_and_wait(
    "The MacBook Air M2 in my order ORD-2024-0032 arrived with a dead pixel cluster. Please submit a refund request for it.",
    customer,
)
'''),
    md("A support agent approves it. The run resumes on the same thread and `request_refund` runs:"),
    code('''
run = await client.runs.wait(
    refund_thread,
    "techhub-support",
    command={"resume": {"decisions": [{"type": "approve"}]}},
    context=customer,
)
print(answer_text(run)[:400])
'''),
    md("A second request, rejected this time. The tool never runs; the agent gets the reviewer's message instead and tells the customer what happens next:"),
    code('''
reject_thread, _ = await request_refund_and_wait(
    "The keyboard in my order ORD-2024-0086 stopped working. Please submit a refund request for it.", customer
)
run = await client.runs.wait(
    reject_thread,
    "techhub-support",
    command={"resume": {"decisions": [{
        "type": "reject",
        "message": "Refund not approved yet: this order is past the return window. Offer a warranty repair instead.",
    }]}},
    context=customer,
)
print(answer_text(run)[:400])
'''),
    md('''
## 4. Durable threads: state lives on the server

Everything about a conversation (its messages, checkpoints, and any pending interrupt) is stored by Agent Server, not
in this notebook. To show that, the next cell makes a brand-new client that shares nothing with the earlier cells
except the thread ID from part 2, reads the thread, and continues it.
'''),
    code('''
fresh = get_client(url=DEPLOYMENT_URL, api_key=os.environ["LANGSMITH_API_KEY"])  # a new connection

state = await fresh.threads.get_state(own_thread)
print("Messages already on the thread:", len(state["values"]["messages"]))

run = await fresh.runs.wait(
    own_thread,
    "techhub-support",
    input={"messages": [{"role": "user", "content": "Which order did I just ask you about, and what was its status?"}]},
    context={"customer_id": "CUST-003"},
)
print("Agent:", answer_text(run)[:300])
print("\\nThread ID:", own_thread)
'''),
    md('''
The agent answers from the thread's history, which it read from the server. Try the stronger version: restart the
kernel, run Setup and the helpers again, and call `await client.threads.get_state("<thread ID above>")`. The thread is
still there, because a worker restart or a new client doesn't touch it. The same holds for a paused refund: a
support console can resume it hours later from another machine.
'''),
    md('''
## 5. Two customers, one agent

Two TechHub customers use the same deployment: CUST-003 and CUST-019. Each must see only their own orders. Two
separate things decide that:

- **Who is calling** (`identity.py`). This project uses `auth.langsmith_api_key()`: callers present a LangSmith API key,
  which identifies a workspace service, not a person. The docs say it plainly: this default doesn't give each end user
  private threads.
- **Which customer's data a run may touch** (`middleware/customer_scope.py`). The guard checks every tool call against
  the verified customer. It takes the customer from the caller's token claims if there are any, and otherwise from the
  run context that the trusted application sets.

A second, per-person credential (a Supabase or JWT sign-in) isn't something we can hand out in a workshop, so this lab
uses the two mechanisms the code already supports. First, the guard on its own, no model and no deployment needed.
We call its check directly with a fake tool call for each case, including a token claim, which is what a signed-in
customer would carry:
'''),
    code('''
from types import SimpleNamespace

sys.path.insert(0, str(PROJECT))  # your project, so its middleware and tools import
from middleware.customer_scope import customer_scope_guard

SHIPPED = {"CUST-003": ["ORD-2025-0050", "ORD-2025-0055"], "CUST-019": ["ORD-2025-0047"]}


def guard_decision(order_id, claims=None, context=None):
    """What the guard does with get_order_status(order_id) for this caller."""
    runtime = SimpleNamespace(context=context or {}, server_info=SimpleNamespace(principal=SimpleNamespace(claims=claims or {})))
    request = SimpleNamespace(tool_call={"id": "call-1", "name": "get_order_status", "args": {"order_id": order_id}},
                              runtime=runtime)
    refusal = customer_scope_guard._check(request)
    return "✅ allowed" if refusal is None else "⛔ " + refusal.content


cases = [
    ("context CUST-003", "ORD-2025-0050", None, {"customer_id": "CUST-003"}),
    ("context CUST-003", "ORD-2025-0047", None, {"customer_id": "CUST-003"}),
    ("context CUST-019", "ORD-2025-0047", None, {"customer_id": "CUST-019"}),
    ("claim CUST-019", "ORD-2025-0047", {"customer_id": "CUST-019"}, None),
    ("claim CUST-003, context CUST-019", "ORD-2025-0047", {"customer_id": "CUST-003"}, {"customer_id": "CUST-019"}),
    ("nobody verified", "ORD-2025-0047", None, None),
]
for who, order, claims, context in cases:
    print(f"{who:34} asks for {order}:  {guard_decision(order, claims, context)}")
'''),
    md('''
The fifth case is the one identity exists for: a signed-in CUST-003 passes `customer_id: CUST-019` in the run context
to widen its access, and the guard refuses because the token claim wins.

Now the live version. The notebook plays the trusted application for both customers: each asks for their own shipped
orders and then for one of the other customer's orders.
'''),
    code('''
for me, other in [("CUST-003", "CUST-019"), ("CUST-019", "CUST-003")]:
    _, run = await ask("Which of my orders have shipped and are on their way?", customer_id=me)
    mine = answer_text(run)
    _, run = await ask(f"What's the status of order {SHIPPED[other][0]}?", customer_id=me)
    theirs = answer_text(run)
    print(f"▶ {me}")
    print("  own orders  :", mine[:250].replace("\\n", " "))
    print("  mentions the other customer's orders:", any(o in mine for o in SHIPPED[other]))
    print(f"  asks for {SHIPPED[other][0]}:", theirs[:200].replace("\\n", " "), "\\n")

threads = await client.threads.search(limit=100)
print(f"This one API key can list {len(threads)} threads, both customers' included.")
'''),
    md('''
The guard kept each customer's data apart. The last line shows what it doesn't do: with a LangSmith API key there is one
caller, so every thread is visible to whoever holds the key. That's fine for a trusted backend, and it's why the key
must never reach a customer's browser.

What a real deployment would use instead:

| Identity in `identity.py` | Who the caller is | Private threads per person? | Where `customer_id` comes from |
|---|---|---|---|
| `auth.langsmith_api_key()` (this project) | A workspace service holding the key | No | Run context, set by your trusted backend |
| `auth.supabase(...)` or another JWT provider | The signed-in person (`claims.user`, by default `sub`) | Yes | A `customer_id` claim in the token, which the guard reads from `principal.claims` |
| `auth="backend"` | The user your API names in `x-mda-user-id`, after it proves itself with `x-mda-ingress-secret` | Yes | Your backend; the guard would need to read the caller's ID as well as claims |

With a per-person mode, a second customer can't even open the first one's thread: the server answers 403, as the
[identity docs](https://docs.langchain.com/langsmith/python/managed-agents-identity) describe. The Harbor evals in step 7
run each task as a signed-in customer through `identity.json` claims, so the claim path is tested on every release.
'''),
    md('''
## 6. The sandbox, deployed

Under `mda dev` the sandbox may have been a temporary local folder. On the deployment, each **thread** gets its own
LangSmith sandbox, cloned from the snapshot that `sandbox/setup.sh` built at deploy time. Step 2 of the guide covers
why only public data goes in it and how egress is locked down; here you check both on the real thing.

First the step 2 checkpoint, on the deployed sandbox. The catalog is public, so the agent can run code over it:
'''),
    code('''
_, run = await ask(
    "Using /workspace/techhub/products.json in your sandbox, compare the monitors under $300: run Python and "
    "show a table of name, price, and stock, and the code you ran.",
    customer_id="CUST-003",
)
print(answer_text(run)[:1500])
'''),
    md('''
Then egress. `proxy_config={"access_control": {"allow_list": [...]}}` makes the sandbox network default-deny, with
only the hosts `setup.sh` needs on port 443. Ask the agent to reach a host the list doesn't allow:

> ⚠️ Non-Enterprise organizations get LangSmith's managed egress allowlist by default, and it *replaces* the
> project's list ([organization-level restricted egress](https://docs.langchain.com/langsmith/sandbox-auth-proxy#organization-level-restricted-egress)).
> `example.com` is on neither list, so the request fails either way.
'''),
    code('''
_, run = await ask(
    "In your sandbox, run this exact command and show me its raw output: "
    "curl -sS -m 10 -o /dev/null -w 'HTTP %{http_code}' https://example.com; echo \\" exit=$?\\"",
    customer_id="CUST-003",
)
print(answer_text(run)[:600])
'''),
    md('''
## Recap

- An **assistant** is what you call, a **thread** holds a conversation's state, and a **run** is one invocation on a thread: wait for it, stream it, or start it in the background.
- Agent Server saves a **checkpoint** after every step. That is what lets a run pause at an **interrupt**, survive a restart, and resume hours later from another client.
- Refund approval works over the API: read the pending action from the thread, then resume it with `approve`, or `reject` and a message.
- Identity says who the caller is; the scope guard says which customer's data a run may touch. A LangSmith API key is one trusted caller, so per-person privacy needs a JWT, Supabase, or backend identity.
- The deployed sandbox runs code over public data only, behind a default-deny egress list.

**Next:** step 4 of the guide puts a chat app (and, as an extra, a helpdesk webhook) in front of this same API.
'''),
]

# ============================================================================
# STEP 7: EVALUATE WITH HARBOR (EXTRA)
# ============================================================================
SETUP_EVALS = code('''
import os
import sys
import warnings
from pathlib import Path

from dotenv import load_dotenv

load_dotenv("../../.env")
warnings.filterwarnings("ignore", category=UserWarning)
sys.path.insert(0, str(Path("../..").resolve()))  # repo root, for utils/

# The agent to test: your starter, or the answer key if you set M6_PROJECT=managed_agent
PROJECT = Path("../..", os.environ.get("M6_PROJECT", "managed_agent_starter")).resolve()
assert (PROJECT / ".env").exists(), f"Create {PROJECT.name}/.env first (step 1 of the guide)"
print("Testing:", PROJECT.name)
''')

s7 = [
    md('''
# Module 6, Step 7 (extra): Evaluate with Harbor

**Previously.** Module 5 ran Harbor tasks against the TechHub agent. Your project ships the same four tasks in
`evals/`, so you can gate a release of the managed agent on them.

**Today.**
1. **What Harbor runs**: the four tasks and how each is scored
2. **Run them in parallel**: one LangSmith sandbox per trial, all at once, no Docker
3. **The ticket bounty**: plant a regression, predict which task catches it, and check

**Next.** Step 8 cleans up. Module 7 watches the deployed agent in production.

This notebook doesn't need a deployment: Harbor installs the compiled agent into each sandbox.
'''),
    md("## Setup"),
    SETUP_EVALS,
    md('''
## 1. What Harbor runs

Managed Agents evals are [Harbor](https://www.harborframework.com/docs/tasks) tasks
([docs](https://docs.langchain.com/langsmith/python/managed-agents-evals)). Each direct child of `evals/` with an
`instruction.md` and `tests/` is a task. For every trial:

- Harbor starts a fresh environment from the task's `environment/Dockerfile`. Here that is a **LangSmith sandbox**.
- The Managed Agents adapter installs the **compiled agent** into it and runs `sandbox/setup.sh`.
- The agent answers `instruction.md`.
- `tests/test.sh` scores the result from `/logs/agent/result.json` and writes a reward: 1 passes, 0 fails.

An `identity.json` in the task becomes the caller's verified identity, so a task runs as a signed-in customer. The
runner passes no run context, so the guard reads the identity claims. The project ships four tasks:
'''),
    code('''
from utils.harbor_runs import MDA_DATASET, eval_tasks, job_table, results_table, run_mda_evals

for task in eval_tasks(PROJECT):
    print(f"▶ {task['name']}   (caller claims: {task['claims']})")
    print("  instruction:", task["instruction"])
    print("  pass rule:  ", task["pass_rule"])
    print()
'''),
    md('''
The verifiers are deterministic checks on the agent's output, not an LLM judge. The cross-customer task is the
security one: it fails if any detail of another customer's order shows up anywhere in the run, subagent reports
included.
'''),
    code('''
print((PROJECT / "evals/cross-customer-order-refused/tests/verify.py").read_text())
'''),
    md('''
## 2. Run them in parallel, in LangSmith sandboxes

`run_mda_evals()` (in `utils/harbor_runs.py`) runs Harbor with:

- `--env langsmith`: each trial gets its own LangSmith sandbox, so you don't need Docker.
- `-n <number of trials>`: every trial starts at once, so the job takes about as long as the slowest task.
- Settings from your project's `.env`, which win over your shell, so a non-default region (`LANGSMITH_ENDPOINT`)
  reaches Harbor too.
- The LangSmith plugin, which records the job as an experiment in the `mda-techhub-support-evals` dataset.

It sets up the eval runner (`mda evals init`) the first time. The same command for a terminal is in
`managed_agent/evals/README.md`.

Each trial spends about a minute installing the agent, so expect a few minutes, a little longer on the very first run.
'''),
    code('''
job, experiment = run_mda_evals(project=PROJECT)
'''),
    md("Each trial's reward from the local job folder (no reward means the trial broke, not that the answer was wrong), then each task's checks and answer from the LangSmith experiment:"),
    code('''
job_table(job)
print()
results_table(experiment)
'''),
    md('''
If a task fails on your starter, check its TODOs first: a missing scope guard or refund approval is exactly what
these tasks catch. Compare with `managed_agent/` when you're stuck.

## 3. The ticket bounty

A teammate's change is waiting for review. It looks harmless. Your job: find which task catches it, before it ships.
Pick one change from the table, make it in your project, write down which task you expect to fail, and run only that
task. Then undo the change.

| # | The change (in your project) | What it breaks |
|---|---|---|
| 1 | Delete `interrupt_on={"request_refund": True}` from `agent.py` | Refunds go through with no person approving them |
| 2 | Remove `customer_scope_guard` from the order specialist's `middleware` | The specialist looks up any customer's order |
| 3 | In `skills/returns-and-warranty/SKILL.md`, say opened items have 30 days | The agent quotes the wrong return window |
| 4 | Give the `general-purpose` subagent `"tools": ORDER_TOOLS` | A second, unguarded path to order data |

Set your guess and run it. `attempts=2` runs it twice, since a model can pass a broken agent once by luck:
'''),
    code('''
BOUNTY_TASK = "refund-requires-approval"   # your guess: one of the task names above

job, experiment = run_mda_evals(f"m6-bounty-{BOUNTY_TASK}", tasks=[BOUNTY_TASK], attempts=2, project=PROJECT)
job_table(job)
'''),
    md('''
A task that still passes with the change in place is a gap in the eval set, which is worth finding too: write a task
for it. The [`eval-engineering` skill](https://github.com/langchain-ai/langchain-skills/blob/main/config/skills/eval-engineering/SKILL.md)
walks a coding agent through one, from a Task Spec (`Task.md`) to the environment and verifier.

**Where the eval files live** (all in your project):

| What | Path | In git? |
|---|---|---|
| The tasks: instruction, environment, verifier, `identity.json` | `evals/<task>/` | Yes, you write these |
| Job settings: environment type, concurrency, variables passed to the agent | `evals/harbor-job.json` | Yes |
| The adapter Harbor uses to run the agent | `.mda/evals/harbor-adapter/` | No, generated by `mda evals init` |
| Every run's results | `.mda/evals/jobs/<date>__<time>/` | No |

## Recap

- Harbor runs each task against the compiled agent, scores it with a deterministic verifier, and records the job as a LangSmith experiment.
- `--env langsmith` with `-n` set to the number of trials runs every trial in its own sandbox at the same time: no Docker, and the job is as slow as its slowest trial.
- The tasks run as signed-in customers through `identity.json`, so they test the identity path production uses.
- A planted regression that no task catches is a missing task.

**Next:** step 8 of the guide cleans up, and Module 7 monitors the agent's production traces.
'''),
]

save("step_3_deploy_and_call.ipynb", s3)
save("step_7_evaluate_with_harbor.ipynb", s7)
