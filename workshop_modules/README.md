# Workshop Modules

This workshop teaches the complete AI engineering lifecycle through three progressive modules. Work through them sequentially - each builds on concepts from the previous module.

## Getting Started

1. **Start here:** Open `module_1/section_1_foundation.ipynb`
2. **Work sequentially** through sections - each builds on the previous
3. **Run all cells** - notebooks are self-contained with explanations and examples

Each notebook includes:
- 📖 Clear explanations of concepts
- 💻 Working code examples
- 🎯 Hands-on exercises
---

## Module 1: Agent Development

Build from manual tool calling to production-ready multi-agent systems.

**Section 1: Foundation** (`module_1/section_1_foundation.ipynb`)
- Manual tool calling loop with database tools
- Understanding how agents work under the hood

**Section 2: Create Agent** (`section_2_create_agent.ipynb`)
- Using `create_agent()` abstraction
- Memory with checkpointers and thread separation
- Streaming for better UX

**Section 3: Multi-Agent** (`section_3_multi_agent.ipynb`)
- Database Agent (order status, product info, pricing)
- Documents Agent (product specs, policies via RAG)
- Supervisor Agent coordinating parallel and sequential tasks

**Section 4: LangGraph HITL** (`section_4_langgraph_hitl.ipynb`)
- Customer verification with `interrupt()` for HITL
- Query classification and conditional routing
- Dynamic prompts injecting state (customer_id)
- Full integration of verification + supervisor + sub-agents

---

## Module 2: Evaluation & Improvement

Learn evaluation-driven development to systematically improve agents.

**Section 1: Baseline Evaluation** (`module_2/section_1_baseline_evaluation.ipynb`)
- Curated dataset with ground truth examples
- LLM-as-judge correctness evaluator
- Trace-based tool call counter
- Running experiments in LangSmith

**Section 2: Eval-Driven Development** (`section_2_eval_driven_development.ipynb`)
- Identified problem: Rigid DB tools → excessive tool calls
- Solution: SQL Agent with flexible query generation
- Re-evaluation showing quantitative improvement
- Composing improved agent with existing system

**Section 3: Advanced Evaluation** (`section_3_advanced_evaluation.ipynb`)
- Single-step evaluation: unit-testing isolated routing decisions
- Trajectory evaluation: verifying HITL steps, tool call sequences, and efficiency
- Run-based evaluators: traversing the LangSmith trace tree to inspect sub-agent tool calls
- Multi-turn simulation: realistic customer conversations with LLM-simulated users

**Bonus: Aligning an LLM-as-Judge** (`bonus_align_llm_judge.ipynb`)
- Measuring agreement between the Module 2 `correctness` judge and human labels on a 30-item golden set (`golden_set.json`)
- Grouping disagreements by cause with a confusion matrix and the judge's reasoning
- Fixing the rubric one rule at a time and re-measuring on the same frozen outputs

---

## Module 3: Deployment & Continuous Improvement

Deploy to production and build a data flywheel for continuous improvement.

**Section 1: Production Data Flywheel** (`module_3/section_1_production_data_flywheel.ipynb`)
- Creating deployments in LangSmith
- Setting up online evaluation (LLM-as-judge for helpfulness)
- Building annotation queues for human review
- Automation rules to capture production failures
- Complete data flywheel: production → annotation → dataset → improvement

**Section 2: SDK Interaction** (`section_2_sdk_interaction.ipynb`)
- Using LangGraph SDK to call deployed agents
- Streaming responses from production
- Handling HITL interrupts programmatically
- Building custom integrations and applications

**Section 3: CI/CD Regression Gating** (`section_3_cicd_regression_gate.ipynb`)
- Wiring the Module 2 evaluators into GitHub Actions as a merge-blocking check
- Syncing a single, git-sourced LangSmith dataset for comparable experiments across PRs
- Tracing experiments back to the PR/commit that produced them
- How offline CI gating and the online eval flywheel (Section 1) reinforce each other

---

## Module 4: Deep Agents (101 → 201)

Rebuild the TechHub support agent on the Deep Agents harness, then improve it by tuning the harness while the model stays fixed. Uses `agents/deep_support_agent.py`.

**Section 1: Deep Agents 101** (`module_4/section_1_deep_agents_101.ipynb`), a TechHub pricing research agent (`agents/pricing_research_agent.py`)
- What a deep agent is: `create_agent()` + a harness (planning, filesystem, subagents, context management)
- Provider built-in web search (no search API key) + the TechHub catalog
- Planning with `TodoListMiddleware`, saving reports to the filesystem
- Subagents: `market-researcher` and `catalog-analyst` on a smaller model; `AGENTS.md` + a `competitive-pricing` skill
- Follow-up research on the same thread, long-term memory for analyst preferences
- Human approval before any price change
- Guardrails: a research budget, a `think_tool` reflection step, numbered citations, and fault-tolerance middleware

**Section 2: Deep Agents 201: Harness Engineering** (`module_4/section_2_harness_engineering.ipynb`)
- The Module 1 supervisor as a deep agent (subagent specs instead of hand-wrapped tools)
- Context engineering: `AGENTS.md` (always loaded) vs skills (on demand) vs memory
- Routing memory with `CompositeBackend`: per-customer `/memories/`, read-only org assets
- Context quarantine: subagent tool calls never enter the main context
- Fewer tools per model call: provider tool search vs `LLMToolSelectorMiddleware`, measured on the order specialist
- Custom middleware: PII redaction (input, output, tool results), verified-customer prompt, customer-scope guard
- Fault tolerance: retries, a cross-provider fallback to Claude (with a simulated outage), and call limits
- Human-in-the-loop on refunds and filesystem permissions

**Section 3: Deep Agents 201: Orchestration and Verification** (`module_4/section_3_orchestration_and_verification.ipynb`)
- Dynamic subagents: the agent writes the dispatch loop over a support inbox
- Verification loop with `RubricMiddleware`
- Multi-model harnesses: single- vs multi-model on the same tickets
- Jev as a decision model (`langchain-typesafe`): triage the inbox with typed answers and probabilities, compare with a small LLM, route by confidence
- Jev inside the agent: a tool-safety gate that sends likely side effects to a person
- The four loops of loop engineering and where each lives in this workshop

---

## Module 5: Advanced Evaluation

Module 2's evaluation path, repeated on the Module 4 deep agent, then Harbor evals in sandboxes. Notebooks are generated by `scripts/notebook_builders/build_module5.py`.

**Section 1: Baseline Evaluation** (`module_5/section_1_baseline_evaluation.ipynb`)
- Module 2's 12 examples plus a cross-customer question (`module_5/baseline_dataset.json`)
- A target function that signs the customer in: customer ID from the email, passed as run context
- Correctness, total tool calls, and order-specialist tool calls

**Section 2: Eval-Driven Development** (`module_5/section_2_eval_driven_development.ipynb`)
- A customer-scoped SQL tool (`query_my_orders`) instead of a raw `execute_sql`
- `create_deep_support_agent(order_tools="sql")`, re-evaluated on the same dataset and compared

**Section 3: Aligning the Judge** (`module_5/section_3_align_llm_judge.ipynb`)
- A 33-item golden set of the deep agent's own answers with human labels (`module_5/golden_set.json`)
- Measure the Sections 1–2 judge against the labels, then add one rubric rule per cause of disagreement, with a hold-out
- The aligned judge is saved as `deep_agent_correctness_evaluator` in `evaluators/`

**Section 4: Jev as a Judge** (`module_5/section_4_jev_as_judge.ipynb`)
- Section 3's labeled answers graded by Jev, TypeSafe's decision model: a state, typed questions, and a threshold
- The aligned rubric as three questions, a threshold chosen on the rule items with the hold-out checked, and a cascade to the aligned LLM judge for the uncertain middle
- Jev vs the LLM judges on agreement, speed, and tokens; the same evaluator in the LangSmith UI
- Needs a Jev key (see Model access in the README); without one, the Jev cells show recorded results

**Section 5: Harbor Evals** (`module_5/section_5_harbor_evals.ipynb`)
- Environment evals: the managed agent in a fresh LangSmith sandbox, graded on its saved run state
- Building a task spec-first, testing the verifier (local fixtures and the oracle), and breaking the agent on purpose

---

## Module 6: Deploying Agents into Production

Put the Module 4 agent into production with LangSmith Managed Agents (formerly Managed Deep Agents). A stepped walkthrough of `managed_agent/`: follow [`module_6/README.md`](module_6/README.md). Every step runs as written and ends with a checkpoint. Needs a LangSmith workspace with Managed Agents access. Core steps take about an hour (90 minutes with slides); steps 5 to 7 are extras for a two-hour session.

1. **Read and run the agent**: `define_deep_agent`, instructions and skills, the scope guard, refund approval, `mda dev`
2. **Its sandbox**: a per-thread sandbox with public data only and a default-deny egress list
3. **Deploy and call it** (`module_6/step_3_deploy_and_call.ipynb`): Agent Server runtime concepts (assistants, threads, runs, checkpoints, interrupts, durable execution) and identity, with two customers on one deployment
4. **Call it from an app**: a Streamlit chat app with refund approval; extra: a signed helpdesk webhook through an HTTP channel
5. **Schedule a job** (extra): a weekday ops digest as a cron
6. **Add memory** (extra): shared agent memory, mounted for ops runs only
7. **Evaluate with Harbor** (extra, `module_6/step_7_evaluate_with_harbor.ipynb`): four tasks in parallel LangSmith sandboxes
8. **Clean up**

---

## Module 7: Monitoring, Governance & Self-Improvement

The hill-climbing loop of Module 4 on one synthetic day of production traffic of the deep support agent: 260 traces with five planted problems. Every notebook runs with no API key and no network, and calls no model on its default path. With a LangSmith key, cells you switch on upload the day to your workspace and send the same steps there. Notebooks are generated by `scripts/notebook_builders/build_module7.py`. The data comes from `scripts/module7_seed.py`, and `workshop_modules/module_7/data/answers.json` holds every checked answer.

**Section 1: Online Evals, Alerts and Routing** (`module_7/section_1_online_evals_and_alerts.ipynb`)
- Three signals (errors, user scores, reading traces) and what each one misses
- A code evaluator that finds the wrong return-window answers that raised no error
- Filters and sampling: what you pay for and what you miss
- An alert threshold that the background errors cannot reach
- Routing flagged runs to an annotation queue for review

**Section 2: Insights** (`module_7/section_2_insights.ipynb`)
- How Insights groups conversations into categories and subcategories, read from a sample report of the same day
- Silent failures have a 0% error rate: one claim of the report checked against the traces
- Deciding what each finding should become, and turning a subcategory into dataset examples

**Section 3: Engine** (`module_7/section_3_engine.ipynb`)
- What Engine reads, and whether the TechHub traces carry it
- An issue board checked against its evidence, and triage of each issue
- A test case with two assertions, and how to prove the proposed fix

**Section 4: LLM Gateway and Governance** (`module_7/section_4_gateway_and_governance.ipynb`)
- An email address that a customer typed, still in the stored traces, and trace masking that removes it before upload
- How a model call finds the LLM Gateway, and what a spend, rate or model access block looks like to the agent
- Which control stops which of the day's five problems; the audit log, roles and Custom Apps
- The optional live Gateway cell is the only cell in the module that can spend model tokens; it needs a Gateway key and its flag switched on

**Bonus: Support QA review desk** ([notebook](module_7/bonus_support_qa_review_desk.ipynb))
- Build a Custom App so a support lead can review agent replies and record feedback without navigating traces or evaluations
- Practice the reviewer handoff offline, or deploy to a Plus or Enterprise training workspace and verify feedback on the original run
- Regenerate with `uv run python scripts/notebook_builders/build_support_qa.py`

---

## Key Concepts Covered

### Agent Development
- Tool calling and agent loops
- Multi-agent systems with supervisor pattern
- Sub-agent coordination (parallel & sequential)
- State management and memory
- Human-in-the-loop with interrupts

### Evaluation & Testing
- Offline evaluation with LangSmith
- LLM-as-judge evaluators
- Trace-based metrics
- Experiment comparison
- Evaluation-driven development workflow

### Deployment & Production
- LangSmith deployments and revisions
- Online evaluation and monitoring
- Annotation queues and human review
- Automation rules for continuous improvement
- SDK integration for custom applications

### Monitoring & Governance
- Code evaluators, alerts and routing on production traces
- Insights reports and Engine issues
- Trace masking and LLM Gateway policies

### Best Practices Throughout
- Factory functions for agent reusability
- Separation of dev (checkpointer) vs. deploy (platform-managed)
- Dynamic prompts with state injection
- Structured outputs with Pydantic
- Streaming for better UX

---

**Ready to begin?** Open `module_1/section_1_foundation.ipynb` and start building! 🚀

