// LangSmith API calls for the TechHub monitor. Fetches rows only; counting is in ./monitor.ts.
import type { RunRow } from './monitor';

// Set VITE_M7_PROJECT / VITE_M7_QUEUE at build time to point the app at another project and queue.
export const PROJECT_NAME: string = import.meta.env.VITE_M7_PROJECT || 'techhub-deep-agent-production';
export const QUEUE_NAME: string = import.meta.env.VITE_M7_QUEUE || 'techhub-deep-agent-return-window-review';
export const WINDOW_DAYS = 7;
/** Hard cap so a busy project cannot page forever; the UI says when it was reached. */
export const MAX_PAGES = 10;
const PAGE_SIZE = 500;

type Session = { id: string; name: string; tenant_id: string };
type Queue = { id: string; name: string };
type RunsPage = { items?: RunRow[]; next_cursor?: string | null };

export type Project = { id: string; name: string; workspaceId: string };

async function call<T>(operation: string, args?: Parameters<Window['langsmith']['call']>[1]): Promise<T> {
  return (await window.langsmith.call(operation, args)) as T;
}

export async function findProject(name: string = PROJECT_NAME): Promise<Project | null> {
  const sessions = await call<Session[]>('GET /api/v1/sessions', { params: { name } });
  const match = sessions.find((session) => session.name === name);
  return match ? { id: match.id, name: match.name, workspaceId: match.tenant_id } : null;
}

export async function fetchRootRuns(
  projectId: string,
  days: number = WINDOW_DAYS
): Promise<{ rows: RunRow[]; truncated: boolean }> {
  const minStartTime = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const rows: RunRow[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await call<RunsPage>('POST /v2/runs/query', {
      body: {
        project_ids: [projectId],
        is_root: true,
        min_start_time: minStartTime,
        page_size: PAGE_SIZE,
        selects: ['ID', 'STATUS', 'METADATA', 'FEEDBACK_STATS'],
        ...(cursor ? { cursor } : {}),
      },
    });
    rows.push(...(result.items ?? []));
    cursor = result.next_cursor;
    if (!cursor) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

/** Open items in the review queue, or null when the queue does not exist yet. */
export async function fetchQueue(name: string = QUEUE_NAME): Promise<{ id: string; open: number } | null> {
  const queues = await call<Queue[]>('GET /api/v1/annotation-queues', { params: { name } });
  const queue = queues.find((q) => q.name === name);
  if (!queue) return null;
  const count = await call<{ count: number }>(
    `GET /api/v1/platform/annotation-queues/${queue.id}/items/count`,
    { params: { status: 'open' } }
  );
  return { id: queue.id, open: count.count };
}

export function projectPath(project: Project): string {
  return `/o/${project.workspaceId}/projects/p/${project.id}`;
}

export function queuePath(workspaceId: string, queueId: string): string {
  return `/o/${workspaceId}/annotation-queues/${queueId}`;
}
