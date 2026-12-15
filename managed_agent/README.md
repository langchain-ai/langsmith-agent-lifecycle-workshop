# TechHub Support Agent: LangSmith Managed Agent (Module 6)

The Module 4 deep agent (`agents/deep_support_agent.py`) as a [LangSmith Managed Agent](https://docs.langchain.com/langsmith/python/managed-agents-overview) (formerly Managed Deep Agents; the CLI is still `mda`). This folder is its own project with its own `pyproject.toml`.

> Managed Agents is in beta on LangSmith Cloud (GCP US by default, plus GCP EU, GCP APAC, AWS US, and Azure US; the Tool Gateway isn't available on Azure US), Bring Your Own Cloud (CLI and SDK 0.10 or later), and self-hosted LangSmith v0.18 or later (0.11 or later). On Cloud, set `LANGSMITH_ENDPOINT` before the first deploy to pick a non-default region. This project pins `managed-deepagents==0.11.3`.

This is the **answer key** for Module 6. Learners build it step by step in `managed_agent_starter/`, following
[`workshop_modules/module_6/README.md`](../workshop_modules/module_6/README.md).

## Run it

```bash
cd managed_agent
uv sync               # includes the `mda` CLI at the pinned version: run it as `uv run mda`
cp .env.example .env   # LANGSMITH_API_KEY + ONE credential option:
                       #   A: OPENAI_API_KEY and/or ANTHROPIC_API_KEY
                       #   B: LANGSMITH_GATEWAY_API_KEY (LLM Gateway; workspace provider secrets)
                       #      workspace-scoped key; aliases LANGSMITH_API_KEY_GATEWAY / LC_GATEWAY_KEY
uv run mda dev       # local: compiles, builds the sandbox snapshot, serves Studio
uv run mda deploy    # hosted: prints the Agent Server URL -> set MDA_DEPLOYMENT_URL in the repo .env
uv run mda delete    # tear down when finished (asks to confirm)
```

Pass the verified customer as run context, for example `{"customer_id": "CUST-003"}`.

After editing this project, regenerate the starter: `uv run python scripts/make_module6_starter.py` from the repo
root.

## Layout

| Path | Role |
|---|---|
| `agent.py` | `define_deep_agent(...)`: model, tools, subagents (small model), middleware, refund approval |
| `model.py` | `resolve_model()`: `DEEP_AGENT_MODEL` → OpenAI key (gpt-5.4) → Anthropic key (Claude Sonnet 5.5) → LLM Gateway (`langsmith:openai/gpt-5.4`). `resolve_small_model()` and `resolve_fallback_models()` follow the same route |
| `instructions.md`, `skills/` | System prompt and skills, synced to Context Hub |
| `memory.py` | Agent memory, mounted for `role == "ops"` runs only (`MemoryLayer(allow=ops_only)`) |
| `sandbox/` | Per-thread LangSmith sandbox with a default-deny egress allowlist; `setup.sh` loads public docs and the product catalog |
| `identity.py` | Callers authenticate with a LangSmith API key |
| `channels/helpdesk.py` | HTTP channel for signed helpdesk webhooks (`HELPDESK_WEBHOOK_SECRET`); channel runs get no verified customer |
| `tools/support.py` | Parameterized SQL tools over `data/techhub.db` |
| `middleware/customer_scope.py` | Verified-customer prompt and customer-scope guard (sync and async). Identity claims win over run context |
| `middleware/fault_tolerance.py` | Retries, a fallback chain (`resolve_fallback_models()`: Claude Sonnet 5.5, then the small model), and call limits |
| `schedules/_demo/` | Parked weekday digest. Move it to `schedules/` to provision the cron |
| `evals/` | Harbor evals: `harbor-job.json` + 4 tasks (own-order status, cross-customer refusal, return-policy grounding, refund approval). See `evals/README.md` |

Customer data is deliberately **not** in the sandbox: code execution would bypass the tool-level guard.
