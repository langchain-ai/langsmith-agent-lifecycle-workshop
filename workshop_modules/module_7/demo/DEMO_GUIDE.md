# Module 7 live demo: TechHub in production

This guide runs Module 7 as a 90-minute live session on the TechHub support agent. The notebooks teach each idea on a seeded day of production traffic. This guide shows the same day in the LangSmith UI: online evaluators, Insights, LangSmith Chat, the LLM Gateway and a Custom App.

The story is the same throughout. On the seeded day, TechHub shipped app version 1.5.0, and the agent started telling customers that opened or used products have a 30-day return window. Nothing errored and almost no one clicked thumbs-down. The session shows how each LangSmith feature finds and handles that failure.

## What you need

| Need | Why |
|---|---|
| A LangSmith workspace on the Plus or Enterprise plan | Insights needs Plus or Enterprise. Custom Apps need Enterprise (Plus includes one app) |
| `LANGSMITH_API_KEY` in `.env` | The setup script and the notebooks write to that workspace |
| A model key the workspace can use (**Settings > Secrets**) | Insights and the LLM-as-judge evaluator call models with it. Either an `OPENAI_API_KEY` secret, or a Gateway key secret (`LC_GATEWAY_KEY`) used by model configurations whose base URL is the LLM Gateway. The setup script uses the `gpt-5-mini-gateway` configuration for the judge, and a `gpt-5.5-gateway` configuration (both Insights rows on) for Insights when it exists |
| The `langsmith` CLI | Starts Insights from the setup script and pushes the Custom App |
| Node.js 22.12 or later | Builds the Custom App |
| Gateway policy rights (`organization:gateway:manage`) | Optional: only to create spend, rate or data policies live. Without it, show the Policies tab and the saved blocked responses in Section 4 |

Use a workspace you own for the demo, not a shared or customer one. The setup script writes traces, scores, a queue and rules.

## The day before

1. **Seed the workspace and start Insights.** From the repository root:

   ```bash
   uv run python workshop_modules/module_7/demo/setup_live_demo.py
   ```

   To use another project, set `LANGSMITH_PROJECT` in `.env` first. The script then names the review queue `<project>-return-window-review`. Rebuild the Custom App with `VITE_M7_PROJECT` and `VITE_M7_QUEUE` set to match.

   This uploads the seeded day (260 traces, 170 user scores) to the project `techhub-deep-agent-production`, scores it with the `wrong_return_window` evaluator, fills the review queue, attaches two automation rules and starts an Insights configuration from `insights.json`. Every step skips what already exists, so it is safe to run again. Run it with `--check` to see what is in place without writing anything.

2. **Check that Insights finished.** The first build takes up to 30 minutes. Open the project, then **Insights**, or run:

   ```bash
   langsmith insights list --project techhub-deep-agent-production
   ```

3. **Build and push the Custom App** (Enterprise):

   ```bash
   cd workshop_modules/module_7/demo/techhub-monitor
   npm install
   npm run typecheck && npm run build
   langsmith apps push --name techhub-monitor
   ```

   It appears under **Custom Apps** in the sidebar. `langsmith apps dev` runs it locally against your workspace if you want to look first. See `techhub-monitor/context.md` for what it reads.

4. **Rehearse the UI steps below once.** Time the Custom App chat build, and ask LangSmith Chat one question, so neither is a surprise.

## Just before you present

```bash
uv run python workshop_modules/module_7/demo/setup_live_demo.py --send-live
```

This sends 4 fresh return-window traces, 2 of them wrong. The online evaluator scores them within a minute or two, and the routing rule adds the 2 wrong ones to the review queue. You then have live scores to show, not only back-dated ones.

## Run of show (90 minutes)

The slides are `workshop_modules/module_7/slides/monitoring-governance-deck.html` (press **N** for speaker notes, **G** for the slide grid). Slide 5, "Release day: what happened", is the story the whole session follows.

| Time | Slides | Demo |
|---|---|---|
| 0:00 to 0:08 | Title, agenda, lifecycle, the production loop | Open the TechHub project and show the day: traffic, the error burst, two app versions |
| 0:08 to 0:30 | Monitor: online evals, from score to action, cost | Demo 1 |
| 0:30 to 0:48 | Understand: Insights | Demo 2 |
| 0:48 to 0:55 | (agenda) Ask: LangSmith Chat | Demo 3 |
| 0:55 to 1:12 | Govern: LLM Gateway and data controls | Demo 4 |
| 1:12 to 1:22 | Chat and Custom Apps | Demo 5 |
| 1:22 to 1:30 | Putting it together, get started, Q&A | none |

If time is short, Insights first and online evaluators second also works: Insights finds the problem no one asked about, then you write a check for it.

### Demo 1: online evaluators, rules and the review queue

**Where to find it.** In a workspace organized by agents, the seeded project is the agent `techhub-deep-agent-production`, environment **Production**: pick the agent in the agent switcher, then **Tracing**. Set the time range to **the last 7 days**; the seeded day is older than the default view. In a project-based workspace, open the tracing project of the same name.

1. Open the agent's Production traces. Point out that the error rate looks healthy apart from one burst.
2. **Online Evaluators** tab: two evaluators are attached.
   - `wrong_return_window` (code): the function in `evaluators/online_evaluators.py`. No model, so it can score every trace for free.
   - `techhub_policy_hallucination` (LLM-as-judge): built from the **Hallucination** template, with TechHub's return policy as the context. It runs on gpt-5-mini **through the organization's LLM Gateway**, and it was backfilled over the past traces when it was attached.
3. In the runs table, add the `wrong_return_window` and `policy_hallucination` feedback columns. Filter to `wrong_return_window` = 1: all flagged traces are on app version 1.5.0, and the judge agrees. Open one and read the judge's comment next to the reply.
4. Show the 4 traces sent with `--send-live`: both evaluators scored them minutes ago.
5. **Automations** tab: the `route-wrong-return-window-to-review` rule sends flagged traces to the queue. Open the queue `techhub-deep-agent-return-window-review`, review one item, correct the answer and add it to a dataset. That example is now a regression test.
6. Optional: open the judge's prompt in Prompt Hub (`techhub-policy-hallucination`) to show the template and the policy context, and create an alert on either feedback key.

Say: a code evaluator checks the failure you already know about, cheaply, on every trace. The LLM judge checks every policy claim against the policy, so it also catches mistakes nobody wrote a check for. Cost stays low with filters, sampling and code checks; LLM judges have a weekly spend limit, and when it is reached the evaluator pauses and the skipped runs are not backfilled. Because the judge calls its model through the Gateway, its spend and policies are governed like any other model call.

Notebook fallback: Section 1, §2 to §6.

### Demo 2: Insights

1. Project > **Insights** > open "TechHub support: what customers ask and where the agent fails".
2. Read the summary top down, then the categories. Categories are model output, so the names vary between builds.
3. Find the return-eligibility category: it shows a **0% error rate** but contains the wrong 30-day answers. Open its traces.
4. Compare with the online evaluator: Insights found the failure without being told what to look for. The evaluator then catches every new case.

Say: Insights tells you what users are doing and where the agent struggles. Online evaluators measure what you already know to check. On self-hosted LangSmith, continuous Insights needs v0.18 or later with SmithDB; other installations get batch reports.

Notebook fallback: Section 2, §2 to §5 (sample report).

### Demo 3: LangSmith Chat

Open Chat (bottom right of the project) and ask:

- "Which kinds of question did the support agent get wrong in the last two days, and on which app version?"
- "Show me threads where the agent promised a 30-day return on an opened product."
- "Compare the error rate of app version 1.4.0 and 1.5.0."

Say: Chat reads the same traces, so anyone on the team can ask questions without writing filters.

### Demo 4: the LLM Gateway and data controls

1. Notebook Section 4, §1: a customer email address in yesterday's traces. §3: mask it in the client before it is traced. To show it in the UI as well, run `uv run python workshop_modules/module_7/demo/send_masked_trace.py` beforehand. It sends the same conversation twice to the project `techhub-masking-demo`, once as is and once masked before upload, so you can open the two runs side by side.
2. Section 4, §5: the saved responses of a spend block (402), a rate block (429) and a model block (403), and how the agent handles each.
3. Set `GATEWAY_LIVE = True` in Section 4 and run the cell: one call through the Gateway. Open its trace and show the gateway step next to the agent's own runs.
4. UI: **LLM Gateway** > **Policies** (spend, rate, model access, data), **Usage**, and the **Simulator**.

Say: provider keys stay in LangSmith, and every policy event is on a trace. Only create policies live if you are an organization admin of a demo organization: a spend cap or data policy at organization or workspace scope applies to everyone in it. PII redaction needs an entitlement that is off by default.

### Demo 5: Custom Apps

1. Open **Custom Apps** > `techhub-monitor`. It shows the TechHub project's traces, error rate, flagged answers and open review items, then two tables: by app version and by Insights category. The return-eligibility row is marked "Silent failure: 0 errors".
2. Build one live with LangSmith Chat, for example: "Build an app that shows the wrong_return_window score by app version for techhub-deep-agent-production over the last 7 days." Show the preview, then publish.

Say: Custom Apps run inside LangSmith with the viewer's own permissions, so each person sees only the data they may see.

## If something fails

| Problem | What to do |
|---|---|
| No scores on the `--send-live` traces after a few minutes | Show the back-dated scores and the Section 1 notebook. Online rules score new traces only |
| Insights still building | Use Section 2 with the sample report, and come back to the UI at the end |
| No Gateway access | Show Section 4 §5 (saved responses) and the docs pages below |
| No Custom Apps (not Enterprise) | Show `techhub-monitor/src` and explain it, or skip to wrap-up |
| No network or no key | Every notebook runs with no key and no network |

## Videos and guides

Watch before the session:

| Topic | Resource |
|---|---|
| Online evaluators | "Online Evaluations" in the LangChain Academy course [Introduction to LangSmith](https://academy.langchain.com/courses/intro-to-langsmith) |
| The whole lifecycle, live | [Live demo: how to accelerate the agent development lifecycle](https://events.langchain.com/on-demand/528855a6-3d90-4ee5-9952-bd91be7ea2ad) |
| Gateway and governance | [Building governed agents](https://events.langchain.com/register/building-governed-agents/) (webinar) and [Customer AMA: Interrupt launches in action](https://events.langchain.com/on-demand/d45c0a7f-653d-4ad0-9165-9f525ef9272f) |
| Talks and keynotes | [Interrupt recordings](https://interrupt.langchain.com/recordings) |

Read:

| Topic | Docs and posts |
|---|---|
| Online evaluators, rules, alerts | [LLM-as-judge online evaluators](https://docs.langchain.com/langsmith/online-evaluations-llm-as-judge), [Code evaluators](https://docs.langchain.com/langsmith/online-evaluations-code), [Automation rules](https://docs.langchain.com/langsmith/rules), [Alerts](https://docs.langchain.com/langsmith/alerts), [Evaluator spend](https://docs.langchain.com/langsmith/evaluator-spend), [Annotation queues](https://docs.langchain.com/langsmith/annotation-queues) |
| Insights | [Insights](https://docs.langchain.com/langsmith/insights), [Batch reports (self-hosted)](https://docs.langchain.com/langsmith/insights-batch-reports) |
| LangSmith Chat | [Chat](https://docs.langchain.com/langsmith/chat) |
| LLM Gateway | [Overview](https://docs.langchain.com/langsmith/llm-gateway), [How it works](https://docs.langchain.com/langsmith/llm-gateway-how-it-works), [Spend policies](https://docs.langchain.com/langsmith/llm-gateway-spend-policies), [Data policies](https://docs.langchain.com/langsmith/llm-gateway-data-policy), [Introducing LLM Gateway](https://www.langchain.com/blog/introducing-llm-gateway) |
| Data and audit | [Mask inputs and outputs](https://docs.langchain.com/langsmith/mask-inputs-outputs), [Audit logs](https://docs.langchain.com/langsmith/audit-logs) |
| Custom Apps | [Custom Apps](https://docs.langchain.com/langsmith/custom-apps), [Introducing Custom Apps](https://www.langchain.com/blog/langsmith-custom-apps) |
| Self-hosted availability | [Self-hosted features](https://docs.langchain.com/langsmith/self-hosted#features) |

## Prep checklist

- [ ] `setup_live_demo.py --check` shows every item in place
- [ ] Insights build finished, and you have opened it in the UI once
- [ ] `techhub-monitor` pushed and opened once
- [ ] Chat answered one TechHub question
- [ ] Section 4 run once with `GATEWAY_LIVE = True`
- [ ] The deck opened in a browser, notes checked with **N**
- [ ] `setup_live_demo.py --send-live` run 5 to 10 minutes before you start
