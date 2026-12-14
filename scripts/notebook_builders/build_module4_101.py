"""Build Module 4 Section 1: Deep Agents 101 (pricing research agent on TechHub).

Usage (from the repo root):
    uv run python scripts/notebook_builders/build_module4_101.py workshop_modules/module_4
"""

import sys
from pathlib import Path

import nbformat as nbf

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)


def md(s):
    return nbf.v4.new_markdown_cell(s.strip("\n"))


def code(s):
    return nbf.v4.new_code_cell(s.strip("\n"))


cells = [
    md('''
# Module 4, Section 1: Deep Agents 101

So far TechHub's agents answer customer questions in a few tool calls. Some work is bigger: **"Are we priced competitively on monitors? Research the market, write it up, and recommend changes."** That takes planning, many searches, notes that outlive one turn, delegation, and a human sign-off. This is what **Deep Agents** is built for.

**A deep agent is `create_agent()` plus a harness**, a pre-built middleware stack:

<img src="../../images/deep_agents_coordinator_diagram.png" width="700">

We'll build a **TechHub pricing research agent** one capability at a time:
1. Your first deep agent: a bare agent, no tools required
2. Adding custom tools: market prices with web search
3. Planning with a to-do list
4. Saving work to the filesystem
5. Delegating to subagents: dictionary specs and compiled subagents
6. Context management in action: offloading and summarization
7. The full agent: `AGENTS.md`, skills (with reference files), and a pricing review
8. Follow-up research on the user's question
9. Memory architecture: routing files with `CompositeBackend`
10. Human approval for price changes
11. Guardrails: a research budget and fault tolerance

Web search uses the model provider's **built-in search tool** (`{"type": "web_search"}` for OpenAI), so no search API key is needed.

### The harness map

**Agent = model + harness.** LangGraph is the **runtime** underneath (durable execution, checkpoints, streaming), and Deep Agents is the **harness**: everything around the model that gets it the right context at the right time. Each section below works on one part:

| Layer | What it decides | Sections |
|---|---|---|
| **Model** | Which LLM does the reasoning, per agent | 1, 5 (a smaller model for specialists) |
| **Harness: context management** | What the model sees: the system prompt, `AGENTS.md`, skills, offloading, summarization | 1, 6, 7 |
| **Harness: memory architecture** | Where files live and who owns them: backends and routing | 4, 9 |
| **Harness: delegation** | How work is split: planning and subagents | 3, 5 |
| **Harness: steering and guardrails** | What the agent may do: human approval, call limits, retries | 10, 11 |
| **Runtime** | Threads, checkpoints, the store | Every `thread_id`, `MemorySaver`, `InMemoryStore` |

Sections 2 and 3 (Deep Agents 201) use the same map to engineer a support agent.

### `create_agent` or `create_deep_agent`?

Not every agent needs the harness. Modules 1 to 3 built TechHub's support agents with `create_agent`, and that was the right call: each question took a few tool calls in one loop. Pick by the shape of the work:

| Use `create_agent` when | Use `create_deep_agent` when |
|---|---|
| One loop with a few tools answers the question | The task has many steps and needs a plan |
| The task is short and fits in one context window | Intermediate results are large enough to belong in files |
| One agent can do all of it | Specialists with their own context (subagents) would help |
| You want to choose every piece of middleware yourself | The task runs long, and you want planning, files, summarization, and subagents already wired in |

The docs give the same guidance in [When to use Deep Agents](https://docs.langchain.com/oss/python/concepts/products#when-to-use-deep-agents): long-running agents, complex multi-step tasks, and predefined tools, prompts, and subagents. A deep agent is still a `create_agent` graph underneath, so moving from one to the other doesn't mean starting over.
'''),
    md("""## Setup

You need a `.env` with model access: direct provider keys or the LLM Gateway. See [Model access](../../README.md#model-access-direct-keys-or-the-llm-gateway) in the README, and run `uv run python verify_setup.py` to check it."""),
    code('''
import uuid
import warnings

from dotenv import load_dotenv

# Load environment variables from .env file
load_dotenv()
warnings.filterwarnings("ignore", category=UserWarning)

from utils.langsmith_links import project_url, trace_link

print(f"📊 All traces from this workshop: {project_url()}")
'''),
    code('''
def new_thread():
    """A fresh conversation (thread) for each example."""
    return {"configurable": {"thread_id": str(uuid.uuid4())}}


def truncate(text, limit=900):
    return text if len(text) <= limit else text[:limit] + "…"


def show(result, limit=900):
    """Print this turn's messages: human / ai / tool, as in a LangGraph trace."""
    messages = result["messages"]
    last_human = max((i for i, m in enumerate(messages) if m.type == "human"), default=0)
    for m in messages[last_human:]:
        m.model_copy(update={"content": truncate(m.text, limit)}).pretty_print()


def file_text(file_data):
    """Text of a file in the agent's state (StateBackend stores a list of lines or a string)."""
    content = file_data.get("content", "") if isinstance(file_data, dict) else file_data
    return "\\n".join(content) if isinstance(content, list) else str(content)
'''),
    md('''
## 1. Your first deep agent

`create_deep_agent()` gives you a filesystem, subagents, and context management out of the box, before you add any tools of your own.

<img src="../../images/deep_agents_architecture.png" width="700">

### What you get without writing any code

- **Filesystem tools:** `ls`, `read_file`, `write_file`, `edit_file`, `delete`, `glob`, and `grep`, plus `execute` for shell commands when the backend is a sandbox.
- **Subagents:** a `task()` tool that hands work to a subagent with its own context window.
- **Large tool results (offloading):** a result over 20k tokens is saved to the filesystem instead of filling the context.
- **Summarization:** the conversation history is summarized when it reaches about 85% of the context window. Section 6 shows both at work.
- **Dangling tool calls:** a tool call left without a result is patched, so the message history stays valid.

The **Planning Tool** in the diagram (`write_todos`) is opt-in since deepagents 0.7: Section 3 adds it with `TodoListMiddleware`.
'''),
    code('''
from deepagents import create_deep_agent
from langchain.chat_models import init_chat_model
from langgraph.checkpoint.memory import MemorySaver

from config import DEEP_AGENT_MODEL

# use_responses_api is needed for OpenAI's built-in web search (added in the next section)
llm = init_chat_model(DEEP_AGENT_MODEL, **({"use_responses_api": True} if DEEP_AGENT_MODEL.startswith("openai:") else {}))

bare_agent = create_deep_agent(
    model=llm,
    system_prompt="You are TechHub's pricing analyst.",
    checkpointer=MemorySaver(),
)

print("Built-in harness tools:", sorted(bare_agent.nodes["tools"].bound.tools_by_name))

bare_agent
'''),
    code('''
with trace_link("First deep agent: no tools needed"):
    result = bare_agent.invoke(
        {"messages": [{"role": "user", "content": """Write a haiku about great customer service
to /note.txt, then read it back to me."""}]},
        config=new_thread(),
    )
show(result, 400)
'''),
    md('''
## 2. Adding custom tools

The bare agent above already has a filesystem. Now let's give it two tools of its own:
- **`web_search`**: the model provider's built-in search. It runs on the provider's side, so there's nothing to install.
- **`get_catalog_prices`**: TechHub's own prices from the product database.
'''),
    code('''
import sqlite3

from langchain.tools import tool

from agents.pricing_research_agent import web_search_tool
from config import DEFAULT_DB_PATH


@tool
def get_catalog_prices(category: str = "") -> str:
    """Get TechHub's current catalog prices and stock, optionally for one category.

    Args:
        category: One of Laptops, Monitors, Keyboards, Audio, Accessories. Empty for all.
    """
    sql = "SELECT product_id, name, category, price, in_stock FROM products"
    params: tuple = ()
    if category:
        sql += " WHERE lower(category) = lower(?)"
        params = (category,)
    with sqlite3.connect(DEFAULT_DB_PATH) as conn:
        rows = conn.execute(sql + " ORDER BY category, price DESC", params).fetchall()
    if not rows:
        return f"No products found for category '{category}'."
    return "\\n".join(
        f"{pid} | {name} | {cat} | ${price:,.2f} | {'in stock' if stock else 'out of stock'}"
        for pid, name, cat, price, stock in rows
    )
'''),
    code('''
web_search = web_search_tool(DEEP_AGENT_MODEL)
print("Model:", DEEP_AGENT_MODEL, "| search tool:", web_search)

first_agent = create_deep_agent(
    model=llm,
    tools=[web_search, get_catalog_prices],
    system_prompt="""You are TechHub's pricing analyst.
Compare our prices with current US retail prices and cite sources.""",
)

print("Built-in harness tools:", sorted(first_agent.nodes["tools"].bound.tools_by_name))

first_agent
'''),
    code('''
with trace_link("Adding tools: one product"):
    result = first_agent.invoke(
        {"messages": [{"role": "user", "content": """How does our Sony WH-1000XM5 price compare
with major US retailers right now?"""}]}
    )
show(result)
'''),
    md('''
The harness added file tools and a `task` tool before we wrote any of our own. For a single product, the agent just searched and answered.

> **Where's the search?** Provider web search runs on the model provider's side, so it doesn't appear in `tool_calls`. It shows up as content blocks in the response (`web_search_call` on OpenAI, `server_tool_use` / `web_search_tool_result` on Anthropic), and you can see each search in the LangSmith trace.

Bigger jobs need more structure.
'''),
    md('''
## 3. Planning with a to-do list

> **Layer:** harness, delegation.

Planning is **opt-in** (since deepagents 0.7): add `TodoListMiddleware` and the agent gets a `write_todos` tool. For multi-step work it writes a plan, marks items `in_progress` → `completed`, and revises the plan as it learns. The to-dos are part of the agent's state, so a UI can show progress live.
'''),
    code('''
from langchain.agents.middleware import TodoListMiddleware

planning_agent = create_deep_agent(
    model=llm,
    tools=[web_search, get_catalog_prices],
    system_prompt="""You are TechHub's pricing analyst.
Compare our prices with current US retail prices and cite sources.""",
    middleware=[TodoListMiddleware()],
    checkpointer=MemorySaver(),  # keeps state (to-dos, files) across turns of a thread
)

config = new_thread()
with trace_link("Planning: two keyboards"):
    result = planning_agent.invoke(
        {"messages": [{"role": "user", "content": """Compare our prices for the Logitech MX Keys keyboard
and the Logitech MX Master 3S mouse with 2-3 major US retailers each."""}]},
        config=config,
    )

print("📝 Plan:")
for todo in result.get("todos", []):
    print(f"   [{todo['status']}] {todo['content']}")
print()
show(result, 600)
'''),
    md('''
## 4. Saving work to the filesystem

> **Layer:** harness, memory architecture (the default backend).

Deep agents work with files the way people do: save intermediate results, then read them back later. By default files live in **agent state** (`StateBackend`), scoped to the thread. That's why the follow-up below, on the **same thread**, can read and extend what the agent already did.
'''),
    code('''
with trace_link("Save comparison to a file"):
    result = planning_agent.invoke(
        {"messages": [{"role": "user", "content": """Save that comparison as a short markdown table
to /reports/peripherals_pricing.md."""}]},
        config=config,
    )
show(result, 300)

files = planning_agent.get_state(config).values.get("files", {})
print("\\n🗂️ Files in this thread:", list(files))
for path, data in files.items():
    print(f"\\n--- {path} ---\\n{file_text(data)[:1500]}")
'''),
    md('''
## 5. Delegating to subagents

> **Layer:** harness, delegation.

A **subagent** is a specialist the main agent calls through the `task` tool. Each runs in its **own context window** and returns only its final answer, so dozens of search results never clutter the main agent's context.

TechHub's pricing agent has two specialists:
- `market-researcher`: web search plus a `think_tool` reflection step; returns retailer, price, sale or regular (with the regular price when a sale page shows it), URL
- `catalog-analyst`: TechHub catalog only

Independent `task` calls can run in parallel.

**A multi-model harness.** The specialists do narrow, well-specified work, so they run on a smaller, cheaper model (`DEEP_AGENT_SMALL_MODEL`: `gpt-5.4-mini` with OpenAI, `claude-haiku-4-5` with Anthropic) while the main agent plans and writes the comparison on `DEEP_AGENT_MODEL`. A subagent spec takes its own `model`, so the split is one line per specialist.

**A research budget.** Research has no natural end, so the market researcher's prompt caps it at 3 search rounds and asks it to call `think_tool` after each search: what it found, what's missing, and whether to stop. This follows the deepagents [`deep_research`](https://github.com/langchain-ai/deepagents/tree/main/examples/deep_research) reference agent.
'''),
    code('''
from config import DEEP_AGENT_SMALL_MODEL


@tool
def think_tool(reflection: str) -> str:
    """Record a short reflection after a search: what you found, what's missing, and whether to stop.

    Args:
        reflection: Findings so far, remaining gaps, and the decision (search again or stop).
    """
    return f"Reflection recorded: {reflection}"


# Specialists run on a smaller, cheaper model: a multi-model harness
subagent_llm = init_chat_model(
    DEEP_AGENT_SMALL_MODEL, **({"use_responses_api": True} if DEEP_AGENT_SMALL_MODEL.startswith("openai:") else {})
)

market_researcher = {
    "name": "market-researcher",
    "description": "Searches the web for current retailer prices, promotions, and model refreshes for a "
    "specific product. Returns prices with retailer names and source URLs.",
    "system_prompt": """You research current US market prices for one consumer electronics product at a time.

- Use web search. Aim for 3+ major US retailers (for example Amazon, Best Buy, the manufacturer's store).
- After each search, call think_tool: what you found, what's missing, and whether to stop.
- Budget: at most 3 search rounds. Stop early once you have 3 prices with URLs.
- Return a short list: retailer, price, sale or regular, URL. For a sale price, also give the regular price if the page shows it. Never invent prices; say "no reliable price found".""",
    "model": subagent_llm,
    "tools": [web_search_tool(DEEP_AGENT_SMALL_MODEL), think_tool],
}

catalog_analyst = {
    "name": "catalog-analyst",
    "description": "Looks up TechHub's own catalog prices, categories, and stock.",
    "system_prompt": "You report TechHub's catalog data exactly as the tool returns it.",
    "model": subagent_llm,
    "tools": [get_catalog_prices],
}

print(f"Main agent: {DEEP_AGENT_MODEL} | specialists: {DEEP_AGENT_SMALL_MODEL}")
'''),
    code('''
delegating_agent = create_deep_agent(
    model=llm,
    system_prompt="""You are TechHub's pricing lead.
Delegate catalog lookups and market research to your specialists, then compare.""",
    subagents=[market_researcher, catalog_analyst],
    middleware=[TodoListMiddleware()],
)

with trace_link("Subagents: two audio products"):
    result = delegating_agent.invoke(
        {"messages": [{"role": "user", "content": """Are we competitively priced on the AirPods Pro
(2nd gen) and the JBL Flip 6?"""}]}
    )
show(result, 800)
'''),
    md('''
### Compiled subagents: bring an agent you already have

The specialists above are **dictionary specs**: `create_deep_agent` builds each one for you. A **compiled subagent** is any graph you built yourself, wrapped in `CompiledSubAgent(name, description, runnable)`. Use it when the specialist already exists, or needs control flow a spec can't express.

`get_catalog_prices` can't answer "which monitors sell best?", because that needs a join across orders. Module 2 built an agent that can: the **SQL agent**, which writes its own read-only `SELECT` queries. Here it joins the pricing team unchanged.

| | Dictionary spec | `CompiledSubAgent` |
|---|---|---|
| Built by | `create_deep_agent` | You: `create_agent`, a `StateGraph`, another deep agent |
| Gets the harness (file tools, summarization) | Yes | No, it runs exactly as compiled |
| Inherits the parent's `permissions` and middleware | No (add per spec) | No (build them in) |
| Returns to the parent | Last message | `structured_response` as JSON if set, else the last AI message |

Two requirements: the graph's state has a `messages` key, and it is compiled **without** a checkpointer (the parent's checkpointer covers it).
'''),
    code('''
from deepagents import CompiledSubAgent

from agents import create_sql_agent

sales_analyst = CompiledSubAgent(
    name="sales-analyst",
    description="Answers questions about TechHub sales history (units sold, revenue, order counts by product "
    "or category) by writing read-only SQL. Use it for anything that needs order data, not current prices.",
    runnable=create_sql_agent(model=DEEP_AGENT_SMALL_MODEL, use_checkpointer=False),  # the Module 2 agent, as-is
)

compiled_agent = create_deep_agent(
    model=llm,
    system_prompt="""You are TechHub's pricing lead.
Delegate catalog lookups to catalog-analyst and sales history to sales-analyst, then answer.""",
    subagents=[catalog_analyst, sales_analyst],
)

with trace_link("Compiled subagent: the Module 2 SQL agent"):
    result = compiled_agent.invoke(
        {"messages": [{"role": "user", "content": """Which monitor have we sold the most units of,
and what is its current catalog price?"""}]}
    )
show(result, 800)
'''),
    md('''
## 6. Context management in action: offloading and summarization

> **Layer:** harness, context management.

The context window is finite, and a long research task fills it. The harness has two defences on by default. Here we watch both happen.

| Technique | Triggers when | What the model sees instead | Where the full text goes |
|---|---|---|---|
| **Offloading** | One tool result is over 20k tokens | A file path and a 10-line preview | `/large_tool_results/<tool_call_id>` |
| **Summarization** | The conversation reaches ~85% of the model's context window | A summary of older turns, plus the recent ones | `/conversation_history/<session>.md` |

Both write to the filesystem, so nothing is lost: the agent can `read_file` or `grep` the full text when it needs a detail.

### Offloading a large tool result

TechHub keeps a spec sheet for each of its 25 products. A tool that returns all of them at once is about 56k tokens, far too much to carry through every later turn.
'''),
    code('''
from pathlib import Path

SPEC_DIR = Path("../../data/documents/products")


@tool
def get_spec_sheets() -> str:
    """Return the full spec sheets for every product TechHub sells, as one markdown document."""
    docs = sorted(SPEC_DIR.glob("*.md"))
    return "\\n\\n---\\n\\n".join(p.read_text() for p in docs)


sheets = get_spec_sheets.invoke({})
print(f"Spec sheets: {len(sheets):,} characters (~{len(sheets) // 4:,} tokens)")

spec_agent = create_deep_agent(
    model=llm,
    tools=[get_spec_sheets],
    system_prompt="You are TechHub's product analyst. Answer from the spec sheets.",
    checkpointer=MemorySaver(),
)

spec_thread = new_thread()
with trace_link("Offloading: a 56k-token tool result"):
    result = spec_agent.invoke(
        {"messages": [{"role": "user", "content": "Which of our products support USB-C charging? Product names only."}]},
        config=spec_thread,
    )

tool_msg = next(m for m in result["messages"] if m.type == "tool" and m.name == "get_spec_sheets")
print(f"What the model got back ({len(tool_msg.text):,} characters, not ~225k):\\n")
print(truncate(tool_msg.text, 1200))
'''),
    code('''
files = spec_agent.get_state(spec_thread).values.get("files", {})
print("🗂️ Files in this thread:", list(files))
print("\\nTools the agent used after the offload:", [tc["name"] for m in result["messages"] for tc in (getattr(m, "tool_calls", None) or [])])
print()
show(result, 600)
'''),
    md('''
The tool's 225k characters went to `/large_tool_results/`; the model got a path and a preview, then used `grep` or `read_file` to pull only the lines it needed. Every later turn in this thread carries the short version.

To change the 20k threshold, pass your own `FilesystemMiddleware(backend=..., tool_token_limit_before_evict=...)` in `middleware=`: it replaces the built-in one by name ([customization](https://docs.langchain.com/oss/python/deepagents/customization)).

### Summarizing a long conversation

Summarization normally waits until ~85% of the context window (hundreds of thousands of tokens on today's models). To see it in a few turns, we replace the built-in `SummarizationMiddleware` with one that triggers at **10 messages** and keeps the **last 4**. (This short chat stays near 2,000 tokens, so a token trigger would need to be tiny; a message count is easier to see.) Passing a middleware with the same name replaces the default in place.
'''),
    code('''
from deepagents.backends import StateBackend
from deepagents.middleware.summarization import SummarizationMiddleware

summarizing_agent = create_deep_agent(
    model=subagent_llm,
    tools=[get_catalog_prices],
    system_prompt=(
        "You are TechHub's pricing analyst. Answer in two or three sentences. Older turns may be replaced "
        "by a summary; when you need exact earlier wording, read the full history in /conversation_history/."
    ),
    middleware=[
        SummarizationMiddleware(
            model=subagent_llm,
            backend=StateBackend(),  # the same backend the agent's files use (the default)
            trigger=("messages", 10),  # also ("tokens", n) or ("fraction", f) of the context window
            keep=("messages", 4),
        )
    ],
    checkpointer=MemorySaver(),
)

long_chat = new_thread()
questions = [
    "List every product we sell with its price.",
    "Which category has the widest price range?",
    "What's our cheapest laptop, and how far is it from the most expensive one?",
    "Which products are out of stock?",
    "Check your conversation history: what exactly was the first thing I asked you?",
]
with trace_link("Summarization: a long conversation"):
    for q in questions:
        result = summarizing_agent.invoke({"messages": [{"role": "user", "content": q}]}, config=long_chat)

state = summarizing_agent.get_state(long_chat).values
event = state.get("_summarization_event")
print("Messages in the thread's state:", len(state["messages"]))
print("Summarized:", bool(event))
history = [p for p in state.get("files", {}) if p.startswith("/conversation_history/")]
print("Offloaded history:", history)
read = [tc["args"].get("file_path") for m in result["messages"][-3:] for tc in (getattr(m, "tool_calls", None) or []) if tc["name"] == "read_file"]
print("Files read for the last answer:", read)
print("\\nLast answer:", result["messages"][-1].text)
'''),
    md('''
`state["messages"]` still holds every message (good for replay and evals), but the model now gets a summary plus the last 4 messages. The evicted turns are in `/conversation_history/`. A summary keeps the gist but not exact wording: asked "what did I ask first?" from the summary alone, the model got it wrong in some of our runs. So the last question asks it to check the history, and it reads the file and quotes the first question exactly. In your own agent, say in the system prompt when to go back to that file. Open the trace to see the summary the model received.

In production, leave the defaults on and tune only with evidence from traces.
'''),
    md('''
## 7. The full agent: AGENTS.md, skills, and a pricing review

> **Layer:** harness, context management.

The finished agent (`agents/pricing_research_agent.py`) packages everything, plus context loaded from `agents/pricing_research/`. Skills use **progressive disclosure** in three levels, so each piece costs context only when it's needed:

| Level | File | Loaded | Purpose |
|---|---|---|---|
| Memory | `AGENTS.md` | Always (system prompt) | How the agent works: delegate, the research budget, numbered citations, save reports |
| Skill, level 1 | `SKILL.md` frontmatter (`name`, `description`) | At startup | Lets the agent know the skill exists and when to use it |
| Skill, level 2 | `skills/competitive-pricing/SKILL.md` body | When a task matches | The step-by-step method and report format |
| Skill, level 3 | `skills/competitive-pricing/references/flagging-rules.md` | Only when the body sends the agent there | Which prices count, the median, the flag thresholds, and override rules |

The flagging rules used to sit in `AGENTS.md`, paid for on every turn, including turns that never flag anything. As a level-3 reference they load only during a pricing review. Keep references one level deep from `SKILL.md`, and make the body say exactly when to read them.

All of it is mounted read-only at `/harness/` (a `FilesystemPermission` denies writes).

`AGENTS.md` sets the **research budget** for the whole agent: one researcher per product, at most 4 in parallel, at most 2 delegation rounds, and no re-researching a product already in `/reports/`. Reports cite each source once as `[1]`, `[2]` and end with a `### Sources` list.
'''),
    code('''
from pathlib import Path

print(Path("../../agents/pricing_research/AGENTS.md").read_text())
'''),
    code('''
skill_dir = Path("../../agents/pricing_research/skills/competitive-pricing")
print(skill_dir.joinpath("SKILL.md").read_text())
print("=" * 60, "\\nLevel 3: references/flagging-rules.md\\n")
print(skill_dir.joinpath("references/flagging-rules.md").read_text())
'''),
    code('''
from langgraph.store.memory import InMemoryStore

from agents import create_pricing_research_agent

store = InMemoryStore()  # backs /memories/ (section 9)
agent = create_pricing_research_agent(store=store)

review = new_thread()
with trace_link("Full agent: monitor pricing review"):
    result = agent.invoke(
        {"messages": [{"role": "user", "content": "Run our competitive pricing review for the Monitors category."}]},
        config=review,
    )

print("📝 Plan:")
for todo in result.get("todos", []):
    print(f"   [{todo['status']}] {todo['content']}")
print()
show(result, 1500)
'''),
    code('''
# Progressive disclosure in the trace: which skill files did the agent open?
opened = [
    tc["args"].get("file_path")
    for m in result["messages"]
    for tc in (getattr(m, "tool_calls", None) or [])
    if tc["name"] == "read_file"
]
print("Files the agent read:", opened)

files = agent.get_state(review).values.get("files", {})
reports = {p: d for p, d in files.items() if p.startswith("/reports/")}
for path, data in reports.items():
    print(f"\\n--- {path} ---\\n{file_text(data)[:2500]}")
'''),
    md('''
The agent read `SKILL.md` (level 2), and the body sent it on to `references/flagging-rules.md` (level 3) before it set any flag.

## 8. Follow-up research on the user's question

> **Layer:** harness, memory architecture (thread files).

The report is in the thread's filesystem, so a follow-up doesn't start over: the agent reads what it already found and researches only the new question.
'''),
    code('''
with trace_link("Follow-up research"):
    result = agent.invoke(
        {"messages": [{"role": "user", "content": """Dig deeper on the Samsung 32-inch curved gaming monitor:
are there current promotions or a newer model that explain the market price? Update the report."""}]},
        config=review,
    )
show(result, 1200)
'''),
    md('''
## 9. Memory architecture: routing files with `CompositeBackend`

> **Layer:** harness, memory architecture. The **store** behind it is part of the runtime.

The agent sees one filesystem. Behind it, a **`CompositeBackend`** routes each path prefix to a different storage **backend**, which decides how long a file lives and who shares it:

| Backend | Lifetime | Shared by | Use for |
|---|---|---|---|
| `StateBackend` (the default) | One thread | That conversation | Scratch work, drafts, `/reports/` |
| `StoreBackend` | Across threads | Everyone in the store **namespace** | Long-term memory |
| `FilesystemBackend` | As long as the files on disk | Every agent that mounts them | Org-owned instructions and skills |

`create_pricing_research_agent()` wires three routes. This is the exact code from `agents/pricing_research_agent.py`:

```python
backend = CompositeBackend(
    default=StateBackend(),  # /reports/ and scratch files live with the thread
    routes={
        "/harness/": FilesystemBackend(root_dir=HARNESS_DIR, virtual_mode=True),  # AGENTS.md, skills: read-only
        "/memories/": StoreBackend(namespace=lambda rt: ("techhub-pricing",)),     # shared by the pricing team
    },
)
```

| Path the agent uses | Route | Lives | Section |
|---|---|---|---|
| `/reports/monitors_pricing.md` | no match, so the default `StateBackend` | This thread only | 4, 7, 8 |
| `/harness/AGENTS.md`, `/harness/skills/...` | `/harness/`: `FilesystemBackend` on `agents/pricing_research/` | On disk, read-only | 7 |
| `/memories/preferences.md` | `/memories/`: `StoreBackend`, namespace `("techhub-pricing",)` | Every thread of the pricing team | Here |

The longest matching prefix wins, and anything that matches no route falls to `default`. `AGENTS.md` tells the agent to save analyst preferences in `/memories/preferences.md` and to read them at the start of a task.
'''),
    code('''
with trace_link("Save a long-term preference"):
    result = agent.invoke(
        {"messages": [{"role": "user", "content": """For future reviews: always include Best Buy, Amazon, and B&H Photo,
and flag anything sold out at those retailers."""}]},
        config=new_thread(),
    )
show(result, 300)

print("\\n🗂️ Long-term memory, read straight from the store:")
for item in store.search(("techhub-pricing",)):
    print(f"namespace={item.namespace} key={item.key!r}")
    print(item.value.get("content") if isinstance(item.value, dict) else item.value)
'''),
    md('''
Look at the key: the agent wrote `/memories/preferences.md`, but the store holds **`/preferences.md`**. `CompositeBackend` strips the route prefix before handing the path to the backend. If application code seeds memory, use the stripped key, or the agent's read misses it with no error.
'''),
    code('''
# A brand-new conversation picks the preferences up from memory
with trace_link("New thread uses memory"):
    result = agent.invoke(
        {"messages": [{"role": "user", "content": "Quick check: how does our Logitech C920 webcam price compare?"}]},
        config=new_thread(),
    )
show(result, 800)
'''),
    md('''
## 10. Human approval for price changes

> **Layer:** harness, steering and guardrails.

Changing a price is a business decision, so `propose_price_change` is configured with `interrupt_on`. The run pauses before the tool runs; a pricing manager can **approve**, **edit** (for example, a different price), or **reject**, and the run resumes on the same thread.
'''),
    code('''
from langgraph.types import Command

with trace_link("Propose a price change"):
    result = agent.invoke(
        {"messages": [{"role": "user", "content": """Based on the monitor review, propose a price change
for the product that is furthest from the market median."""}]},
        config=review,
    )

    # The agent may confirm details before acting; if so, answer once on the same thread
    if "__interrupt__" not in result:
        show(result, 300)
        result = agent.invoke(
            {"messages": [{"role": "user", "content": "Yes, go ahead and submit that proposal."}]},
            config=review,
        )

pending = result["__interrupt__"][0].value["action_requests"][0]
print("⏸️  Waiting for approval:", pending["name"], pending["args"])
'''),
    code('''
# The pricing manager approves the proposal
with trace_link("Approve the price change"):
    result = agent.invoke(Command(resume={"decisions": [{"type": "approve"}]}), config=review)
show(result, 600)
'''),
    md('''
## 11. Guardrails: a research budget and fault tolerance

> **Layer:** harness, steering and guardrails.

Prompts ask the agent to stay on budget; middleware enforces it. A research agent that runs unattended (a nightly pricing review, say) also has to survive a provider hiccup. The full agent adds LangChain's built-in [fault-tolerance middleware](https://docs.langchain.com/oss/python/deepagents/fault-tolerance) through one helper, `agents/middleware/fault_tolerance.py`:

| Middleware | Setting here | Why |
|---|---|---|
| `ModelFallbackMiddleware` | Falls back to `DEEP_AGENT_SMALL_MODEL` | Keep working if the main model keeps failing |
| `ModelRetryMiddleware` | 3 retries, exponential backoff | Rate limits and 5xx errors are usually transient |
| `ToolRetryMiddleware` | `get_catalog_prices` only | Retry **read-only** tools. Never retry `propose_price_change`: a retry could submit it twice |
| `ModelCallLimitMiddleware` | 40 per run (8 per researcher) | Stop a runaway loop with a graceful ending |
| `ToolCallLimitMiddleware` | 60 per run, `task` capped at 10 | Enforce the research budget on delegations |

Order matters: middleware listed first wraps the rest, so the fallback sits outside the retries.

### Capping web searches at the provider

There is a gap in that table. `ToolCallLimitMiddleware` counts the tool calls the agent loop runs: `task`, `get_catalog_prices`, `think_tool`. The provider's web search runs on the provider's side, inside a single model call, so the middleware never sees it. One model call could run ten searches and no limit above would notice.

So the cap goes where the search runs, on the provider. `agents/pricing_research_agent.py` sets it from one constant, `MAX_WEB_SEARCHES_PER_CALL = 3`:

| Provider | How the cap is set | What happens at the cap |
|---|---|---|
| Anthropic | `max_uses` on the web search tool dict | Further searches return a `max_uses_exceeded` error result ([docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#max-uses)) |
| OpenAI (Responses API) | The `max_tool_calls` request parameter, set on the model through `model_kwargs` | Further built-in tool calls in that response are ignored. The cap covers all built-in tools, not only search ([docs](https://developers.openai.com/api/reference/resources/responses/methods/create)) |
| Google Gemini | No per-request cap is documented for Google Search grounding | Nothing is enforced. Only the prompt budget and the call limits apply |

The researcher's prompt still says "at most 3 search rounds", and `AGENTS.md` still sets the research budget. Keep both. The prompt is a request the model usually follows, and the provider cap is what holds when it doesn't. Both are per model call, so the run-level limits above still bound the total.
'''),
    code('''
from agents.pricing_research_agent import MAX_WEB_SEARCHES_PER_CALL, _chat_model

# No model call here: this only shows where the cap lives for each provider.
for model_name in ("anthropic:claude-sonnet-5-5", "openai:gpt-5.4-mini", "google_genai:gemini"):
    print(f"{model_name:30} tool: {web_search_tool(model_name)}")
print(f"{'':30} OpenAI request cap: max_tool_calls={MAX_WEB_SEARCHES_PER_CALL} (on the model, see below)")

if DEEP_AGENT_SMALL_MODEL.startswith("openai:"):
    print("\\nmodel_kwargs on the researcher's model:", _chat_model(DEEP_AGENT_SMALL_MODEL).model_kwargs)
'''),
    code('''
from langchain.agents.middleware import (
    ModelCallLimitMiddleware,
    ModelFallbackMiddleware,
    ModelRetryMiddleware,
    ToolCallLimitMiddleware,
    ToolRetryMiddleware,
)
from langchain_core.exceptions import ModelError

# Retry only what a retry can fix: rate limits, timeouts, conflicts, server errors, and
# network failures. Anything else (bad request, auth, unknown model, or a bug in our own
# code such as a ValueError) goes straight to the fallback instead of ~7s of retries.
_TRANSIENT_STATUSES = {408, 409, 429}
_TRANSIENT_ERRORS = {  # matched by class name, so no provider SDK import is needed
    "APIConnectionError", "APITimeoutError",  # openai, anthropic
    "TimeoutException", "ConnectError", "ReadError", "RemoteProtocolError",  # httpx
    "TimeoutError", "ConnectionError",  # builtins
}


def is_transient(exc: BaseException) -> bool:
    """Retry rate limits, 5xx errors, timeouts, and connection errors; nothing else."""
    if not isinstance(exc, Exception):
        return False
    if isinstance(exc, ModelError):
        return exc.is_retryable
    status = getattr(exc, "status_code", None)
    if isinstance(status, int):
        return status in _TRANSIENT_STATUSES or status >= 500
    return any(cls.__name__ in _TRANSIENT_ERRORS for cls in type(exc).__mro__)


def fault_tolerance_middleware(
    fallback_models: list | None = None,
    retry_tools: list | None = None,
    model_call_limit: int = 40,
    tool_call_limit: int = 80,
    tool_limits: dict[str, int] | None = None,
) -> list:
    """Build the fault-tolerance middleware stack."""
    middleware = []
    if fallback_models:
        middleware.append(ModelFallbackMiddleware(*fallback_models))
    middleware.append(
        ModelRetryMiddleware(
            max_retries=3, backoff_factor=2.0, initial_delay=1.0, retry_on=is_transient, on_failure="error"
        )
    )
    if retry_tools:
        middleware.append(ToolRetryMiddleware(max_retries=2, tools=retry_tools))
    middleware.append(ModelCallLimitMiddleware(run_limit=model_call_limit, exit_behavior="end"))
    middleware.append(ToolCallLimitMiddleware(run_limit=tool_call_limit))
    for tool_name, limit in (tool_limits or {}).items():
        middleware.append(ToolCallLimitMiddleware(tool_name=tool_name, run_limit=limit))
    return middleware
'''),
    md("Here is the call limit at work: the same two specialists, now built by the packaged `pricing_subagents()` (which adds its own per-specialist guardrails), with a budget of 3 model calls on top. Instead of erroring or looping, the run ends cleanly and says why."),
    code('''
from agents.pricing_research_agent import pricing_subagents

budget_agent = create_deep_agent(
    model=llm,
    system_prompt="""You are TechHub's pricing lead.
Delegate catalog lookups and market research to your specialists, then compare.""",
    subagents=pricing_subagents(DEEP_AGENT_SMALL_MODEL),
    middleware=[TodoListMiddleware(), *fault_tolerance_middleware(model_call_limit=3)],
)

with trace_link("Guardrails: model call limit"):
    result = budget_agent.invoke(
        {"messages": [{"role": "user", "content": """Benchmark every keyboard and every audio product
we sell against 3 retailers each."""}]}
    )
limit_notice = "Model call limits exceeded"
print("Model calls made by the main agent:", sum(1 for m in result["messages"] if m.type == "ai" and not m.text.startswith(limit_notice)))
show(result, 400)
'''),
    md('''
## Recap

| Layer | Capability | What we used | TechHub example |
|---|---|---|---|
| Model | Multi-model harness | Subagent `model` | Specialists on the small model, planning on the main one |
| Harness: delegation | Planning | `TodoListMiddleware` | A visible plan for multi-product research |
| Harness: delegation | Subagents | Dictionary specs via `task`; `CompiledSubAgent` | Parallel market research; the Module 2 SQL agent as `sales-analyst` |
| Harness: context management | Offloading and summarization | Built in; `SummarizationMiddleware` override for the demo | A 56k-token tool result kept out of context; a long chat compacted |
| Harness: context management | Instructions and skills | `AGENTS.md` + `skills/competitive-pricing` with a `references/` file | Method and report format on demand; flag rules only when flagging |
| Harness: memory architecture | Thread files | `StateBackend` (the default route) | `/reports/*.md` that follow-ups build on |
| Harness: memory architecture | Routing | `CompositeBackend`: `/harness/` on disk, `/memories/` in the store | Read-only org files, shared analyst preferences |
| Harness: steering and guardrails | Human-in-the-loop | `interrupt_on` | Approval before any price change |
| Harness: steering and guardrails | Research budget and fault tolerance | `AGENTS.md` caps, `think_tool`, a provider-side search cap, retry, fallback, and call-limit middleware | Bounded, cited research that survives provider errors |
| Runtime | Threads, checkpoints, store | `thread_id`, `MemorySaver`, `InMemoryStore` | Conversations that resume; memory that outlives them |

**Try it in Studio:** `langgraph dev` serves `pricing_research_agent`.

**In production (Module 6):** Managed Deep Agents supports the same provider search tool dict, or built-in **Parallel** web search: add the Parallel MCP server in `tools/mcp.py`, with no search API key. It's in private beta, on LangSmith Plus and Startup plans only, and LangSmith managed tools run in GCP US only.

**Go deeper:** sandboxes, async subagents, and programmatic tool calling each have a notebook in [deepagents-deep-dive](https://github.com/langchain-samples/deepagents-deep-dive).

**Next:** Sections 2 and 3 (Deep Agents 201) take the TechHub *support* agent and improve it by engineering the harness: memory architecture scoped to a verified customer, middleware, async subagents, verification loops, and loop engineering.
'''),
]

nb = nbf.v4.new_notebook()
nb.cells = cells
for i, cell in enumerate(cells):  # stable ids, so regenerating gives a clean diff
    cell["id"] = f"cell-{i:03d}"
nb.metadata["kernelspec"] = {"display_name": "Python 3 (ipykernel)", "language": "python", "name": "python3"}
nbf.write(nb, OUT / "section_1_deep_agents_101.ipynb")
print("wrote", OUT / "section_1_deep_agents_101.ipynb", len(cells), "cells")
