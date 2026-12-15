"""Play TechHub's helpdesk: sign a ticket and send it to the agent's HTTP channel (Module 6, step 4).

Signs the body with HELPDESK_WEBHOOK_SECRET from your project's .env, the same secret
channels/helpdesk.py checks. Against `mda dev` it then waits for the agent's reply on the
ticket's thread. A deployment hides channel threads from API-key callers (the thread
belongs to the ticket's conversation), so there the reply shows up where `post` sends it:
`uv run mda logs` in your project.

    uv run python workshop_modules/module_6/app/send_ticket.py                       # mda dev on :2024
    uv run python workshop_modules/module_6/app/send_ticket.py --url "$MDA_DEPLOYMENT_URL"
    uv run python workshop_modules/module_6/app/send_ticket.py --unsigned            # see verify refuse it

Options: --project (default managed_agent_starter), --ticket, --subject, --body.
"""

import argparse
import hashlib
import hmac
import json
import os
import time
import uuid
from pathlib import Path

import httpx
from dotenv import dotenv_values
from langgraph_sdk import get_sync_client

REPO = Path(__file__).resolve().parents[3]

parser = argparse.ArgumentParser()
parser.add_argument("--url", default="http://localhost:2024")
parser.add_argument("--project", default="managed_agent_starter")
parser.add_argument("--ticket", default=f"HD-{int(time.time()) % 100000}")
parser.add_argument("--subject", default="Return window for opened headphones")
parser.add_argument("--body", default="I opened my headphones last week and they don't fit well. "
                    "How long do I have to return them, and what's the process?")
parser.add_argument("--unsigned", action="store_true", help="send without a signature")
args = parser.parse_args()

env = {**dotenv_values(REPO / args.project / ".env"), **os.environ}
secret = env.get("HELPDESK_WEBHOOK_SECRET")
event = {
    "type": "ticket.created",
    "delivery_id": str(uuid.uuid4()),
    "ticket": {"id": args.ticket, "subject": args.subject, "body": args.body},
}
body = json.dumps(event).encode()
headers = {"content-type": "application/json"}
if not args.unsigned:
    assert secret, f"Set HELPDESK_WEBHOOK_SECRET in {args.project}/.env (and restart mda dev)"
    headers["x-helpdesk-signature"] = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()

response = httpx.post(f"{args.url}/channels/helpdesk/events", content=body, headers=headers, timeout=30)
print(f"POST /channels/helpdesk/events -> {response.status_code}")
if response.status_code != 202:
    print("Not accepted (verify refused it, or the channel isn't deployed).")
    raise SystemExit(0 if args.unsigned else 1)

if "localhost" not in args.url and "127.0.0.1" not in args.url:
    print("Accepted. The channel thread isn't readable with an API key on a deployment; "
          "run `uv run mda logs` in your project to see the [helpdesk] reply.")
    raise SystemExit(0)

# The same thread id channels/helpdesk.py derives from the ticket id
thread_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"techhub-helpdesk:{args.ticket}"))
client = get_sync_client(url=args.url, api_key=env.get("LANGSMITH_API_KEY"))
print(f"Ticket {args.ticket} -> thread {thread_id}. Waiting for the agent", end="", flush=True)
for _ in range(60):
    time.sleep(5)
    print(".", end="", flush=True)
    try:
        thread = client.threads.get(thread_id)
    except httpx.HTTPStatusError:
        continue
    if thread["status"] == "idle" and thread.get("values", {}).get("messages"):
        last = thread["values"]["messages"][-1]["content"]
        text = last if isinstance(last, str) else " ".join(b.get("text", "") for b in last if isinstance(b, dict))
        print(f"\n\nAgent reply:\n{text}")
        break
else:
    print("\nNo reply yet: check the server log (`mda dev` output, or `mda logs`).")
