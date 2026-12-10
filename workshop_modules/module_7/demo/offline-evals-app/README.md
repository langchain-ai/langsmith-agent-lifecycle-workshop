# Offline evals app

A LangSmith Custom App for running offline evaluations from the LangSmith UI, with no code. You pick an endpoint, a dataset and evaluators, then press Run. Every dataset row is sent to the agent's HTTP API, evaluators score each answer, and the results are saved as a normal LangSmith experiment on the dataset.

In this repo it's set up for the TechHub support agent: the Module 6 Managed Deep Agents deployment. It works with any agent behind an HTTP API, though. Templates cover any LangGraph Agent Server deployment and any REST agent behind OAuth.

This is a custom app that you own and maintain. It's not a supported LangSmith product feature.

## Three ways to get the answers

The app's **Start** page has one card for each.

| Mode | When to use it | What happens | What you need |
|---|---|---|---|
| **Agent code (no deployment)** | The agent lives in a repo and isn't deployed, like the Module 1 and 2 notebooks | A LangSmith sandbox clones the repo, runs the setup command once, then calls `target(inputs)` for each row, like a notebook `target_function` | Nothing to type. Model calls go through the LLM Gateway, and the sandbox proxy adds the key from the workspace secret `LC_GATEWAY_KEY` |
| **Deployed agent (HTTP)** | The agent runs behind a URL: a LangSmith Deployment, a Managed Deep Agent, or a company API | The sandbox sends each row to the URL and reads the answer from the response | A credential: typed when you run, or a workspace secret |
| **Existing answers** | The answers already exist, from another tool, a notebook or production | No agent is called. The evaluators score the dataset's answer column | A dataset with `question`, `answer` and `expected` |

Every run is a LangSmith experiment on the dataset. **Test runs and logs** lists each run with:
- its status and type
- how many rows were answered
- the average scores

Open a run to see its rows, its scores, and the **Run log**: the sandbox start, the setup output, each row's time or error, each evaluator's error, and the finish.

## What's seeded

| Agent | Mode | Preset |
|---|---|---|
| Module 2 supervisor agent (repo code) | Agent code | Module 2 baseline (agent code) |
| Module 2 improved agent, SQL (repo code) | Agent code | Module 2 improved, SQL (agent code) |
| Module 4 deep support agent (repo code) | Agent code | (pick a dataset) |
| TechHub support agent (MDA) | HTTP | TechHub baseline |
| LangGraph Agent Server (template) | HTTP | (set `deployment_url` and `assistant_id` in an environment) |
| REST agent with OAuth (template), and a multi-turn version | HTTP | (your API) |
| Answers already in the dataset | Existing answers | Score existing answers |

Datasets (made by `make_dataset.py`):
- `techhub-offline-evals-app-demo`: 13 Module 5 baseline questions, each with `customer_id` and `expected`.
- `techhub-existing-answers-demo`: the 33 Module 5 golden-set questions, each with the agent's `answer` and the approved `expected`.

The agent-code templates run this repo's `main` branch with `openai:gpt-5.4-mini` through the Gateway, and they build the vectorstore with OpenAI embeddings. Change the branch, setup, environment variables or `target` under **Agents**.

## Other features

- **Evaluators.** AI (LLM as judge), programmatic (JavaScript), API and human evaluators, with a playground.
- **Datasets.** Browse and edit datasets, with splits, version history and CSV upload. Any column is a template variable, such as `{{customer_id}}`.
- **Simulated sessions, prescripts, environments, and team spaces** for HTTP agents.

## How a run works

1. The app starts a short-lived LangSmith sandbox as the signed-in user.
2. The sandbox calls the endpoint once for each row, four at a time, filling the URL and the body from the row: `{{input}}`, `{{customer_id}}`, and any other column.
3. For OAuth endpoints, the sandbox fetches a token with client credentials, caches it, and gets a new one on a 401.
4. The output path picks the answer out of the response. In `messages.-1.content.0.text`, -1 means the last item.
5. Each answer is saved as a run in a new experiment on the dataset, and the selected evaluators score it.
6. The sandbox is deleted at the end.

## Run it

From the repo root:

```bash
# 1. The dataset (13 TechHub questions from Module 5, each with a customer_id)
uv run python workshop_modules/module_7/demo/offline-evals-app/make_dataset.py
uv run python workshop_modules/module_7/demo/offline-evals-app/make_dataset.py --check   # one row, end to end

# 2. The app
cd workshop_modules/module_7/demo/offline-evals-app
npm ci
langsmith apps dev                       # local preview; needs a workspace API key in LANGSMITH_API_KEY
langsmith apps push --name offline-evals # into the workspace; later pushes update the same app
```

Then, in the app: go to **Start**, press **Run** on an agent, pick its preset in the panel's top right, and click **Trigger test run**.
- **Agent code and existing answers** need nothing typed.
- **The TechHub HTTP agent** asks for a LangSmith API key from the agent's workspace, because the deployment checks its own `X-Api-Key` header. To stop typing it, store the key once as the workspace secret `AGENT_SERVER_API_KEY` and set the endpoint's credential source to that secret.

`langsmith apps dev` uses one token and doesn't refresh it. If lists go empty after about ten minutes, restart it.

## Credentials

Each endpoint's Authentication tab has a type and a source.

- **Types:** OAuth 2.0 client credentials; Bearer token or API key header (set **Header** to `X-Api-Key` for LangGraph Agent Server); or no auth.
- **Each user types it when they run** (the default for the Agent Server endpoints). The credential is held in that browser tab's memory, passed to that run's own sandbox, and never saved. Use it when a team's credentials mustn't be shared with the rest of the workspace.
- **A workspace secret.** An admin adds it under Settings, Secrets. For OAuth it holds base64 of `client_id:client_secret`. For a bearer token or API key it holds the value. The sandbox proxy adds it to outgoing requests, so the value never reaches the browser, the sandbox code or the app's saved data.

## Separating teams

Workspace secrets and evaluator rules are shared by everyone in a workspace. There are two ways to separate teams.

**Option 1. One workspace per team (recommended).** Each team gets its own workspace, with its own secrets, its own copy of this app, and its own datasets. Map each identity provider group to its workspace's role with SCIM or SSO Groups Sync, so adding someone to the group gives them access with no manual invite. Secrets stay separate with no extra setup. See [workspace roles](https://docs.langchain.com/langsmith/rbac#workspace-roles) and [organisation and workspace setup](https://docs.langchain.com/langsmith/set-up-hierarchy).

**Option 2. One shared workspace with team spaces and ABAC.** Under Settings, Team space, create a space per team. Each space is stored in a dataset named `offline-evals-app-state--<team>`, and the app shows only the spaces the user can read. An admin tags each team's space and test datasets with the team's resource tag, and an attribute-based access control (ABAC) policy attached to the team's role or user group limits reads to that tag. Use the typed credential option for each team's endpoint credentials. ABAC needs the Enterprise plan. Tags can be managed with Terraform. See [ABAC](https://docs.langchain.com/langsmith/abac), [resource tags](https://docs.langchain.com/langsmith/set-up-resource-tags), and [Terraform](https://docs.langchain.com/langsmith/manage-with-terraform).

New datasets need the team's tag when they are created, or other teams can see them.

## What has been tested

- **10 Dec 2026, headless runs of the app's own run code**, with the LangSmith bridge replaced by API calls. All three are experiments in the demo workspace:
  - **Agent code:** Module 2 supervisor from `main`, 13 of 13 rows answered, setup about 2 minutes. Low correctness (1.46 out of 5) is the Module 2 baseline's known weakness on aggregation questions.
  - **Existing answers:** 33 of 33 scored (correctness 3.67).
  - **HTTP:** the MDA agent, 13 of 13 (correctness 3.46).
- **November 2026:** a full HTTP run with an AI evaluator; single-turn and simulated runs; the test chat, CSV upload, prescripts and saving an evaluator.
- **Not tested:** clicking through the new UI in a browser; private repos for agent code; OAuth against a real identity provider; Azure OpenAI as the model connection; ABAC team separation.
