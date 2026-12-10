// Datasets: a list panel next to an editable spreadsheet of the selected
// dataset, as in the team's current tool. Cells save on blur. Columns and rows
// can be added, rows put into splits, older versions viewed, rows generated
// with the model, a CSV appended, and a test run started from the dataset.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@langchain/macaw-components/Badge';
import { Button } from '@langchain/macaw-components/Button';
import { Card } from '@langchain/macaw-components/Card';
import { Checkbox } from '@langchain/macaw-components/Checkbox';
import { IconButton } from '@langchain/macaw-components/IconButton';
import { Input } from '@langchain/macaw-components/Input';
import { Select } from '@langchain/macaw-components/Select';
import { Spinner } from '@langchain/macaw-components/Spinner';
import { Text } from '@langchain/macaw-components/Text';
import { Textarea } from '@langchain/macaw-components/Textarea';
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/ssr/ArrowSquareOut';
import { UploadSimpleIcon } from '@phosphor-icons/react/dist/ssr/UploadSimple';
import { PlusIcon } from '@phosphor-icons/react/dist/ssr/Plus';
import { TrashIcon } from '@phosphor-icons/react/dist/ssr/Trash';
import { SparkleIcon } from '@phosphor-icons/react/dist/ssr/Sparkle';
import { FlaskIcon } from '@phosphor-icons/react/dist/ssr/Flask';
import { DatabaseIcon } from '@phosphor-icons/react/dist/ssr/Database';
import {
  addToSplit,
  createDatasetWithExamples,
  createEmptyDataset,
  createExample,
  datasetPath,
  deleteExample,
  errText,
  listExamplesFull,
  listSplits,
  listVersions,
  updateExample,
  type Dataset,
  type DatasetVersion,
  type Example,
} from '../lib/ls';
import { callLlm, deleteSandbox, startSandbox } from '../lib/runner';
import { openInLangSmith } from '../lib/ui';
import type { DatasetColumn, LlmConfig } from '../lib/types';

/** Minimal CSV parser: quoted fields, escaped quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cur);
      cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += c;
  }
  if (cur || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim()));
}

const OUTPUT_NAMES = ['expected', 'expected_output', 'expectedoutput', 'answer', 'reference', 'output'];

/** CSV rows -> examples. Expected-answer columns go to outputs, the rest to inputs. */
function csvToRows(text: string) {
  const [h, ...body] = parseCsv(text);
  const head = (h ?? []).map((x) => x.trim());
  return body.map((r) => {
    const inputs: Record<string, unknown> = {};
    const outputs: Record<string, unknown> = {};
    head.forEach((k, i) => {
      if (!k) return;
      (OUTPUT_NAMES.includes(k.toLowerCase()) ? outputs : inputs)[k] = r[i] ?? '';
    });
    return { inputs, outputs };
  });
}

const show = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const parseCell = (s: string): unknown => {
  const t = s.trim();
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try {
      return JSON.parse(t);
    } catch {
      return s;
    }
  }
  return s;
};

type Row = Example & { split?: string[] | string | null };

export function DatasetsView({
  datasets,
  reload,
  workspaceId,
  llm,
  onTest,
}: {
  datasets: Dataset[] | null;
  reload: () => Promise<void>;
  workspaceId: string;
  llm: LlmConfig | null;
  onTest: (datasetId: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [newName, setNewName] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!openId && datasets?.length) setOpenId(datasets[0].id);
  }, [datasets, openId]);

  const createNew = async () => {
    if (!newName?.trim()) return;
    try {
      const ds = await createEmptyDataset(newName.trim());
      setNewName(null);
      await reload();
      setOpenId(ds.id);
    } catch (err) {
      setMsg(errText(err));
    }
  };
  const fromCsv = async (f: File) => {
    try {
      const rows = csvToRows(await f.text());
      const ds = await createDatasetWithExamples(f.name.replace(/\.csv$/i, ''), 'Uploaded from the Offline evals app', rows);
      await reload();
      setOpenId(ds.id);
    } catch (err) {
      setMsg(errText(err));
    }
  };

  const shown = (datasets ?? []).filter((d) => d.name.toLowerCase().includes(search.toLowerCase()));
  const open = datasets?.find((d) => d.id === openId);

  return (
    <div className="flex min-h-[640px] gap-space-4">
      <aside className="flex w-[260px] shrink-0 flex-col gap-space-2">
        <div className="flex items-center justify-between">
          <Text variant="sm" weight="semibold">
            Datasets
          </Text>
          <div className="flex gap-space-1">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) fromCsv(f);
                e.target.value = '';
              }}
            />
            <IconButton size="sm" variant="plain" color="secondary" icon={UploadSimpleIcon} label="New dataset from CSV" onClick={() => fileRef.current?.click()} />
            <IconButton size="sm" variant="plain" color="secondary" icon={PlusIcon} label="New dataset" onClick={() => setNewName('')} />
          </div>
        </div>
        <Input size="sm" placeholder="Search" value={search} onChange={setSearch} />
        {newName != null && (
          <div className="flex flex-col gap-space-1 rounded-md border border-subtle p-space-2">
            <Input size="sm" placeholder="Dataset name" value={newName} onChange={setNewName} autoFocus />
            <div className="flex gap-space-1">
              <Button size="sm" onClick={createNew} disabled={!newName.trim()}>
                Create
              </Button>
              <Button size="sm" variant="plain" color="secondary" onClick={() => setNewName(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
        {msg && (
          <Text variant="xs" color="error">
            {msg}
          </Text>
        )}
        {!datasets ? (
          <Spinner size="sm" />
        ) : (
          <div className="flex max-h-[calc(100vh-180px)] flex-col gap-space-0.5 overflow-y-auto">
            {shown.map((d) => (
              <Button
                key={d.id}
                size="sm"
                variant={d.id === openId ? 'outlined' : 'plain'}
                color="secondary"
                leftDecorator={DatabaseIcon}
                className="justify-start"
                onClick={() => setOpenId(d.id)}
              >
                <span className="truncate">{d.name}</span>
              </Button>
            ))}
          </div>
        )}
      </aside>
      <section className="min-w-0 flex-1">
        {open ? (
          <DatasetGrid key={open.id} dataset={open} workspaceId={workspaceId} llm={llm} onTest={() => onTest(open.id)} reload={reload} />
        ) : (
          <Text color="tertiary">Select or create a dataset.</Text>
        )}
      </section>
    </div>
  );
}

function DatasetGrid({ dataset, workspaceId, llm, onTest, reload }: { dataset: Dataset; workspaceId: string; llm: LlmConfig | null; onTest: () => void; reload: () => Promise<void> }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [extraCols, setExtraCols] = useState<DatasetColumn[]>([]);
  const [splits, setSplits] = useState<string[]>([]);
  const [split, setSplit] = useState<string>('');
  const [versions, setVersions] = useState<DatasetVersion[]>([]);
  const [asOf, setAsOf] = useState<string>('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [filterCol, setFilterCol] = useState<string>('');
  const [filterText, setFilterText] = useState('');
  const [newCol, setNewCol] = useState<DatasetColumn | null>(null);
  const [newSplit, setNewSplit] = useState<string | null>(null);
  const [gen, setGen] = useState<{ n: string; topic: string; busy: boolean } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const readOnly = Boolean(asOf);

  useEffect(() => {
    setRows(null);
    listExamplesFull(dataset.id, { split: split || undefined, asOf: asOf || undefined }).then(setRows, (e) => {
      setMsg(errText(e));
      setRows([]);
    });
  }, [dataset.id, split, asOf, tick]);
  useEffect(() => {
    listSplits(dataset.id).then(setSplits);
    listVersions(dataset.id).then(setVersions);
  }, [dataset.id, tick]);

  const cols: DatasetColumn[] = useMemo(() => {
    const seen = new Map<string, DatasetColumn>();
    for (const r of rows ?? []) {
      for (const k of Object.keys(r.inputs ?? {})) if (!seen.has(`inputs.${k}`)) seen.set(`inputs.${k}`, { key: k, where: 'inputs' });
      for (const k of Object.keys(r.outputs ?? {})) if (!seen.has(`outputs.${k}`)) seen.set(`outputs.${k}`, { key: k, where: 'outputs' });
    }
    for (const c of extraCols) if (!seen.has(`${c.where}.${c.key}`)) seen.set(`${c.where}.${c.key}`, c);
    const all = [...seen.values()];
    return [...all.filter((c) => c.where === 'inputs'), ...all.filter((c) => c.where === 'outputs')];
  }, [rows, extraCols]);

  const shown = (rows ?? []).filter((r) => {
    const all = JSON.stringify([r.inputs, r.outputs]).toLowerCase();
    if (search && !all.includes(search.toLowerCase())) return false;
    if (filterCol && filterText) {
      const [where, key] = filterCol.split('|');
      const v = show((r[where as 'inputs' | 'outputs'] ?? {})[key]).toLowerCase();
      if (!v.includes(filterText.toLowerCase())) return false;
    }
    return true;
  });

  const saveCell = async (r: Row, c: DatasetColumn, text: string) => {
    const cur = show((r[c.where] ?? {})[c.key]);
    if (cur === text) return;
    const next = { ...(r[c.where] ?? {}), [c.key]: parseCell(text) };
    setRows((prev) => prev?.map((x) => (x.id === r.id ? { ...x, [c.where]: next } : x)) ?? null);
    try {
      await updateExample(r.id, { [c.where]: next });
    } catch (err) {
      setMsg(errText(err));
    }
  };
  const addRow = async () => {
    const inputs = Object.fromEntries(cols.filter((c) => c.where === 'inputs').map((c) => [c.key, '']));
    const outputs = Object.fromEntries(cols.filter((c) => c.where === 'outputs').map((c) => [c.key, '']));
    try {
      const ex = await createExample(dataset.id, Object.keys(inputs).length ? inputs : { question: '' }, outputs, split || undefined);
      setRows((prev) => [...(prev ?? []), ex]);
    } catch (err) {
      setMsg(errText(err));
    }
  };
  const removeSelected = async () => {
    const ids = [...selected];
    setRows((prev) => prev?.filter((r) => !selected.has(r.id)) ?? null);
    setSelected(new Set());
    await Promise.all(ids.map((id) => deleteExample(id).catch(() => undefined)));
  };
  const toSplit = async (name: string) => {
    if (!name.trim() || !selected.size) return;
    try {
      await addToSplit(dataset.id, name.trim(), [...selected]);
      setNewSplit(null);
      setSelected(new Set());
      setTick((t) => t + 1);
    } catch (err) {
      setMsg(errText(err));
    }
  };
  const appendCsv = async (f: File) => {
    try {
      const add = csvToRows(await f.text());
      for (const r of add) await createExample(dataset.id, r.inputs, r.outputs, split || undefined);
      setTick((t) => t + 1);
      reload();
    } catch (err) {
      setMsg(errText(err));
    }
  };
  const generate = async () => {
    if (!gen || !llm) return;
    setGen({ ...gen, busy: true });
    setMsg(null);
    let sb = null;
    try {
      sb = await startSandbox(null, llm);
      const sample = (rows ?? []).slice(0, 3).map((r) => ({ inputs: r.inputs, outputs: r.outputs }));
      const reply = await callLlm(sb, llm, [
        {
          role: 'system',
          content:
            'You write test data for evaluating an AI assistant. Reply with only a JSON array of objects {"inputs": {...}, "outputs": {...}} using exactly the same keys as the examples. Make each row different and realistic.',
        },
        {
          role: 'user',
          content: `Write ${Number(gen.n) || 5} new rows.${gen.topic ? ` Focus: ${gen.topic}.` : ''}\nColumns: ${cols.map((c) => `${c.where}.${c.key}`).join(', ') || 'inputs.question, outputs.expected'}\nExamples:\n${JSON.stringify(sample, null, 2)}`,
        },
      ]);
      const m = reply.match(/\[[\s\S]*\]/);
      const list = JSON.parse(m ? m[0] : reply) as { inputs?: Record<string, unknown>; outputs?: Record<string, unknown> }[];
      for (const r of list) await createExample(dataset.id, r.inputs ?? {}, r.outputs ?? {}, split || undefined);
      setGen(null);
      setTick((t) => t + 1);
      reload();
    } catch (err) {
      setMsg(errText(err));
      setGen((g) => (g ? { ...g, busy: false } : g));
    } finally {
      await deleteSandbox(sb);
    }
  };

  const allSel = shown.length > 0 && shown.every((r) => selected.has(r.id));

  return (
    <div className="flex flex-col gap-space-3">
      <div className="flex flex-wrap items-center justify-between gap-space-2">
        <div className="flex items-center gap-space-2">
          <Text variant="h5" weight="semibold">
            {dataset.name}
          </Text>
          <Badge size="sm" color="secondary">{`${rows?.length ?? '-'} entries`}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-space-2">
          <div className="w-[220px]">
            <Select
              placeholder="Version history"
              value={asOf || 'latest'}
              onChange={(v) => setAsOf(!v || v === 'latest' ? '' : v)}
              options={[
                { value: 'latest', label: 'Latest' },
                ...versions.map((v) => ({ value: v.as_of, label: `${new Date(v.as_of).toLocaleString()}${v.tags?.length ? ` (${v.tags.join(', ')})` : ''}` })),
              ]}
            />
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) appendCsv(f);
              e.target.value = '';
            }}
          />
          <Button size="sm" variant="outlined" color="secondary" leftDecorator={UploadSimpleIcon} disabled={readOnly} onClick={() => fileRef.current?.click()}>
            Upload CSV
          </Button>
          <Button size="sm" variant="outlined" color="secondary" leftDecorator={SparkleIcon} disabled={readOnly || !llm} onClick={() => setGen({ n: '5', topic: '', busy: false })}>
            Generate synthetic data
          </Button>
          <IconButton size="sm" variant="outlined" color="secondary" icon={ArrowSquareOutIcon} label="Open in LangSmith" onClick={() => openInLangSmith(datasetPath(workspaceId, dataset.id))} />
          <Button size="sm" leftDecorator={FlaskIcon} onClick={onTest}>
            Test
          </Button>
        </div>
      </div>
      {readOnly && (
        <Text variant="xs" color="tertiary">
          Viewing an earlier version. Choose Latest to edit.
        </Text>
      )}

      {gen && (
        <Card className="flex flex-wrap items-end gap-space-2 p-space-3">
          <div className="w-[100px]">
            <Input size="sm" label="Rows" type="number" value={gen.n} onChange={(v) => setGen({ ...gen, n: v })} />
          </div>
          <div className="min-w-[240px] flex-1">
            <Input size="sm" label="Focus (optional)" placeholder="For example: billing questions in French" value={gen.topic} onChange={(v) => setGen({ ...gen, topic: v })} />
          </div>
          <Button size="sm" onClick={generate} disabled={gen.busy}>
            {gen.busy ? 'Generating' : 'Generate'}
          </Button>
          <Button size="sm" variant="plain" color="secondary" onClick={() => setGen(null)}>
            Cancel
          </Button>
          <Text variant="xs" color="tertiary" className="w-full">
            Uses the model connection under Settings and the first rows here as examples.
          </Text>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-space-1 border-b border-subtle">
        <Button size="sm" variant={split === '' ? 'underlined' : 'plain'} color="secondary" onClick={() => setSplit('')}>
          All entries
        </Button>
        {splits.map((s) => (
          <Button key={s} size="sm" variant={split === s ? 'underlined' : 'plain'} color="secondary" onClick={() => setSplit(s)}>
            {s}
          </Button>
        ))}
        {newSplit == null ? (
          <Button size="sm" variant="plain" color="secondary" leftDecorator={PlusIcon} disabled={readOnly} onClick={() => setNewSplit('')}>
            Add split
          </Button>
        ) : (
          <div className="flex items-center gap-space-1 pb-space-1">
            <Input size="sm" placeholder="Split name" value={newSplit} onChange={setNewSplit} autoFocus />
            <Button size="sm" onClick={() => toSplit(newSplit)} disabled={!newSplit.trim() || !selected.size}>
              {`Add ${selected.size} selected`}
            </Button>
            <Button size="sm" variant="plain" color="secondary" onClick={() => setNewSplit(null)}>
              Cancel
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-space-2">
        <div className="w-[240px]">
          <Input size="sm" placeholder="Search" value={search} onChange={setSearch} />
        </div>
        <div className="w-[200px]">
          <Select
            placeholder="Filter by column"
            value={filterCol || undefined}
            onChange={(v) => setFilterCol(v ?? '')}
            options={cols.map((c) => ({ value: `${c.where}|${c.key}`, label: c.key }))}
          />
        </div>
        {filterCol && (
          <div className="w-[200px]">
            <Input size="sm" placeholder="contains" value={filterText} onChange={setFilterText} />
          </div>
        )}
        {selected.size > 0 && !readOnly && (
          <>
            <Text variant="xs" color="secondary">{`${selected.size} selected`}</Text>
            {splits.length > 0 && (
              <div className="w-[180px]">
                <Select placeholder="Add to split" value={undefined} onChange={(v) => v && toSplit(v)} options={splits.map((s) => ({ value: s, label: s }))} />
              </div>
            )}
            <Button size="sm" variant="outlined" color="error" leftDecorator={TrashIcon} onClick={removeSelected}>
              Delete
            </Button>
          </>
        )}
      </div>
      {msg && <Text color="error">{msg}</Text>}

      <Card className="overflow-x-auto p-0">
        {!rows ? (
          <div className="p-space-5">
            <Spinner size="sm" />
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-default">
                <th className="w-[36px] px-space-2 py-space-2">
                  <Checkbox
                    aria-label="Select all"
                    checked={allSel}
                    onCheckedChange={() => setSelected(allSel ? new Set() : new Set(shown.map((r) => r.id)))}
                  />
                </th>
                <th className="w-[40px] px-space-2 py-space-2">
                  <Text variant="xs" color="tertiary">
                    #
                  </Text>
                </th>
                {cols.map((c) => (
                  <th key={`${c.where}.${c.key}`} className="min-w-[200px] px-space-2 py-space-2">
                    <div className="flex items-center gap-space-1">
                      <Text variant="xs" color="secondary" weight="medium">
                        {c.key}
                      </Text>
                      <Badge size="sm" color={c.where === 'outputs' ? 'success' : 'secondary'}>
                        {c.where === 'outputs' ? 'Expected' : 'Input'}
                      </Badge>
                    </div>
                  </th>
                ))}
                <th className="px-space-2 py-space-2">
                  {newCol ? (
                    <div className="flex min-w-[260px] items-center gap-space-1">
                      <Input size="sm" placeholder="Column name" value={newCol.key} onChange={(v) => setNewCol({ ...newCol, key: v })} autoFocus />
                      <div className="w-[110px]">
                        <Select
                          hideSearch
                          value={newCol.where}
                          onChange={(v) => v && setNewCol({ ...newCol, where: v as DatasetColumn['where'] })}
                          options={[
                            { value: 'inputs', label: 'Input' },
                            { value: 'outputs', label: 'Expected' },
                          ]}
                        />
                      </div>
                      <Button
                        size="sm"
                        disabled={!newCol.key.trim()}
                        onClick={() => {
                          setExtraCols((p) => [...p, { ...newCol, key: newCol.key.trim() }]);
                          setNewCol(null);
                        }}
                      >
                        Add
                      </Button>
                    </div>
                  ) : (
                    <IconButton size="sm" variant="plain" color="secondary" icon={PlusIcon} label="Add column" disabled={readOnly} onClick={() => setNewCol({ key: '', where: 'inputs' })} />
                  )}
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={r.id} className="border-b border-subtle align-top last:border-b-0">
                  <td className="px-space-2 py-space-2">
                    <Checkbox
                      aria-label={`Select row ${i + 1}`}
                      checked={selected.has(r.id)}
                      onCheckedChange={() =>
                        setSelected((prev) => {
                          const n = new Set(prev);
                          if (n.has(r.id)) n.delete(r.id);
                          else n.add(r.id);
                          return n;
                        })
                      }
                    />
                  </td>
                  <td className="px-space-2 py-space-2">
                    <Text variant="xs" color="tertiary">
                      {i + 1}
                    </Text>
                  </td>
                  {cols.map((c) => (
                    <td key={`${c.where}.${c.key}`} className="max-w-[420px] px-space-1 py-space-1">
                      <CellEditor value={show((r[c.where] ?? {})[c.key])} disabled={readOnly} onSave={(t) => saveCell(r, c, t)} />
                    </td>
                  ))}
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows && !readOnly && (
          <div className="border-t border-subtle p-space-2">
            <Button size="sm" variant="plain" color="secondary" leftDecorator={PlusIcon} onClick={addRow}>
              Add new
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

function CellEditor({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (t: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <Textarea variant="plain" size="sm" rows={2} autoResize maxHeight={160} value={text} onChange={setText} disabled={disabled} onBlur={() => onSave(text)} />;
}
