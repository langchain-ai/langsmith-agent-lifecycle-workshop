// Test runs: the list of runs, and one run's summary and results table, with
// an entry panel (Overview, Evaluations, Logs) and a link to annotate.
import { useEffect, useMemo, useState } from 'react';
import { Checkbox } from '@langchain/macaw-components/Checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@langchain/macaw-components/DropdownMenu';
import { IconButton } from '@langchain/macaw-components/IconButton';
import { Input } from '@langchain/macaw-components/Input';
import { Select } from '@langchain/macaw-components/Select';
import { Textarea } from '@langchain/macaw-components/Textarea';
import { CaretUpIcon } from '@phosphor-icons/react/dist/ssr/CaretUp';
import { CaretDownIcon } from '@phosphor-icons/react/dist/ssr/CaretDown';
import { StopIcon } from '@phosphor-icons/react/dist/ssr/Stop';
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/ssr/ArrowClockwise';
import { ShareNetworkIcon } from '@phosphor-icons/react/dist/ssr/ShareNetwork';
import { ColumnsIcon } from '@phosphor-icons/react/dist/ssr/Columns';
import { PlusIcon } from '@phosphor-icons/react/dist/ssr/Plus';
import { TrashIcon } from '@phosphor-icons/react/dist/ssr/Trash';
import { TagIcon } from '@phosphor-icons/react/dist/ssr/Tag';
import { KIND_LABEL, RunStatusBadge } from './Start';
import type { LogLine } from '../lib/types';
import { Badge } from '@langchain/macaw-components/Badge';
import { Button } from '@langchain/macaw-components/Button';
import { Card } from '@langchain/macaw-components/Card';
import { Pane } from '@langchain/macaw-components/Pane';
import { Spinner } from '@langchain/macaw-components/Spinner';
import { Text } from '@langchain/macaw-components/Text';
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/ssr/ArrowSquareOut';
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/ssr/PencilSimple';
import { createFeedback, errText, experimentPath, experimentRunsFull, listExamples, runFeedback, runPath, sleep, type Example, type Feedback } from '../lib/ls';
import { addEvaluatorsToRun } from '../lib/execute';
import { feedbackKey, passes } from '../lib/evaluators';
import { mappingFor } from './RunSetup';
import type { LiveRun } from '../lib/execute';
import { exampleVars } from '../lib/execute';
import type { EvaluatorDef, LlmConfig, RunRecord } from '../lib/types';
import { Block, Mono, StatusBadge, TabRow, openInLangSmith, pretty } from '../lib/ui';

interface Row {
  example: Example;
  status: 'queued' | 'running' | 'done' | 'error';
  output: string;
  context: string;
  latency: number | null;
  error: string | null;
  runId?: string;
  request?: unknown;
  response?: unknown;
  messages: { role: string; content: string }[];
  turns: number | null;
  httpStatus: number | null;
}

const expected = (ex: Example) => {
  const o = ex.outputs ?? {};
  const v = o.expected ?? o.expected_output ?? o.answer ?? o.output ?? o.reference;
  return typeof v === 'string' ? v : Object.keys(o).length ? JSON.stringify(o) : '';
};

export function TestRunsView({
  runs,
  live,
  openId,
  setOpenId,
  workspaceId,
  evaluators,
  llm,
  onStop,
  onRerun,
  saveRecord,
  removeRecord,
}: {
  removeRecord: (id: string) => void;
  evaluators: EvaluatorDef[];
  llm: LlmConfig | null;
  onStop: () => void;
  onRerun: (r: RunRecord, onlyExampleIds?: string[]) => void;
  saveRecord: (r: RunRecord) => void;
  runs: RunRecord[];
  live: LiveRun | null;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  workspaceId: string;
}) {
  const record = runs.find((r) => r.experimentId === openId);
  if (openId && record) {
    return (
      <RunDetail
        record={record}
        live={live?.experimentId === openId ? live : null}
        workspaceId={workspaceId}
        onBack={() => setOpenId(null)}
        evaluators={evaluators}
        llm={llm}
        onStop={onStop}
        onRerun={onRerun}
        saveRecord={saveRecord}
      />
    );
  }
  return (
    <Card className="overflow-x-auto p-0">
      {runs.length === 0 ? (
        <div className="p-space-5">
          <Text color="tertiary">No test runs yet. Go to Start and press Run on an agent.</Text>
        </div>
      ) : (
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-default">
              {['Status', 'Type', 'Agent', 'Dataset', 'Answered', 'Average scores', 'Started', ''].map((h) => (
                <th key={h} className="px-space-3 py-space-2">
                  <Text variant="xs" color="tertiary" weight="medium">
                    {h}
                  </Text>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.experimentId} className="border-b border-subtle last:border-b-0">
                <td className="px-space-3 py-space-2">
                  <RunStatusBadge status={live?.experimentId === r.experimentId && !live.finished ? 'running' : r.status} />
                </td>
                <td className="px-space-3 py-space-2">
                  <Badge size="sm" color="secondary">
                    {KIND_LABEL[r.kind ?? 'http']}
                  </Badge>
                </td>
                <td className="px-space-3 py-space-2">
                  <Text variant="sm" weight="medium">
                    {r.endpointName}
                  </Text>
                  <Text variant="xs" color="tertiary">
                    {r.experimentName}
                  </Text>
                </td>
                <td className="px-space-3 py-space-2">
                  <Text variant="sm">{r.datasetName}</Text>
                </td>
                <td className="px-space-3 py-space-2">
                  <Text variant="sm" color={r.summary?.failed ? 'error' : undefined}>
                    {r.summary ? `${r.summary.ok} of ${r.summary.rows}` : '-'}
                  </Text>
                </td>
                <td className="px-space-3 py-space-2">
                  <Text variant="xs">
                    {r.summary && Object.keys(r.summary.scores).length
                      ? Object.entries(r.summary.scores)
                          .map(([k, v]) => `${k} ${v}`)
                          .join(' · ')
                      : '-'}
                  </Text>
                </td>
                <td className="px-space-3 py-space-2">
                  <Text variant="sm">{new Date(r.startedAt).toLocaleString()}</Text>
                </td>
                <td className="px-space-3 py-space-2 text-right">
                  <span className="inline-flex items-center gap-space-2">
                    {live?.experimentId === r.experimentId && !live.finished && <Badge size="sm" color="primary">Running</Badge>}
                    <Button size="sm" variant="outlined" color="secondary" onClick={() => setOpenId(r.experimentId)}>
                      Open
                    </Button>
                    <IconButton
                      size="sm"
                      variant="plain"
                      color="error"
                      icon={TrashIcon}
                      label="Remove from this list"
                      disabled={live?.experimentId === r.experimentId && !live.finished}
                      onClick={() => removeRecord(r.experimentId)}
                    />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

const COLS = ['Status', 'Input', 'Output', 'Expected output', 'Retrieved context', 'Latency (ms)'] as const;

function pct(xs: number[], p: number) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

function RunDetail({
  record,
  live,
  workspaceId,
  onBack,
  evaluators,
  llm,
  onStop,
  onRerun,
  saveRecord,
}: {
  record: RunRecord;
  live: LiveRun | null;
  workspaceId: string;
  onBack: () => void;
  evaluators: EvaluatorDef[];
  llm: LlmConfig | null;
  onStop: () => void;
  onRerun: (r: RunRecord, onlyExampleIds?: string[]) => void;
  saveRecord: (r: RunRecord) => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [entryIdx, setEntryIdx] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [tag, setTag] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [fbTick, setFbTick] = useState(0);

  // While running, rows come from the live run; afterwards from LangSmith.
  useEffect(() => {
    if (!live) return;
    setRows(
      live.rows.map((r) => ({
        example: r.example,
        status: r.status,
        output: r.result?.output ?? '',
        context: r.result?.context ?? '',
        latency: r.result?.latency_ms ?? null,
        error: r.result?.ok === false ? r.result.error : null,
        runId: r.runId,
        request: r.result?.request,
        response: r.result?.raw,
        messages: r.result?.messages ?? [],
        turns: r.result?.turns ?? null,
        httpStatus: r.result?.status ?? null,
      }))
    );
  }, [live]);

  useEffect(() => {
    if (live && !live.finished) return;
    let stop = false;
    (async () => {
      // Saved runs take a few seconds to be queryable; wait for them rather than
      // replacing the live results with an empty table.
      const expected = live ? live.rows.filter((r) => r.runId).length : 1;
      let examples: Example[] = [];
      let runsList: Awaited<ReturnType<typeof experimentRunsFull>> = [];
      for (let i = 0; i < 15 && !stop; i++) {
        [examples, runsList] = await Promise.all([listExamples(record.datasetId), experimentRunsFull(record.experimentId)]);
        if (runsList.length >= expected) break;
        await sleep(4000);
      }
      const byEx = new Map(runsList.map((r) => [r.reference_example_id, r]));
      if (stop) return;
      // A re-run of selected rows only covers those rows; show only examples that ran.
      const shownExamples = runsList.length && runsList.length < examples.length ? examples.filter((ex) => byEx.has(ex.id)) : examples;
      if (!live || runsList.length >= expected)
        setRows(
          shownExamples.map((ex) => {
            const r = byEx.get(ex.id);
            const md = r?.extra?.metadata ?? {};
            return {
              example: ex,
              status: !r ? 'queued' : r.error ? 'error' : 'done',
              output: String(r?.outputs?.output ?? ''),
              context: String(r?.outputs?.context ?? ''),
              latency: typeof md.latency_ms === 'number' ? md.latency_ms : null,
              error: r?.error ?? null,
              runId: r?.id,
              request: md.request,
              response: md.response,
              messages: Array.isArray(r?.outputs?.messages) ? (r?.outputs?.messages as Row['messages']) : [],
              turns: typeof r?.outputs?.turns === 'number' ? (r.outputs.turns as number) : null,
              httpStatus: typeof r?.outputs?.status === 'number' ? (r.outputs.status as number) : null,
            };
          })
        );
      // Evaluators score a little after each run lands; keep checking for a few minutes.
      const ids = runsList.length ? runsList.map((r) => r.id) : (live?.rows.map((r) => r.runId).filter((x): x is string => Boolean(x)) ?? []);
      for (let i = 0; i < 60 && !stop; i++) {
        const fb = await runFeedback(ids).catch(() => [] as Feedback[]);
        if (stop) return;
        setFeedback(fb);
        const scored = new Set(fb.map((f) => f.run_id));
        if (fbTick > 0 || (ids.length && ids.every((id) => scored.has(id)))) break;
        await sleep(8000);
      }
    })().catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [record.experimentId, live?.finished, fbTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const keys = [...new Set(feedback.filter((f) => f.key !== 'reasoning').map((f) => f.key))];
  const score = (runId: string | undefined, key: string) => feedback.find((f) => f.run_id === runId && f.key === key);
  const done = rows?.filter((r) => r.status === 'done' || r.status === 'error').length ?? 0;
  const running = Boolean(live && !live.finished);
  const latencies = (rows ?? []).map((r) => r.latency).filter((l): l is number => l != null);
  const avgLatency = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
  const defByKey = (k: string) => evaluators.find((d) => feedbackKey(d) === k);
  const humanDefs = evaluators.filter((d) => d.type === 'human');
  const humanKeys = new Set(humanDefs.map(feedbackKey));
  const rated = new Set(feedback.filter((f) => humanKeys.has(f.key)).map((f) => f.run_id)).size;

  const shown = useMemo(
    () =>
      (rows ?? [])
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => {
          if (statusFilter === 'done' && r.status !== 'done') return false;
          if (statusFilter === 'error' && r.status !== 'error') return false;
          if (statusFilter === 'failed' && !keys.some((k) => {
            const f = score(r.runId, k);
            const d = defByKey(k);
            return f && d && passes(d, f.score, f.value) === false;
          })) return false;
          if (!search) return true;
          return `${String(exampleVars(r.example).input)} ${r.output} ${expected(r.example)}`.toLowerCase().includes(search.toLowerCase());
        }),
    [rows, statusFilter, search, feedback] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const allSel = shown.length > 0 && shown.every(({ r }) => selected.has(r.example.id));
  const col = (c: string) => !hidden.has(c);

  const addTag = () => {
    if (!tag?.trim()) return;
    saveRecord({ ...record, tags: [...new Set([...(record.tags ?? []), tag.trim()])] });
    setTag(null);
  };
  const addEvaluator = async (d: EvaluatorDef) => {
    if (!rows) return;
    setAdding(`${d.name}: 0 of ${rows.length}`);
    setMsg(null);
    try {
      await addEvaluatorsToRun(rows, [d], [mappingFor(d)], llm, (n) => setAdding(`${d.name}: ${n} of ${rows.length}`));
      setFbTick((t) => t + 1);
    } catch (err) {
      setMsg(errText(err));
    } finally {
      setAdding(null);
    }
  };
  const annotate = async (runId: string, d: EvaluatorDef, value: string, comment: string) => {
    const n = Number(value);
    const sc = Number.isFinite(n) ? n : null;
    await createFeedback(runId, feedbackKey(d), sc, value, comment, { evaluator: d.name, type: 'human', pass: passes(d, sc, value) });
    setFbTick((t) => t + 1);
  };

  const entry = entryIdx != null ? shown[entryIdx]?.r ?? null : null;

  return (
    <div className="flex flex-col gap-space-3">
      <div className="flex flex-wrap items-center justify-between gap-space-2">
        <div className="flex flex-wrap items-center gap-space-2">
          <Button size="sm" variant="plain" color="secondary" onClick={onBack}>
            Test runs
          </Button>
          <Text variant="sm" color="tertiary">
            /
          </Text>
          <Text variant="sm" weight="medium">
            {record.experimentName}
          </Text>
          {running ? (
            <Badge size="sm" color="primary">
              Running
            </Badge>
          ) : live?.stopped ? (
            <Badge size="sm" color="error">
              Stopped
            </Badge>
          ) : (
            <Badge size="sm" color="success">
              Completed
            </Badge>
          )}
          {(record.tags ?? []).map((t) => (
            <Badge key={t} size="sm" color="secondary">
              {t}
            </Badge>
          ))}
          {tag == null ? (
            <Button size="sm" variant="plain" color="secondary" leftDecorator={TagIcon} onClick={() => setTag('')}>
              Add tags
            </Button>
          ) : (
            <span className="flex items-center gap-space-1">
              <Input size="sm" placeholder="Tag" value={tag} onChange={setTag} autoFocus />
              <Button size="sm" onClick={addTag} disabled={!tag.trim()}>
                Add
              </Button>
            </span>
          )}
        </div>
        <div className="flex gap-space-2">
          {running && (
            <Button size="sm" variant="outlined" color="error" leftDecorator={StopIcon} onClick={onStop}>
              Stop run
            </Button>
          )}
          <Button size="sm" variant="outlined" color="secondary" leftDecorator={ArrowClockwiseIcon} disabled={running || !record.preset} onClick={() => onRerun(record)}>
            Re-run
          </Button>
          <Button
            size="sm"
            variant="outlined"
            color="secondary"
            leftDecorator={ShareNetworkIcon}
            onClick={() => openInLangSmith(experimentPath(workspaceId, record.datasetId, record.experimentId))}
          >
            Share report
          </Button>
        </div>
      </div>
      {live?.error && <Text color="error">{live.error}</Text>}
      {msg && <Text color="error">{msg}</Text>}
      <RunLog lines={live?.log ?? record.log ?? []} running={running} />

      <div className="flex flex-col gap-space-4 lg:flex-row">
        <Card className="flex w-full shrink-0 flex-col gap-space-3 p-space-4 lg:w-[260px]">
          <Text variant="md" weight="semibold">
            Test summary
          </Text>
          {record.author && <Summary label="Author" value={record.author} />}
          <Summary label="HTTP endpoint" value={record.endpointName} />
          <Summary label="Dataset" value={record.datasetName} />
          <Summary label="Status" value={rows ? `${done} of ${rows.length} completed` : '-'} />
          <Summary label="Started at" value={new Date(record.startedAt).toLocaleString()} />
          <Summary
            label="Latency (ms)"
            value={latencies.length ? `min ${Math.min(...latencies)}, p50 ${pct(latencies, 50)}, max ${Math.max(...latencies)}, mean ${avgLatency}` : '-'}
          />
          {humanDefs.length > 0 && rows && <Summary label="Human rating" value={`${rated} of ${rows.length} rated`} />}
          <div className="flex flex-col gap-space-2 border-t border-subtle pt-space-3">
            <Text variant="sm" weight="semibold">
              Summary by evaluator
            </Text>
            {keys.length === 0 && (
              <Text variant="xs" color="tertiary">
                No scores yet.
              </Text>
            )}
            {keys.map((k) => {
              const fs = feedback.filter((f) => f.key === k);
              const vals = fs.filter((f) => f.score != null).map((f) => f.score as number);
              const d = defByKey(k);
              const verdicts = d ? fs.map((f) => passes(d, f.score, f.value)).filter((x): x is boolean => x != null) : [];
              const rate = verdicts.length ? Math.round((100 * verdicts.filter(Boolean).length) / verdicts.length) : null;
              return (
                <div key={k} className="flex flex-col rounded-md border border-subtle p-space-2">
                  <div className="flex items-center justify-between gap-space-1">
                    <Text variant="xs" weight="medium">
                      {d?.name ?? k}
                    </Text>
                    {rate != null && (
                      <Badge size="sm" color={rate >= 80 ? 'success' : rate >= 50 ? 'secondary' : 'error'}>
                        {rate >= 50 ? 'Pass' : 'Fail'}
                      </Badge>
                    )}
                  </div>
                  <Text variant="xs" color="secondary">{`Mean score ${vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2) : '-'}`}</Text>
                  <Text variant="xs" color="secondary">{`Pass rate ${rate != null ? `${rate}%` : '-'} (${fs.length} scored)`}</Text>
                </div>
              );
            })}
          </div>
        </Card>

        <div className="flex min-w-0 flex-1 flex-col gap-space-2">
          <div className="flex flex-wrap items-center gap-space-2">
            <div className="w-[220px]">
              <Input size="sm" placeholder="Search" value={search} onChange={setSearch} />
            </div>
            <div className="w-[170px]">
              <Select
                size="sm"
                hideSearch
                value={statusFilter}
                onChange={(v) => setStatusFilter(v ?? 'all')}
                options={[
                  { value: 'all', label: 'All entries' },
                  { value: 'done', label: 'Completed' },
                  { value: 'error', label: 'Errors' },
                  { value: 'failed', label: 'Failed an evaluator' },
                ]}
              />
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outlined" color="secondary" leftDecorator={ColumnsIcon}>
                  Toggle columns
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {[...COLS, ...keys].map((c) => (
                  <DropdownMenuItem
                    key={c}
                    onSelect={(e) => {
                      e.preventDefault();
                      setHidden((h) => {
                        const n = new Set(h);
                        if (n.has(c)) n.delete(c);
                        else n.add(c);
                        return n;
                      });
                    }}
                  >
                    {`${hidden.has(c) ? '   ' : '✓ '}${defByKey(c)?.name ?? c}`}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outlined" color="secondary" leftDecorator={PlusIcon} disabled={running || Boolean(adding)}>
                  Add evaluators
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {evaluators
                  .filter((d) => d.type !== 'human')
                  .map((d) => (
                    <DropdownMenuItem key={d.id} onSelect={() => addEvaluator(d)}>
                      {d.name}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {adding && (
              <span className="flex items-center gap-space-1">
                <Spinner size="sm" />
                <Text variant="xs" color="secondary">
                  {adding}
                </Text>
              </span>
            )}
            {selected.size > 0 && (
              <Button
                size="sm"
                variant="outlined"
                color="secondary"
                leftDecorator={ArrowClockwiseIcon}
                disabled={running || !record.preset}
                onClick={() => onRerun(record, [...selected])}
              >
                {`Re-run ${selected.size} selected`}
              </Button>
            )}
          </div>

          <Card className="min-w-0 overflow-x-auto p-0">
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
                        onCheckedChange={() => setSelected(allSel ? new Set() : new Set(shown.map(({ r }) => r.example.id)))}
                      />
                    </th>
                    {['#', ...COLS.filter(col), ...keys.filter(col)].map((h) => (
                      <th key={h} className="px-space-3 py-space-2 align-bottom">
                        <Text variant="xs" color="tertiary" weight="medium">
                          {defByKey(h)?.name ?? h}
                        </Text>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ r, i }, idx) => (
                    <tr key={r.example.id} className="cursor-pointer border-b border-subtle align-top last:border-b-0 hover:bg-surface-level-2" onClick={() => setEntryIdx(idx)}>
                      <td className="px-space-2 py-space-3" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          aria-label={`Select entry ${i + 1}`}
                          checked={selected.has(r.example.id)}
                          onCheckedChange={() =>
                            setSelected((prev) => {
                              const n = new Set(prev);
                              if (n.has(r.example.id)) n.delete(r.example.id);
                              else n.add(r.example.id);
                              return n;
                            })
                          }
                        />
                      </td>
                      <td className="px-space-3 py-space-3">
                        <Text variant="xs" color="tertiary">
                          {i + 1}
                        </Text>
                      </td>
                      {col('Status') && (
                        <td className="px-space-3 py-space-3">
                          <StatusBadge status={r.status} />
                        </td>
                      )}
                      {col('Input') && <Cell text={String(exampleVars(r.example).input)} />}
                      {col('Output') && <Cell text={r.error ? r.error : r.output || '-'} muted={!r.output} />}
                      {col('Expected output') && <Cell text={expected(r.example) || '-'} />}
                      {col('Retrieved context') && <Cell text={r.context || '-'} muted={!r.context} />}
                      {col('Latency (ms)') && (
                        <td className="px-space-3 py-space-3">
                          <Text variant="sm">{r.latency ?? '-'}</Text>
                        </td>
                      )}
                      {keys.filter(col).map((k) => {
                        const f = score(r.runId, k);
                        const d = defByKey(k);
                        const p = f && d ? passes(d, f.score, f.value) : null;
                        return (
                          <td key={k} className="px-space-3 py-space-3">
                            {f ? (
                              <Badge size="sm" color={p == null ? 'secondary' : p ? 'success' : 'error'}>
                                {f.score != null ? String(f.score) : String(f.value ?? '-')}
                              </Badge>
                            ) : (
                              <Text variant="sm">{r.status === 'done' ? '…' : '-'}</Text>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      </div>

      <EntryPane
        row={entry}
        index={entryIdx}
        count={shown.length}
        onMove={(d) => setEntryIdx((x) => (x == null ? x : Math.max(0, Math.min(shown.length - 1, x + d))))}
        onClose={() => setEntryIdx(null)}
        feedback={feedback.filter((f) => f.run_id === entry?.runId)}
        humanDefs={humanDefs}
        defByKey={defByKey}
        onAnnotate={annotate}
        onOpen={() => entry?.runId && openInLangSmith(runPath(workspaceId, record.experimentId, entry.runId))}
      />
    </div>
  );
}

function EntryPane({
  row,
  index,
  count,
  onMove,
  onClose,
  feedback,
  humanDefs,
  defByKey,
  onAnnotate,
  onOpen,
}: {
  row: Row | null;
  index: number | null;
  count: number;
  onMove: (d: number) => void;
  onClose: () => void;
  feedback: Feedback[];
  humanDefs: EvaluatorDef[];
  defByKey: (k: string) => EvaluatorDef | undefined;
  onAnnotate: (runId: string, d: EvaluatorDef, value: string, comment: string) => Promise<void>;
  onOpen: () => void;
}) {
  const [tab, setTab] = useState<'overview' | 'messages' | 'evaluations' | 'annotate' | 'logs' | 'stats'>('overview');
  const [rating, setRating] = useState<Record<string, { value: string; comment: string }>>({});
  const [saving, setSaving] = useState(false);
  if (!row) return null;
  return (
    <Pane
      open={Boolean(row)}
      onClose={onClose}
      title="Test run entry details"
      description={index != null ? `${index + 1} of ${count}` : undefined}
      className="w-[640px] max-w-full"
      topBarRightElement={
        <div className="flex items-center gap-space-1">
          <IconButton size="sm" variant="plain" color="secondary" icon={CaretUpIcon} label="Previous entry" disabled={!index} onClick={() => onMove(-1)} />
          <IconButton size="sm" variant="plain" color="secondary" icon={CaretDownIcon} label="Next entry" disabled={index == null || index >= count - 1} onClick={() => onMove(1)} />
          <Button size="sm" variant="outlined" color="secondary" leftDecorator={PencilSimpleIcon} onClick={() => setTab('annotate')} disabled={!row.runId}>
            Annotate
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-space-3 p-space-4">
        <TabRow
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'overview', label: 'Overview' },
            { id: 'messages', label: 'Messages' },
            { id: 'evaluations', label: 'Evaluations' },
            { id: 'annotate', label: 'Annotate' },
            { id: 'logs', label: 'Logs' },
            { id: 'stats', label: 'Stats' },
          ]}
        />
        {tab === 'overview' && (
          <>
            <Block title="Input">
              <Text variant="sm">{String(exampleVars(row.example).input)}</Text>
            </Block>
            <Block title="Output">{row.error ? <Text color="error">{row.error}</Text> : <Mono text={row.output || '-'} />}</Block>
            <Block title="Expected output">
              <Mono text={expected(row.example) || '-'} />
            </Block>
            {row.context && (
              <Block title="Retrieved context">
                <Mono clamp text={row.context} />
              </Block>
            )}
          </>
        )}
        {tab === 'messages' &&
          (row.messages.length === 0 ? (
            <Text variant="sm" color="tertiary">
              No messages.
            </Text>
          ) : (
            row.messages.map((m, i) => (
              <div key={i} className={`flex flex-col gap-space-1 rounded-md border border-subtle p-space-3 ${m.role === 'user' ? 'bg-surface-level-2' : ''}`}>
                <Text variant="xs" color="tertiary" weight="medium">
                  {m.role === 'user' ? 'User' : 'Assistant'}
                </Text>
                <Text variant="sm" className="whitespace-pre-wrap">
                  {m.content}
                </Text>
              </div>
            ))
          ))}
        {tab === 'stats' && (
          <div className="grid gap-space-3 md:grid-cols-2">
            <Stat label="Status" value={row.status} />
            <Stat label="HTTP status" value={row.httpStatus != null ? String(row.httpStatus) : '-'} />
            <Stat label="Latency (total)" value={row.latency != null ? `${row.latency} ms` : '-'} />
            <Stat label="Turns" value={row.turns != null ? String(row.turns) : '-'} />
            <Stat label="Messages" value={String(row.messages.length)} />
            <Stat label="Output length" value={`${row.output.length} characters`} />
          </div>
        )}
        {tab === 'evaluations' &&
          (feedback.length === 0 ? (
            <Text variant="sm" color="tertiary">
              No scores yet. Evaluators score a little after each run is saved.
            </Text>
          ) : (
            feedback
              .filter((f) => f.key !== 'reasoning')
              .map((f) => {
                const d = defByKey(f.key);
                const p = d ? passes(d, f.score, f.value) : null;
                return (
                  <Block
                    key={f.key}
                    title={d?.name ?? f.key}
                    right={
                      <Badge size="sm" color={p == null ? 'primary' : p ? 'success' : 'error'}>
                        {`${f.score != null ? String(f.score) : String(f.value ?? '-')}${p == null ? '' : p ? ' Pass' : ' Fail'}`}
                      </Badge>
                    }
                  >
                    <Text variant="sm" color="secondary">
                      {f.comment || (feedback.find((x) => x.key === 'reasoning')?.value as string) || ''}
                    </Text>
                  </Block>
                );
              })
          ))}
        {tab === 'annotate' && (
          <>
            {humanDefs.length === 0 && (
              <Text variant="sm" color="tertiary">
                Add a human evaluator under Evaluators to rate entries here.
              </Text>
            )}
            {humanDefs.map((d) => {
              const cur = rating[d.id] ?? { value: '', comment: '' };
              const existing = feedback.find((f) => f.key === feedbackKey(d));
              return (
                <Block key={d.id} title={d.name} right={existing ? <Badge size="sm" color="success">{`Rated ${existing.score ?? String(existing.value)}`}</Badge> : undefined}>
                  {d.instructions && (
                    <Text variant="xs" color="tertiary">
                      {d.instructions}
                    </Text>
                  )}
                  <Select
                    hideSearch
                    placeholder="Rating"
                    value={cur.value || undefined}
                    onChange={(v) => setRating({ ...rating, [d.id]: { ...cur, value: v ?? '' } })}
                    options={(d.scale === 'values' ? d.values ?? [] : d.scale === 'binary' ? ['1', '0'] : ['1', '2', '3', '4', '5']).map((v) => ({
                      value: v,
                      label: d.scale === 'binary' ? (v === '1' ? 'Yes' : 'No') : v,
                    }))}
                  />
                  <Textarea rows={2} placeholder="Comment (optional)" value={cur.comment} onChange={(v) => setRating({ ...rating, [d.id]: { ...cur, comment: v } })} />
                  <Button
                    size="sm"
                    disabled={!cur.value || !row.runId || saving}
                    onClick={async () => {
                      setSaving(true);
                      await onAnnotate(row.runId!, d, cur.value, cur.comment).catch(() => undefined);
                      setSaving(false);
                    }}
                  >
                    Save rating
                  </Button>
                </Block>
              );
            })}
            <Button size="sm" variant="plain" color="secondary" rightDecorator={ArrowSquareOutIcon} onClick={onOpen} disabled={!row.runId}>
              Open the run in LangSmith
            </Button>
          </>
        )}
        {tab === 'logs' && (
          <>
            <Block title="Request">
              <Mono clamp text={pretty(row.request ?? '-')} />
            </Block>
            <Block title="Response">
              <Mono clamp text={pretty(row.response ?? '-')} />
            </Block>
          </>
        )}
      </div>
    </Pane>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col rounded-md border border-subtle p-space-3">
      <Text variant="xs" color="tertiary">
        {label}
      </Text>
      <Text variant="md" weight="semibold">
        {value}
      </Text>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <Text variant="xs" color="tertiary">
        {label}
      </Text>
      <Text variant="sm">{value}</Text>
    </div>
  );
}

function Cell({ text, muted }: { text: string; muted?: boolean }) {
  return (
    <td className="max-w-[260px] px-space-3 py-space-3">
      <Text variant="sm" color={muted ? 'tertiary' : undefined} className="line-clamp-3" title={text}>
        {text}
      </Text>
    </td>
  );
}

/** The run's step-by-step log: sandbox, setup output, each row, evaluator errors. */
function RunLog({ lines, running }: { lines: LogLine[]; running: boolean }) {
  const [open, setOpen] = useState(running);
  const [errorsOnly, setErrorsOnly] = useState(false);
  useEffect(() => {
    if (running) setOpen(true);
  }, [running]);
  const errors = lines.filter((l) => l.level === 'error').length;
  const shown = errorsOnly ? lines.filter((l) => l.level === 'error') : lines;
  return (
    <Card className="flex flex-col gap-space-2 p-space-3">
      <div className="flex flex-wrap items-center justify-between gap-space-2">
        <span className="flex items-center gap-space-2">
          <Text variant="sm" weight="semibold">
            Run log
          </Text>
          <Text variant="xs" color="tertiary">
            {lines.length ? `${lines.length} lines` : 'No log for this run'}
          </Text>
          {errors > 0 && (
            <Badge size="sm" color="error">
              {`${errors} error${errors === 1 ? '' : 's'}`}
            </Badge>
          )}
        </span>
        <span className="flex gap-space-2">
          {open && errors > 0 && (
            <Button size="sm" variant="plain" color="secondary" onClick={() => setErrorsOnly(!errorsOnly)}>
              {errorsOnly ? 'Show all' : 'Errors only'}
            </Button>
          )}
          {lines.length > 0 && (
            <Button size="sm" variant="outlined" color="secondary" onClick={() => setOpen(!open)}>
              {open ? 'Hide log' : 'Show log'}
            </Button>
          )}
        </span>
      </div>
      {open && lines.length > 0 && (
        <div className="max-h-[320px] overflow-auto rounded-md bg-surface-level-2 p-space-2">
          {shown.map((l, i) => (
            <div key={i} className="flex gap-space-2">
              <Text variant="xs" color="tertiary" className="shrink-0 font-mono">
                {new Date(l.t).toLocaleTimeString()}
              </Text>
              <Text variant="xs" color={l.level === 'error' ? 'error' : undefined} className="whitespace-pre-wrap break-words font-mono">
                {l.msg}
              </Text>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
