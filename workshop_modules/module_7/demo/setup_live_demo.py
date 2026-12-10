"""Set up the Module 7 live demo in your LangSmith workspace, on the TechHub support agent.

Run from the repository root, with a LangSmith key in `.env`:

    uv run python workshop_modules/module_7/demo/setup_live_demo.py              # everything
    uv run python workshop_modules/module_7/demo/setup_live_demo.py --send-live  # just before you present
    uv run python workshop_modules/module_7/demo/setup_live_demo.py --check      # report only, writes nothing

What it puts in the workspace, in the project `techhub-deep-agent-production`:

1. The seeded production day: 260 traces and 170 user scores (skipped when already uploaded).
2. The `wrong_return_window` scores on those traces (skipped when the project already has them).
3. The review queue `techhub-deep-agent-return-window-review`, filled with the flagged traces
   (skipped when a queue of that name exists).
4. Two automation rules: the `wrong_return_window` code evaluator on new traces, and a rule that
   sends flagged traces to the review queue (each skipped when a rule of that name exists).
5. The LLM-as-judge evaluator `techhub_policy_hallucination` (llm_judge.py): a prompt in Prompt Hub, a gpt-5-mini
   model configuration through the LLM Gateway, the workspace evaluator, and its attachment to the project
   with a backfill, so it scores past traces as well as new ones (skipped when its rule exists).
6. An Insights configuration from `insights.json`, started once with the LangSmith CLI
   (skipped when a configuration of that name exists, or when the `langsmith` CLI is not installed). When the
   workspace has the model configuration `gpt-5.5-gateway` (or M7_INSIGHTS_MODEL_CONFIG) with both Insights rows
   on, Insights uses it for both of its models, so its calls go through the LLM Gateway.
7. Thread idle time 120 seconds on the project, the shortest LangSmith allows.
   The first build takes up to 30 minutes, so run this well before the session.

`--send-live` sends 4 fresh return-window traces, 2 of them wrong, so the online evaluator has new
traffic to score while you present. It writes model-free synthetic data only; no model is called,
except by Insights, which bills the workspace's model key.

Every step is safe to run again. Nothing is deleted.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = next(p for p in [Path(__file__).resolve(), *Path(__file__).resolve().parents] if (p / "config.py").exists())
sys.path.insert(0, str(REPO_ROOT))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(REPO_ROOT / ".env")
os.environ.setdefault("LANGSMITH_TRACING", "false")  # this script writes data directly; it traces nothing itself

from evaluators import WRONG_RETURN_WINDOW_SOURCE, wrong_return_window_evaluator  # noqa: E402
from utils.langsmith_links import setup_langsmith  # noqa: E402
from utils.monitoring_local import apply_evaluator, select  # noqa: E402
from utils.monitoring_rest import code_evaluator_rule, create_rule_once, list_rules, queue_rule  # noqa: E402
from utils.trace_seeding import load_seed, root_runs, trace_key  # noqa: E402
from utils.trace_upload import (  # noqa: E402
    DEFAULT_PROJECT,
    QUEUE_NAME,
    new_client,
    resolve_destination,
    send_live_traces,
    send_to_queue,
    upload_seed,
    write_scores,
)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from llm_judge import ensure_llm_judge  # noqa: E402

INSIGHTS_CONFIG = Path(__file__).with_name("insights.json")
INSIGHTS_MODEL_CONFIG = os.getenv("M7_INSIGHTS_MODEL_CONFIG", "gpt-5.5-gateway")  # a model configuration with both Insights rows on
THREAD_IDLE_SECONDS = 120  # the minimum LangSmith accepts (default 600): a thread counts as finished after 2 idle minutes
FLAG_KEY = "wrong_return_window"


def _project_feedback_count(client, project_id: str, key: str) -> int | None:
    """How many runs in the project already carry feedback `key` (server-side), or None if unknown.

    Stats calls share a tight rate limit, so a 429 is retried with backoff. If the count is still
    unknown, the caller writes nothing rather than risk scoring every run twice.
    """
    import time

    from langsmith.utils import LangSmithRateLimitError

    for attempt in range(4):
        try:
            stats = client.request_with_retries("POST", "/runs/stats", json={"session": [project_id], "is_root": True}).json()
            return int(((stats.get("feedback_stats") or {}).get(key) or {}).get("n") or 0)
        except LangSmithRateLimitError:
            time.sleep(10 * (attempt + 1))
    return None


def _set_thread_idle(client, project_id: str, seconds: int) -> None:
    """Treat a conversation as finished after `seconds` idle, so thread-level evaluation starts sooner."""
    session = client.request_with_retries("GET", f"/sessions/{project_id}").json()
    extra = dict(session.get("extra") or {})
    if str(extra.get("thread_idle_seconds")) == str(seconds):
        print(f"Thread idle time: {seconds}s already.")
        return
    extra["thread_idle_seconds"] = str(seconds)
    client.request_with_retries("PATCH", f"/sessions/{project_id}", json={"extra": extra})
    print(f"Thread idle time: set to {seconds}s (was {(session.get('extra') or {}).get('thread_idle_seconds', 'the default, 600s')}).")


def _insights_model_config(client) -> str | None:
    """The id of the Gateway model configuration Insights should use, or None to use the workspace defaults.

    Insights calls its models with a workspace secret. Pointing both of its models at a model configuration
    that goes through the LLM Gateway means it needs no OPENAI_API_KEY secret, only the Gateway key secret.
    """
    configs = client.request_with_retries("GET", "/api/v1/playground-settings").json()
    for config in configs:
        if config.get("name") == INSIGHTS_MODEL_CONFIG and config.get("available_in_insights_heavy") and config.get(
            "available_in_insights_light"
        ):
            return config["id"]
    return None


def _insights(project_name: str, check_only: bool, model_config_id: str | None = None) -> str:
    """Start the Insights configuration once. Returns a one-line status."""
    cli = shutil.which("langsmith")
    config = json.loads(INSIGHTS_CONFIG.read_text(encoding="utf-8"))
    config_path = INSIGHTS_CONFIG
    if model_config_id:
        # Both models through the Gateway configuration; the CLI takes a model configuration id here.
        config.pop("model", None)
        config["cluster_model"] = config["summary_model"] = model_config_id
        import tempfile

        handle = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8")
        json.dump(config, handle)
        handle.close()
        config_path = Path(handle.name)
    if cli is None:
        return "Insights: the langsmith CLI is not installed; start the insight in the UI (DEMO_GUIDE.md, step 2)."
    env = {**os.environ}
    listed = subprocess.run(
        [cli, "insights", "config", "list", "--project", project_name, "--format", "json"],
        capture_output=True, text=True, env=env, check=False,
    )
    if listed.returncode != 0:
        # Without the list we cannot tell whether the insight exists, so start nothing rather than a duplicate.
        return "Insights: could not list existing configurations; nothing started. Check in the UI (DEMO_GUIDE.md, step 2)."
    if config["name"] in listed.stdout:
        return f"Insights: a configuration named '{config['name']}' exists; nothing started."
    if check_only:
        return "Insights: not started yet (run without --check to start it)."
    created = subprocess.run(
        [cli, "insights", "create", "--project", project_name, "--config", str(config_path)],
        capture_output=True, text=True, env=env, check=False,
    )
    output = (created.stdout + created.stderr).strip()
    if created.returncode != 0 or "starting the report failed" in output:
        # The CLI saves the configuration even when starting it fails (for example, a missing model secret).
        return f"Insights: saved but not started ({output[-240:]}). Fix the model secret, then start it in the UI."
    model = f"'{INSIGHTS_MODEL_CONFIG}' through the LLM Gateway" if model_config_id else "the workspace's default models"
    return f"Insights: started with {model}. The first build takes up to 30 minutes; open Insights on the project to watch it."


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Set up the Module 7 TechHub live demo in your LangSmith workspace.")
    parser.add_argument("--send-live", action="store_true", help="only send 4 fresh return-window traces for the online evaluator")
    parser.add_argument("--check", action="store_true", help="report what exists; write nothing")
    parser.add_argument("--skip-insights", action="store_true", help="do not start Insights")
    parser.add_argument("--skip-judge", action="store_true", help="do not create the LLM-as-judge evaluator")
    args = parser.parse_args(argv)

    if not setup_langsmith(announce_project=False):
        print("A working LANGSMITH_API_KEY is required: run scripts/module7_connect_langsmith.py first.")
        return 1
    dest = resolve_destination(True)

    if args.send_live:
        sent = send_live_traces("quality", 4, dest)
        print("Refresh the project in a minute: the online evaluator scores the new traces." if sent else "Nothing was sent.")
        return 0 if sent else 1

    seed = load_seed()
    if args.check:
        print(f"Project: {dest.where} ({'exists' if dest.project_id else 'not created yet'})")
    else:
        upload_seed(seed, dest)  # skips when the seeded day is already in the project
    if not dest.project_id:
        dest.refresh()
    if not dest.project_id:
        print("The project does not exist yet. Run without --check to upload the seeded day.")
        return 1

    client = new_client()
    scored = _project_feedback_count(client, dest.project_id, FLAG_KEY)
    if scored is None:
        print(f"Scores: could not count existing {FLAG_KEY} scores (rate limited); nothing written. Run again in a minute.")
    elif scored:
        print(f"Scores: {scored} runs already carry {FLAG_KEY}; nothing written.")
    elif args.check:
        print(f"Scores: none yet for {FLAG_KEY}.")
    else:
        write_scores(seed, dest, wrong_return_window_evaluator)

    # One review queue per project, so a fresh project gets its own queue filled with its seeded flags.
    queue_name = os.getenv("M7_QUEUE") or (
        QUEUE_NAME if dest.project_name == DEFAULT_PROJECT else f"{dest.project_name}-return-window-review"
    )
    queue = next(iter(client.list_annotation_queues(name=queue_name)), None)
    if queue is not None:
        print(f"Review queue: '{queue_name}' exists; nothing added.")
    elif args.check:
        print(f"Review queue: '{queue_name}' not created yet.")
    else:
        rows = apply_evaluator(wrong_return_window_evaluator, root_runs(seed))
        selected = select("flagged_wrong_return_window", seed, rows)
        send_to_queue(dest, [trace_key(run) for run in selected], name=queue_name)
        queue = next(iter(client.list_annotation_queues(name=queue_name)), None)

    if not args.check:
        _set_thread_idle(client, dest.project_id, THREAD_IDLE_SECONDS)

    wanted = [code_evaluator_rule(project_id=dest.project_id, code=WRONG_RETURN_WINDOW_SOURCE)]
    if queue is not None:
        wanted.append(queue_rule(project_id=dest.project_id, queue_id=str(queue.id)))
    existing = {rule.get("display_name") for rule in list_rules(client, dest.project_id)}
    for body in wanted:
        name = body["display_name"]
        if name in existing:
            print(f"Rule '{name}': exists.")
        elif args.check:
            print(f"Rule '{name}': not created yet.")
        else:
            create_rule_once(client, body)
            print(f"Rule '{name}': created.")

    if not args.skip_judge:
        try:
            ensure_llm_judge(client, dest.project_id, check_only=args.check)
        except Exception as exc:  # noqa: BLE001 - the rest of the demo works without the judge
            print(f"LLM judge: not set up ({type(exc).__name__}: {str(exc)[:200]}). See llm_judge.py.")

    if not args.skip_insights:
        print(_insights(dest.project_name, args.check, _insights_model_config(client)))

    print()
    print(f"📊 Project: {dest.url or dest.where}")
    print("Next: open workshop_modules/module_7/demo/DEMO_GUIDE.md. Just before you present, run this script with --send-live.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
