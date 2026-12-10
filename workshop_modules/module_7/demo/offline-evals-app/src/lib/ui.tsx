// Small shared pieces built from Macaw components.
import type { ReactNode } from 'react';
import { Badge } from '@langchain/macaw-components/Badge';
import { Button } from '@langchain/macaw-components/Button';
import { Text } from '@langchain/macaw-components/Text';

export function openInLangSmith(path: string) {
  const w = window.langsmith as unknown as { openUrl?: (u: string, o?: { newTab?: boolean }) => void };
  w.openUrl?.(path, { newTab: true });
}

/** A row of tab-like buttons, as in the team's current tool. */
export function TabRow<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex flex-wrap gap-space-1 border-b border-subtle">
      {tabs.map((t) => (
        <Button key={t.id} size="sm" variant={t.id === value ? 'underlined' : 'plain'} color="secondary" onClick={() => onChange(t.id)}>
          {t.label}
        </Button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-space-1">
      <Text variant="sm" weight="medium">
        {label}
      </Text>
      {children}
      {hint && (
        <Text variant="xs" color="tertiary">
          {hint}
        </Text>
      )}
    </div>
  );
}

export function Block({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-col gap-space-2 rounded-md border border-subtle p-space-3">
      <div className="flex items-center justify-between gap-space-2">
        <Text variant="sm" weight="medium">
          {title}
        </Text>
        {right}
      </div>
      {children}
    </div>
  );
}

export function Mono({ text, clamp }: { text: string; clamp?: boolean }) {
  return (
    <pre className={`whitespace-pre-wrap break-words font-mono text-xs text-primary ${clamp ? 'max-h-[240px] overflow-auto' : ''}`}>{text}</pre>
  );
}

export function StatusBadge({ status }: { status: 'queued' | 'running' | 'done' | 'error' }) {
  const map = {
    queued: ['secondary', 'Queued'],
    running: ['primary', 'Running'],
    done: ['success', 'Completed'],
    error: ['error', 'Error'],
  } as const;
  const [color, label] = map[status];
  return (
    <Badge size="sm" color={color}>
      {label}
    </Badge>
  );
}

export const pretty = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
