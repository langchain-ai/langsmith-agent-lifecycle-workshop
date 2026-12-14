"""Start and stop a local Agent Server (`langgraph dev`) from a notebook.

Module 4 Section 3 uses it for async subagents: the supervisor runs in the notebook,
and the subagent runs as a background job on this server, which serves every graph in
`langgraph.json` (including `pricing_research_agent`).

    from utils.agent_server import start_dev_server, stop_dev_server

    url, server = start_dev_server()   # reuses a server already running on the port
    ...
    stop_dev_server(server)            # no-op if we reused someone else's server
"""

import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent


def server_is_up(url: str) -> bool:
    """True if an Agent Server answers on `url`."""
    try:
        with urllib.request.urlopen(f"{url}/ok", timeout=2) as response:
            return response.status == 200
    except OSError:
        return False


def start_dev_server(port: int = 2024, jobs_per_worker: int = 10, timeout: float = 240.0):
    """Start `langgraph dev` in the background and wait until it answers.

    Args:
        port: Port to serve on.
        jobs_per_worker: Concurrent runs per worker. Each async subagent task needs one
            slot, so the default of 1 would queue a second task behind the first.
        timeout: Seconds to wait for the server to start.

    Returns:
        (url, process). `process` is None when a server was already running on the port.
    """
    url = f"http://127.0.0.1:{port}"
    if server_is_up(url):
        return url, None

    log_path = Path(tempfile.gettempdir()) / f"langgraph-dev-{port}.log"
    log = open(log_path, "w")  # noqa: SIM115 - kept open for the server's lifetime
    process = subprocess.Popen(
        [
            str(Path(sys.executable).parent / "langgraph"),
            "dev",
            "--no-browser",
            "--no-reload",
            "--port",
            str(port),
            "--n-jobs-per-worker",
            str(jobs_per_worker),
        ],
        cwd=REPO_ROOT,
        stdout=log,
        stderr=subprocess.STDOUT,
    )

    deadline = time.time() + timeout
    while time.time() < deadline:
        if server_is_up(url):
            return url, process
        if process.poll() is not None:
            break
        time.sleep(2)

    process.terminate()
    tail = log_path.read_text()[-2000:] if log_path.exists() else ""
    raise RuntimeError(f"langgraph dev did not start on {url}. Log ({log_path}):\n{tail}")


def stop_dev_server(process) -> None:
    """Stop a server started by `start_dev_server` (does nothing for a reused one)."""
    if process is None:
        return
    process.terminate()
    try:
        process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        process.kill()
