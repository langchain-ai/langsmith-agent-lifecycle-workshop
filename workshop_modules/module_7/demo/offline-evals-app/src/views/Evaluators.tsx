// Evaluators: the app's library of AI, programmatic, API-based, and human
// evaluators, with folders and the evaluator store, as in the team's current
// tool. The editor has Definition, Variables, and Pass criteria tabs and a
// playground that runs the evaluator in a sandbox.
import { useEffect, useState } from 'react';
import { Badge } from '@langchain/macaw-components/Badge';
import { Button } from '@langchain/macaw-components/Button';
import { Card } from '@langchain/macaw-components/Card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@langchain/macaw-components/DropdownMenu';
import { IconButton } from '@langchain/macaw-components/IconButton';
import { Input } from '@langchain/macaw-components/Input';
import { Select } from '@langchain/macaw-components/Select';
import { Spinner } from '@langchain/macaw-components/Spinner';
import { Text } from '@langchain/macaw-components/Text';
import { Textarea } from '@langchain/macaw-components/Textarea';
import { PlusIcon } from '@phosphor-icons/react/dist/ssr/Plus';
import { PlayIcon } from '@phosphor-icons/react/dist/ssr/Play';
import { BrainIcon } from '@phosphor-icons/react/dist/ssr/Brain';
import { CodeIcon } from '@phosphor-icons/react/dist/ssr/Code';
import { PlugsIcon } from '@phosphor-icons/react/dist/ssr/Plugs';
import { UserIcon } from '@phosphor-icons/react/dist/ssr/User';
import { FolderIcon } from '@phosphor-icons/react/dist/ssr/Folder';
import { StorefrontIcon } from '@phosphor-icons/react/dist/ssr/Storefront';
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/ssr/ArrowSquareOut';
import { STORE, TYPE_COLOR, TYPE_LABEL, blankEvaluator, runEvaluator, varsOf, type EvalResult } from '../lib/evaluators';
import { datasetEvaluators, datasetPath, errText, type BoundEvaluator, type Dataset } from '../lib/ls';
import { deleteSandbox, startSandbox } from '../lib/runner';
import { defaultLlm, newId, type EvaluatorDef, type EvaluatorType, type LlmConfig } from '../lib/types';
import { Block, Field, Mono, TabRow, openInLangSmith } from '../lib/ui';
import { EvaluatorBuilder } from './EvaluatorBuilder';

export const TYPE_ICON: Record<EvaluatorType, typeof BrainIcon> = { ai: BrainIcon, programmatic: CodeIcon, api: PlugsIcon, human: UserIcon };

type Tab = 'definition' | 'variables' | 'pass';

export function EvaluatorsView({
  evaluators,
  save,
  datasets,
  workspaceId,
  llm,
}: {
  evaluators: EvaluatorDef[];
  save: (l: EvaluatorDef[]) => void;
  datasets: Dataset[] | null;
  workspaceId: string;
  llm: LlmConfig | null;
}) {
  const [selId, setSelId] = useState<string | null>(evaluators[0]?.id ?? STORE[0].id);
  const [draft, setDraft] = useState<EvaluatorDef | null>(null);
  const [search, setSearch] = useState('');
  const [showStore, setShowStore] = useState(false);
  const [folders, setFolders] = useState<string[]>([]);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [rules, setRules] = useState<{ ds: Dataset; ev: BoundEvaluator }[] | null>(null);
  const [attach, setAttach] = useState(false);

  const all = [...evaluators, ...STORE];
  const current = all.find((e) => e.id === selId) ?? null;
  useEffect(() => setDraft(current ? { ...current } : null), [selId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!datasets) return;
    Promise.all(datasets.map(async (ds) => (await datasetEvaluators(ds.id)).map((ev) => ({ ds, ev })))).then((r) => setRules(r.flat()), () => setRules([]));
  }, [datasets, attach]);

  const add = (type: EvaluatorType) => {
    const d = blankEvaluator(type, newId());
    save([...evaluators, d]);
    setSelId(d.id);
    setDraft(d);
  };
  const copy = (d: EvaluatorDef) => {
    const c = { ...d, id: newId(), builtIn: false, name: d.name };
    save([...evaluators, c]);
    setSelId(c.id);
  };
  const persist = () => draft && save(evaluators.map((e) => (e.id === draft.id ? draft : e)));
  const remove = () => {
    if (!draft) return;
    save(evaluators.filter((e) => e.id !== draft.id));
    setSelId(evaluators.find((e) => e.id !== draft.id)?.id ?? STORE[0].id);
  };

  const q = search.toLowerCase();
  const mine = evaluators.filter((e) => e.name.toLowerCase().includes(q));
  const allFolders = [...new Set([...folders, ...mine.map((e) => e.folder).filter((f): f is string => Boolean(f))])];
  const dirty = draft && !draft.builtIn && JSON.stringify(draft) !== JSON.stringify(current);

  const item = (e: EvaluatorDef) => (
    <Button key={e.id} size="sm" variant={e.id === selId ? 'outlined' : 'plain'} color="secondary" leftDecorator={TYPE_ICON[e.type]} className="justify-start" onClick={() => setSelId(e.id)}>
      <span className="truncate">{e.name}</span>
    </Button>
  );

  return (
    <div className="flex min-h-[640px] gap-space-4">
      <aside className="flex w-[260px] shrink-0 flex-col gap-space-2">
        <div className="flex items-center justify-between">
          <Text variant="sm" weight="semibold">
            Evaluators
          </Text>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton size="sm" variant="plain" color="secondary" icon={PlusIcon} label="New evaluator" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(['ai', 'programmatic', 'api', 'human'] as EvaluatorType[]).map((t) => {
                const Icon = TYPE_ICON[t];
                return (
                  <DropdownMenuItem key={t} onSelect={() => add(t)}>
                    <span className="flex items-center gap-space-2">
                      <Icon size={14} />
                      {`${TYPE_LABEL[t]} evaluator`}
                    </span>
                  </DropdownMenuItem>
                );
              })}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setNewFolder('')}>
                <span className="flex items-center gap-space-2">
                  <FolderIcon size={14} />
                  Folder
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Input size="sm" placeholder="Search" value={search} onChange={setSearch} />
        {newFolder != null && (
          <div className="flex items-center gap-space-1">
            <Input size="sm" placeholder="Folder name" value={newFolder} onChange={setNewFolder} autoFocus />
            <Button
              size="sm"
              disabled={!newFolder.trim()}
              onClick={() => {
                setFolders((f) => [...f, newFolder.trim()]);
                setNewFolder(null);
              }}
            >
              Add
            </Button>
          </div>
        )}
        <div className="flex flex-col gap-space-0.5">
          {mine.filter((e) => !e.folder).map(item)}
          {allFolders.map((f) => (
            <div key={f} className="flex flex-col gap-space-0.5">
              <div className="flex items-center gap-space-1 px-space-2 pt-space-2">
                <FolderIcon size={14} />
                <Text variant="xs" color="secondary" weight="medium">
                  {f}
                </Text>
              </div>
              <div className="pl-space-3">{mine.filter((e) => e.folder === f).map(item)}</div>
            </div>
          ))}
          {mine.length === 0 && (
            <Text variant="xs" color="tertiary" className="px-space-2">
              No evaluators of your own yet. Add one with + or from the store.
            </Text>
          )}
        </div>
        <div className="mt-space-2 border-t border-subtle pt-space-2">
          <Button size="sm" variant="plain" color="secondary" leftDecorator={StorefrontIcon} className="w-full justify-start" onClick={() => setShowStore(!showStore)}>
            Browse evaluator store
          </Button>
          {showStore && <div className="flex flex-col gap-space-0.5 pl-space-3">{STORE.filter((e) => e.name.toLowerCase().includes(q)).map(item)}</div>}
        </div>
        <div className="mt-space-2 border-t border-subtle pt-space-2">
          <Text variant="xs" color="tertiary" className="px-space-2">
            Bound to datasets in LangSmith
          </Text>
          {!rules ? (
            <Spinner size="sm" />
          ) : rules.length === 0 ? (
            <Text variant="xs" color="tertiary" className="px-space-2">
              None
            </Text>
          ) : (
            <div className="max-h-[320px] overflow-y-auto">
            {rules.filter(({ ds, ev }) => `${ev.display_name} ${ds.name}`.toLowerCase().includes(q)).map(({ ds, ev }) => (
              <Button
                key={`${ds.id}-${ev.id}`}
                size="sm"
                variant="plain"
                color="secondary"
                rightDecorator={ArrowSquareOutIcon}
                className="w-full justify-start"
                onClick={() => openInLangSmith(`${datasetPath(workspaceId, ds.id)}?tab=evaluators`)}
              >
                <span className="truncate">{`${ev.display_name} (${ds.name})`}</span>
              </Button>
            ))}
            </div>
          )}
        </div>
      </aside>

      <section className="min-w-0 flex-1">
        {draft ? (
          <Editor
            key={draft.id}
            draft={draft}
            setDraft={setDraft}
            folders={allFolders}
            dirty={Boolean(dirty)}
            onSave={persist}
            onDelete={remove}
            onCopy={() => copy(draft)}
            onAttach={() => setAttach(true)}
            llm={llm}
          />
        ) : (
          <Text color="tertiary">Select an evaluator.</Text>
        )}
      </section>
      {attach && datasets && <EvaluatorBuilder open={attach} onClose={() => setAttach(false)} datasets={datasets} llm={llm ?? defaultLlm()} onSaved={() => setAttach(false)} />}
    </div>
  );
}

function Editor({
  draft,
  setDraft,
  folders,
  dirty,
  onSave,
  onDelete,
  onCopy,
  onAttach,
  llm,
}: {
  draft: EvaluatorDef;
  setDraft: (d: EvaluatorDef) => void;
  folders: string[];
  dirty: boolean;
  onSave: () => void;
  onDelete: () => void;
  onCopy: () => void;
  onAttach: () => void;
  llm: LlmConfig | null;
}) {
  const [tab, setTab] = useState<Tab>('definition');
  const ro = Boolean(draft.builtIn);
  const set = (p: Partial<EvaluatorDef>) => setDraft({ ...draft, ...p });
  const setApi = (p: Partial<NonNullable<EvaluatorDef['api']>>) => setDraft({ ...draft, api: { ...draft.api!, ...p } });
  const Icon = TYPE_ICON[draft.type];

  return (
    <div className="flex flex-col gap-space-3">
      <div className="flex flex-wrap items-center justify-between gap-space-2">
        <div className="flex min-w-0 items-center gap-space-2">
          <Icon size={18} />
          {ro ? (
            <Text variant="h5" weight="semibold">
              {draft.name}
            </Text>
          ) : (
            <div className="w-[320px]">
              <Input size="sm" value={draft.name} onChange={(v) => set({ name: v })} />
            </div>
          )}
          <Badge size="sm" color={TYPE_COLOR[draft.type]}>
            {TYPE_LABEL[draft.type]}
          </Badge>
          {ro && (
            <Badge size="sm" color="secondary">
              Evaluator store
            </Badge>
          )}
        </div>
        <div className="flex gap-space-2">
          {draft.type === 'ai' && (
            <Button size="sm" variant="outlined" color="secondary" onClick={onAttach}>
              Attach to a dataset in LangSmith
            </Button>
          )}
          {ro ? (
            <Button size="sm" onClick={onCopy}>
              Add to my evaluators
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outlined" color="error" onClick={onDelete}>
                Delete
              </Button>
              <Button size="sm" onClick={onSave} disabled={!dirty}>
                Save
              </Button>
            </>
          )}
        </div>
      </div>

      <TabRow
        tabs={[
          { id: 'definition', label: 'Definition' },
          { id: 'variables', label: 'Variables' },
          { id: 'pass', label: 'Pass criteria' },
        ]}
        value={tab}
        onChange={setTab}
      />

      <div className="grid gap-space-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-space-3">
          {tab === 'definition' && (
            <>
              <Field label="Description">
                <Textarea rows={2} value={draft.description ?? ''} onChange={(v) => set({ description: v })} disabled={ro} />
              </Field>
              <Field label="How is it calculated">
                <Textarea rows={2} value={draft.howCalculated ?? ''} onChange={(v) => set({ howCalculated: v })} disabled={ro} />
              </Field>
              {!ro && (
                <Field label="Folder">
                  <Select placeholder="No folder" value={draft.folder} onChange={(v) => set({ folder: v ?? undefined })} options={folders.map((f) => ({ value: f, label: f }))} />
                </Field>
              )}
              {draft.type !== 'human' && (
                <Field label="Result type">
                  <Select
                    hideSearch
                    value={draft.scale}
                    disabled={ro}
                    onChange={(v) => v && set({ scale: v as EvaluatorDef['scale'] })}
                    options={[
                      { value: 'binary', label: 'Yes or no' },
                      { value: 'scale', label: 'Scale 1 to 5' },
                      { value: 'number', label: 'Number' },
                      { value: 'values', label: 'One of a list of values' },
                    ]}
                  />
                </Field>
              )}
              {draft.scale === 'values' && (
                <Field label="Values" hint="Comma separated">
                  <Input value={(draft.values ?? []).join(', ')} onChange={(v) => set({ values: v.split(',').map((x) => x.trim()).filter(Boolean) })} disabled={ro} />
                </Field>
              )}
              {draft.type === 'ai' && (
                <>
                  <Field label="System prompt">
                    <Textarea rows={3} value={draft.system ?? ''} onChange={(v) => set({ system: v })} disabled={ro} />
                  </Field>
                  <Field label="Evaluation prompt" hint="Use {{variable}} for values from the run or the dataset. Map them under Variables.">
                    <Textarea rows={10} value={draft.prompt ?? ''} onChange={(v) => set({ prompt: v })} disabled={ro} />
                  </Field>
                </>
              )}
              {draft.type === 'programmatic' && (
                <Field label="Code" hint="JavaScript. validate(output, expectedOutput, input, context, messages) returns true or false, a number, or { score, reason }.">
                  <Textarea rows={14} inputClassName="font-mono text-xs" value={draft.code ?? ''} onChange={(v) => set({ code: v })} disabled={ro} />
                </Field>
              )}
              {draft.type === 'api' && draft.api && (
                <>
                  <div className="grid grid-cols-[120px_1fr] gap-space-2">
                    <Field label="Method">
                      <Select hideSearch value={draft.api.method} onChange={(v) => v && setApi({ method: v as 'POST' | 'GET' })} options={[{ value: 'POST', label: 'POST' }, { value: 'GET', label: 'GET' }]} />
                    </Field>
                    <Field label="URL">
                      <Input value={draft.api.url} onChange={(v) => setApi({ url: v })} />
                    </Field>
                  </div>
                  <Field label="Body" hint="Use {{variable}} for values from the run or the dataset.">
                    <Textarea rows={6} inputClassName="font-mono text-xs" value={draft.api.body} onChange={(v) => setApi({ body: v })} />
                  </Field>
                  <div className="grid grid-cols-2 gap-space-2">
                    <Field label="Score field in the response">
                      <Input value={draft.api.scorePath} onChange={(v) => setApi({ scorePath: v })} />
                    </Field>
                    <Field label="Reason field (optional)">
                      <Input value={draft.api.reasonPath} onChange={(v) => setApi({ reasonPath: v })} />
                    </Field>
                    <Field label="Auth header">
                      <Input value={draft.api.header} onChange={(v) => setApi({ header: v })} />
                    </Field>
                    <Field label="Workspace secret" hint="The sandbox adds the header from this secret.">
                      <Input value={draft.api.secretName} onChange={(v) => setApi({ secretName: v })} />
                    </Field>
                  </div>
                </>
              )}
              {draft.type === 'human' && (
                <Field label="Instructions for the rater">
                  <Textarea rows={4} value={draft.instructions ?? ''} onChange={(v) => set({ instructions: v })} disabled={ro} />
                </Field>
              )}
            </>
          )}
          {tab === 'variables' && (
            <Block title="Variables">
              <Text variant="xs" color="tertiary">
                Each variable is mapped to a value from the run or the dataset when the evaluator is attached to a test run.
              </Text>
              {varsOf(draft).map((v) => (
                <div key={v} className="flex items-center justify-between rounded-md border border-subtle px-space-2 py-space-1">
                  <Text variant="sm" className="font-mono">{`{{${v}}}`}</Text>
                </div>
              ))}
            </Block>
          )}
          {tab === 'pass' && (
            <Block title="Pass criteria">
              <Text variant="xs" color="tertiary">
                A run passes this evaluator when its result meets this condition. The results page shows the pass rate.
              </Text>
              <div className="flex items-end gap-space-2">
                <div className="w-[120px]">
                  <Select
                    hideSearch
                    value={draft.pass.op}
                    disabled={ro}
                    onChange={(v) => v && set({ pass: { ...draft.pass, op: v as EvaluatorDef['pass']['op'] } })}
                    options={(draft.scale === 'binary' || draft.scale === 'values' ? ['==', '!='] : ['>=', '<=', '==', '!=']).map((o) => ({ value: o, label: o }))}
                  />
                </div>
                <div className="w-[160px]">
                  <Input value={draft.pass.value} onChange={(v) => set({ pass: { ...draft.pass, value: v } })} disabled={ro} />
                </div>
              </div>
            </Block>
          )}
        </div>
        <Playground def={draft} llm={llm} />
      </div>
    </div>
  );
}

function Playground({ def, llm }: { def: EvaluatorDef; llm: LlmConfig | null }) {
  const vars = varsOf(def);
  const [values, setValues] = useState<Record<string, string>>({});
  const [res, setRes] = useState<EvalResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (def.type === 'human')
    return (
      <Card className="p-space-3">
        <Text variant="sm" color="tertiary">
          Human evaluators are scored by a person from the entry panel of a test run.
        </Text>
      </Card>
    );
  const run = async () => {
    setBusy(true);
    setErr(null);
    setRes(null);
    let sb = null;
    try {
      sb = await startSandbox(null, def.type === 'ai' ? llm : null, def.type === 'api' && def.api?.secretName ? [{ url: def.api.url, header: def.api.header, secretName: def.api.secretName }] : []);
      setRes(await runEvaluator(sb, def, values, llm));
    } catch (e) {
      setErr(errText(e));
    } finally {
      await deleteSandbox(sb);
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-col gap-space-2 p-space-3">
      <Text variant="sm" weight="semibold">
        Playground
      </Text>
      {vars.map((v) => (
        <Field key={v} label={v}>
          <Textarea rows={2} value={values[v] ?? ''} onChange={(t) => setValues({ ...values, [v]: t })} />
        </Field>
      ))}
      <Button size="sm" leftDecorator={PlayIcon} onClick={run} disabled={busy || (def.type === 'ai' && !llm)}>
        {busy ? 'Running' : 'Run'}
      </Button>
      {def.type === 'ai' && !llm && (
        <Text variant="xs" color="error">
          Set a model connection under Settings first.
        </Text>
      )}
      {busy && <Spinner size="sm" />}
      {err && <Text color="error">{err}</Text>}
      {res && (
        <div className="flex flex-col gap-space-1">
          <div className="flex items-center gap-space-2">
            <Text variant="sm">{`Result: ${res.error ? 'error' : String(res.value ?? res.score)}`}</Text>
            {res.pass != null && (
              <Badge size="sm" color={res.pass ? 'success' : 'error'}>
                {res.pass ? 'Pass' : 'Fail'}
              </Badge>
            )}
          </div>
          {(res.reason || res.error) && <Mono text={res.error ?? res.reason} clamp />}
        </div>
      )}
    </Card>
  );
}
