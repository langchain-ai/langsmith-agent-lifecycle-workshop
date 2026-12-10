// Settings: the team space, environments (named variable sets) and the model connection used
// to simulate users and to try evaluator prompts.
import { useState } from 'react';
import { Button } from '@langchain/macaw-components/Button';
import { Card } from '@langchain/macaw-components/Card';
import { Input } from '@langchain/macaw-components/Input';
import { Select } from '@langchain/macaw-components/Select';
import { Text } from '@langchain/macaw-components/Text';
import { PlusIcon } from '@phosphor-icons/react/dist/ssr/Plus';
import { TrashIcon } from '@phosphor-icons/react/dist/ssr/Trash';
import { newId, type Environment, type LlmConfig } from '../lib/types';
import { Field } from '../lib/ui';
import { KeyValues } from './Endpoints';
import type { Space } from '../lib/store';
import { errText } from '../lib/ls';

export function SettingsView({
  spaces,
  space,
  onSwitchSpace,
  onAddSpace,
  environments,
  saveEnvironments,
  llm,
  saveLlm,
}: {
  spaces: Space[];
  space: string;
  onSwitchSpace: (name: string) => void;
  onAddSpace: (team: string) => Promise<void>;
  environments: Environment[];
  saveEnvironments: (l: Environment[]) => void;
  llm: LlmConfig;
  saveLlm: (c: LlmConfig) => void;
}) {
  const [draft, setDraft] = useState(llm);
  const set = (p: Partial<LlmConfig>) => setDraft({ ...draft, ...p });
  const updEnv = (id: string, p: Partial<Environment>) => saveEnvironments(environments.map((e) => (e.id === id ? { ...e, ...p } : e)));

  const [team, setTeam] = useState('');
  const [spaceMsg, setSpaceMsg] = useState<string | null>(null);
  const add = async () => {
    setSpaceMsg(null);
    try {
      await onAddSpace(team);
      setTeam('');
    } catch (err) {
      setSpaceMsg(errText(err));
    }
  };

  return (
    <div className="flex flex-col gap-space-4">
      <Card className="flex flex-col gap-space-3 p-space-4">
        <Text variant="md" weight="semibold">
          Team space
        </Text>
        <Text variant="sm" color="tertiary">
          Each team keeps its own endpoints, presets, evaluators, and run history. You see only the spaces your role can read. An admin tags each new
          space and the team's datasets with the team's resource tag so other teams cannot see them.
        </Text>
        <Field label="Current space">
          <Select
            value={space}
            hideSearch
            onChange={(v) => v && v !== space && onSwitchSpace(v)}
            options={(spaces.length ? spaces : [{ name: space, label: 'Shared' }]).map((s) => ({ value: s.name, label: s.label }))}
          />
        </Field>
        <div className="flex items-end gap-space-2">
          <div className="flex-1">
            <Field label="New team space">
              <Input value={team} onChange={setTeam} placeholder="Team name, e.g. water-ops" />
            </Field>
          </div>
          <Button size="sm" variant="outlined" color="secondary" leftDecorator={PlusIcon} disabled={!team.trim()} onClick={add}>
            Create
          </Button>
        </div>
        {spaceMsg && <Text color="error">{spaceMsg}</Text>}
      </Card>
      <Card className="flex flex-col gap-space-3 p-space-4">
        <div className="flex items-center justify-between">
          <Text variant="md" weight="semibold">
            Environments
          </Text>
          <Button
            size="sm"
            variant="outlined"
            color="secondary"
            leftDecorator={PlusIcon}
            onClick={() => saveEnvironments([...environments, { id: newId(), name: 'New environment', vars: [{ name: 'user_email', value: '' }] }])}
          >
            Add environment
          </Button>
        </div>
        <Text variant="xs" color="tertiary">
          Variables filled into an endpoint&apos;s URL, body, and prescript. Pick one when you set up a test run. A dataset column with the same
          name wins.
        </Text>
        {environments.map((e) => (
          <div key={e.id} className="flex flex-col gap-space-2 rounded-md border border-subtle p-space-3">
            <div className="flex items-center gap-space-2">
              <Input size="sm" value={e.name} onChange={(v) => updEnv(e.id, { name: v })} />
              <Button size="sm" variant="plain" color="error" leftDecorator={TrashIcon} onClick={() => saveEnvironments(environments.filter((x) => x.id !== e.id))}>
                Delete
              </Button>
            </div>
            <KeyValues
              rows={e.vars.map((v) => ({ ...v, secret: false }))}
              canEdit
              onChange={(rows) => updEnv(e.id, { vars: rows.map(({ name, value }) => ({ name, value })) })}
            />
          </div>
        ))}
      </Card>

      <Card className="flex flex-col gap-space-3 p-space-4">
        <Text variant="md" weight="semibold">
          Model connection
        </Text>
        <Text variant="xs" color="tertiary">
          An OpenAI-compatible chat completions URL. Used to play the user in simulated sessions and to try evaluator prompts. The key comes from a
          workspace secret and is added by the sandbox.
        </Text>
        <div className="grid gap-space-3 md:grid-cols-2">
          <Field label="Chat completions URL">
            <Input value={draft.url} onChange={(v) => set({ url: v })} />
          </Field>
          <Field label="Model">
            <Input value={draft.model} onChange={(v) => set({ model: v })} />
          </Field>
          <Field label="Key header" hint="api-key for Azure OpenAI, Authorization for OpenAI.">
            <Input value={draft.headerName} onChange={(v) => set({ headerName: v })} />
          </Field>
          <Field label="Header prefix" hint="Empty for Azure, 'Bearer ' for OpenAI.">
            <Input value={draft.headerPrefix} onChange={(v) => set({ headerPrefix: v })} />
          </Field>
          <Field label="Workspace secret">
            <Input value={draft.secretName} onChange={(v) => set({ secretName: v })} />
          </Field>
        </div>
        <div>
          <Button size="sm" onClick={() => saveLlm(draft)} disabled={JSON.stringify(draft) === JSON.stringify(llm)}>
            Save
          </Button>
        </div>
      </Card>
    </div>
  );
}
