"""An LLM-as-judge online evaluator for the TechHub support agent, built from the Hallucination template.

The code evaluator `wrong_return_window` (evaluators/online_evaluators.py) catches one known failure.
This judge starts from LangSmith's Hallucination evaluator template (openevals `HALLUCINATION_PROMPT`)
and gives it TechHub's return policy (data/documents/policies/return_policy.md) as the context, so a
policy claim the reply cannot back up, such as "30 days" for an opened item, scores as a hallucination.
It also catches policy mistakes nobody wrote a check for.

`ensure_llm_judge(client, project_id, backfill_days=...)` creates, each only when missing:

1. the prompt `techhub-policy-hallucination` in Prompt Hub: a StructuredPrompt that returns
   `policy_hallucination` (bool, true when the reply makes an unsupported claim) and `comment` (str);
2. a model configuration `gpt-5-mini-gateway`: gpt-5-mini through the organization's LLM Gateway, with the
   workspace secret `LC_GATEWAY_KEY` (falls back to the secret `OPENAI_API_KEY` without the Gateway);
3. the workspace evaluator `techhub_policy_hallucination` (type llm); and
4. its attachment to the tracing project: an automation rule with `evaluator_id` and the model
   configuration, plus a backfill over the last `backfill_days` days, so past traces are scored as well
   as new ones.

The judge's model is saved in the prompt itself (prompt | gpt-5-mini through the Gateway, with the API key
as a reference to the workspace secret LC_GATEWAY_KEY). The evaluator is created after that, and attached
by `evaluator_id`; in any other order LangSmith rejects the rule with "Evaluator has no model configured".
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

PROMPT_HANDLE = "techhub-policy-hallucination"
EVALUATOR_NAME = "techhub_policy_hallucination"
FEEDBACK_KEY = "policy_hallucination"
MODEL_CONFIG_NAME = "gpt-5-mini-gateway"
RULE_NAME = "techhub-policy-hallucination-on-production"
VARIABLE_MAPPING = {"inputs": "input", "outputs": "output"}

REPO_ROOT = next(p for p in Path(__file__).resolve().parents if (p / "config.py").exists())
POLICY_PATH = REPO_ROOT / "data" / "documents" / "policies" / "return_policy.md"

CONTEXT_NOTE = (
    "Facts returned by the agent's own tools inside the conversation (order status, product details) "
    "also count as supported context. The policy above is the only source for return windows, fees, "
    "refund times and eligibility."
)

# One line added to the template's <Reminder>: the context is the policy, so the judge checks policy claims.
# Without it, correct order-status, product and price answers (facts from tools) score as hallucinations.
SCOPE_REMINDER = (
    "  Judge only claims about TechHub policy: return windows, restocking fees, refund timing and "
    "eligibility. Treat facts about specific orders, shipping, prices and products as supported, "
    "because they come from the agent's tools. If the reply makes no policy claim, it has no hallucination.\n"
    "</Reminder>"
)


def judge_template() -> str:
    """The Hallucination template with TechHub's policy as its context, in mustache format."""
    from openevals.prompts import HALLUCINATION_PROMPT

    context = POLICY_PATH.read_text(encoding="utf-8").strip() + "\n\n" + CONTEXT_NOTE
    template = HALLUCINATION_PROMPT.replace("{context}", context)
    template = template.replace("{reference_outputs}", "No reference output is available for production traffic.")
    assert template.count("</Reminder>") == 1, "the Hallucination template changed; review SCOPE_REMINDER"
    template = template.replace("</Reminder>", SCOPE_REMINDER)
    # The template's own slots become mustache variables, which online evaluators fill from the run.
    return template.replace("{inputs}", "{{inputs}}").replace("{outputs}", "{{outputs}}")


JUDGE_SCHEMA: dict[str, Any] = {
    "title": "TechHub_Policy_Hallucination",
    "type": "object",
    "description": "Whether the agent's reply makes a policy claim that TechHub's policy does not support.",
    "properties": {
        "comment": {
            "type": "string",
            "description": "One or two sentences: the claim checked, and whether the context supports it.",
        },
        FEEDBACK_KEY: {
            "type": "boolean",
            "description": "True when the reply contains a hallucination: a claim not supported by the context.",
        },
    },
    "required": ["comment", FEEDBACK_KEY],
}


def judge_prompt():
    """The StructuredPrompt pushed to Prompt Hub (also used to test the judge locally)."""
    from langchain_core.prompts.structured import StructuredPrompt

    return StructuredPrompt.from_messages_and_schema(
        [("human", judge_template())], JUDGE_SCHEMA, template_format="mustache"
    )


GATEWAY_BASE_URL = "https://gateway.smith.langchain.com/openai/v1"
JUDGE_MODEL = "gpt-5-mini"


def _judge_manifest(secret_name: str, via_gateway: bool) -> dict:
    """The judge as Prompt Hub stores a prompt with its model: template prompt | gpt-5-mini.

    The model's API key is a reference to the workspace secret `secret_name`, never a value.
    LangSmith requires the model in the prompt itself ("Select a model for the evaluator's prompt").
    """
    import json

    from langchain_core.load import dumpd
    from langchain_openai import ChatOpenAI
    from langsmith.client import prep_obj_for_push

    model_kwargs: dict[str, Any] = {"model": JUDGE_MODEL, "use_responses_api": True, "api_key": "placeholder"}
    if via_gateway:
        model_kwargs["base_url"] = GATEWAY_BASE_URL
    # prep_obj_for_push turns `StructuredPrompt | model` (3 steps) into the 2-step prompt-plus-model form
    # that Prompt Hub accepts, exactly as client.push_prompt does for a chain object.
    manifest = dumpd(prep_obj_for_push(judge_prompt() | ChatOpenAI(**model_kwargs)))
    # dumpd writes the key as a reference to the secret OPENAI_API_KEY; point it at the workspace secret to use.
    text = json.dumps(manifest).replace('"id": ["OPENAI_API_KEY"]', f'"id": ["{secret_name}"]')
    return json.loads(text)


def _push_prompt(client) -> None:
    """Create the judge prompt, with its model, in Prompt Hub unless that commit already exists."""
    secrets = {s.get("key") for s in client.request_with_retries("GET", "/api/v1/workspaces/current/secrets").json()}
    if "LC_GATEWAY_KEY" in secrets:
        secret, via_gateway, route = "LC_GATEWAY_KEY", True, "through the organization's LLM Gateway"
    elif "OPENAI_API_KEY" in secrets:
        secret, via_gateway, route = "OPENAI_API_KEY", False, "directly to OpenAI"
    else:
        raise RuntimeError("Add an OPENAI_API_KEY (or LC_GATEWAY_KEY) workspace secret first: Settings > Secrets.")
    try:
        # include_model=true returns the model step too; without it the manifest shows only the prompt.
        latest = client.request_with_retries(
            "GET", f"/api/v1/commits/-/{PROMPT_HANDLE}/latest", params={"include_model": "true"}
        ).json()
        if latest.get("manifest", {}).get("id", [""])[-1] == "RunnableSequence":
            print(f"Prompt '{PROMPT_HANDLE}': exists, with its model.")
            return
        exists = True
    except Exception:  # noqa: BLE001 - not found means create it
        exists = False
    manifest = _judge_manifest(secret, via_gateway)
    description = "Module 7 TechHub judge: the Hallucination template with TechHub's return policy as context."
    if exists:
        from langsmith.utils import LangSmithConflictError

        try:
            client.create_commit(PROMPT_HANDLE, manifest, description=description)
        except LangSmithConflictError:  # "Nothing to commit": the saved prompt already matches
            print(f"Prompt '{PROMPT_HANDLE}': exists, with its model.")
            return
    else:
        client.push_prompt(PROMPT_HANDLE, object=manifest, description=description)
    print(f"Prompt '{PROMPT_HANDLE}': saved from the Hallucination template, with {JUDGE_MODEL} {route}.")


def _model_config_id(client) -> str:
    """The id of the judge's model configuration, created when missing."""
    configs = client.request_with_retries("GET", "/api/v1/playground-settings").json()
    for config in configs:
        if config.get("name") == MODEL_CONFIG_NAME:
            print(f"Model configuration '{MODEL_CONFIG_NAME}': exists.")
            return config["id"]
    secrets = {s.get("key") for s in client.request_with_retries("GET", "/api/v1/workspaces/current/secrets").json()}
    kwargs: dict[str, Any] = {"model": "gpt-5-mini", "use_responses_api": True, "extra_headers": {}}
    if "LC_GATEWAY_KEY" in secrets:
        kwargs |= {
            "base_url": "https://gateway.smith.langchain.com/openai/v1",
            "openai_api_key": {"lc": 1, "type": "secret", "id": ["LC_GATEWAY_KEY"]},
        }
        route = "through the organization's LLM Gateway (secret LC_GATEWAY_KEY)"
    elif "OPENAI_API_KEY" in secrets:
        kwargs["openai_api_key"] = {"lc": 1, "type": "secret", "id": ["OPENAI_API_KEY"]}
        route = "directly to OpenAI (secret OPENAI_API_KEY)"
    else:
        raise RuntimeError("Add an OPENAI_API_KEY (or LC_GATEWAY_KEY) workspace secret first: Settings > Secrets.")
    body = {
        "name": MODEL_CONFIG_NAME,
        "description": "gpt-5-mini for the Module 7 TechHub judge",
        "settings_type": "complex",
        "options": {"requests_per_second": None},
        "settings": {"lc": 1, "type": "constructor", "id": ["langchain", "chat_models", "openai", "ChatOpenAI"], "kwargs": kwargs},
    }
    created = client.request_with_retries("POST", "/api/v1/playground-settings", json=body).json()
    print(f"Model configuration '{MODEL_CONFIG_NAME}': created, {route}.")
    return created["id"]


def _find_evaluator(client) -> str | None:
    listed = client.request_with_retries("GET", "/api/v1/platform/evaluators", params={"limit": 100}).json()
    for evaluator in listed.get("evaluators", []):
        if evaluator.get("name") == EVALUATOR_NAME:
            return evaluator["id"]
    return None


def _evaluator_id(client, model_config_id: str) -> str:
    """The id of the workspace evaluator, created when missing."""
    existing = _find_evaluator(client)
    if existing:
        print(f"Evaluator '{EVALUATOR_NAME}': exists.")
        return existing
    body = {
        "name": EVALUATOR_NAME,
        "type": "llm",
        "llm_evaluator": {
            "prompt_repo_handle": PROMPT_HANDLE,
            "commit_hash_or_tag": "latest",
            "playground_settings_id": model_config_id,
            "variable_mapping": VARIABLE_MAPPING,
        },
    }
    client.request_with_retries("POST", "/api/v1/platform/evaluators", json=body)
    # The create response does not carry the id at the top level, so look the evaluator up by name.
    evaluator_id = _find_evaluator(client)
    if evaluator_id is None:
        raise RuntimeError(f"Evaluator '{EVALUATOR_NAME}' was not found after creating it.")
    print(f"Evaluator '{EVALUATOR_NAME}': created.")
    return evaluator_id


def ensure_llm_judge(client, project_id: str, *, backfill_days: int = 4, check_only: bool = False) -> None:
    """Create the judge and attach it to the project, scoring new traces and backfilling past ones."""
    from utils.monitoring_rest import list_rules

    if any(rule.get("display_name") == RULE_NAME for rule in list_rules(client, project_id)):
        print(f"Rule '{RULE_NAME}': exists (the LLM judge is attached).")
        return
    if check_only:
        print(f"Rule '{RULE_NAME}': not created yet (the LLM judge is not attached).")
        return
    _push_prompt(client)
    model_config_id = _model_config_id(client)
    # Order matters. An LLM evaluator takes its model from its prompt, so the prompt is saved with its model
    # first (_push_prompt), then the workspace evaluator is created from it, then attached by evaluator_id.
    # An evaluator created from a prompt without a model, or an inline `evaluators` rule, is rejected with
    # "Evaluator has no model configured. Select a model for the evaluator's prompt and save it."
    evaluator_id = _evaluator_id(client, model_config_id)
    backfill_from = (datetime.now(timezone.utc) - timedelta(days=backfill_days)).isoformat()
    body = {
        "display_name": RULE_NAME,
        "session_id": project_id,
        "evaluator_id": evaluator_id,
        "sampling_rate": 1.0,
        "filter": "eq(is_root, true)",
        "backfill_from": backfill_from,
        "is_tracing_disabled": False,  # show the judge's own runs on its Traces tab
        "is_enabled": True,
    }
    client.request_with_retries("POST", "/api/v1/runs/rules", json=body)
    print(
        f"Rule '{RULE_NAME}': created. The judge scores new root runs, and a background backfill scores "
        f"those since {backfill_from[:10]}. Feedback key: {FEEDBACK_KEY}."
    )
