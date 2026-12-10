// "Set up test run": the side panel opened from an endpoint's or a dataset's
// Test button. Single turn or simulated session, dataset, the response fields,
// evaluators from the library with each variable mapped to the run or the
// dataset, presets, and the trigger.
import { useEffect, useState } from 'react';
import { Badge } from '@langchain/macaw-components/Badge';
import { Button } from '@langchain/macaw-components/Button';
import { Checkbox } from '@langchain/macaw-components/Checkbox';
import { Input } from '@langchain/macaw-components/Input';
import { Pane } from '@langchain/macaw-components/Pane';
import { Select } from '@langchain/macaw-components/Select';
import { Spinner } from '@langchain/macaw-components/Spinner';
import { Text } from '@langchain/macaw-components/Text';
import { CredentialField } from '../lib/CredentialField';
import { getCredential, needsUserCredential } from '../lib/credentials';
import { PaperPlaneRightIcon } from '@phosphor-icons/react/dist/ssr/PaperPlaneRight';
import { LockSimpleIcon } from '@phosphor-icons/react/dist/ssr/LockSimple';
import { datasetEvaluators, listExamples, type BoundEvaluator, type Dataset } from '../lib/ls';
import { SOURCES, TYPE_COLOR, TYPE_LABEL, defaultSource, varsOf } from '../lib/evaluators';
import { newId, type Endpoint, type Environment, type EvaluatorDef, type EvaluatorMapping, type RunPreset } from '../lib/types';
import { Block, Field } from '../lib/ui';
import { TYPE_ICON } from './Evaluators';

export function mappingFor(d: EvaluatorDef): EvaluatorMapping {
  return { evaluatorId: d.id, vars: Object.fromEntries(varsOf(d).map((v) => [v, defaultSource(v)])) };
}

export function RunSetupPane({
  open,
  onClose,
  endpointId,
  datasetId,
  endpoints,
  datasets,
  presets,
  savePresets,
  onTrigger,
  environments = [],
  evaluators,
  hasLlm = false,
  onShowResponse,
}: {
  open: boolean;
  onClose: () => void;
  endpointId?: string;
  datasetId?: string;
  endpoints: Endpoint[];
  datasets: Dataset[];
  presets: RunPreset[];
  savePresets: (p: RunPreset[]) => void;
  onTrigger: (p: RunPreset) => void;
  environments?: Environment[];
  evaluators: EvaluatorDef[];
  hasLlm?: boolean;
  onShowResponse: (endpointId: string) => void;
}) {
  const [preset, setPreset] = useState<RunPreset | null>(null);
  const [bound, setBound] = useState<BoundEvaluator[] | null>(null);
  const [cols, setCols] = useState<string[]>([]);
  const [presetName, setPresetName] = useState('');
  const [hasCred, setHasCred] = useState(false);

  useEffect(() => {
    if (!open) return;
    const epId = endpointId ?? endpoints[0]?.id ?? '';
    const existing = presets.find((p) => p.endpointId === epId && (!datasetId || p.datasetId === datasetId));
    setPreset(existing ?? { id: newId(), name: '', endpointId: epId, datasetId: datasetId ?? datasets[0]?.id ?? '', mode: 'single', evaluators: [] });
    setPresetName(existing?.name ?? '');
  }, [open, endpointId, datasetId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!preset?.datasetId) return;
    setBound(null);
    datasetEvaluators(preset.datasetId).then(setBound, () => setBound([]));
    listExamples(preset.datasetId).then(
      (ex) => setCols([...new Set(ex.slice(0, 20).flatMap((e) => [...Object.keys(e.inputs ?? {}), ...Object.keys(e.outputs ?? {})]))]),
      () => setCols([])
    );
  }, [preset?.datasetId]);

  const endpoint = endpoints.find((e) => e.id === preset?.endpointId);
  if (!preset) return null;
  const set = (patch: Partial<RunPreset>) => setPreset({ ...preset, ...patch });
  const savePreset = () => {
    const p = { ...preset, name: presetName || `${endpoint?.name ?? 'Run'} preset` };
    setPreset(p);
    savePresets(presets.some((x) => x.id === p.id) ? presets.map((x) => (x.id === p.id ? p : x)) : [...presets, p]);
  };
  const attached = new Set(preset.evaluators.map((m) => m.evaluatorId));
  const toggle = (d: EvaluatorDef) =>
    set({ evaluators: attached.has(d.id) ? preset.evaluators.filter((m) => m.evaluatorId !== d.id) : [...preset.evaluators, mappingFor(d)] });
  const setVar = (id: string, v: string, src: string) =>
    set({ evaluators: preset.evaluators.map((m) => (m.evaluatorId === id ? { ...m, vars: { ...m.vars, [v]: src } } : m)) });
  const sourceOptions = [...SOURCES, ...cols.map((c) => ({ value: `dataset.${c}`, label: `dataset.${c}` }))].filter(
    (o, i, a) => a.findIndex((x) => x.value === o.value) === i
  );
  const needsLlm = preset.mode === 'simulated' || preset.evaluators.some((m) => evaluators.find((d) => d.id === m.evaluatorId)?.type === 'ai');

  return (
    <Pane
      open={open}
      onClose={onClose}
      title="Set up a test run"
      description={endpoint?.name}
      className="w-[720px] max-w-full"
      topBarRightElement={
        presets.length > 0 ? (
          <div className="w-[220px]">
            <Select
              placeholder="Presets"
              value={presets.some((p) => p.id === preset.id) ? preset.id : undefined}
              onChange={(id) => {
                const p = presets.find((x) => x.id === id);
                if (p) {
                  setPreset(p);
                  setPresetName(p.name);
                }
              }}
              options={presets.map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-space-4 p-space-4">
        <Field label="Agent" hint={endpoint?.kind === 'code' ? 'Agent code: the sandbox installs the repo first (about 2 minutes), then runs each row.' : endpoint?.kind === 'existing' ? 'No agent is called: the evaluators score the answers in the dataset.' : 'A deployed agent, called at its URL.'}>
          <div className="flex items-center gap-space-2">
            <div className="flex-1">
              <Select value={preset.endpointId} onChange={(v) => v && set({ endpointId: v })} options={endpoints.map((e) => ({ value: e.id, label: e.name }))} />
            </div>
            <Button size="sm" variant="plain" color="secondary" disabled={!endpoint} onClick={() => endpoint && onShowResponse(endpoint.id)}>
              Show response
            </Button>
          </div>
        </Field>
        <Field label="Run type">
          <Select
            value={preset.mode}
            hideSearch
            onChange={(v) => v && set({ mode: v as RunPreset['mode'] })}
            options={[
              { value: 'single', label: 'Single turn', description: 'Only one call to your endpoint per input' },
              { value: 'simulated', label: 'Simulated session', description: 'A model plays the user for several turns' },
            ]}
          />
        </Field>

        {preset.mode === 'simulated' && (
          <Block title="Simulation">
            <Field label="Maximum turns" hint="Each dataset row is a scenario. Columns: scenario, and optionally persona and first_message. A row with only a question uses it as the first message and the scenario.">
              <Input type="number" value={String(preset.maxTurns ?? 5)} onChange={(v) => set({ maxTurns: Math.max(1, Math.min(20, Number(v) || 5)) })} />
            </Field>
          </Block>
        )}

        <Block title="Run configuration">
          <Field label="Environment">
            <Select
              value={preset.environmentId}
              placeholder="No environment"
              onChange={(v) => set({ environmentId: v ?? undefined })}
              options={environments.map((e) => ({ value: e.id, label: e.name }))}
            />
          </Field>
          <Field label="Dataset">
            <Select
              value={preset.datasetId}
              onChange={(v) => v && set({ datasetId: v })}
              placeholder="Select dataset"
              options={datasets.map((d) => ({ value: d.id, label: d.example_count != null ? `${d.name} (${d.example_count})` : d.name }))}
            />
          </Field>
        </Block>

        {endpoint && (endpoint.kind ?? 'http') === 'http' && (
          <Block title="Select fields from response to evaluate">
            <div className="grid gap-space-2 md:grid-cols-2">
              <Field label="Output field">
                <Input value={endpoint.outputPath} disabled onChange={() => undefined} />
              </Field>
              <Field label="Context field (optional)">
                <Input value={endpoint.contextPath || '-'} disabled onChange={() => undefined} />
              </Field>
            </div>
            <Text variant="xs" color="tertiary">
              Set on the endpoint, under Settings. They become run.output and run.context below.
            </Text>
          </Block>
        )}

        <Block title="Evaluate results using">
          <div className="flex flex-col gap-space-2">
            {evaluators.map((d) => {
              const Icon = TYPE_ICON[d.type];
              const m = preset.evaluators.find((x) => x.evaluatorId === d.id);
              return (
                <div key={d.id} className="flex flex-col gap-space-2 rounded-md border border-subtle p-space-2">
                  <div className="flex items-center gap-space-2">
                    <Checkbox aria-label={d.name} checked={Boolean(m)} onCheckedChange={() => toggle(d)} />
                    <Icon size={14} />
                    <Text variant="sm" className="flex-1">
                      {d.name}
                    </Text>
                    <Badge size="sm" color={TYPE_COLOR[d.type]}>
                      {TYPE_LABEL[d.type]}
                    </Badge>
                  </div>
                  {m && d.type !== 'human' && (
                    <div className="flex flex-col gap-space-1 pl-space-6">
                      {varsOf(d).map((v) => (
                        <div key={v} className="grid grid-cols-[160px_1fr] items-center gap-space-2">
                          <Text variant="xs" className="font-mono">{`{{${v}}}`}</Text>
                          <Select size="sm" value={m.vars[v] ?? defaultSource(v)} onChange={(src) => src && setVar(d.id, v, src)} options={sourceOptions} />
                        </div>
                      ))}
                    </div>
                  )}
                  {m && d.type === 'human' && (
                    <Text variant="xs" color="tertiary" className="pl-space-6">
                      Rated by a person from the entry panel after the run.
                    </Text>
                  )}
                </div>
              );
            })}
          </div>
          {needsLlm && !hasLlm && (
            <Text variant="xs" color="error">
              Set a model connection under Settings first. AI evaluators and simulated sessions use it.
            </Text>
          )}
        </Block>

        <Block
          title="Also scored in LangSmith"
          right={
            <Badge size="sm" color="secondary" leftDecorator={LockSimpleIcon}>
              Bound to the dataset
            </Badge>
          }
        >
          {bound === null ? (
            <Spinner size="sm" />
          ) : bound.length === 0 ? (
            <Text variant="xs" color="tertiary">
              No evaluators are bound to this dataset in LangSmith.
            </Text>
          ) : (
            bound.map((e) => (
              <Text key={e.id} variant="sm">
                {e.display_name}
              </Text>
            ))
          )}
        </Block>

        <div className="flex flex-wrap items-end justify-between gap-space-2 border-t border-subtle pt-space-3">
          <div className="flex items-end gap-space-2">
            <Input size="sm" placeholder="Preset name" value={presetName} onChange={setPresetName} />
            <Button size="sm" variant="outlined" color="secondary" onClick={savePreset} disabled={!preset.datasetId}>
              Save as preset
            </Button>
          </div>
          {endpoint && needsUserCredential(endpoint) && (
            <div className="w-full">
              <CredentialField ep={endpoint} onChange={setHasCred} />
            </div>
          )}
          <Button leftDecorator={PaperPlaneRightIcon} disabled={!preset.datasetId || !endpoint || (needsLlm && !hasLlm) || (needsUserCredential(endpoint) && !hasCred && !getCredential(endpoint!.id))} onClick={() => onTrigger(preset)}>
            Trigger test run
          </Button>
        </div>
      </div>
    </Pane>
  );
}
