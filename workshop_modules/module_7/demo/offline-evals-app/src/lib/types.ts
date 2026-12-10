// What the app saves. Endpoints and run presets live in the app's own data
// (window.langsmith.setData), so everyone using the app sees the same ones.
// Secret values are never stored here: only the NAME of a LangSmith workspace
// secret, which the sandbox proxy swaps in on the way out.

export type AuthType = 'none' | 'bearer' | 'oauth';

export interface HeaderRow {
  name: string;
  /** Plain value, or the name of a workspace secret when secret is true. */
  value: string;
  secret: boolean;
}

/** How the app gets an answer for each dataset row.
 *  http: call a deployed agent's API. code: run the agent's code from a repo in the sandbox,
 *  like a notebook's target function (no deployment). existing: score answers already in the dataset. */
export type EndpointKind = 'http' | 'code' | 'existing';

export interface CodeTarget {
  /** Public git repo to clone, and the branch. */
  repo: string;
  branch: string;
  /** Shell command run once per test run, in the repo folder (install, build data). */
  setup: string;
  /** Plain environment variables for setup and every call. Never put secrets here. */
  env: { name: string; value: string }[];
  /** Workspace secret holding a LangSmith LLM Gateway key. The sandbox proxy adds it to
   *  requests to the gateway host, so model calls work with no key in the sandbox. */
  gatewaySecret: string;
  gatewayHost: string;
  /** Python defining target(inputs) -> str, run from the repo root. */
  code: string;
}

export interface Endpoint {
  id: string;
  name: string;
  folder: string;
  kind?: EndpointKind;
  code?: CodeTarget;
  /** existing: the dataset column holding the answer to score. */
  answerField?: string;
  method: 'POST' | 'GET' | 'PUT';
  /** May contain {{assistant}} or any other example field. */
  url: string;
  auth: {
    type: AuthType;
    /** bearer: workspace secret holding the token.
     *  oauth: workspace secret holding base64("client_id:client_secret"). */
    secretName: string;
    /** 'secret' (default): a workspace secret added by the sandbox proxy.
     *  'user': each user types their team's credential when they run; it is
     *  held in the tab's memory only and never saved. */
    source?: 'secret' | 'user';
    /** bearer only: send the credential as-is in this header (e.g. X-Api-Key) instead of
     *  Authorization: Bearer. LangGraph Agent Server deployments take X-Api-Key. */
    header?: string;
    tokenUrl: string;
    /** Extra form fields for the token request, as "scope=a&audience=b". */
    tokenParams: string;
  };
  headers: HeaderRow[];
  params: { name: string; value: string }[];
  /** JSON template. {{input}}, {{assistant}}, and any example field are filled in. */
  body: string;
  /** Dotted paths into the response. history.-1.content means the last item. */
  outputPath: string;
  contextPath: string;
  timeoutSeconds: number;
  /** JavaScript run in the sandbox before each request, like a Postman prescript.
   *  It gets vars and headers and may await fetch(); whatever it sets is used. */
  prescript?: string;
  /** Secrets for other hosts the prescript calls, e.g. a token service. */
  extraSecrets?: { host: string; path?: string; header: string; value: string }[];
}

/** A named set of variables, e.g. dev and prod, filled into the URL, body, and prescript. */
export interface Environment {
  id: string;
  name: string;
  vars: { name: string; value: string }[];
}

/** An OpenAI-compatible chat model used to simulate users and to try evaluator prompts. */
export interface LlmConfig {
  url: string;
  model: string;
  headerName: string;
  headerPrefix: string;
  secretName: string;
}

/** Default model connection: the LangSmith LLM Gateway, OpenAI Chat Completions format.
 *  The secret holds a LangSmith key whose workspace has the provider secret for the model.
 *  Any OpenAI-compatible URL works here too (OpenAI, Azure OpenAI, a company proxy). */
export const defaultLlm = (): LlmConfig => ({
  url: 'https://gateway.smith.langchain.com/v1/chat/completions',
  model: 'openai/gpt-5.4-mini',
  headerName: 'X-Api-Key',
  headerPrefix: '',
  secretName: 'LC_GATEWAY_KEY',
});

export interface EvaluatorMapping {
  /** An evaluator from the app's library (EvaluatorDef.id). */
  evaluatorId: string;
  /** Variable name in the evaluator -> where its value comes from, e.g. run.output or dataset.expectedOutput. */
  vars: Record<string, string>;
}

export type EvaluatorType = 'ai' | 'programmatic' | 'api' | 'human';
export type Scale = 'binary' | 'scale' | 'values' | 'number';

/** An evaluator in the app's library. AI, programmatic, and API evaluators run
 *  in the sandbox after each call and write feedback onto the run; human ones
 *  are scored by a person in the entry panel. */
export interface EvaluatorDef {
  id: string;
  name: string;
  type: EvaluatorType;
  folder?: string;
  description?: string;
  howCalculated?: string;
  /** From the evaluator store, read only. */
  builtIn?: boolean;
  scale: Scale;
  values?: string[];
  /** ai */
  system?: string;
  prompt?: string;
  /** programmatic: JavaScript defining validate(output, expectedOutput, input, context, messages). */
  code?: string;
  /** api */
  api?: { method: 'POST' | 'GET'; url: string; body: string; scorePath: string; reasonPath: string; secretName: string; header: string };
  /** human: what the rater is asked. */
  instructions?: string;
  /** Pass criteria: how a score turns into pass or fail. */
  pass: { op: '>=' | '<=' | '==' | '!='; value: string };
}

export interface DatasetColumn {
  key: string;
  /** Where it is stored on the example. */
  where: 'inputs' | 'outputs';
}

export interface RunPreset {
  id: string;
  name: string;
  endpointId: string;
  datasetId: string;
  mode: 'single' | 'simulated';
  evaluators: EvaluatorMapping[];
  environmentId?: string;
  /** Simulated session: most user turns before stopping. */
  maxTurns?: number;
}

export interface LogLine {
  t: string;
  level: 'info' | 'error';
  msg: string;
}

export interface RunRecord {
  experimentId: string;
  /** What the run did, step by step: sandbox, setup, each row, evaluators. */
  log?: LogLine[];
  kind?: EndpointKind;
  status?: 'running' | 'completed' | 'stopped' | 'failed';
  summary?: { rows: number; ok: number; failed: number; scores: Record<string, number> };
  experimentName: string;
  datasetId: string;
  datasetName: string;
  endpointName: string;
  startedAt: string;
  /** The setup it ran with, for Re-run. */
  preset?: RunPreset;
  tags?: string[];
  author?: string;
}

export interface AppData {
  endpoints?: Endpoint[];
  presets?: RunPreset[];
  runs?: RunRecord[];
  environments?: Environment[];
  llm?: LlmConfig;
  evaluators?: EvaluatorDef[];
}

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const blankEndpoint = (): Endpoint => ({
  id: newId(),
  name: 'New endpoint',
  folder: 'Agents',
  method: 'POST',
  url: 'https://',
  auth: { type: 'none', secretName: '', tokenUrl: '', tokenParams: '' },
  headers: [{ name: 'Content-Type', value: 'application/json', secret: false }],
  params: [],
  body: JSON.stringify({ input: '{{input}}' }, null, 2),
  outputPath: 'output',
  contextPath: '',
  timeoutSeconds: 120,
  prescript: '',
  extraSecrets: [],
});

/** Any LangGraph Agent Server deployment (LangSmith Deployment or Managed Deep Agents).
 *  Set deployment_url and assistant_id in an environment (Settings). Each user types the LangSmith
 *  key that calls the deployment when they run (held in the tab only); switch the credential source
 *  to a workspace secret (AGENT_SERVER_API_KEY) to share one key instead. Run context
 *  carries the caller's identity, so the agent never takes it from the chat. */
export const agentServerEndpoint = (): Endpoint => ({
  ...blankEndpoint(),
  name: 'LangGraph Agent Server (template)',
  folder: 'Deployed agents (HTTP)',
  url: '{{deployment_url}}/runs/wait',
  auth: { type: 'bearer', header: 'X-Api-Key', source: 'user', secretName: 'AGENT_SERVER_API_KEY', tokenUrl: '', tokenParams: '' },
  body: JSON.stringify(
    {
      assistant_id: '{{assistant_id}}',
      input: { messages: [{ role: 'user', content: '{{input}}' }] },
      context: { customer_id: '{{customer_id}}' },
    },
    null,
    2
  ),
  outputPath: 'messages.-1.content.0.text',
  timeoutSeconds: 180,
});

/** The workshop's Module 6 support agent on its Managed Deep Agents deployment. */
export const TECHHUB_DEPLOYMENT_URL = 'https://your-deployment.us.langgraph.app';

export const techhubEndpoint = (): Endpoint => ({
  ...agentServerEndpoint(),
  name: 'TechHub support agent (MDA)',
  folder: 'Deployed agents (HTTP)',
  url: `${TECHHUB_DEPLOYMENT_URL}/runs/wait`,
  body: JSON.stringify(
    {
      assistant_id: 'techhub-support',
      input: { messages: [{ role: 'user', content: '{{input}}' }] },
      context: { customer_id: '{{customer_id}}' },
    },
    null,
    2
  ),
});

const WORKSHOP_REPO = 'https://github.com/langchain-ai/langsmith-agent-lifecycle-workshop.git';

const workshopCode = (code: string): CodeTarget => ({
  repo: WORKSHOP_REPO,
  branch: 'main',
  setup: 'uv sync --no-dev -q && uv run --no-sync python data/data_generation/build_vectorstore.py',
  env: [
    { name: 'OPENAI_BASE_URL', value: 'https://gateway.smith.langchain.com/openai/v1' },
    { name: 'ANTHROPIC_BASE_URL', value: 'https://gateway.smith.langchain.com/anthropic' },
    { name: 'WORKSHOP_MODEL', value: 'openai:gpt-5.4-mini' },
    { name: 'DEEP_AGENT_MODEL', value: 'openai:gpt-5.4-mini' },
    { name: 'DEEP_AGENT_SMALL_MODEL', value: 'openai:gpt-5.4-mini' },
    { name: 'DEEP_AGENT_FALLBACK_MODEL', value: 'openai:gpt-5.4-mini' },
    { name: 'EMBEDDING_PROVIDER', value: 'openai' },
  ],
  gatewaySecret: 'LC_GATEWAY_KEY',
  gatewayHost: 'gateway.smith.langchain.com',
  code,
});

/** Module 2, Section 1: the supervisor HITL agent, run like the notebook's target_function. */
export const module2CodeEndpoint = (): Endpoint => ({
  ...blankEndpoint(),
  kind: 'code',
  name: 'Module 2 supervisor agent (repo code)',
  folder: 'Agent code (no deployment)',
  url: '',
  timeoutSeconds: 240,
  code: workshopCode(`import uuid
from agents.supervisor_hitl_agent import create_supervisor_hitl_agent

agent = create_supervisor_hitl_agent()


def target(inputs):
    config = {"configurable": {"thread_id": str(uuid.uuid4())}}
    result = agent.invoke({"messages": [{"role": "user", "content": inputs["question"]}]}, config=config)
    return result["messages"][-1].content
`),
});

/** Module 2, Section 2: the same supervisor with the SQL agent instead of the rigid DB agent. */
export const module2ImprovedCodeEndpoint = (): Endpoint => ({
  ...module2CodeEndpoint(),
  id: newId(),
  name: 'Module 2 improved agent, SQL (repo code)',
  code: workshopCode(`import uuid
from agents.docs_agent import create_docs_agent
from agents.sql_agent import create_sql_agent
from agents.supervisor_hitl_agent import create_supervisor_hitl_agent

agent = create_supervisor_hitl_agent(db_agent=create_sql_agent(), docs_agent=create_docs_agent())


def target(inputs):
    config = {"configurable": {"thread_id": str(uuid.uuid4())}}
    result = agent.invoke({"messages": [{"role": "user", "content": inputs["question"]}]}, config=config)
    return result["messages"][-1].content
`),
});

/** Module 4/5: the deep support agent. Identity comes from run context, never the chat. */
export const deepAgentCodeEndpoint = (): Endpoint => ({
  ...module2CodeEndpoint(),
  id: newId(),
  name: 'Module 4 deep support agent (repo code)',
  code: workshopCode(`import uuid
from agents.deep_support_agent import SupportContext, create_deep_support_agent

agent = create_deep_support_agent()


def target(inputs):
    config = {"configurable": {"thread_id": str(uuid.uuid4())}}
    result = agent.invoke(
        {"messages": [{"role": "user", "content": inputs["question"]}]},
        config=config,
        context=SupportContext(customer_id=inputs.get("customer_id") or None),
    )
    return result["messages"][-1].text
`),
});

/** Score answers you already have (from a CSV, a notebook, or another tool): no agent is called. */
export const existingAnswersEndpoint = (): Endpoint => ({
  ...blankEndpoint(),
  kind: 'existing',
  name: 'Answers already in the dataset',
  folder: 'Existing answers',
  url: '',
  answerField: 'answer',
});

/** A company REST agent behind an API gateway with OAuth client credentials.
 *  The workspace secret holds base64("client_id:client_secret"); the app fetches a token from
 *  tokenUrl before each run. Switch auth source to "user" when each team must type its own credential. */
export const oauthRestEndpoint = (): Endpoint => ({
  ...blankEndpoint(),
  name: 'REST agent with OAuth (template)',
  folder: 'Deployed agents (HTTP)',
  url: 'https://api.example.com/agents/{{assistant}}/answer',
  auth: { type: 'oauth', secretName: 'AGENT_OAUTH_CLIENT_BASIC', tokenUrl: 'https://api.example.com/oauth/token', tokenParams: '' },
  body: JSON.stringify({ user_id: '{{user_email}}', history: [{ role: 'user', content: '{{input}}' }] }, null, 2),
  outputPath: 'history.-1.content',
});

/** Same, for multi-turn agents: the whole conversation goes in history. */
export const multiturnEndpoint = (): Endpoint => ({
  ...oauthRestEndpoint(),
  name: 'REST agent with OAuth, multi-turn (template)',
  body: '{\n  "user_id": "{{user_email}}",\n  "history": {{history_json}}\n}',
});
