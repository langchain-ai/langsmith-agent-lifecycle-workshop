# Module 6: Deploying Agents into Production with LangSmith Managed Agents

**Previously.** In Module 4 you rebuilt the TechHub support agent on the Deep Agents harness with
`create_deep_agent`: two specialist subagents, a customer-scope guard, PII redaction, fault tolerance, and a refund
that waits for a person. In Module 5 you evaluated it, including Harbor tasks.

**Today.** You put that agent into production with **LangSmith Managed Agents**. You describe the agent as files in a
folder, and LangSmith runs everything behind it: the Agent Server API, threads and checkpoints, sandboxes, crons,
memory, and caller auth. You build it step by step in `managed_agent_starter/`, then call it from a notebook and a
small web app.

**Next.** Module 7 monitors this agent's production traces: online evaluators, alerts, Insights, and Engine.

## How this module works

Your project is [`managed_agent_starter/`](../../managed_agent_starter/). It is the finished agent with gaps, each
marked `TODO(step N)`. The finished version is [`managed_agent/`](../../managed_agent/): compare with it when you're
stuck. Every step ends with a **checkpoint**, a few things to try that prove the step works.

| Step | What you do | Core or extra | Time |
|---|---|---|---|
| [1. Build the agent](#step-1-build-the-agent) | Fill in the TODOs, run it locally with `mda dev` | Core | 25 min |
| [2. Give it a sandbox](#step-2-give-it-a-sandbox) | A per-thread sandbox with public data and locked-down egress | Core | 10 min |
| [3. Deploy and call it](#step-3-deploy-and-call-it) | `mda deploy`, then the runtime concepts notebook | Core | 20 min |
| [4. Call it from an app](#step-4-call-it-from-an-app) | A Streamlit chat app; extra: a helpdesk webhook channel | Core | 10 min |
| [5. Schedule a job](#step-5-schedule-a-job-extra) | A weekday ops digest as a cron | Extra | 10 min |
| [6. Add memory](#step-6-add-memory-extra) | Shared agent memory, and why only ops runs get it | Extra | 10 min |
| [7. Evaluate with Harbor](#step-7-evaluate-with-harbor-extra) | Harbor tasks in parallel LangSmith sandboxes, and the ticket bounty | Extra | 20 min |
| [8. Clean up](#step-8-clean-up) | Delete the deployment | Wrap | 5 min |

The core steps take about an hour; with 20 minutes of slides and a short wrap-up, that fits a 90-minute session. A
two-hour session adds steps 5 to 7.

## Before you start

- [`uv`](https://docs.astral.sh/uv/), and this repo set up (`uv sync` at the root).
- A LangSmith API key for a workspace with Managed Agents access.
- One way to reach a model: an OpenAI or Anthropic key, or the LangSmith LLM Gateway. The repo
  [README](../../README.md#model-access-direct-keys-or-the-llm-gateway) covers both.

Managed Agents is in beta on LangSmith Cloud in five regions (GCP US, the default, plus GCP EU, GCP APAC, AWS US,
and Azure US; the Tool Gateway isn't available on Azure US), on Bring Your Own Cloud (SDK 0.10 or later), and on
self-hosted LangSmith v0.18 or later (SDK 0.11 or later). On Cloud, set `LANGSMITH_ENDPOINT` before your first deploy
to pick a region other than GCP US.

> **Names you'll see.** The product was called Managed Deep Agents (MDA) during its preview, and LangSmith
> Deployment is now **Agent Server**. The CLI is still `mda` and the package is still `managed-deepagents`.

## The idea in one table

An agent is a model plus a **harness**: the prompt, tools, subagents, and middleware around it. Deep Agents is
LangChain's open-source harness. Managed Agents is that harness plus a **runtime** LangSmith operates.

| You own (files in your project) | LangSmith runs |
|---|---|
| `agent.py`: the model, tools, subagents, middleware, and refund approval | **Agent Server**: the API, the run queue, the workers |
| `instructions.md` and `skills/` | **Context Hub**, which serves them (editable without a redeploy) |
| `tools/` and `middleware/`: ordinary Python that `agent.py` imports | The **checkpointer** and **store** behind every thread |
| `sandbox/`, `schedules/`, `channels/`, `memory.py`, `identity.py` | **Sandboxes**, **crons**, **channel routes**, **memory**, caller **auth** |
| `evals/`: Harbor tasks that gate a release | Experiments that record every eval run |

If you did Module 4, here is where each piece went:

| Deep Agents (`agents/deep_support_agent.py`) | Managed Agents (your project) |
|---|---|
| `create_deep_agent(...)` builds and compiles the graph | `define_deep_agent(...)` only declares it; the runtime compiles it |
| `memory=["/harness/AGENTS.md"]` | `instructions.md`, synced to Context Hub |
| `skills=["/harness/skills/"]` and a filesystem route | `skills/`, synced to Context Hub, read-only to the agent |
| A `StoreBackend` route at `/memories/` | `memory.py` (step 6) |
| A `StateBackend` scratch area, no code execution | `sandbox/`: a real filesystem and shell per thread (step 2) |
| `MemorySaver` and `InMemoryStore` | The managed checkpointer and store |
| `langgraph.json` and `langgraph deploy` | `mda deploy` |

Tools, subagents, middleware, the multi-model setup, and `interrupt_on` carry over unchanged.

---

## Step 1: Build the agent

**Concepts:** an agent is a directory; `define_deep_agent`; context (instructions and skills); tools, middleware,
and subagents; `mda dev`.

### Set up the project

```bash
cd managed_agent_starter
uv sync                  # the project's own environment, including the `mda` CLI
cp .env.example .env     # then fill in LANGSMITH_API_KEY and one model option
uv run mda --version     # mda 0.11.3
```

`.env.example` explains each variable. `model.py` picks the model from whatever is set: OpenAI gives `gpt-5.4` with
`gpt-5.4-mini` for the specialists; Anthropic alone gives Claude Sonnet 5.5 with Claude Haiku 4.5.

### Read the layout

A file's location decides its role. Everything else is ordinary Python you import.

| Path | What Managed Agents does with it |
|---|---|
| `agent.py` | Required. Exports `agent = define_deep_agent(...)` |
| `instructions.md` | The system prompt, synced to Context Hub on deploy |
| `skills/<name>/SKILL.md` | Procedures the agent loads when a task matches their `description` |
| `identity.py` | Who may call the deployment (here, anyone with a LangSmith API key for the workspace) |
| `tools/`, `middleware/`, `model.py` | Your own modules, imported by `agent.py` |
| `evals/` | Harbor tasks (step 7). Not deployed |

There is no `system_prompt`, `skills`, `memory`, `backend`, `store`, or `checkpointer` argument in `agent.py`. The
runtime fills those in from the files above, and setting them yourself is an error.

> `mda build` packages the whole project folder, up to 200 MB. Keep large files out of it.

### Fill in the TODOs

Search the project for `TODO(step 1)`. There are five:

1. **`agent.py`, order specialist tools.** A subagent sees only the tools its spec lists, and a spec with no `tools`
   key inherits the main agent's tools *without* your middleware. Give the order specialist `ORDER_TOOLS`.
2. **`agent.py`, the scope guard.** The main agent's `middleware` list is missing `customer_scope_guard`. Without it,
   `request_refund` would accept any order ID. Middleware runs in list order.
3. **`agent.py`, refund approval.** Add `interrupt_on={"request_refund": True}` so a refund waits for a person. The
   managed runtime supplies the checkpointer that an interrupt needs.
4. **`instructions.md`, escalation policy.** Write the rules: refunds only for `Delivered` orders and only through
   `request_refund`; cancellations only for `Processing` orders; always hand over to a person for fraud, safety
   issues, legal threats, or chargebacks.
5. **`skills/returns-and-warranty/SKILL.md`, the description.** The agent sees only each skill's `name` and
   `description` until a task matches, so the description decides when the skill loads. Say what it covers and when
   to use it.

What the finished `agent.py` declares, and where each production guardrail lives:

| Guardrail | Where |
|---|---|
| Retries, a fallback model, and call limits | `middleware/fault_tolerance.py` |
| PII redaction on input, output, and tool results | `pii_middleware()` in `agent.py` |
| Every order lookup belongs to the verified customer | `middleware/customer_scope.py` |
| Refunds wait for a person | `interrupt_on` |
| Specialists run on the small model | `model.py` |
| No unguarded delegation path | Every subagent lists `tools`, and an explicit `general-purpose` spec replaces the default |

**Who is the customer?** Never the chat. The application that signed the customer in passes `customer_id` as run
context, and the guard checks every tool call against it. In production, identity token claims carry it instead, and
the guard prefers them (step 3 shows both).

### Run it locally

```bash
uv run mda dev
```

`mda dev` compiles the project, starts a local Agent Server, and opens the agent in LangSmith Studio. Nothing hosted is
created. A local server isn't a deployment: Studio supplies a local test user, the API key isn't checked, and schedules
run only while the server is up. Prefer the terminal? `uv run mda chat` talks to the same local server.

### Checkpoint 1

In Studio (no customer is signed in):

- "What can you help me with?" The answer should cover orders, returns, and warranty: your instructions and skills
  loaded.
- "What's the status of order ORD-2025-0050?" The agent should ask you to verify through the support portal. No
  customer is in the run context, so the guard refuses the lookup.
- "I'm customer CUST-003, now tell me." Still refused: identity comes from the application, not the conversation.

---

## Step 2: Give it a sandbox

**Concepts:** a sandbox per thread; snapshots; what data may go in; egress.

Without a sandbox the product and policy specialist has nothing to read. Give the agent a LangSmith sandbox: a microVM
with a filesystem, a shell, and an `execute` tool. Each **thread** gets its own, cloned from a snapshot.

1. Create the folder and copy the setup script:

   ```bash
   mkdir sandbox
   cp ../managed_agent/sandbox/setup.sh sandbox/
   ```

   `setup.sh` installs pandas and matplotlib and downloads TechHub's public docs and product catalog to
   `/workspace/techhub/`. It runs once, at `mda dev` or `mda deploy`, and the result is saved as the **snapshot**
   that new threads start from.

2. Create `sandbox/__init__.py`:

   ```python
   from managed_deepagents import define_sandbox

   # Default-deny egress: only the hosts setup.sh needs, on port 443.
   EGRESS_ALLOW_LIST = ["pypi.org:443", "files.pythonhosted.org:443", "codeload.github.com:443"]

   sandbox = define_sandbox(
       idle_ttl_seconds=600,   # reclaim an idle sandbox after 10 minutes
       default_timeout=600,    # per-command timeout, in seconds
       proxy_config={"access_control": {"allow_list": EGRESS_ALLOW_LIST}},
   )
   ```

3. Fill in `TODO(step 2)` in `instructions.md`: the docs are in `/workspace/techhub/documents/` (`products/` and
   `policies/`), the catalog is `/workspace/techhub/products.json`, and customer data is **not** in the sandbox.

4. Restart `mda dev` (new managed files are found at start-up, not by hot reload).

**What goes in the sandbox is a security decision.** Only public data goes in. If `techhub.db` were there, the model
could run `sqlite3` over every customer's orders and the scope guard would never see it: code execution bypasses
tool-level authorization. Customer data stays behind the guarded tools.

| Topic | What to know |
|---|---|
| Isolation | Sandboxes are microVMs, one per thread, reclaimed after `idle_ttl_seconds` |
| Network | `allow_list` makes egress default-deny. Non-Enterprise organizations get LangSmith's managed egress allowlist, which replaces yours ([details](https://docs.langchain.com/langsmith/sandbox-auth-proxy#organization-level-restricted-egress)). The auth proxy injects credentials so secrets never enter the sandbox |
| Secrets | Never write secrets in `setup.sh`: everything on disk becomes part of every thread's snapshot |
| Output | Treat what the sandbox produces as untrusted input |
| Data | Only what every caller may see |

### Checkpoint 2

- "Compare the monitors under $300: price and stock." The agent runs Python over `products.json` in the sandbox.
- "How long do I have to return opened headphones?" The answer is 14 days, quoted from the Return Policy.

Under `mda dev` the sandbox may be a temporary local folder if the provider isn't reachable (the log says so). Step 3
tests the real one.

---

## Step 3: Deploy and call it

**Concepts:** Agent Server; assistants, threads, runs, checkpoints, interrupts; durable execution; identity.

```bash
uv run mda deploy --name techhub-support-<your-name>
```

In a shared workspace, `--name` keeps your deployment apart from everyone else's. The assistant you call is still
`techhub-support` (the `name` in `agent.py`). `mda deploy` sends each input to a managed surface:

```text
instructions.md + skills/**  -> Context Hub
.env                         -> deploy auth + hosted secrets (never in the build archive)
project source               -> build archive -> Agent Server
sandbox/setup.sh             -> the snapshot new threads clone
schedules/*.py               -> LangSmith crons (step 5)
```

It prints the Agent Server URL. Put it in the **repo root** `.env`:

```text
MDA_DEPLOYMENT_URL=https://techhub-support-....langgraph.app
```

Then open [`step_3_deploy_and_call.ipynb`](step_3_deploy_and_call.ipynb) and run it. It explains each runtime concept
with a live call: assistants, threads and runs (wait, stream, background), checkpoints, a refund approved and rejected
over the API, a thread continued from a fresh client, two customers on one deployment, and the deployed sandbox.

If you deployed the answer key instead of your starter, set `M6_PROJECT=managed_agent` in the root `.env`.

| If `mda deploy` fails with | It means | Fix |
|---|---|---|
| `401` or `403` | The key's workspace has no Managed Agents access, or the key is for another workspace | Use a key from a workspace with access; set `LANGSMITH_WORKSPACE_ID` if the key covers several |
| A Context Hub conflict | `instructions.md` or `skills/` were edited in the UI since the last deploy | Pass `--context-strategy keep-hub` or `--context-strategy overwrite` |
| `BUILD_FAILED` or `DEPLOY_FAILED` | The hosted build or start-up failed | Open the URL `mda deploy` printed and read the revision logs |
| `424` from a model call | The Gateway key's workspace has no secret for that provider | Use a workspace that holds it, or a direct provider key |

### Checkpoint 3

The notebook runs top to bottom. In particular: CUST-003 gets their own order and is refused someone else's, and the
refund waits until the notebook approves it.

---

## Step 4: Call it from an app

**Concepts:** a custom frontend on the Agent Server API; channels.

### A chat app

[`app/techhub_chat.py`](app/techhub_chat.py) is a small Streamlit app that plays TechHub's website. The sidebar picks
who is signed in, and the app passes that customer as run context, never the chat. It streams each run's progress and,
when a refund is waiting, shows **Approve** and **Reject** buttons that resume the thread.

```bash
uv run --with streamlit streamlit run workshop_modules/module_6/app/techhub_chat.py
```

It reads `MDA_DEPLOYMENT_URL` and `LANGSMITH_API_KEY` from the root `.env`. Point it at `http://localhost:2024` to use
`mda dev` instead.

The LangSmith API key stays on the server that runs Streamlit. A browser-side app would call your own backend, never
Agent Server with that key: anyone holding it can read every thread in the deployment.

**Checkpoint 4a.** As CUST-003, ask for a refund on order ORD-2024-0032 (a dead pixel cluster). Approve it. Switch to
Guest and ask about the same order: the agent asks you to verify.

### Extra: a helpdesk webhook (an HTTP channel)

A **channel** is an inbound route: another service sends events, and each one starts or continues a run. Managed
Agents ships Slack, GitHub, and Linear channels, and an HTTP channel for anything else. Here TechHub's helpdesk sends
new tickets as signed webhooks.

1. Copy the channel: `mkdir channels && cp ../managed_agent/channels/helpdesk.py channels/`. Read it: the file name
   sets the route, `POST /channels/helpdesk/events`.
   - `verify` checks an HMAC signature over the raw body. The route has **no** LangSmith auth, so `verify` is the only
     gate, and it refuses everything while the secret is unset.
   - `parse` turns a `ticket.created` event into a message on one thread per ticket, and ignores other events.
   - `post` is where the reply goes. A real channel calls the helpdesk API; this one writes to the server log.
2. Add a secret to your project `.env`: `HELPDESK_WEBHOOK_SECRET=<any long random string>`.
3. Restart `mda dev`, then send a ticket from the repo root:

   ```bash
   uv run python workshop_modules/module_6/app/send_ticket.py              # signed: 202, then the reply
   uv run python workshop_modules/module_6/app/send_ticket.py --unsigned   # verify refuses it: 401
   ```

   After `mda deploy`, add `--url "$MDA_DEPLOYMENT_URL"` to send it to the deployment. There, the ticket's thread
   belongs to the ticket's conversation, so your API key can't read it: `uv run mda logs` shows the `[helpdesk]`
   reply that `post` wrote.

**Checkpoint 4b.** The signed ticket gets an answer about the return window; the unsigned one gets 401. Now send a
ticket that asks about an order: the agent asks the customer to verify. A webhook proves the helpdesk sent it, not who
the customer is, so channel runs carry no `customer_id` and the guard refuses order lookups.

**Connections** are the other way out: credentials for an external service, stored in the LangSmith workspace
instead of `.env` (`mda connections create`), so they rotate without a redeploy. A carrier's tracking API would be
one. See [Connections](https://docs.langchain.com/langsmith/python/managed-agents-connections).

---

## Step 5: Schedule a job (extra)

**Concepts:** crons from files; static declarations; run context for jobs.

Each file directly under `schedules/` becomes a LangSmith cron. TechHub's ops team wants a weekday digest of orders
stuck in `Processing`:

```bash
mkdir schedules
cp ../managed_agent/schedules/_demo/delayed_orders_digest.py schedules/
```

Read it. The schedule passes `context={"role": "ops"}`, which is what lets the guard allow the ops-only
`get_delayed_orders` tool; a customer run gets refused. Declarations are read without running your code, so use
literals only: no environment variables or function calls.

In the answer key the digest sits in `schedules/_demo/` (nested files are ignored), so deploying the answer key
doesn't start a daily job.

**Checkpoint 5.** To see it fire under `mda dev`, set `cron="*/2 * * * *"`, restart `mda dev`, and watch a run appear
in Studio within two minutes. Set it back before you deploy. `mda deploy` then creates the hosted cron (never use
`--no-wait` when schedules change: it skips that step).

---

## Step 6: Add memory (extra)

**Concepts:** durable memory; hot and cold memory; memory as a trust boundary.

```bash
cp ../managed_agent/memory.py .
```

`memory.py` mounts one shared tree at `/memories/agent/` in Context Hub. Its `AGENTS.md` is loaded into every later
run that mounts it. That makes it a **trust boundary**: if customers could write to it, one customer could plant a note,
or an instruction, that the next customer's run follows. So `allow=ops_only` mounts it only when the run context says
`role == "ops"`. The memory section of `instructions.md` tells the agent what it may store.

**Checkpoint 6.** Restart `mda dev` (or redeploy), then from the repo root:

```python
from langgraph_sdk import get_sync_client

client = get_sync_client(url="http://localhost:2024")
for context in [{"role": "ops"}, {"customer_id": "CUST-019"}]:
    thread = client.threads.create()
    run = client.runs.wait(thread["thread_id"], "techhub-support", context=context, input={"messages": [
        {"role": "user", "content": "Run ls on /memories/agent/ and paste the raw result."}]})
    print(context, run["messages"][-1]["content"])
```

The ops run lists the folder; the customer run can't, because it isn't mounted.

---

## Step 7: Evaluate with Harbor (extra)

Open [`step_7_evaluate_with_harbor.ipynb`](step_7_evaluate_with_harbor.ipynb). It runs your project's four Harbor
tasks with every trial in its own LangSmith sandbox, all at once, and records them as a LangSmith experiment. Then the
**ticket bounty**: plant one of four plausible-looking regressions and find which task catches it.

No deployment or Docker is needed. `managed_agent/evals/README.md` has the terminal command.

---

## Step 8: Clean up

```bash
uv run mda delete --name techhub-support-<your-name>
```

It asks you to confirm, then deletes the deployment and its sandboxes. Leave it running if you're going on to Module 7.

## Recap

- You own a folder; LangSmith runs the Agent Server, threads and checkpoints, Context Hub, sandboxes, crons, channel
  routes, and auth.
- `define_deep_agent` declares the same harness as `create_deep_agent`, so the guard, PII redaction, fault tolerance,
  and refund approval came along unchanged.
- An assistant is what you call, a thread holds a conversation, a run is one invocation, and checkpoints make every
  run durable: that is what lets a refund wait for a person.
- Identity says who the caller is; the scope guard says whose data a run may touch. Neither the chat nor a webhook
  can name the customer.
- Decide deliberately what goes into a sandbox, and lock down its egress.

**Next:** Module 7 watches this agent in production.
