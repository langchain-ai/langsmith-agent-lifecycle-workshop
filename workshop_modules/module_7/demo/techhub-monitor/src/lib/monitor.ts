// Pure aggregation for the TechHub monitor: no React, no window.langsmith.
// The API module fetches rows; everything that counts lives here so it can be
// checked in node against captured rows (see context.md).

/** One root run as returned by POST /v2/runs/query with selects ID, STATUS, METADATA, FEEDBACK_STATS. */
export type FeedbackStat = {
  n?: number | null;
  avg?: number | null;
  values?: Record<string, number> | null;
};

export type RunRow = {
  id: string;
  status?: string | null;
  metadata?: Record<string, unknown> | null;
  feedback_stats?: Record<string, FeedbackStat> | null;
};

/** Feedback key written by the Module 7 online evaluator (evaluators/online_evaluators.py). */
export const FLAG_KEY = 'wrong_return_window';
/** Feedback key Insights writes on every run it categorizes (one category per run). */
export const CATEGORY_KEY = 'langsmith:insights:category';
export const UNCATEGORIZED = 'Not categorized by Insights';
export const UNKNOWN_VERSION = 'unknown';

export type Group = {
  name: string;
  runs: number;
  errors: number;
  /** Runs the online evaluator scored. */
  scored: number;
  /** Runs the online evaluator flagged (score > 0). */
  flagged: number;
};

export type Summary = {
  total: number;
  errors: number;
  scored: number;
  flagged: number;
  versions: Group[];
  categories: Group[];
};

export function isError(row: RunRow): boolean {
  return row.status === 'error';
}

export function isScored(row: RunRow): boolean {
  const stat = row.feedback_stats?.[FLAG_KEY];
  return stat != null && (stat.n ?? 0) > 0;
}

export function isFlagged(row: RunRow): boolean {
  const stat = row.feedback_stats?.[FLAG_KEY];
  return stat != null && (stat.avg ?? 0) > 0;
}

export function versionOf(row: RunRow): string {
  const value = row.metadata?.['app_version'];
  return typeof value === 'string' && value.length > 0 ? value : UNKNOWN_VERSION;
}

/** The Insights category of a run, or null when Insights has not categorized it. */
export function categoryOf(row: RunRow): string | null {
  const values = row.feedback_stats?.[CATEGORY_KEY]?.values;
  if (!values) return null;
  const names = Object.keys(values);
  return names.length > 0 ? names[0] : null;
}

function emptyGroup(name: string): Group {
  return { name, runs: 0, errors: 0, scored: 0, flagged: 0 };
}

function add(group: Group, row: RunRow): void {
  group.runs += 1;
  if (isError(row)) group.errors += 1;
  if (isScored(row)) group.scored += 1;
  if (isFlagged(row)) group.flagged += 1;
}

export function summarize(rows: RunRow[]): Summary {
  const versions = new Map<string, Group>();
  const categories = new Map<string, Group>();
  const total = emptyGroup('all');
  for (const row of rows) {
    add(total, row);
    const version = versionOf(row);
    if (!versions.has(version)) versions.set(version, emptyGroup(version));
    add(versions.get(version)!, row);
    const category = categoryOf(row) ?? UNCATEGORIZED;
    if (!categories.has(category)) categories.set(category, emptyGroup(category));
    add(categories.get(category)!, row);
  }
  const byName = (a: Group, b: Group) => a.name.localeCompare(b.name);
  const byFlagsThenRuns = (a: Group, b: Group) =>
    b.flagged - a.flagged || b.runs - a.runs || a.name.localeCompare(b.name);
  return {
    total: total.runs,
    errors: total.errors,
    scored: total.scored,
    flagged: total.flagged,
    versions: [...versions.values()].sort(byName),
    categories: [...categories.values()].sort(byFlagsThenRuns),
  };
}

/** A failure the error rate cannot see: flagged answers in a group with no errors. */
export function isSilentFailure(group: Group): boolean {
  return group.flagged > 0 && group.errors === 0;
}

export function percent(part: number, whole: number): string {
  if (whole === 0) return '0%';
  return `${((100 * part) / whole).toFixed(1)}%`;
}
