"""Send two traces of the same TechHub conversation: one as is, one masked before upload.

    uv run python workshop_modules/module_7/demo/send_masked_trace.py

Both go to the project `techhub-masking-demo` (set M7_MASKING_PROJECT to change it), so they don't
mix with the seeded production day. Open the two runs side by side: the masked one shows `<email>`
where the plain one shows the address. The address is synthetic. No model is called.

The masking is the same as Module 7 Section 4, §3: a LangSmith client created with an anonymizer,
which rewrites inputs and outputs in the process before anything is uploaded.
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

REPO_ROOT = next(p for p in [Path(__file__).resolve(), *Path(__file__).resolve().parents] if (p / "config.py").exists())
sys.path.insert(0, str(REPO_ROOT))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(REPO_ROOT / ".env")

from langsmith import Client, traceable, tracing_context  # noqa: E402
from langsmith.anonymizer import create_anonymizer  # noqa: E402

PROJECT = os.getenv("M7_MASKING_PROJECT", "techhub-masking-demo")
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")

QUESTION = (
    "Hi, this is jordan.lee@example.com. My order ORD-2025-0050 arrived opened. "
    "Can I still return it? Please reply to jordan.lee@example.com."
)
REPLY = (
    "Thanks, I've found order ORD-2025-0050 for jordan.lee@example.com. Opened products can be returned "
    "within 14 days if all accessories are included. I've emailed the return label to jordan.lee@example.com."
)


@traceable(run_type="chain", name="techhub_support")
def techhub_support(question: str) -> dict:
    return {"answer": REPLY}


def main() -> int:
    plain = Client()
    masked = Client(anonymizer=create_anonymizer([{"pattern": EMAIL, "replace": "<email>"}]))
    for label, client in (("no masking", plain), ("masked before upload", masked)):
        with tracing_context(enabled=True, client=client, project_name=PROJECT):
            techhub_support(QUESTION, langsmith_extra={"tags": ["masking-demo", label], "metadata": {"masking": label}})
        client.flush()
        print(f"Sent: {label}")
    print(f"Open Tracing > project '{PROJECT}' and compare the two runs (tags 'no masking' and 'masked before upload').")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
