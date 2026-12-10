// LangSmith API access, entirely through window.langsmith.call (the sandbox has no
// network of its own).

type Params = Record<string, string | string[]>;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One API call, retried with backoff on rate limits. */
export async function call<T>(operation: string, args?: { params?: Params; body?: unknown }): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return (await window.langsmith.call(operation, args)) as T;
    } catch (err) {
      const msg = errText(err);
      if (attempt < 4 && /429|rate|too many/i.test(msg)) {
        await sleep(1500 * 2 ** attempt + Math.random() * 500);
        continue;
      }
      throw err;
    }
  }
}

export const errText = (err: unknown) => String((err as Error)?.message ?? err);

export interface Dataset {
  id: string;
  name: string;
  tenant_id: string;
  example_count?: number;
}

export interface Experiment {
  id: string;
  name: string;
  start_time: string;
  run_count?: number;
  /** Share of the experiment's runs that errored, 0 to 1. */
  error_rate?: number | null;
  feedback_stats?: Record<string, { avg?: number | null; n?: number }> | null;
}

/** Datasets for the picker. Busy workspaces have more than one page, so the
 *  default dataset is fetched by name and always included. */
export async function listDatasets(_defaultName = ''): Promise<Dataset[]> {
  // Every page, newest first, so a freshly uploaded dataset is at the top.
  const all: Dataset[] = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const page = await call<Dataset[]>('GET /api/v1/datasets', {
      params: { limit: '100', offset: String(offset), sort_by: 'last_session_start_time', sort_by_desc: 'true' },
    }).catch(() => call<Dataset[]>('GET /api/v1/datasets', { params: { limit: '100', offset: String(offset) } }));
    all.push(...page);
    if (page.length < 100) break;
  }
  return [...new Map(all.map((d) => [d.id, d])).values()];
}

/** Most recent experiments on a dataset, newest first, with feedback averages. */
export async function listExperiments(datasetId: string, limit = 10): Promise<Experiment[]> {
  return call<Experiment[]>('GET /api/v1/sessions', {
    params: {
      reference_dataset: datasetId,
      sort_by: 'start_time',
      sort_by_desc: 'true',
      include_stats: 'true',
      limit: String(limit),
    },
  });
}

export interface Example {
  id: string;
  inputs: Record<string, unknown>;
  outputs?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

export interface RunResult {
  id: string;
  reference_example_id: string | null;
  status?: string;
  outputs?: Record<string, unknown> | null;
  error?: string | null;
}

export interface Feedback {
  run_id: string;
  key: string;
  score: number | null;
  value?: unknown;
  comment?: string | null;
}

export async function listExamples(datasetId: string): Promise<Example[]> {
  return call<Example[]>('GET /api/v1/examples', { params: { dataset: datasetId, limit: '100' } });
}

/** Root runs of an experiment, one per dataset example. */
export async function experimentRuns(experimentId: string): Promise<RunResult[]> {
  const res = await call<{ items: RunResult[] }>('POST /v2/runs/query', {
    body: {
      project_ids: [experimentId],
      is_root: true,
      page_size: 100,
      selects: ['ID', 'OUTPUTS', 'ERROR', 'REFERENCE_EXAMPLE_ID', 'STATUS'],
    },
  });
  return res.items ?? [];
}

export async function runFeedback(runIds: string[]): Promise<Feedback[]> {
  if (runIds.length === 0) return [];
  return call<Feedback[]>('GET /api/v1/feedback', { params: { run: runIds, limit: '100' } });
}

export function experimentPath(workspaceId: string, datasetId: string, experimentId: string) {
  return `/o/${workspaceId}/datasets/${datasetId}/compare?selectedSessions=${experimentId}`;
}

export interface BoundEvaluator {
  id: string;
  display_name: string;
}

/** Evaluators bound to a dataset. They run on every experiment on it, and are
 *  owned by the platform team, so the app only lists them. */
export async function datasetEvaluators(datasetId: string): Promise<BoundEvaluator[]> {
  try {
    return await call<BoundEvaluator[]>('GET /api/v1/runs/rules', { params: { dataset_id: datasetId } });
  } catch {
    return [];
  }
}

// ---- Experiments written by this app -------------------------------------

const uuid = () => crypto.randomUUID();

/** An experiment on the dataset. Evaluators bound to the dataset score its runs. */
export async function createExperiment(name: string, datasetId: string, metadata: Record<string, unknown>) {
  return call<{ id: string; name: string }>('POST /api/v1/sessions', {
    body: { name, reference_dataset_id: datasetId, start_time: new Date().toISOString(), extra: { metadata } },
  });
}

export async function endExperiment(id: string) {
  await call(`PATCH /api/v1/sessions/${id}`, { body: { end_time: new Date().toISOString() } }).catch(() => undefined);
}

const dotted = (t: Date, id: string) =>
  `${t.toISOString().replace(/[-:]/g, '').replace('.', '').replace('Z', '')}000Z${id}`;

/** One root run per example, as the SDK's evaluate() would write it. */
export async function writeRun(args: {
  experimentId: string;
  exampleId: string;
  name: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  error: string | null;
  start: Date;
  end: Date;
  metadata: Record<string, unknown>;
}) {
  const id = uuid();
  await call('POST /runs/batch', {
    body: {
      post: [
        {
          id,
          trace_id: id,
          dotted_order: dotted(args.start, id),
          name: args.name,
          run_type: 'chain',
          inputs: args.inputs,
          outputs: args.outputs,
          error: args.error ?? undefined,
          start_time: args.start.toISOString(),
          end_time: args.end.toISOString(),
          session_id: args.experimentId,
          reference_example_id: args.exampleId,
          extra: { metadata: args.metadata },
        },
      ],
    },
  });
  return id;
}

// ---- Datasets -------------------------------------------------------------

export async function createDatasetWithExamples(
  name: string,
  description: string,
  rows: { inputs: Record<string, unknown>; outputs: Record<string, unknown> }[]
) {
  const ds = await call<Dataset>('POST /api/v1/datasets', { body: { name, description, data_type: 'kv' } });
  for (let i = 0; i < rows.length; i += 100) {
    await call('POST /api/v1/examples/bulk', {
      body: rows.slice(i, i + 100).map((r) => ({ dataset_id: ds.id, inputs: r.inputs, outputs: r.outputs })),
    });
  }
  return ds;
}

export function datasetPath(workspaceId: string, datasetId: string) {
  return `/o/${workspaceId}/datasets/${datasetId}`;
}

export function runPath(workspaceId: string, experimentId: string, runId: string) {
  return `/o/${workspaceId}/projects/p/${experimentId}?peek=${runId}`;
}

/** Full run (inputs, outputs, latency) for the detail panel. */
export async function experimentRunsFull(experimentId: string) {
  const res = await call<{ items: (RunResult & { inputs?: Record<string, unknown>; start_time?: string; end_time?: string; extra?: { metadata?: Record<string, unknown> } })[] }>(
    'POST /v2/runs/query',
    {
      body: {
        project_ids: [experimentId],
        is_root: true,
        page_size: 100,
        selects: ['ID', 'INPUTS', 'OUTPUTS', 'ERROR', 'REFERENCE_EXAMPLE_ID', 'STATUS', 'START_TIME', 'END_TIME', 'EXTRA'],
      },
    }
  );
  return res.items ?? [];
}

// ---- Evaluator builder ----------------------------------------------------

export type Scale = 'binary' | 'scale' | 'values' | 'number';

/** Where an evaluator prompt variable gets its value. Values are LangSmith's
 *  rule variable-mapping paths. */
export const MAPPING_SOURCES = [
  { value: 'output.output', label: 'Run output (the answer)' },
  { value: 'output.context', label: 'Run context (retrieved)' },
  { value: 'output.messages', label: 'Run messages (whole conversation)' },
  { value: 'input.question', label: 'Dataset question' },
  { value: 'referenceOutput.expected', label: 'Dataset expected output' },
];

export function scoreSchema(key: string, scale: Scale, values: string[]) {
  const prop =
    scale === 'binary'
      ? { type: 'boolean', description: 'True if the requirement is met.' }
      : scale === 'scale'
        ? { type: 'integer', minimum: 1, maximum: 5, description: 'Score from 1 (worst) to 5 (best).' }
        : scale === 'number'
          ? { type: 'number', description: 'Numeric score.' }
          : { type: 'string', enum: values, description: 'One of the allowed values.' };
  return {
    title: key,
    description: 'Score the response.',
    type: 'object',
    properties: { reasoning: { type: 'string', description: 'Why, in one or two sentences.' }, [key]: prop },
    required: ['reasoning', key],
  };
}

/** LangChain model manifest for the rule, built from the model connection. */
export function modelManifest(url: string, model: string, secretName: string) {
  const key = { lc: 1, type: 'secret', id: [secretName] };
  const azure = url.match(/https:\/\/([^/]+\.openai\.azure\.com)\/openai\/deployments\/([^/]+)\/.*api-version=([^&]+)/);
  if (azure) {
    return {
      lc: 1,
      type: 'constructor',
      id: ['langchain', 'chat_models', 'azure_openai', 'AzureChatOpenAI'],
      kwargs: { azure_endpoint: `https://${azure[1]}`, deployment_name: azure[2], openai_api_version: azure[3], temperature: 0, openai_api_key: key },
    };
  }
  return { lc: 1, type: 'constructor', id: ['langchain', 'chat_models', 'openai', 'ChatOpenAI'], kwargs: { model, temperature: 0, openai_api_key: key } };
}

/** An LLM-as-judge evaluator attached to a dataset, so it scores every experiment on it. */
export async function createEvaluatorRule(args: {
  name: string;
  datasetId: string;
  system: string;
  prompt: string;
  scale: Scale;
  values: string[];
  mapping: Record<string, string>;
  model: unknown;
}) {
  const key = args.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'score';
  return call('POST /api/v1/runs/rules', {
    body: {
      display_name: args.name,
      dataset_id: args.datasetId,
      sampling_rate: 1,
      is_enabled: true,
      evaluators: [
        {
          structured: {
            prompt: [
              ['system', args.system],
              ['human', args.prompt],
            ],
            template_format: 'mustache',
            schema: scoreSchema(key, args.scale, args.values),
            variable_mapping: args.mapping,
            model: args.model,
          },
        },
      ],
    },
  });
}

// ---- Dataset editing ------------------------------------------------------

export async function listExamplesFull(datasetId: string, opts: { split?: string; asOf?: string } = {}): Promise<(Example & { split?: string[] | string | null; modified_at?: string })[]> {
  const all: (Example & { split?: string[] | string | null })[] = [];
  for (let offset = 0; offset < 10000; offset += 100) {
    const params: Record<string, string | string[]> = { dataset: datasetId, limit: '100', offset: String(offset) };
    if (opts.split) params.splits = [opts.split];
    if (opts.asOf) params.as_of = opts.asOf;
    const page = await call<(Example & { split?: string[] | string | null })[]>('GET /api/v1/examples', { params });
    all.push(...page);
    if (page.length < 100) break;
  }
  return all;
}

export async function createExample(datasetId: string, inputs: Record<string, unknown>, outputs: Record<string, unknown>, split?: string) {
  return call<Example>('POST /api/v1/examples', { body: { dataset_id: datasetId, inputs, outputs, ...(split ? { split } : {}) } });
}

export async function updateExample(id: string, patch: { inputs?: Record<string, unknown>; outputs?: Record<string, unknown> }) {
  return call(`PATCH /api/v1/examples/${id}`, { body: patch });
}

export async function deleteExample(id: string) {
  return call(`DELETE /api/v1/examples/${id}`);
}

export async function listSplits(datasetId: string): Promise<string[]> {
  try {
    return await call<string[]>(`GET /api/v1/datasets/${datasetId}/splits`);
  } catch {
    return [];
  }
}

export async function addToSplit(datasetId: string, split: string, exampleIds: string[], remove = false) {
  return call(`PUT /api/v1/datasets/${datasetId}/splits`, { body: { split_name: split, examples: exampleIds, remove } });
}

export interface DatasetVersion {
  as_of: string;
  tags?: string[];
}

export async function listVersions(datasetId: string): Promise<DatasetVersion[]> {
  try {
    const r = await call<DatasetVersion[] | { items?: DatasetVersion[] }>(`GET /api/v1/datasets/${datasetId}/versions`, { params: { limit: '50' } });
    return Array.isArray(r) ? r : r.items ?? [];
  } catch {
    return [];
  }
}

export async function createEmptyDataset(name: string) {
  return call<Dataset>('POST /api/v1/datasets', { body: { name, description: 'Created in the Offline evals app', data_type: 'kv' } });
}

/** One evaluator result on a run. */
export async function createFeedback(runId: string, key: string, score: number | null, value: unknown, comment: string, extra: Record<string, unknown> = {}) {
  return call('POST /api/v1/feedback', {
    body: { run_id: runId, key, score, value: value ?? undefined, comment, feedback_source: { type: 'app', metadata: { app: 'offline-evals', ...extra } } },
  });
}
