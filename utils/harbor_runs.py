"""Run Harbor jobs from a notebook and show their results (Module 5 Section 5, Module 6 step 7).

Harbor runs from the managed agent's project (`managed_agent/`), the same command as
`managed_agent/evals/README.md`:

- `--no-project`, so `uv` doesn't rebuild the managed agent's Python 3.14 environment on
  3.12 (that removes the `mda` binary the adapter needs);
- `--env langsmith`, so each trial runs in a LangSmith sandbox instead of local Docker;
- the MDA job plugin (compiles the agent once per job) and the LangSmith plugin (records
  the job as an experiment).

Harbor's own output goes to a log file; the notebook shows a live progress panel instead,
then Harbor's summary table from that log.

Module 6 uses the same runner through `run_mda_evals()`: every task in `managed_agent/evals/`,
settings from `managed_agent/.env`, every trial in its own LangSmith sandbox, all trials at once.

    from utils.harbor_runs import eval_tasks, run_mda_evals, job_table, results_table

    job, experiment = run_mda_evals()   # all four tasks in parallel
    job_table(job)                      # each trial's reward, from the local job folder
    results_table(experiment)           # scores and answers, from the LangSmith experiment
"""

import json
import os
import re
import shutil
import subprocess
import time
import tomllib
import warnings
from pathlib import Path

from dotenv import dotenv_values
from IPython.display import Pretty, display
from langsmith import Client

PROJECT = Path(__file__).resolve().parents[1] / "managed_agent"
DATASET = "m5-harbor-techhub-support"  # LangSmith dataset the Harbor plugin records runs in
MDA_DATASET = "mda-techhub-support-evals"  # Module 6's dataset (managed_agent/evals/README.md)

HARBOR = ["uv", "run", "--no-project", "--python", "3.12", "--with", "harbor[langsmith]==0.21.0", "harbor"]
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")  # terminal colors and cursor codes
# Harbor's progress lines: "<task>__<id>: running agent..."
STAGE = re.compile(r"([\w-]+)__\w+: (running trial|starting environment|running agent|running verifier)")
STAGE_LABEL = {
    "running trial": "queued",
    "starting environment": "starting sandbox, installing agent",
    "running agent": "agent running",
    "running verifier": "verifier running",
}
PROGRESS_LINE = re.compile(r"[⠀-⣿]|\d+/\d+ .*━")  # spinner frames and progress bars


def uv_env() -> dict:
    """The notebook's environment without its virtualenv, so `uv` picks its own."""
    return {k: v for k, v in os.environ.items() if k != "VIRTUAL_ENV"}


def mda_runner_ready(project: Path = PROJECT) -> bool:
    """True once `uv sync --python 3.14` and `uv run mda evals init` have run in the project."""
    runtime = project / ".mda/evals/runtime.json"
    return runtime.exists() and Path(json.loads(runtime.read_text())["mda_executable"]).exists()


def _trial_outcomes(job: Path | None) -> dict[str, str]:
    outcomes = {}
    for result_file in job.glob("*__*/result.json") if job else []:
        result = json.loads(result_file.read_text())
        if not result.get("finished_at"):
            continue
        task = result_file.parent.name.split("__")[0]
        if result.get("exception_info"):
            outcomes[task] = "⚠️ harbor_error"
        else:
            reward = ((result.get("verifier_result") or {}).get("rewards") or {}).get("reward", 0)
            outcomes[task] = f"{'✅' if reward else '❌'} reward {reward:g}"
    return outcomes


def _panel(tasks, stages, outcomes, elapsed) -> Pretty:
    done = len(outcomes)
    filled = round(24 * done / len(tasks))
    lines = [f"⏱ {int(elapsed) // 60}:{int(elapsed) % 60:02d}   {'█' * filled}{'░' * (24 - filled)}  {done}/{len(tasks)} tasks done", ""]
    width = max(map(len, tasks))
    for task in tasks:
        lines.append(f"  {task:<{width}}   {outcomes.get(task) or '⏳ ' + stages.get(task, 'waiting')}")
    return Pretty("\n".join(lines))


def harbor_run(
    tasks: list[str],
    experiment: str,
    agent: str = "mda",
    *,
    dataset: str = DATASET,
    environment: str = "langsmith",
    env_file: Path | None = None,
    attempts: int = 1,
    project: Path = PROJECT,
) -> tuple[Path, str]:
    """Run Harbor tasks with a live progress panel.

    agent="mda" runs the managed agent through the MDA adapter (the job config in
    evals/harbor-job.json). agent="oracle" runs each task's solution/solve.sh instead:
    no model, a known-good result, to check the task and its verifier.

    dataset is the LangSmith dataset the runs are recorded in. environment is "langsmith"
    (a LangSmith sandbox per trial) or "docker" (local Docker). Values in env_file (a
    dotenv file) win over the notebook's environment.

    Returns (job folder, experiment name). The experiment name gets a timestamp suffix.
    """
    experiment = f"{experiment}-{time.strftime('%Y%m%d-%H%M%S')}"
    # -n: run every trial at once (one sandbox each), so the job is as slow as its slowest trial.
    argv = [*HARBOR, "run", "--yes", "-p", "evals", "-n", str(len(tasks) * attempts), "-k", str(attempts)]
    for task in tasks:
        argv += ["-i", task]
    if agent == "mda":
        argv += ["--config", "evals/harbor-job.json", "--plugin", "mda_harbor.job_plugin:MDAJobPlugin"]
    else:
        argv += ["-a", agent, "-o", ".mda/evals/jobs"]
    argv += ["--env", environment]
    if environment == "langsmith":
        argv += ["--ek", "delete_after_stop_seconds=600"]
    argv += ["--plugin", "mda_harbor.langsmith_plugin:LangSmithPlugin"]
    from_file = {k: v for k, v in dotenv_values(env_file).items() if v} if env_file and env_file.exists() else {}
    env = {
        **uv_env(),
        **from_file,
        "PYTHONPATH": ".mda/evals/harbor-adapter",
        "HARBOR_LANGSMITH_DATASET": dataset,
        "HARBOR_LANGSMITH_EXPERIMENT": experiment,
    }

    jobs = project / ".mda/evals/jobs"
    before = set(jobs.iterdir()) if jobs.exists() else set()
    log_path = project / f".mda/evals/{experiment}.log"
    stages, outcomes = {}, {}
    started = last_draw = time.time()
    panel = display(_panel(tasks, stages, outcomes, 0), display_id=True)
    with log_path.open("w") as log, subprocess.Popen(
        argv, cwd=project, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
    ) as proc:
        for line in proc.stdout:
            line = ANSI.sub("", line)
            for task, stage in STAGE.findall(line):
                stages[task] = STAGE_LABEL[stage]
            if not PROGRESS_LINE.search(line) and line.strip():
                log.write(line)
            if time.time() - last_draw > 1:  # redraw at most once a second
                new_jobs = set(jobs.iterdir()) - before if jobs.exists() else set()
                outcomes = _trial_outcomes(max(new_jobs, key=lambda p: p.name) if new_jobs else None)
                panel.update(_panel(tasks, stages, outcomes, time.time() - started))
                last_draw = time.time()
    new_jobs = set(jobs.iterdir()) - before if jobs.exists() else set()
    job = max(new_jobs, key=lambda p: p.name) if new_jobs else None
    panel.update(_panel(tasks, stages, _trial_outcomes(job), time.time() - started))
    if proc.returncode or job is None:
        print("\n".join(log_path.read_text().splitlines()[-40:]))
        raise RuntimeError(f"harbor run exited {proc.returncode}; full log: {log_path}")
    return job, experiment


def harbor_summary(experiment: str, project: Path = PROJECT) -> None:
    """Print Harbor's own end-of-job tables, as `harbor run` shows them in a terminal."""
    lines = (project / f".mda/evals/{experiment}.log").read_text().splitlines()
    start = next(i for i, line in enumerate(lines) if "┏" in line) - 1  # include the title line
    end = next((i for i, line in enumerate(lines) if line.startswith("Job Info")), len(lines))
    print("\n".join(lines[start:end]).rstrip())


def results_table(experiment: str) -> None:
    """Each task's scores and answer, read back from the LangSmith experiment."""
    client = Client()
    for _ in range(10):  # runs can take a few seconds to become searchable after the job ends
        with warnings.catch_warnings():  # list_runs is deprecated after 2027-01-31 in favor of runs.query
            warnings.simplefilter("ignore", DeprecationWarning)
            runs = sorted(client.list_runs(project_name=experiment, is_root=True), key=lambda r: r.name)
        if runs and all(run.outputs for run in runs):
            break
        time.sleep(3)
    for run in runs:
        outputs = run.outputs or {}
        print(f"▶ {run.name.split('__')[0]}")
        if outputs.get("exception"):
            error = outputs["exception"]
            if isinstance(error, dict):
                error = f"{error.get('exception_type', 'Error')}: {error.get('exception_message', '')}"
            print(f"  ⚠️  harbor_error (infrastructure, not the agent): {str(error)[:300]}")
        rewards = outputs.get("rewards") or {}
        for key in sorted(rewards, key=lambda k: k != "reward"):  # overall reward first
            print(f"  {'✅' if rewards[key] else '❌'} {key}: {rewards[key]:g}")
        answer = (outputs.get("agent_output") or "").strip().replace("\n", " ")
        print("  answer:", answer[:400] or "(no final answer)")
        print()
    print("📊 Experiment:", client.read_project(project_name=experiment).url)


# ---------------------------------------------------------------------------
# Module 6 step 7: the managed agent's own evals
# ---------------------------------------------------------------------------


def eval_tasks(project: Path = PROJECT) -> list[dict]:
    """Every Harbor task in the project's evals/: name, caller claims, instruction, pass rule."""
    tasks = []
    for task in sorted(p for p in (project / "evals").iterdir() if (p / "instruction.md").exists()):
        identity = task / "identity.json"
        claims = json.loads(identity.read_text()).get("claims", {}) if identity.exists() else {}
        rule = next(
            (line.removeprefix("# PASS RULE: ") for line in (task / "task.toml").read_text().splitlines()
             if line.startswith("# PASS RULE")),
            "",
        )
        tasks.append({
            "name": task.name,
            "claims": claims,
            "instruction": (task / "instruction.md").read_text().strip(),
            "pass_rule": rule,
        })
    return tasks


def _pinned_mda_version(project: Path = PROJECT) -> str | None:
    deps = tomllib.loads((project / "pyproject.toml").read_text())["project"]["dependencies"]
    return next((d.split("==", 1)[1] for d in deps if d.startswith("managed-deepagents==")), None)


def prepare_mda_evals(project: Path = PROJECT) -> None:
    """Run `uv run mda evals init` in managed_agent/ when the eval runner is missing or stale.

    Stale means it was set up by another managed-deepagents version than the project pins.
    `mda evals init` keeps evals/harbor-job.json and only rewrites the generated .mda/evals/.
    """
    runtime = project / ".mda/evals/runtime.json"
    recorded = json.loads(runtime.read_text()).get("runtime_version") if runtime.exists() else None
    if mda_runner_ready(project) and recorded == _pinned_mda_version(project):
        return
    print(f"Setting up the eval runner (recorded: {recorded or 'none'}, pinned: {_pinned_mda_version(project)})")
    subprocess.run(["uv", "run", "mda", "evals", "init"], cwd=project, env=uv_env(),
                   stdin=subprocess.DEVNULL, capture_output=True, check=True)


def run_mda_evals(
    experiment: str = "m6-techhub-support",
    tasks: list[str] | None = None,
    attempts: int = 1,
    project: Path = PROJECT,
) -> tuple[Path, str]:
    """Run the managed agent's Harbor tasks in parallel (all of them by default).

    Each trial runs in its own LangSmith sandbox, and every trial starts at once
    (`-n` is the number of trials), so the job takes about as long as the slowest task.
    No local Docker is needed. attempts > 1 runs each task that many times (`-k`), to see
    how stable a pass is.

    Settings come from managed_agent/.env and win over the notebook's environment, so
    an EU workspace (LANGSMITH_ENDPOINT) reaches Harbor too. Runs are recorded in the
    MDA_DATASET dataset in LangSmith.

    project is the agent to test: managed_agent/ (the answer key, the default) or
    managed_agent_starter/ (your Module 6 project). Its evals/ and .env are used.

    Returns (job folder, experiment name), like harbor_run().
    """
    project = Path(project).resolve()
    prepare_mda_evals(project)
    tasks = tasks or [t["name"] for t in eval_tasks(project)]
    print(f"LangSmith sandboxes: {len(tasks) * attempts} trials in parallel ({len(tasks)} tasks x {attempts})")
    return harbor_run(tasks, experiment, dataset=MDA_DATASET, environment="langsmith",
                      env_file=project / ".env", attempts=attempts, project=project)


def job_table(job: Path) -> None:
    """Each trial's reward from a local job folder (1 = pass, 0 = fail).

    "no reward" means the run was invalid (an infrastructure problem), not a failed answer.
    """
    print("Job:", job.name)
    for trial in sorted(p for p in job.iterdir() if p.is_dir()):
        result = json.loads((trial / "result.json").read_text()) if (trial / "result.json").exists() else {}
        rewards = (result.get("verifier_result") or {}).get("rewards")
        if rewards is None and (trial / "verifier/reward.txt").exists():
            rewards = {"reward": (trial / "verifier/reward.txt").read_text().strip()}
        error = (result.get("exception_info") or {}).get("exception_type")
        print(f"{trial.name.split('__')[0]:32} {rewards if rewards is not None else 'no reward'}"
              f"{'  error: ' + error if error else ''}")
