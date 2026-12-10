// Offline evals: an eval workbench in the same shape as the team's current
// tool. An icon rail grouped into Evaluate, Observe, Analyze, and Library, with
// each section's item panel next to it. Endpoints, presets, evaluators, and run
// history are saved in the app's data so the whole workspace shares them.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconButton } from '@langchain/macaw-components/IconButton';
import { Text } from '@langchain/macaw-components/Text';
import { DatabaseIcon } from '@phosphor-icons/react/dist/ssr/Database';
import { GaugeIcon } from '@phosphor-icons/react/dist/ssr/Gauge';
import { GlobeIcon } from '@phosphor-icons/react/dist/ssr/Globe';
import { FlaskIcon } from '@phosphor-icons/react/dist/ssr/Flask';
import { GearIcon } from '@phosphor-icons/react/dist/ssr/Gear';
import { ListMagnifyingGlassIcon } from '@phosphor-icons/react/dist/ssr/ListMagnifyingGlass';
import { ChartBarIcon } from '@phosphor-icons/react/dist/ssr/ChartBar';
import { errText, listDatasets, type Dataset } from './lib/ls';
import { executeRun, type LiveRun } from './lib/execute';
import { STORE } from './lib/evaluators';
import { createSpace, currentSpace, isStateDataset, loadState, saveState, type Space } from './lib/store';
import {
  defaultLlm,
  agentServerEndpoint,
  oauthRestEndpoint,
  techhubEndpoint,
  multiturnEndpoint,
  module2CodeEndpoint,
  module2ImprovedCodeEndpoint,
  deepAgentCodeEndpoint,
  existingAnswersEndpoint,
  type AppData,
  type Endpoint,
  type Environment,
  type EvaluatorDef,
  type LlmConfig,
  type RunPreset,
  type RunRecord,
} from './lib/types';
import { openInLangSmith } from './lib/ui';
import { SettingsView } from './views/Settings';
import { EndpointsView } from './views/Endpoints';
import { RunSetupPane } from './views/RunSetup';
import { TestRunsView } from './views/TestRuns';
import { DatasetsView } from './views/Datasets';
import { EvaluatorsView } from './views/Evaluators';
import { StartView } from './views/Start';
import { HouseIcon } from '@phosphor-icons/react/dist/ssr/House';

type Section = 'start' | 'endpoints' | 'runs' | 'evaluators' | 'datasets' | 'settings';
type NavItem = { id: Section | 'logs' | 'dashboards'; label: string; icon: typeof DatabaseIcon };

const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'Evaluate',
    items: [
      { id: 'start', label: 'Start', icon: HouseIcon },
      { id: 'endpoints', label: 'Agents', icon: GlobeIcon },
      { id: 'runs', label: 'Test runs and logs', icon: FlaskIcon },
    ],
  },
  { title: 'Observe', items: [{ id: 'logs', label: 'Logs (opens LangSmith tracing)', icon: ListMagnifyingGlassIcon }] },
  { title: 'Analyze', items: [{ id: 'dashboards', label: 'Dashboards (opens LangSmith)', icon: ChartBarIcon }] },
  {
    title: 'Library',
    items: [
      { id: 'evaluators', label: 'Evaluators', icon: GaugeIcon },
      { id: 'datasets', label: 'Datasets', icon: DatabaseIcon },
    ],
  },
];

const seed = (): Endpoint[] => [
  module2CodeEndpoint(),
  module2ImprovedCodeEndpoint(),
  deepAgentCodeEndpoint(),
  techhubEndpoint(),
  agentServerEndpoint(),
  oauthRestEndpoint(),
  multiturnEndpoint(),
  existingAnswersEndpoint(),
];

/** Saved endpoints, plus any built-in template added since they were saved. */
const withNewTemplates = (saved: Endpoint[]) => [...saved, ...seed().filter((s) => !saved.some((e) => e.name === s.name))];

export function App({ data, metadata }: { data: unknown; metadata: RenderMetadata }) {
  const initial = (data ?? {}) as AppData;
  const [section, setSection] = useState<Section>('start');
  const [endpoints, setEndpoints] = useState<Endpoint[]>(initial.endpoints?.length ? initial.endpoints : seed());
  const [presets, setPresets] = useState<RunPreset[]>(initial.presets ?? []);
  const [runs, setRuns] = useState<RunRecord[]>(initial.runs ?? []);
  const [environments, setEnvironments] = useState<Environment[]>(initial.environments ?? []);
  const [myEvaluators, setMyEvaluators] = useState<EvaluatorDef[]>(initial.evaluators ?? []);
  const [llm, setLlm] = useState<LlmConfig>(initial.llm ?? defaultLlm());
  const hasLlm = Boolean(llm.secretName) && !llm.url.includes('YOUR-RESOURCE');
  const [datasets, setDatasets] = useState<Dataset[] | null>(null);
  const [setup, setSetup] = useState<{ endpointId?: string; datasetId?: string } | null>(null);
  const [focusEndpoint, setFocusEndpoint] = useState<string | undefined>(undefined);
  const [live, setLive] = useState<LiveRun | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef({ stop: false });
  const allEvaluators = useMemo(() => [...myEvaluators, ...STORE], [myEvaluators]);

  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const persist = (patch: AppData) => {
    if (loadedRef.current) saveState(patch);
  };
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [space, setSpace] = useState<string>('');
  // Loads a team space. Retries a slow load; if it still fails, keeps the app
  // closed, since showing the built-in defaults would let the next edit
  // overwrite the saved settings.
  const openSpace = useCallback(async (name?: string) => {
    loadedRef.current = false;
    setLoaded(false);
    setError(null);
    for (let attempt = 1; ; attempt++) {
      try {
        const { state: s, spaces: list } = await loadState(name);
        setSpaces(list);
        setSpace(currentSpace());
        setEndpoints(s.endpoints?.length ? withNewTemplates(s.endpoints) : seed());
        setPresets(s.presets ?? []);
        setRuns(s.runs ?? []);
        setEnvironments(s.environments ?? []);
        setMyEvaluators(s.evaluators ?? []);
        setLlm(s.llm ?? defaultLlm());
        setOpenRun(null);
        loadedRef.current = true;
        setLoaded(true);
        return;
      } catch (err) {
        if (attempt >= 3) {
          setError(`Could not load saved settings: ${errText(err)}. Reload the app to try again.`);
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }, []);
  useEffect(() => {
    openSpace();
  }, [openSpace]);
  const addSpace = async (team: string) => {
    const name = await createSpace(team);
    await openSpace(name);
  };
  const saveEndpoints = (l: Endpoint[]) => {
    setEndpoints(l);
    persist({ endpoints: l });
  };
  const savePresets = (l: RunPreset[]) => {
    setPresets(l);
    persist({ presets: l });
  };
  const saveEnvironments = (l: Environment[]) => {
    setEnvironments(l);
    persist({ environments: l });
  };
  const saveLlm = (c: LlmConfig) => {
    setLlm(c);
    persist({ llm: c });
  };
  const saveEvaluators = (l: EvaluatorDef[]) => {
    setMyEvaluators(l);
    persist({ evaluators: l });
  };
  const saveRecord = (rec: RunRecord) =>
    setRuns((prev) => {
      const next = prev.map((r) => (r.experimentId === rec.experimentId ? rec : r));
      persist({ runs: next });
      return next;
    });

  const reload = useCallback(async () => {
    try {
      setDatasets((await listDatasets('')).filter((d) => !isStateDataset(d.name)));
    } catch (err) {
      setError(errText(err));
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);

  const workspaceId = metadata.workspaceId ?? datasets?.[0]?.tenant_id ?? '';
  const busy = Boolean(live && !live.finished);

  const trigger = async (preset: RunPreset, onlyExampleIds?: string[]) => {
    const ep = endpoints.find((e) => e.id === preset.endpointId);
    const ds = datasets?.find((d) => d.id === preset.datasetId);
    if (!ep || !ds || busy) return;
    setSetup(null);
    setError(null);
    setSection('runs');
    stopRef.current = { stop: false };
    let recorded = false;
    try {
      await executeRun(
        preset,
        ep,
        ds.name,
        (r) => {
          setLive(r);
          if (!recorded) {
            recorded = true;
            const rec: RunRecord = {
              kind: ep.kind ?? 'http',
              status: 'running',
              experimentId: r.experimentId,
              experimentName: r.experimentName,
              datasetId: r.datasetId,
              datasetName: r.datasetName,
              endpointName: ep.name,
              startedAt: r.startedAt,
              preset,
              tags: onlyExampleIds?.length ? ['re-run'] : [],
            };
            setRuns((prev) => {
              const next = [rec, ...prev].slice(0, 50);
              persist({ runs: next });
              return next;
            });
            setOpenRun(r.experimentId);
          }
          if (r.finished) {
            const scores: Record<string, number[]> = {};
            for (const row of r.rows) for (const e of row.evals ?? []) if (typeof e.score === 'number') (scores[e.key] ??= []).push(e.score);
            const ok = r.rows.filter((x) => x.status === 'done').length;
            setRuns((prev) => {
              const next = prev.map((x) =>
                x.experimentId === r.experimentId
                  ? {
                      ...x,
                      log: r.log.slice(-500),
                      status: (r.error ? 'failed' : r.stopped ? 'stopped' : 'completed') as RunRecord['status'],
                      summary: {
                        rows: r.rows.length,
                        ok,
                        failed: r.rows.length - ok,
                        scores: Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, Math.round((100 * v.reduce((a, b) => a + b, 0)) / v.length) / 100])),
                      },
                    }
                  : x
              );
              persist({ runs: next });
              return next;
            });
          }
        },
        { environment: environments.find((e) => e.id === preset.environmentId), llm: hasLlm ? llm : null, evaluators: allEvaluators, onlyExampleIds, stopRef: stopRef.current }
      );
    } catch (err) {
      console.error('[test run] could not start', err);
      setError(errText(err));
    }
  };

  const go = (id: NavItem['id']) => {
    if (id === 'logs') return openInLangSmith(`/o/${workspaceId}/projects`);
    if (id === 'dashboards') return openInLangSmith(`/o/${workspaceId}/dashboards`);
    setSection(id);
    if (id === 'runs') setOpenRun(null);
  };

  const navButton = (n: NavItem) => (
    <IconButton
      key={n.id}
      size="md"
      variant={section === n.id ? 'outlined' : 'plain'}
      color="secondary"
      icon={n.icon}
      label={n.label}
      tooltipProps={{ side: 'right' } as never}
      onClick={() => go(n.id)}
    />
  );

  return (
    <div className="flex min-h-screen bg-surface-level-1">
      <nav className="flex w-[56px] shrink-0 flex-col items-center gap-space-1 border-r border-subtle py-space-3">
        {GROUPS.map((g) => (
          <div key={g.title} className="flex flex-col items-center gap-space-1 pb-space-2">
            <Text variant="xs" color="tertiary" className="text-[9px] uppercase tracking-wide">
              {g.title}
            </Text>
            {g.items.map(navButton)}
          </div>
        ))}
        <div className="mt-auto">{navButton({ id: 'settings', label: 'Settings', icon: GearIcon })}</div>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-space-3 p-space-4">
        {error && <Text color="error">{error}</Text>}
        {loaded && spaces.length > 1 && (
          <Text variant="xs" color="tertiary">
            Team space: {spaces.find((x) => x.name === space)?.label ?? space}
          </Text>
        )}
        {!loaded && <Text color="tertiary">Loading saved settings…</Text>}
        {loaded && section === 'start' && (
          <StartView
            endpoints={endpoints}
            runs={runs}
            busy={busy}
            onRun={(id) => !busy && setSetup({ endpointId: id })}
            onEdit={(id) => {
              setFocusEndpoint(id);
              setSection('endpoints');
            }}
            onOpenRun={(id) => {
              setSection('runs');
              setOpenRun(id);
            }}
          />
        )}
        {loaded && section === 'datasets' && (
          <DatasetsView datasets={datasets} reload={reload} workspaceId={workspaceId} llm={hasLlm ? llm : null} onTest={(id) => !busy && setSetup({ datasetId: id })} />
        )}
        {loaded && section === 'evaluators' && (
          <EvaluatorsView evaluators={myEvaluators} save={saveEvaluators} datasets={datasets} workspaceId={workspaceId} llm={hasLlm ? llm : null} />
        )}
        {loaded && section === 'endpoints' && (
          <EndpointsView
            environments={environments}
            endpoints={endpoints}
            save={saveEndpoints}
            canEdit
            focusId={focusEndpoint}
            onSetupRun={(id) => !busy && setSetup({ endpointId: id })}
          />
        )}
        {loaded && section === 'settings' && <SettingsView spaces={spaces} space={space} onSwitchSpace={(n) => !busy && openSpace(n)} onAddSpace={addSpace} environments={environments} saveEnvironments={saveEnvironments} llm={llm} saveLlm={saveLlm} />}
        {loaded && section === 'runs' && (
          <TestRunsView
            runs={runs}
            live={live}
            openId={openRun}
            setOpenId={setOpenRun}
            workspaceId={workspaceId}
            evaluators={allEvaluators}
            llm={hasLlm ? llm : null}
            onStop={() => {
              stopRef.current.stop = true;
            }}
            onRerun={(r, ids) => r.preset && trigger(r.preset, ids)}
            saveRecord={saveRecord}
            removeRecord={(id) =>
              setRuns((prev) => {
                const next = prev.filter((r) => r.experimentId !== id);
                persist({ runs: next });
                return next;
              })
            }
          />
        )}
      </main>
      <RunSetupPane
        open={Boolean(setup)}
        onClose={() => setSetup(null)}
        endpointId={setup?.endpointId}
        datasetId={setup?.datasetId}
        endpoints={endpoints}
        datasets={datasets ?? []}
        presets={presets}
        savePresets={savePresets}
        onTrigger={(p) => trigger(p)}
        environments={environments}
        evaluators={allEvaluators}
        hasLlm={hasLlm}
        onShowResponse={(id) => {
          setSetup(null);
          setFocusEndpoint(id);
          setSection('endpoints');
        }}
      />
    </div>
  );
}
