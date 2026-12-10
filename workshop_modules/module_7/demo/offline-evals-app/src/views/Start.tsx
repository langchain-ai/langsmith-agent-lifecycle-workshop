// Start: the three ways to get answers for an offline eval, each one click from a run.
import { Badge } from '@langchain/macaw-components/Badge';
import { Button } from '@langchain/macaw-components/Button';
import { Card } from '@langchain/macaw-components/Card';
import { Text } from '@langchain/macaw-components/Text';
import { CloudArrowUpIcon } from '@phosphor-icons/react/dist/ssr/CloudArrowUp';
import { CodeIcon } from '@phosphor-icons/react/dist/ssr/Code';
import { CheckCircleIcon } from '@phosphor-icons/react/dist/ssr/CheckCircle';
import { PlayIcon } from '@phosphor-icons/react/dist/ssr/Play';
import type { Endpoint, EndpointKind, RunRecord } from '../lib/types';

const MODES: { kind: EndpointKind; icon: typeof CodeIcon; title: string; when: string; how: string; needs: string; time: string }[] = [
  {
    kind: 'code',
    icon: CodeIcon,
    title: 'Test agent code (no deployment)',
    when: 'The agent lives in a repo and is not deployed anywhere, like the Module 1 and 2 notebooks.',
    how: 'A LangSmith sandbox clones the repo, installs it, and calls target(inputs) for each row, the same way a notebook target function does.',
    needs: 'Nothing to type. Model calls go through the LLM Gateway with the workspace secret LC_GATEWAY_KEY.',
    time: 'About 2 minutes of setup, then about 10 to 20 seconds a row.',
  },
  {
    kind: 'http',
    icon: CloudArrowUpIcon,
    title: 'Test a deployed agent (HTTP)',
    when: 'The agent runs behind a URL: a LangSmith Deployment, a Managed Deep Agent, or a company API behind a gateway.',
    how: 'A sandbox sends each row to the URL, fills the body from the row, and reads the answer from the response.',
    needs: 'The URL and a credential: typed when you run, or a workspace secret an admin adds once.',
    time: 'About 10 to 15 seconds a row.',
  },
  {
    kind: 'existing',
    icon: CheckCircleIcon,
    title: 'Score answers you already have',
    when: 'The answers already exist: exported from another tool, a notebook, or production.',
    how: 'No agent is called. The evaluators score the answer column of each row.',
    needs: 'A dataset with a question, an answer column, and an expected answer.',
    time: 'Seconds, plus the evaluators.',
  },
];

export function StartView({
  endpoints,
  runs,
  busy,
  onRun,
  onEdit,
  onOpenRun,
}: {
  endpoints: Endpoint[];
  runs: RunRecord[];
  busy: boolean;
  onRun: (endpointId: string) => void;
  onEdit: (endpointId: string) => void;
  onOpenRun: (experimentId: string) => void;
}) {
  const recent = runs.slice(0, 5);
  return (
    <div className="flex max-w-[1200px] flex-col gap-space-4">
      <div className="flex flex-col gap-space-1">
        <Text variant="h4" weight="semibold">
          Run an offline eval
        </Text>
        <Text color="tertiary">
          Pick how the app gets each answer, pick a dataset and evaluators, and run. Every run is saved as a LangSmith experiment on the
          dataset, and its step-by-step log is kept under Test runs.
        </Text>
      </div>
      <div className="grid gap-space-3 lg:grid-cols-3">
        {MODES.map((m) => {
          const eps = endpoints.filter((e) => (e.kind ?? 'http') === m.kind);
          const Icon = m.icon;
          return (
            <Card key={m.kind} className="flex flex-col gap-space-3 p-space-4">
              <div className="flex items-center gap-space-2">
                <Icon size={20} />
                <Text variant="md" weight="semibold">
                  {m.title}
                </Text>
              </div>
              <Text variant="sm">{m.when}</Text>
              <div className="flex flex-col gap-space-1">
                <Text variant="xs" weight="medium">
                  How it works
                </Text>
                <Text variant="xs" color="tertiary">
                  {m.how}
                </Text>
                <Text variant="xs" weight="medium">
                  What you need
                </Text>
                <Text variant="xs" color="tertiary">
                  {m.needs}
                </Text>
                <Text variant="xs" color="tertiary">
                  {m.time}
                </Text>
              </div>
              <div className="mt-auto flex flex-col gap-space-2 border-t border-subtle pt-space-3">
                {eps.length === 0 && (
                  <Text variant="xs" color="tertiary">
                    No agents of this kind yet. Add one under Agents.
                  </Text>
                )}
                {eps.map((e) => (
                  <div key={e.id} className="flex items-center justify-between gap-space-2">
                    <Text variant="sm" className="min-w-0 truncate">
                      {e.name}
                    </Text>
                    <span className="flex shrink-0 gap-space-1">
                      <Button size="sm" variant="plain" color="secondary" onClick={() => onEdit(e.id)}>
                        Edit
                      </Button>
                      <Button size="sm" leftDecorator={PlayIcon} disabled={busy} onClick={() => onRun(e.id)}>
                        Run
                      </Button>
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          );
        })}
      </div>
      <Card className="flex flex-col gap-space-2 p-space-4">
        <Text variant="md" weight="semibold">
          Recent runs
        </Text>
        {recent.length === 0 && (
          <Text variant="sm" color="tertiary">
            No runs yet. Press Run on any agent above.
          </Text>
        )}
        {recent.map((r) => (
          <div key={r.experimentId} className="flex flex-wrap items-center justify-between gap-space-2 border-t border-subtle pt-space-2">
            <span className="flex min-w-0 flex-wrap items-center gap-space-2">
              <RunStatusBadge status={r.status} />
              <Text variant="sm" weight="medium">
                {r.endpointName}
              </Text>
              <Text variant="xs" color="tertiary">
                {r.datasetName} · {new Date(r.startedAt).toLocaleString()}
                {r.summary ? ` · ${r.summary.ok} of ${r.summary.rows} answered` : ''}
              </Text>
            </span>
            <Button size="sm" variant="outlined" color="secondary" onClick={() => onOpenRun(r.experimentId)}>
              Open
            </Button>
          </div>
        ))}
      </Card>
    </div>
  );
}

export function RunStatusBadge({ status }: { status?: RunRecord['status'] }) {
  if (status === 'running')
    return (
      <Badge size="sm" color="primary">
        Running
      </Badge>
    );
  if (status === 'failed')
    return (
      <Badge size="sm" color="error">
        Failed
      </Badge>
    );
  if (status === 'stopped')
    return (
      <Badge size="sm" color="error">
        Stopped
      </Badge>
    );
  return (
    <Badge size="sm" color="success">
      Completed
    </Badge>
  );
}

export const KIND_LABEL: Record<EndpointKind, string> = {
  http: 'Deployed (HTTP)',
  code: 'Agent code',
  existing: 'Existing answers',
};
