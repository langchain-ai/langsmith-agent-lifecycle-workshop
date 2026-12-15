"""HTTP channel: TechHub's helpdesk sends new tickets here as signed webhooks (Module 6, step 4).

The file name sets the route: POST <Agent Server URL>/channels/helpdesk/events.
The route has no LangSmith auth of its own, so `verify` is the only thing between the
internet and a run: it checks an HMAC-SHA256 signature over the raw body with the
HELPDESK_WEBHOOK_SECRET deployment secret, and refuses everything when the secret is unset.

A ticket carries no verified customer: the helpdesk vouches for the request, not for who
the requester is. So channel runs get no `customer_id`, and the scope guard refuses
order lookups. The agent can answer product and policy questions, and asks the
customer to verify through the support portal for anything about their orders.

A channel's thread belongs to its source conversation (the ticket), so on a deployment
an API-key caller can't read it; the reply reaches the helpdesk through `post`.

`workshop_modules/module_6/app/send_ticket.py` signs and sends a test ticket.
"""

import hashlib
import hmac
import json
import os
import uuid

from managed_deepagents import HttpChannelRequest, channels

SIGNATURE_HEADER = "x-helpdesk-signature"


def ticket_thread_id(ticket_id: str) -> str:
    """One thread per ticket, so a follow-up on the same ticket continues the conversation."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"techhub-helpdesk:{ticket_id}"))


def verify(req: HttpChannelRequest) -> bool:
    secret = os.environ.get("HELPDESK_WEBHOOK_SECRET")
    if not secret:
        return False  # no secret configured: accept nothing
    expected = hmac.new(secret.encode(), req.raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(req.request.headers.get(SIGNATURE_HEADER, ""), expected)


def parse(req: HttpChannelRequest):
    event = json.loads(req.raw_body)
    if event.get("type") != "ticket.created":
        return {"type": "ignore"}
    ticket = event["ticket"]
    return {
        "type": "message",
        "message": {
            "user_id": f"helpdesk:{ticket['id']}",
            "thread_id": ticket_thread_id(ticket["id"]),
            "target": {"ticket_id": ticket["id"]},
            "content": f"Helpdesk ticket {ticket['id']}: {ticket['subject']}\n\n{ticket['body']}",
            "delivery_key": event.get("delivery_id", ticket["id"]),  # a redelivered webhook runs once
        },
    }


async def post(message):
    """Where the agent's reply goes. A real channel calls the helpdesk's API here;
    this one writes the reply to the server log (`mda dev` output, or `mda logs`)."""
    ticket_id = message["target"]["ticket_id"]
    content = message.get("content")
    text = content if isinstance(content, str) else "".join(
        block.get("text", "") for block in content or [] if isinstance(block, dict))
    print(f"[helpdesk] reply to ticket {ticket_id}:\n{text}", flush=True)
    return {"id": f"{ticket_id}-reply"}


channel = channels.http(provider="helpdesk", verify=verify, parse=parse, post=post)
