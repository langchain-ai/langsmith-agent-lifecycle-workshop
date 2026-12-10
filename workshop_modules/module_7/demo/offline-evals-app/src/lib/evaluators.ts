// The app's evaluator library: AI, programmatic, API-based, and human
// evaluators, as in the team's current tool. AI, programmatic, and API
// evaluators run in the run's sandbox right after each call, and each result
// is written to LangSmith as feedback on the run. Human evaluators are scored
// in the entry panel.
import { callLlm, runApiEvaluator, runJsEvaluator, type Sandbox } from './runner';
import type { EvaluatorDef, LlmConfig } from './types';

const JUDGE_SYSTEM =
  'You are an expert AI evaluator deeply specializing in grading data provided to you based on certain conditions. Grade only on the requirements and scoring criteria given.';

const ai = (id: string, name: string, description: string, howCalculated: string, prompt: string, scale: EvaluatorDef['scale'] = 'binary', pass: EvaluatorDef['pass'] = { op: '==', value: 'true' }): EvaluatorDef => ({
  id,
  name,
  type: 'ai',
  builtIn: true,
  description,
  howCalculated,
  scale,
  system: JUDGE_SYSTEM,
  prompt,
  pass,
});

/** Ready-made evaluators, the equivalent of the evaluator store. */
export const STORE: EvaluatorDef[] = [
  ai(
    'store-agent-trajectory',
    'Agent Trajectory',
    "Measures whether an agent follows the correct sequence of actions to achieve the user's goal, across the whole session.",
    'Infers the task from the conversation, then checks that every required step happened, in a sensible order.',
    'Conversation:\n{{session}}\n\nREQUIREMENT: The assistant completed every step needed to achieve the user\'s goal, in a sensible order.\n\nSCORING CRITERIA: true if all required steps were done; false if any critical step was missed or done out of order.'
  ),
  ai(
    'store-faithfulness',
    'Faithfulness',
    'Checks that every claim in the answer is supported by the retrieved context.',
    'Splits the answer into claims and checks each against the context.',
    'Retrieved context:\n{{context}}\n\nAnswer:\n{{output}}\n\nREQUIREMENT: Every claim in the answer is supported by the retrieved context.\n\nSCORING CRITERIA: true if every claim is supported; false if any claim is not.'
  ),
  ai(
    'store-task-success',
    'Task Success',
    "Checks whether the assistant achieved what the user asked for.",
    'Reads the request and the answer and decides whether the request was fully handled.',
    'User request:\n{{input}}\n\nAnswer:\n{{output}}\n\nREQUIREMENT: The answer fully does what the user asked.\n\nSCORING CRITERIA: true if the task is done; false if it is partly done or not done.'
  ),
  ai(
    'store-clarity',
    'Clarity',
    'Rates how clear and easy to follow the answer is.',
    'Scores structure, wording, and directness from 1 to 5.',
    'Answer:\n{{output}}\n\nREQUIREMENT: The answer is clear, well structured, and direct.\n\nSCORING CRITERIA: 5 very clear; 3 understandable with effort; 1 confusing.',
    'scale',
    { op: '>=', value: '4' }
  ),
  ai(
    'store-correctness',
    'Answer Correctness',
    'Compares the answer with the expected output.',
    'Checks that the answer gives the same facts as the expected output and contradicts none of them.',
    'Question:\n{{input}}\n\nAnswer:\n{{output}}\n\nExpected output:\n{{expectedOutput}}\n\nREQUIREMENT: The answer gives the same facts as the expected output and adds nothing that contradicts it.\n\nSCORING CRITERIA: 5 every fact matches; 3 the main fact matches but details are missing; 1 it contradicts the expected output.',
    'scale',
    { op: '>=', value: '4' }
  ),
  {
    id: 'store-links',
    name: 'Links_evaluator',
    type: 'programmatic',
    builtIn: true,
    description: 'Passes when the answer contains at least one link.',
    howCalculated: 'A regular expression looks for http or https URLs in the answer.',
    scale: 'binary',
    code: 'function validate(output, expectedOutput) {\n  return /https?:\\/\\/\\S+/.test(output || "");\n}',
    pass: { op: '==', value: 'true' },
  },
  {
    id: 'store-semantic-similarity',
    name: 'Semantic Similarity',
    type: 'programmatic',
    builtIn: true,
    description: 'Word overlap between the answer and the expected output, from 0 to 1.',
    howCalculated: 'Share of the expected output\'s words that appear in the answer, ignoring case and punctuation.',
    scale: 'number',
    code:
      'function validate(output, expectedOutput) {\n  const words = (t) => (t || "").toLowerCase().match(/[\\p{L}\\p{N}]+/gu) || [];\n  const exp = new Set(words(expectedOutput));\n  if (!exp.size) return 0;\n  const out = new Set(words(output));\n  let hit = 0;\n  exp.forEach((w) => { if (out.has(w)) hit++; });\n  return Math.round((hit / exp.size) * 100) / 100;\n}',
    pass: { op: '>=', value: '0.5' },
  },
  {
    id: 'store-human',
    name: 'Human review',
    type: 'human',
    builtIn: true,
    description: 'A person rates the answer from 1 to 5 in the entry panel.',
    howCalculated: 'Set by the rater with Annotate.',
    scale: 'scale',
    instructions: 'Rate the answer from 1 (wrong or unhelpful) to 5 (correct and complete).',
    pass: { op: '>=', value: '4' },
  },
];

export const TYPE_LABEL: Record<EvaluatorDef['type'], string> = {
  ai: 'AI',
  programmatic: 'Programmatic',
  api: 'API-based',
  human: 'Human',
};

export const TYPE_COLOR: Record<EvaluatorDef['type'], 'success' | 'error' | 'primary' | 'secondary'> = {
  ai: 'success',
  programmatic: 'error',
  api: 'primary',
  human: 'secondary',
};

/** Feedback key the evaluator writes to the run. */
export const feedbackKey = (d: EvaluatorDef) => d.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'score';

/** Variables the evaluator needs: {{x}} in an AI prompt or API body, or the validate() arguments. */
export function varsOf(d: EvaluatorDef): string[] {
  if (d.type === 'ai') return [...new Set([...`${d.system ?? ''}\n${d.prompt ?? ''}`.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim()))];
  if (d.type === 'api') return [...new Set([...`${d.api?.url ?? ''}\n${d.api?.body ?? ''}`.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim()))];
  if (d.type === 'programmatic') return ['output', 'expectedOutput', 'input', 'context', 'messages'];
  return ['output', 'expectedOutput'];
}

export const SOURCES = [
  { value: 'run.output', label: 'run.output' },
  { value: 'run.context', label: 'run.context' },
  { value: 'run.messages', label: 'run.messages (session)' },
  { value: 'dataset.input', label: 'dataset.input' },
  { value: 'dataset.expectedOutput', label: 'dataset.expectedOutput' },
];

export function defaultSource(v: string): string {
  const k = v.toLowerCase();
  if (['output', 'answer', 'response'].includes(k)) return 'run.output';
  if (['context', 'retrieved_context'].includes(k)) return 'run.context';
  if (['messages', 'session', 'conversation', 'history'].includes(k)) return 'run.messages';
  if (['input', 'question', 'query'].includes(k)) return 'dataset.input';
  if (['expectedoutput', 'expected_output', 'expected', 'reference'].includes(k)) return 'dataset.expectedOutput';
  return `dataset.${v}`;
}

export interface EvalContext {
  output: string;
  context: string;
  messages: { role: string; content: string }[];
  input: string;
  expectedOutput: string;
  row: Record<string, unknown>;
}

export function resolve(source: string, c: EvalContext): unknown {
  switch (source) {
    case 'run.output':
      return c.output;
    case 'run.context':
      return c.context;
    case 'run.messages':
      return c.messages.map((m) => `${m.role}: ${m.content}`).join('\n');
    case 'dataset.input':
      return c.input;
    case 'dataset.expectedOutput':
      return c.expectedOutput;
    default:
      return source.startsWith('dataset.') ? c.row[source.slice(8)] ?? '' : '';
  }
}

export interface EvalResult {
  key: string;
  score: number | null;
  value: unknown;
  reason: string;
  pass: boolean | null;
  error?: string;
}

/** Pass or fail from the evaluator's pass criteria. */
export function passes(d: EvaluatorDef, score: number | null, value: unknown): boolean | null {
  const raw = d.scale === 'values' ? value : d.scale === 'binary' ? (score == null ? null : score >= 1) : score;
  if (raw == null) return null;
  const want = d.pass.value.trim();
  if (d.scale === 'binary') {
    const w = /^(true|yes|1)$/i.test(want);
    return d.pass.op === '!=' ? raw !== w : raw === w;
  }
  if (d.scale === 'values') return d.pass.op === '!=' ? String(raw) !== want : String(raw) === want;
  const n = Number(raw);
  const t = Number(want);
  return d.pass.op === '>=' ? n >= t : d.pass.op === '<=' ? n <= t : d.pass.op === '==' ? n === t : n !== t;
}

function toScore(d: EvaluatorDef, r: unknown): { score: number | null; value: unknown } {
  if (d.scale === 'binary') {
    const b = typeof r === 'string' ? /^(true|yes|1|pass)$/i.test(r.trim()) : Boolean(r);
    return { score: b ? 1 : 0, value: b };
  }
  if (d.scale === 'values') return { score: null, value: r == null ? null : String(r) };
  const n = typeof r === 'number' ? r : Number(r);
  return { score: Number.isFinite(n) ? n : null, value: r };
}

function scaleText(d: EvaluatorDef) {
  return d.scale === 'binary'
    ? '"score" must be true or false'
    : d.scale === 'scale'
      ? '"score" must be an integer from 1 to 5'
      : d.scale === 'number'
        ? '"score" must be a number'
        : `"score" must be one of: ${(d.values ?? []).join(', ')}`;
}

/** Runs one evaluator on one run's values. */
export async function runEvaluator(sb: Sandbox, d: EvaluatorDef, values: Record<string, unknown>, llm: LlmConfig | null): Promise<EvalResult> {
  const key = feedbackKey(d);
  try {
    let raw: unknown;
    let reason = '';
    if (d.type === 'ai') {
      if (!llm) throw new Error('No model connection is set under Settings.');
      const fill = (t: string) => t.replace(/\{\{([^}]+)\}\}/g, (_, v: string) => String(values[v.trim()] ?? ''));
      const reply = await callLlm(sb, llm, [
        { role: 'system', content: `${fill(d.system ?? JUDGE_SYSTEM)}\n\nReply with only a JSON object {"reasoning": string, "score": ...}, where ${scaleText(d)}.` },
        { role: 'user', content: fill(d.prompt ?? '') },
      ]);
      const m = reply.match(/\{[\s\S]*\}/);
      const j = JSON.parse(m ? m[0] : reply) as { score?: unknown; reasoning?: string };
      raw = j.score;
      reason = j.reasoning ?? '';
    } else if (d.type === 'programmatic') {
      const r = await runJsEvaluator(sb, d.code ?? '', values);
      if (r && typeof r === 'object' && 'score' in (r as object)) {
        raw = (r as { score: unknown }).score;
        reason = String((r as { reason?: unknown }).reason ?? '');
      } else raw = r;
    } else if (d.type === 'api' && d.api) {
      const r = await runApiEvaluator(sb, d.api, values);
      raw = r.result;
      reason = r.reason;
    } else {
      return { key, score: null, value: null, reason: '', pass: null };
    }
    const { score, value } = toScore(d, raw);
    return { key, score, value, reason, pass: passes(d, score, value) };
  } catch (err) {
    return { key, score: null, value: null, reason: '', pass: null, error: String((err as Error)?.message ?? err) };
  }
}

export const blankEvaluator = (type: EvaluatorDef['type'], id: string): EvaluatorDef => {
  const n = Math.floor(10000 + Math.random() * 89999);
  if (type === 'programmatic')
    return {
      id,
      type,
      name: `ProgrammaticEvaluator-${n}`,
      scale: 'binary',
      code: 'function validate(output, expectedOutput, input, context, messages) {\n  // Return true or false, a number, or { score, reason }.\n  return (output || "").length > 0;\n}',
      pass: { op: '==', value: 'true' },
    };
  if (type === 'api')
    return {
      id,
      type,
      name: `APIEvaluator-${n}`,
      scale: 'number',
      api: { method: 'POST', url: 'https://', body: '{\n  "output": "{{output}}",\n  "expected": "{{expectedOutput}}"\n}', scorePath: 'score', reasonPath: 'reason', secretName: '', header: 'Authorization' },
      pass: { op: '>=', value: '0.5' },
    };
  if (type === 'human')
    return { id, type, name: `HumanEvaluator-${n}`, scale: 'scale', instructions: 'Rate the answer from 1 to 5.', pass: { op: '>=', value: '4' } };
  return {
    id,
    type,
    name: `AIEvaluator-${n}`,
    scale: 'binary',
    system: JUDGE_SYSTEM,
    prompt: 'Here are the requirements that you should evaluate based on: ```REQUIREMENT```\n\nHere are the scoring criteria that you must use to give a score and reasoning: <SCORING CRITERIA>\n\nAnswer:\n{{output}}\n\nExpected output:\n{{expectedOutput}}',
    pass: { op: '==', value: 'true' },
  };
};
