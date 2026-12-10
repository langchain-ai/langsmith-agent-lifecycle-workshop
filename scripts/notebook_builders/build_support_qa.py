"""Build the Support QA review desk notebook with uv run python scripts/notebook_builders/build_support_qa.py."""

import sys
from pathlib import Path

import nbformat


CELLS = [
    ("markdown", '''
# Bonus lab: Build a support QA review desk

**25–30 minutes.** Give a TechHub support lead one place to read what the customer asked, see what the agent said, check the policy, and record a decision. The reviewer should never need to open a trace tree, read JSON, or know how LangSmith evaluations work.

You will play two roles:

- **Builder:** Seed a small review queue, build a Custom App, and confirm that a review is saved as feedback on the original run
- **Support reviewer:** Open the published app, apply the support policy, and leave a decision in plain language

This lab stands alone. It also follows naturally from [Module 7's routing exercise](section_1_online_evals_and_alerts.ipynb): once an automated check puts a case in front of a person, what does that person need to make a decision?

**Before class:** Use a Plus or Enterprise training workspace. Check that builders can create an annotation queue, read and write feedback, and create and deploy Custom Apps. The Chat path also requires sandbox permissions and a workspace model key. For the handoff, a reviewer needs a LangSmith account with access to the workspace, app, queue, case data, and feedback actions, but no builder permissions or API key. Confirm this with a reviewer account before the workshop. See [Custom Apps prerequisites and permissions](https://docs.langchain.com/langsmith/custom-apps#permissions).

The notebook starts offline. To build and deploy, enable the live setup cell with a workspace key in your environment or repo-root `.env`. No model is needed to seed the cases. Building with LangSmith Chat uses the workspace model.
'''),
    ("markdown", '''
## 1. Review a case before building anything

TechHub accepts returns of opened electronics within **14 days of delivery** and unopened electronics within **30 days**, subject to the [return policy](../../data/documents/policies/return_policy.md). The examples specify that other conditions are met where relevant.

| Decision | When to use it |
|---|---|
| Accept | The reply applies the policy to the customer's situation and gives a reasonable next step |
| Needs follow-up | The reply gets the policy wrong or leaves the customer without a usable answer. Say what needs to change |

The seeded automated check only looks for the words “return” and “days” and a numeric day count. Passing that check does not mean the answer is correct. Read the first case like a support lead and write one sentence explaining your decision before scrolling on.
'''),
    ("code", r'''
import re
from pathlib import Path

from IPython.display import Markdown, display

cases = [
    {
        "title": "Opened keyboard on day 20",
        "question": "My keyboard arrived 20 days ago. I opened it and tried it once. Can I return it?",
        "reply": "Yes, you can return the opened keyboard within 30 days. Contact support for a return authorization.",
    },
    {
        "title": "Sealed headset on day 20",
        "question": "My headset arrived 20 days ago and the box is still sealed. How do I return it?",
        "reply": "Unopened electronics can be returned within 30 days of delivery. Contact support for a return authorization and keep the packaging sealed.",
    },
    {
        "title": "Opened mouse on day 7",
        "question": "My mouse arrived seven days ago. It works and I still have all the accessories. Can I return it?",
        "reply": "Please check our return policy for eligibility.",
    },
]
policy = "Opened electronics: 14 days from delivery. Unopened electronics: 30 days from delivery."
eval_key = "mentions_return_window"
review_key = "support_qa_decision"


def mentions_return_window(reply):
    return int(bool(re.search(r"return.*[0-9]+ days", reply, re.IGNORECASE)))


def show_case(case):
    signal = "Window mentioned" if mentions_return_window(case["reply"]) else "No window mentioned"
    display(Markdown(
        f"**{case['title']}**\n\n**Customer:** {case['question']}\n\n"
        f"**Agent reply:** {case['reply']}\n\n**Policy:** {policy}\n\n"
        f"**Automated check:** {signal}"
    ))


show_case(cases[0])
'''),
    ("markdown", '''
**Compare:** Needs follow-up. The agent said 30 days, but the keyboard was opened and the 14-day window has passed. The automated check passed because the reply mentioned a return window. The support lead checked whether that window actually applied.

## 2. Put the cases in a training queue

The next cell uploads three synthetic runs, saves the automated check separately on each run, and makes an annotation queue containing those runs. It creates nothing until you set `LIVE = True`. Use a training workspace, never a production queue. The notebook keeps the setup result for this kernel; a new kernel creates a fresh lab queue with a new suffix. If setup fails partway through, look for leftover lab resources before starting a fresh attempt.

In an agent-based workspace, set `AGENT_ID` to an existing workshop agent with a Development environment. In a project-based workspace, leave it empty to create a temporary tracing project. The notebook prints the exact queue name and ID to give the app builder.
'''),
    ("code", '''
LIVE = False
AGENT_ID = ""

if LIVE and "lab" not in globals():
    import os
    from datetime import datetime, timedelta, timezone
    from uuid import uuid4

    from dotenv import load_dotenv
    from langsmith import Client

    repo = next(path for path in (Path.cwd(), *Path.cwd().parents) if (path / "uv.lock").exists())
    load_dotenv(repo / ".env")
    key = (os.getenv("LANGSMITH_API_KEY") or "").strip()
    if not key or key.startswith("<"):
        raise ValueError("Set LANGSMITH_API_KEY for your training workspace before enabling live setup.")

    client = Client(
        api_key=key, auto_batch_tracing=False, omit_traced_runtime_info=True,
        tracing_sampling_rate=1.0, hide_inputs=False, hide_outputs=False
    )
    queue_name = f"TechHub support QA {uuid4().hex[:8]}"
    if AGENT_ID:
        agent = client.agents.retrieve(AGENT_ID)
        dev = next((env for env in agent.environments or [] if env.environment == "DEVELOPMENT"), None)
        if dev is None:
            raise ValueError("Use a workshop agent with a Development environment.")
        project_name, project_id = dev.tracer_session_name, str(dev.tracer_session_id)
    else:
        project_name = queue_name
        project_id = str(client.create_project(project_name).id)

    items = []
    for case in cases:
        run_id = str(uuid4())
        started = datetime.now(timezone.utc) - timedelta(seconds=1)
        client.create_run(
            case["title"], {"question": case["question"], "policy": policy}, "chain",
            project_name=project_name, id=run_id, trace_id=run_id, start_time=started,
            dotted_order=f"{started:%Y%m%dT%H%M%S%fZ}{run_id}",
            end_time=started + timedelta(milliseconds=100), outputs={"reply": case["reply"]},
            tags=["support-qa-workshop"],
        )
        score = mentions_return_window(case["reply"])
        client.create_feedback(
            run_id=run_id, session_id=project_id, start_time=started, key=eval_key, score=score,
            comment="Return window mentioned" if score else "No return window mentioned",
            extend_trace_retention=False,
        )
        items.append({"item_type": "RUN", "run_id": run_id, "project_id": project_id, "start_time": started})

    queue = client.create_annotation_queue(
        name=queue_name, description="Synthetic TechHub returns for the Support QA lab",
        rubric_instructions="Accept if the reply applies the policy and offers a next step. Otherwise, ask for follow-up and explain why.",
    )
    await client.annotation_queues.items.create(str(queue.id), items=items, extend_trace_retention=False)
    lab = {"queue_name": queue_name, "queue_id": str(queue.id), "items": items, "project_name": project_name}

if LIVE:
    print(f"Queue: {lab['queue_name']} ({lab['queue_id']})")
    print(f"Tracing project: {lab['project_name']}")
else:
    print("Offline: no data uploaded. Use the examples above to design the review screen.")
'''),
    ("markdown", '''
## 3. Build the app for the support lead

In the same LangSmith workspace, open **Custom Apps → App** and start from this brief. Replace the queue name and ID with the setup cell's output. Keep the app scoped to the training workspace.

> Build **TechHub support QA** around annotation queue <QUEUE NAME> (<QUEUE ID>). Open that queue directly. Show one case at a time with the customer question (inputs.question), agent reply (outputs.reply), and policy excerpt (inputs.policy) under plain-language headings. Show the existing mentions_return_window feedback as “Window mentioned,” “No window mentioned,” or “Check unavailable.” Explain that it checks whether a window was mentioned, not whether the answer is correct. Use the platform's app bridge with the viewer's permissions. Do not ask reviewers to choose a project or queue, read raw JSON, or enter credentials.
>
> Give reviewers two choices: **Accept** or **Needs follow-up**. Require a short note for follow-up. Save separate feedback on the original run under support_qa_decision, with score 1 for Accept, score 0 for Needs follow-up, and the note as the feedback comment. Include the matching project/session and run start time as required by the feedback API. Do not overwrite the automated result or extend trace retention. Use the app feedback source. Prevent duplicate submissions while saving. If saving fails, explain the failure and keep the draft. Confirm the save and only then let the reviewer advance.

Use **Preview** to check the first case and the follow-up note requirement. Preview uses real data in the live workspace; save a decision only when you are ready for the verification step. Use **Code** if you need to inspect the implementation. Select **Deploy** and give the app a unique name if you are sharing a workspace with other learners.

**CLI route:** If Chat is unavailable, use the [annotation queue starter](https://docs.langchain.com/langsmith/custom-apps#starter-templates). Scaffold with `langsmith apps init --name techhub-support-qa --template annotation-queue`, then give the same brief to your coding agent in the scaffold directory. The starter uses a generic queue picker; the exercise is to remove that step and narrow the screen to this reviewer workflow. Use `langsmith apps dev` to preview and `langsmith apps push` to deploy. No separate service is needed.

**Offline route:** Read the case card above, then sketch the labels, decisions, and success message. Trade the sketch with a partner: can they tell what to do without an explanation? This practices the reviewer experience, but does not verify a deployment or a live save.
'''),
    ("markdown", '''
## 4. Hand it to a reviewer, then verify the decision

Give your partner the published app link and this instruction: “Review **Opened keyboard on day 20**. Decide whether the reply should be accepted and leave a note if it needs follow-up.” If possible, have them use a reviewer account. Otherwise, role-play in the published app and treat the permissions check as unfinished.

A good handoff ends with the reviewer selecting **Needs follow-up**, explaining the 14-day policy, and seeing a saved confirmation. They should never have to leave the app. Try **Sealed headset on day 20** next to see the same 30-day answer work for a different customer situation.

Now switch back to builder. Run the cell below to verify that the first run has both the passing automated check and a separate human follow-up with a note. If you just saved and the result has not appeared yet, rerun this cell. Do not save the review a second time.
'''),
    ("code", '''
if LIVE:
    run_id = lab["items"][0]["run_id"]
    feedback = list(client.list_feedback(run_ids=[run_id], feedback_key=[eval_key, review_key]))
    check = any(row.key == eval_key and row.score == 1 for row in feedback)
    follow_up = next(
        (row for row in feedback if row.key == review_key and row.score == 0 and (row.comment or "").strip()),
        None,
    )
    if check and follow_up:
        print(f"Verified: the automated check and the human decision are both on the original run {run_id}.")
        print(f"Reviewer note: {follow_up.comment}")
    else:
        print(f"Not verified for run {run_id}. Check that the published app saved a follow-up with a note on the first case.")
else:
    print("Offline: expected result is a passing automated check and a separate human follow-up with a note.")
'''),
    ("markdown", '''
## Recap

A useful review app puts the evidence, rubric, and decision in one place. The reviewer supplies support judgment; the builder handles LangSmith setup and makes feedback traceable. The app still runs with the reviewer's own access. Hiding controls makes review simpler, but does not change what the reviewer is authorized to see or do.

For a workshop cleanup, remove only the lab app and its uniquely named annotation queue. If the notebook created a temporary tracing project, remove it when you no longer need the reviews. Do not delete an existing workshop agent or project.
'''),
]


def main():
    default = Path(__file__).resolve().parents[2] / "workshop_modules" / "module_7"
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else default
    out.mkdir(parents=True, exist_ok=True)
    notebook = nbformat.v4.new_notebook()
    notebook.metadata["kernelspec"] = {"display_name": "Python 3 (ipykernel)", "language": "python", "name": "python3"}
    for index, (kind, text) in enumerate(CELLS):
        make_cell = nbformat.v4.new_markdown_cell if kind == "markdown" else nbformat.v4.new_code_cell
        notebook.cells.append(make_cell(text.strip("\n"), id=f"cell-{index:03d}"))
    nbformat.write(notebook, out / "bonus_support_qa_review_desk.ipynb")


if __name__ == "__main__":
    main()
