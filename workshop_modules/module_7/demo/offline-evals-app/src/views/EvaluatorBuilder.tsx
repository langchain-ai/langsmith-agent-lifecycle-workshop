// Custom AI evaluator: model, scale, prompt with {{variables}}, the mapping of
// each variable to the run or the dataset, a playground to try it, and save
// onto a dataset so it scores every test run there.
import { useEffect, useRef, useState } from 'react';
import { Button } from '@langchain/macaw-components/Button';
import { Input } from '@langchain/macaw-components/Input';
import { Pane } from '@langchain/macaw-components/Pane';
import { Select } from '@langchain/macaw-components/Select';
import { Spinner } from '@langchain/macaw-components/Spinner';
import { Text } from '@langchain/macaw-components/Text';
import { Textarea } from '@langchain/macaw-components/Textarea';
import { PlayIcon } from '@phosphor-icons/react/dist/ssr/Play';
import { MAPPING_SOURCES, createEvaluatorRule, errText, modelManifest, scoreSchema, type Dataset, type Scale } from '../lib/ls';
import { callLlm, deleteSandbox, startSandbox, type Sandbox } from '../lib/runner';
import type { LlmConfig } from '../lib/types';
import { Block, Field, Mono } from '../lib/ui';

const DEFAULT_PROMPT = `You are checking an assistant's answer.

Question:
{{question}}

Assistant answer:
{{output}}

Expected answer:
{{expected}}

REQUIREMENT: The answer gives the same facts as the expected answer and adds nothing that contradicts it.

SCORING CRITERIA: 5 when every fact matches, 3 when the main fact matches but details are missing, 1 when it contradicts the expected answer.`;

const defaultSource = (v: string) =>
  v === 'output' || v === 'answer'
    ? 'output.output'
    : v === 'context'
      ? 'output.context'
      : v === 'messages' || v === 'conversation'
        ? 'output.messages'
        : v === 'question' || v === 'input'
          ? 'input.question'
          : 'referenceOutput.expected';

export function EvaluatorBuilder({
  open,
  onClose,
  datasets,
  llm,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  datasets: Dataset[];
  llm: LlmConfig;
  onSaved: () => void;
}) {
  const [name, setName] = useState('Answer correctness');
  const [datasetId, setDatasetId] = useState<string | undefined>(datasets[0]?.id);
  const [scale, setScale] = useState<Scale>('scale');
  const [values, setValues] = useState('correct, partially correct, incorrect');
  const [system, setSystem] = useState('You are a strict evaluator. Return your reasoning and the score.');
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [sample, setSample] = useState<Record<string, string>>({});
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sbRef = useRef<Sandbox | null>(null);

  const vars = [...new Set([...`${system}\n${prompt}`.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim()))];
  useEffect(() => {
    setMapping((m) => Object.fromEntries(vars.map((v) => [v, m[v] ?? defaultSource(v)])));
  }, [vars.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => void deleteSandbox(sbRef.current), []);

  const valueList = values.split(',').map((v) => v.trim()).filter(Boolean);
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'score';
  const fill = (t: string) => t.replace(/\{\{([^}]+)\}\}/g, (_, v: string) => sample[v.trim()] ?? '');

  const test = async () => {
    setBusy('test');
    setError(null);
    setResult(null);
    try {
      if (!sbRef.current) sbRef.current = await startSandbox(null, llm);
      const schema = scoreSchema(key, scale, valueList);
      const reply = await callLlm(sbRef.current, llm, [
        { role: 'system', content: `${fill(system)}\n\nReply with only a JSON object matching this schema:\n${JSON.stringify(schema)}` },
        { role: 'user', content: fill(prompt) },
      ]);
      setResult(reply);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!datasetId) return;
    setBusy('save');
    setError(null);
    try {
      await createEvaluatorRule({ name, datasetId, system, prompt, scale, values: valueList, mapping, model: modelManifest(llm.url, llm.model, llm.secretName) });
      onSaved();
      onClose();
    } catch (err) {
      setError(`LangSmith did not accept the evaluator: ${errText(err)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Pane open={open} onClose={onClose} title="Create AI evaluator" className="w-[760px] max-w-full">
      <div className="flex flex-col gap-space-4 p-space-4">
        <div className="grid gap-space-3 md:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={setName} />
          </Field>
          <Field label="Attach to dataset" hint="It scores every test run on this dataset.">
            <Select value={datasetId} onChange={(v) => setDatasetId(v ?? undefined)} options={datasets.map((d) => ({ value: d.id, label: d.name }))} />
          </Field>
          <Field label="Model" hint="From the model connection under Settings.">
            <Input value={llm.model} disabled onChange={() => undefined} />
          </Field>
          <Field label="Scale">
            <Select
              value={scale}
              hideSearch
              onChange={(v) => v && setScale(v as Scale)}
              options={[
                { value: 'binary', label: 'Binary (true or false)' },
                { value: 'scale', label: 'Scale (1 to 5)' },
                { value: 'values', label: 'String values' },
                { value: 'number', label: 'Number' },
              ]}
            />
          </Field>
          {scale === 'values' && (
            <Field label="Allowed values" hint="Comma separated.">
              <Input value={values} onChange={setValues} />
            </Field>
          )}
        </div>

        <Field label="System message">
          <Textarea rows={2} value={system} onChange={setSystem} />
        </Field>
        <Field label="Prompt" hint="Use {{variables}}. Each one is mapped below.">
          <Textarea rows={14} value={prompt} onChange={setPrompt} inputClassName="font-mono text-xs" />
        </Field>

        <Block title="Variable mapping">
          {vars.map((v) => (
            <div key={v} className="grid items-center gap-space-2 md:grid-cols-[160px_1fr]">
              <code className="font-mono text-xs">{`{{${v}}}`}</code>
              <Select value={mapping[v]} hideSearch onChange={(x) => x && setMapping({ ...mapping, [v]: x })} options={MAPPING_SOURCES} />
            </div>
          ))}
        </Block>

        <Block
          title="Playground"
          right={
            <Button size="sm" variant="outlined" color="secondary" leftDecorator={PlayIcon} onClick={test} disabled={busy !== null || !llm.secretName}>
              Run
            </Button>
          }
        >
          {vars.map((v) => (
            <Field key={v} label={v}>
              <Textarea rows={2} value={sample[v] ?? ''} onChange={(x) => setSample({ ...sample, [v]: x })} />
            </Field>
          ))}
          {busy === 'test' && <Spinner size="sm" />}
          {result && <Mono clamp text={result} />}
        </Block>

        {error && <Text color="error">{error}</Text>}
        <div className="flex justify-end gap-space-2 border-t border-subtle pt-space-3">
          <Button variant="outlined" color="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy !== null || !datasetId || !name}>
            {busy === 'save' ? 'Saving' : 'Save evaluator'}
          </Button>
        </div>
      </div>
    </Pane>
  );
}
