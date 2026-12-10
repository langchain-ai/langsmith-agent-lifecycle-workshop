import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@langchain/macaw-components/Badge';
import { Banner } from '@langchain/macaw-components/Banner';
import { Button } from '@langchain/macaw-components/Button';
import { Card } from '@langchain/macaw-components/Card';
import { EmptyState } from '@langchain/macaw-components/EmptyState';
import { Spinner } from '@langchain/macaw-components/Spinner';
import { Text } from '@langchain/macaw-components/Text';

import {
  PROJECT_NAME,
  QUEUE_NAME,
  WINDOW_DAYS,
  fetchQueue,
  fetchRootRuns,
  findProject,
  projectPath,
  queuePath,
  type Project,
} from './lib/api';
import { FLAG_KEY, isSilentFailure, percent, summarize, type Group, type Summary } from './lib/monitor';

type Loaded = {
  project: Project;
  summary: Summary;
  truncated: boolean;
  queue: { id: string; open: number } | null;
};

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: Loaded };

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card intent="neutral" className="flex min-w-[140px] flex-1 flex-col gap-space-1">
      <Text variant="xs" color="secondary">
        {label}
      </Text>
      <Text variant="h3">{value}</Text>
      {hint ? (
        <Text variant="xs" color="tertiary">
          {hint}
        </Text>
      ) : null}
    </Card>
  );
}

function GroupTable({
  title,
  caption,
  groups,
  firstColumn,
}: {
  title: string;
  caption: string;
  groups: Group[];
  firstColumn: string;
}) {
  return (
    <Card intent="plain" className="flex flex-col gap-space-3">
      <div className="flex flex-col gap-space-1">
        <Text variant="h5">{title}</Text>
        <Text variant="xs" color="tertiary">
          {caption}
        </Text>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-default bg-surface-level-2">
              {[firstColumn, 'Traces', 'Error rate', `Flagged (${FLAG_KEY})`, ''].map((heading) => (
                <th key={heading || 'note'} className="px-space-2 py-space-2">
                  <Text variant="xs" weight="medium" color="secondary">
                    {heading}
                  </Text>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.name} className="border-b border-default last:border-b-0">
                <td className="px-space-2 py-space-2">
                  <Text variant="sm">{group.name}</Text>
                </td>
                <td className="px-space-2 py-space-2 tabular-nums">
                  <Text variant="sm">{String(group.runs)}</Text>
                </td>
                <td className="px-space-2 py-space-2 tabular-nums">
                  <Text variant="sm">{percent(group.errors, group.runs)}</Text>
                </td>
                <td className="px-space-2 py-space-2 tabular-nums">
                  <Text variant="sm" color={group.flagged > 0 ? 'error' : 'primary'}>
                    {`${group.flagged} of ${group.scored} scored`}
                  </Text>
                </td>
                <td className="px-space-2 py-space-2">
                  {isSilentFailure(group) ? (
                    <Badge color="warning" size="xs">
                      Silent failure: 0 errors
                    </Badge>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function App(_props: { data: unknown; metadata?: RenderMetadata }) {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const project = await findProject();
      if (!project) {
        setState({ kind: 'missing' });
        return;
      }
      const [{ rows, truncated }, queue] = await Promise.all([
        fetchRootRuns(project.id),
        fetchQueue().catch(() => null),
      ]);
      setState({ kind: 'ready', data: { project, summary: summarize(rows), truncated, queue } });
    } catch (error) {
      setState({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main className="flex min-h-screen flex-col gap-space-4 bg-surface-level-1 p-space-6">
      <header className="flex flex-wrap items-start justify-between gap-space-3">
        <div className="flex flex-col gap-space-1">
          <Text variant="h3">TechHub production monitor</Text>
          <Text variant="sm" color="secondary">
            {`Online evaluator flags, errors and Insights categories for ${PROJECT_NAME}, last ${WINDOW_DAYS} days.`}
          </Text>
        </div>
        <div className="flex flex-wrap gap-space-2">
          {state.kind === 'ready' ? (
            <>
              <Button
                variant="outlined"
                color="secondary"
                onClick={() => window.langsmith.openUrl(projectPath(state.data.project))}
              >
                Open project
              </Button>
              {state.data.queue ? (
                <Button
                  variant="outlined"
                  color="secondary"
                  onClick={() =>
                    window.langsmith.openUrl(queuePath(state.data.project.workspaceId, state.data.queue!.id))
                  }
                >
                  Open review queue
                </Button>
              ) : null}
            </>
          ) : null}
          <Button onClick={() => void load()} loading={state.kind === 'loading'}>
            Refresh
          </Button>
        </div>
      </header>

      {state.kind === 'loading' ? (
        <div className="flex items-center gap-space-2">
          <Spinner size="sm" />
          <Text variant="sm" color="secondary">
            Loading traces and feedback…
          </Text>
        </div>
      ) : null}

      {state.kind === 'error' ? (
        <Banner intent="error" title="Could not load the project.">
          {state.message}
        </Banner>
      ) : null}

      {state.kind === 'missing' ? (
        <EmptyState
          title={`No project named ${PROJECT_NAME}`}
          description="Run workshop_modules/module_7/demo/setup_live_demo.py to seed one day of TechHub traffic, then refresh."
        />
      ) : null}

      {state.kind === 'ready' ? (
        <>
          {state.data.truncated ? (
            <Banner intent="warning" title="Only part of the window was read.">
              The project has more root runs than this app pages through, so the numbers cover the most recent ones.
            </Banner>
          ) : null}
          <div className="flex flex-wrap gap-space-3">
            <Kpi label="Traces" value={String(state.data.summary.total)} hint="root runs in the window" />
            <Kpi
              label="Error rate"
              value={percent(state.data.summary.errors, state.data.summary.total)}
              hint={`${state.data.summary.errors} errored`}
            />
            <Kpi
              label="Flagged by the online evaluator"
              value={String(state.data.summary.flagged)}
              hint={`of ${state.data.summary.scored} scored, key ${FLAG_KEY}`}
            />
            <Kpi
              label="Open in review queue"
              value={state.data.queue ? String(state.data.queue.open) : 'n/a'}
              hint={state.data.queue ? QUEUE_NAME : 'queue not created yet'}
            />
          </div>
          <GroupTable
            title="By app version"
            caption="Where did the regression ship? Errors and evaluator flags per release."
            groups={state.data.summary.versions}
            firstColumn="App version"
          />
          <GroupTable
            title="By Insights category"
            caption="Categories come from Insights. A group with flags but no errors is a failure an error-rate chart cannot see."
            groups={state.data.summary.categories}
            firstColumn="Insights category"
          />
        </>
      ) : null}
    </main>
  );
}
