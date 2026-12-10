// The app's saved state (endpoints, presets, evaluators, environments, model
// connection, run history). The host does not keep what an app passes to
// setData, so the state lives in LangSmith as one example in a small dataset
// in the workspace. It holds secret names only, never secret values.
//
// Team spaces: each team can have its own state dataset, named
// "offline-evals-app-state--<team>". An admin tags that dataset (and the team's
// test datasets) with the team's resource tag, and an ABAC policy lets each
// team read only its own. The app lists the state datasets the user can see,
// so a user only ever finds their own team's endpoints, presets, and runs.
import { call } from './ls';
import type { AppData } from './types';

export const STATE_DATASET = 'offline-evals-app-state';
const SPACE_KEY = 'offline-evals-space';

export interface Space {
  id: string;
  name: string;
  /** Shown to users: "Shared" for the original dataset, else the team part. */
  label: string;
}

export const isStateDataset = (name: string) => name === STATE_DATASET || name.startsWith(`${STATE_DATASET}--`);
const labelOf = (name: string) => (name === STATE_DATASET ? 'Shared' : name.slice(STATE_DATASET.length + 2));

let spaceName = STATE_DATASET;
let datasetId: string | null = null;
let exampleId: string | null = null;
let state: AppData = {};
let timer: ReturnType<typeof setTimeout> | null = null;

/** State datasets this user can read. ABAC hides the ones of other teams. */
export async function listSpaces(): Promise<Space[]> {
  const found = await call<{ id: string; name: string }[]>('GET /api/v1/datasets', { params: { name_contains: STATE_DATASET, limit: '100' } });
  return found
    .filter((d) => isStateDataset(d.name))
    .map((d) => ({ id: d.id, name: d.name, label: labelOf(d.name) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const currentSpace = () => spaceName;

export function rememberedSpace(): string | null {
  try {
    return localStorage.getItem(SPACE_KEY);
  } catch {
    return null;
  }
}

/** Loads one space's state. Without a name it picks the remembered space, else the first one visible. */
export async function loadState(name?: string): Promise<{ state: AppData; spaces: Space[] }> {
  const spaces = await listSpaces();
  const wanted = name ?? rememberedSpace();
  const pick = spaces.find((s) => s.name === wanted) ?? spaces[0];
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  spaceName = pick?.name ?? STATE_DATASET;
  datasetId = pick?.id ?? null;
  exampleId = null;
  state = {};
  try {
    localStorage.setItem(SPACE_KEY, spaceName);
  } catch {
    // only a convenience
  }
  if (datasetId) {
    const ex = await call<{ id: string; outputs?: { state?: AppData } }[]>('GET /api/v1/examples', { params: { dataset: datasetId, limit: '1' } });
    exampleId = ex[0]?.id ?? null;
    state = ex[0]?.outputs?.state ?? {};
  }
  return { state, spaces };
}

/** Creates an empty team space. An admin then tags it for that team. */
export async function createSpace(team: string): Promise<string> {
  const slug = team.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) throw new Error('Give the team a name.');
  const name = `${STATE_DATASET}--${slug}`;
  await call('POST /api/v1/datasets', {
    body: { name, description: `Saved state of the Offline evals custom app for team "${team.trim()}". Tag it with the team's resource tag. Edited by the app; do not delete.` },
  });
  return name;
}

async function write() {
  if (!datasetId) {
    const ds = await call<{ id: string }>('POST /api/v1/datasets', {
      body: { name: spaceName, description: 'Saved state of the Offline evals custom app. Edited by the app; do not delete.' },
    });
    datasetId = ds.id;
  }
  if (exampleId) {
    await call(`PATCH /api/v1/examples/${exampleId}`, { body: { outputs: { state } } });
  } else {
    const ex = await call<{ id: string }>('POST /api/v1/examples', { body: { dataset_id: datasetId, inputs: { app: 'offline-evals' }, outputs: { state } } });
    exampleId = ex.id;
  }
}

/** Merges a change into the saved state and writes it shortly after. */
export function saveState(patch: AppData) {
  state = { ...state, ...patch };
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    write().catch((err) => console.error('[state] could not save', err));
  }, 600);
}
