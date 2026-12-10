// A test run: every example in the dataset goes to the endpoint from one
// sandbox, a few at a time, and each answer is written to LangSmith as a run in
// a new experiment on the dataset. The evaluators attached in run setup then
// score each run in the same sandbox, and each score is written as feedback.
// Evaluators bound to the dataset in LangSmith also score it, as for any
// experiment.
import { getCredential, needsUserCredential } from './credentials';
import { callEndpoint, deleteSandbox, startSandbox, type CallResult, type Sandbox } from './runner';
import { createExperiment, createFeedback, endExperiment, listExamples, writeRun, type Example } from './ls';
import { resolve, runEvaluator, varsOf, type EvalContext, type EvalResult } from './evaluators';
import type { Endpoint, Environment, EvaluatorDef, LlmConfig, LogLine, RunPreset } from './types';

export interface RowState {
  example: Example;
  status: 'queued' | 'running' | 'done' | 'error';
  result?: CallResult;
  runId?: string;
  evals?: EvalResult[];
}

export interface LiveRun {
  experimentId: string;
  experimentName: string;
  datasetId: string;
  datasetName: string;
  endpoint: Endpoint;
  startedAt: string;
  rows: RowState[];
  finished: boolean;
  stopped?: boolean;
  error: string | null;
  /** Step-by-step log: sandbox, setup, each row, evaluators. */
  log: LogLine[];
}

const CONCURRENCY = 4;

/** Dataset row -> template variables. {{input}} is the question. */
export function exampleVars(ex: Example): Record<string, unknown> {
  const inp = ex.inputs ?? {};
  const msgs = inp.messages as { content?: string }[] | undefined;
  const question =
    (Array.isArray(msgs) && msgs[0]?.content) || inp.question || inp.input || Object.values(inp).find((v) => typeof v === 'string') || '';
  return { ...inp, input: question, question, assistant: inp.assistant ?? inp.assistant_name ?? inp.agent ?? '' };
}

export function expectedOf(ex: Example): string {
  const o = ex.outputs ?? {};
  // Named reference keys first; otherwise the longest text value, skipping ids.
  const fallback = Object.entries(o)
    .filter(([k, x]) => typeof x === 'string' && !/(^|_)id$|Id$/.test(k))
    .map(([, x]) => x as string)
    .sort((a, b) => b.length - a.length)[0];
  const v = o.expected ?? o.expectedOutput ?? o.expected_output ?? o.answer ?? o.output ?? o.reference ?? fallback;
  return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
}

/** Runs the attached evaluators on one finished call and writes their feedback. */
export async function scoreRow(
  sb: Sandbox,
  defs: EvaluatorDef[],
  mapping: RunPreset['evaluators'],
  ex: Example,
  result: Pick<CallResult, 'output' | 'context' | 'messages'>,
  runId: string | undefined,
  llm: LlmConfig | null
): Promise<EvalResult[]> {
  const c: EvalContext = {
    output: result.output,
    context: result.context,
    messages: result.messages ?? [],
    input: String(exampleVars(ex).input ?? ''),
    expectedOutput: expectedOf(ex),
    row: { ...(ex.inputs ?? {}), ...(ex.outputs ?? {}) },
  };
  const out: EvalResult[] = [];
  for (const m of mapping) {
    const d = defs.find((x) => x.id === m.evaluatorId);
    if (!d || d.type === 'human') continue;
    const values: Record<string, unknown> = {};
    for (const v of varsOf(d)) values[v] = resolve(m.vars[v] ?? '', c);
    const r = await runEvaluator(sb, d, values, llm);
    out.push(r);
    if (runId && !r.error) {
      await createFeedback(runId, r.key, r.score, r.value, r.reason, { evaluator: d.name, type: d.type, pass: r.pass }).catch(() => undefined);
    }
  }
  return out;
}

export async function executeRun(
  preset: RunPreset,
  endpoint: Endpoint,
  datasetName: string,
  update: (r: LiveRun) => void,
  ctx: { environment?: Environment; llm?: LlmConfig | null; evaluators?: EvaluatorDef[]; onlyExampleIds?: string[]; stopRef?: { stop: boolean } } = {}
): Promise<LiveRun> {
  const simulated = preset.mode === 'simulated';
  if (simulated && !ctx.llm?.secretName) throw new Error('Simulated sessions need a model connection. Set one under Settings.');
  if (needsUserCredential(endpoint) && !getCredential(endpoint.id)) throw new Error(`Enter your team's credential for "${endpoint.name}" before running.`);
  const defs = ctx.evaluators ?? [];
  const attached = preset.evaluators.filter((m) => defs.some((d) => d.id === m.evaluatorId));
  const needsLlm = simulated || attached.some((m) => defs.find((d) => d.id === m.evaluatorId)?.type === 'ai');
  const envVars = Object.fromEntries((ctx.environment?.vars ?? []).filter((v) => v.name).map((v) => [v.name, v.value]));
  let examples = await listExamples(preset.datasetId);
  if (ctx.onlyExampleIds?.length) examples = examples.filter((e) => ctx.onlyExampleIds!.includes(e.id));
  const stamp = new Date().toISOString().slice(0, 16).split(/[^0-9]/).join('');
  const kind = endpoint.kind ?? 'http';
  const meta = { app: 'offline-evals-app', kind, endpoint: endpoint.name, preset: preset.name, mode: preset.mode, environment: ctx.environment?.name ?? null };
  const exp = await createExperiment(`${endpoint.name} ${stamp}`, preset.datasetId, meta);
  const run: LiveRun = {
    experimentId: exp.id,
    experimentName: exp.name,
    datasetId: preset.datasetId,
    datasetName,
    endpoint,
    startedAt: new Date().toISOString(),
    rows: examples.map((example) => ({ example, status: 'queued' })),
    finished: false,
    error: null,
    log: [],
  };
  const emit = () => update({ ...run, rows: [...run.rows], log: [...run.log] });
  const log = (msg: string, level: LogLine['level'] = 'info') => {
    run.log.push({ t: new Date().toISOString(), level, msg });
    emit();
  };
  log(`Experiment "${exp.name}" created on dataset ${datasetName}: ${examples.length} rows, ${attached.length} evaluator(s).`);
  emit();

  let sb: Sandbox | null = null;
  try {
    const apiSecrets = attached
      .map((m) => defs.find((d) => d.id === m.evaluatorId))
      .filter((d): d is EvaluatorDef => d?.type === 'api' && Boolean(d.api?.secretName))
      .map((d) => ({ url: d.api!.url, header: d.api!.header, secretName: d.api!.secretName }));
    const needsSandbox = kind !== 'existing' || attached.length > 0;
    if (needsSandbox) {
      log(kind === 'code' ? 'Starting a sandbox to run the agent code (setup takes about 2 minutes).' : 'Starting a sandbox.');
      sb = await startSandbox(endpoint, needsLlm ? ctx.llm ?? null : null, apiSecrets, log);
      log('Sandbox ready.');
    }
    if (kind === 'existing') log(`Scoring the answers in the "${endpoint.answerField || 'answer'}" column. No agent is called.`);
    let next = 0;
    const worker = async () => {
      while (next < run.rows.length && !ctx.stopRef?.stop) {
        const i = next++;
        run.rows[i] = { ...run.rows[i], status: 'running' };
        emit();
        const ex = run.rows[i].example;
        const start = new Date();
        const vars = { ...envVars, ...exampleVars(ex) };
        const inp = ex.inputs ?? {};
        const result = await callEndpoint(sb as Sandbox, endpoint, vars, {
          llm: simulated ? ctx.llm : null,
          sim: simulated
            ? {
                scenario: String(inp.scenario ?? vars.input),
                persona: String(inp.persona ?? ''),
                firstMessage: String(inp.scenario ? inp.first_message ?? '' : vars.input),
                maxTurns: preset.maxTurns ?? 5,
              }
            : undefined,
        });
        const end = new Date(start.getTime() + Math.max(result.latency_ms, 1));
        let runId: string | undefined;
        try {
          runId = await writeRun({
            experimentId: exp.id,
            exampleId: ex.id,
            name: endpoint.name,
            inputs: ex.inputs,
            outputs: { output: result.output, context: result.context, status: result.status, messages: result.messages ?? [], turns: result.turns ?? 1 },
            error: result.ok ? null : result.error,
            start,
            end,
            metadata: { ...meta, latency_ms: result.latency_ms, request: result.request, response: result.raw },
          });
        } catch (err) {
          result.error = `${result.error ?? ''} Could not save the run: ${String(err)}`.trim();
        }
        run.rows[i] = { ...run.rows[i], status: result.ok ? 'done' : 'error', result, runId };
        const q = String(vars.input ?? '').slice(0, 60);
        if (result.ok) log(`Row ${i + 1}: answered in ${result.latency_ms} ms. "${q}"`);
        else log(`Row ${i + 1} failed: ${String(result.error ?? 'no answer').slice(0, 400)}`, 'error');
        if (result.ok && attached.length) {
          const evals = await scoreRow(sb as Sandbox, defs, attached, ex, result, runId, ctx.llm ?? null);
          run.rows[i] = { ...run.rows[i], evals };
          const errs = evals.filter((e) => e.error);
          log(`Row ${i + 1} scored: ${evals.map((e) => `${e.key}=${e.score ?? e.value ?? '-'}`).join(', ')}`);
          for (const e of errs) log(`Row ${i + 1} evaluator ${e.key} failed: ${String(e.error).slice(0, 300)}`, 'error');
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(simulated ? 2 : kind === 'code' ? 3 : CONCURRENCY, run.rows.length) }, worker));
    if (ctx.stopRef?.stop) {
      run.stopped = true;
      run.rows = run.rows.map((r) => (r.status === 'queued' ? { ...r, status: 'error', result: { ...(r.result as CallResult), ok: false, error: 'Stopped' } as CallResult } : r));
    }
  } catch (err) {
    console.error('[test run] failed', err);
    run.error = String((err as Error)?.message ?? err);
    log(`Run failed: ${run.error}`, 'error');
  } finally {
    await deleteSandbox(sb);
    await endExperiment(exp.id);
    const ok = run.rows.filter((r) => r.status === 'done').length;
    log(`${run.stopped ? 'Stopped' : 'Finished'}: ${ok} of ${run.rows.length} rows answered. Sandbox deleted.`, ok === run.rows.length ? 'info' : 'error');
    run.finished = true;
    emit();
  }
  return run;
}

/** "Add evaluators" on a finished run: score its saved runs with more evaluators. */
export async function addEvaluatorsToRun(
  rows: { example: Example; output: string; context: string; messages: { role: string; content: string }[]; runId?: string }[],
  defs: EvaluatorDef[],
  mapping: RunPreset['evaluators'],
  llm: LlmConfig | null,
  progress: (done: number) => void
) {
  const apiSecrets = mapping
    .map((m) => defs.find((d) => d.id === m.evaluatorId))
    .filter((d): d is EvaluatorDef => d?.type === 'api' && Boolean(d.api?.secretName))
    .map((d) => ({ url: d.api!.url, header: d.api!.header, secretName: d.api!.secretName }));
  const sb = await startSandbox(null, llm, apiSecrets);
  try {
    let done = 0;
    for (const r of rows) {
      if (!r.runId) continue;
      await scoreRow(sb, defs, mapping, r.example, r, r.runId, llm);
      progress(++done);
    }
  } finally {
    await deleteSandbox(sb);
  }
}
