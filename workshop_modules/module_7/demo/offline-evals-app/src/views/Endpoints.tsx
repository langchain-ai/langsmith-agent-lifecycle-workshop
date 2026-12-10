// Saved HTTP endpoints, one per assistant template, with a test chat.
// Same layout as the team's current tool: list on the left, endpoint on the
// right with its request tabs, and a message box to try it.
import { useEffect, useRef, useState } from 'react';
import { Banner } from '@langchain/macaw-components/Banner';
import { Button } from '@langchain/macaw-components/Button';
import { Checkbox } from '@langchain/macaw-components/Checkbox';
import { Input } from '@langchain/macaw-components/Input';
import { Select } from '@langchain/macaw-components/Select';
import { Spinner } from '@langchain/macaw-components/Spinner';
import { Text } from '@langchain/macaw-components/Text';
import { Textarea } from '@langchain/macaw-components/Textarea';
import { PlusIcon } from '@phosphor-icons/react/dist/ssr/Plus';
import { PlayIcon } from '@phosphor-icons/react/dist/ssr/Play';
import { TrashIcon } from '@phosphor-icons/react/dist/ssr/Trash';
import { PaperPlaneRightIcon } from '@phosphor-icons/react/dist/ssr/PaperPlaneRight';
import { blankEndpoint, deepAgentCodeEndpoint, existingAnswersEndpoint, multiturnEndpoint, type CodeTarget, type Endpoint, type Environment } from '../lib/types';
import { Badge } from '@langchain/macaw-components/Badge';
import { KIND_LABEL } from './Start';
import { CredentialField } from '../lib/CredentialField';
import { callEndpoint, deleteSandbox, startSandbox, type CallResult, type Sandbox } from '../lib/runner';
import { errText } from '../lib/ls';
import { Block, Field, Mono, TabRow, pretty } from '../lib/ui';

type Tab = 'auth' | 'headers' | 'params' | 'body' | 'scripts' | 'settings' | 'variables';

interface Turn {
  text: string;
  result?: CallResult;
  pending: boolean;
}

export function EndpointsView({
  endpoints,
  save,
  onSetupRun,
  canEdit,
  environments = [],
  focusId,
}: {
  focusId?: string;
  environments?: Environment[];
  endpoints: Endpoint[];
  save: (list: Endpoint[]) => void;
  onSetupRun: (endpointId: string) => void;
  canEdit: boolean;
}) {
  const [selectedId, setSelectedId] = useState(endpoints[0]?.id);
  const [draft, setDraft] = useState<Endpoint | null>(endpoints[0] ?? null);
  const [tab, setTab] = useState<Tab>('auth');
  const [search, setSearch] = useState('');
  const dirty = draft && JSON.stringify(draft) !== JSON.stringify(endpoints.find((e) => e.id === draft.id));

  useEffect(() => {
    setDraft(endpoints.find((e) => e.id === selectedId) ?? null);
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (focusId) {
      setSelectedId(focusId);
    }
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<Endpoint>) => draft && setDraft({ ...draft, ...patch });
  const setAuth = (patch: Partial<Endpoint['auth']>) => draft && setDraft({ ...draft, auth: { ...draft.auth, ...patch } });

  const persist = () => {
    if (!draft) return;
    const exists = endpoints.some((e) => e.id === draft.id);
    save(exists ? endpoints.map((e) => (e.id === draft.id ? draft : e)) : [...endpoints, draft]);
  };
  const add = (what: 'http' | 'multi' | 'code' | 'existing' = 'http') => {
    const ep =
      what === 'multi'
        ? multiturnEndpoint()
        : what === 'code'
          ? { ...deepAgentCodeEndpoint(), name: 'New agent code', folder: 'Agent code (no deployment)' }
          : what === 'existing'
            ? { ...existingAnswersEndpoint(), name: 'New existing answers' }
            : blankEndpoint();
    save([...endpoints, ep]);
    setSelectedId(ep.id);
    setDraft(ep);
  };
  const remove = () => {
    if (!draft) return;
    const rest = endpoints.filter((e) => e.id !== draft.id);
    save(rest);
    setSelectedId(rest[0]?.id);
    setDraft(rest[0] ?? null);
  };

  const folders = [...new Set(endpoints.map((e) => e.folder || 'Endpoints'))];
  const shown = endpoints.filter((e) => e.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="flex min-h-[640px] gap-space-4">
      <aside className="flex w-[260px] shrink-0 flex-col gap-space-2">
        <Input size="sm" placeholder="Search" value={search} onChange={setSearch} />
        <div className="flex flex-wrap gap-space-2">
          {canEdit && <Button size="sm" variant="outlined" color="secondary" leftDecorator={PlusIcon} onClick={() => add('code')}>Agent code</Button>}
          {canEdit && <Button size="sm" variant="outlined" color="secondary" leftDecorator={PlusIcon} onClick={() => add('http')}>HTTP</Button>}
          {canEdit && <Button size="sm" variant="outlined" color="secondary" leftDecorator={PlusIcon} onClick={() => add('existing')}>Answers</Button>}
        </div>
        {folders.map((f) => (
          <div key={f} className="flex flex-col gap-space-1">
            <Text variant="xs" color="tertiary" weight="medium">
              {f}
            </Text>
            {shown
              .filter((e) => (e.folder || 'Endpoints') === f)
              .map((e) => (
                <Button
                  key={e.id}
                  size="sm"
                  variant={e.id === selectedId ? 'outlined' : 'plain'}
                  color="secondary"
                  className="justify-start"
                  onClick={() => setSelectedId(e.id)}
                >
                  {e.name}
                </Button>
              ))}
          </div>
        ))}
        {endpoints.length === 0 && (
          <Text variant="sm" color="tertiary">
            No endpoints yet.
          </Text>
        )}
      </aside>

      {draft ? (
        <section className="flex min-w-0 flex-1 flex-col gap-space-3">
          <div className="flex flex-wrap items-center justify-between gap-space-2">
            <Input value={draft.name} onChange={(v) => set({ name: v })} disabled={!canEdit} className="max-w-[420px]" />
            <div className="flex gap-space-2">
              {canEdit && (
                <>
                  <Button size="sm" variant="plain" color="error" leftDecorator={TrashIcon} onClick={remove}>
                    Delete
                  </Button>
                  <Button size="sm" variant="outlined" color="secondary" onClick={persist} disabled={!dirty}>
                    Save endpoint
                  </Button>
                </>
              )}
              <Button size="sm" leftDecorator={PlayIcon} onClick={() => { persist(); onSetupRun(draft.id); }}>
                Run on a dataset
              </Button>
            </div>
          </div>
          <span className="flex items-center gap-space-2">
            <Badge size="sm" color="secondary">
              {KIND_LABEL[draft.kind ?? 'http']}
            </Badge>
            <Text variant="xs" color="tertiary">
              {draft.kind === 'code'
                ? 'Runs the agent from its repo inside a LangSmith sandbox, like a notebook target function. No deployment and no agent key.'
                : draft.kind === 'existing'
                  ? 'Scores answers that are already in the dataset. No agent is called.'
                  : 'Calls a deployed agent at a URL, from a LangSmith sandbox.'}
            </Text>
          </span>
          {draft.kind === 'code' && draft.code && <CodeTargetEditor code={draft.code} set={(c) => set({ code: { ...draft.code!, ...c } })} timeout={draft.timeoutSeconds} setTimeoutSeconds={(n) => set({ timeoutSeconds: n })} canEdit={canEdit} />}
          {draft.kind === 'existing' && (
            <Field label="Answer column" hint="The dataset column (input or output) that holds the answer to score. The expected answer comes from expected, answer, output, or reference.">
              <Input value={draft.answerField ?? 'answer'} onChange={(v) => set({ answerField: v })} disabled={!canEdit} className="max-w-[320px]" />
            </Field>
          )}
          {(draft.kind ?? 'http') === 'http' && (<>
          <div className="flex gap-space-2">
            <div className="w-[110px]">
              <Select
                value={draft.method}
                onChange={(v) => v && set({ method: v as Endpoint['method'] })}
                hideSearch
                disabled={!canEdit}
                options={['POST', 'GET', 'PUT'].map((m) => ({ value: m }))}
              />
            </div>
            <Input className="flex-1" value={draft.url} onChange={(v) => set({ url: v })} disabled={!canEdit} />
          </div>

          <TabRow
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'auth', label: 'Authentication' },
              { id: 'headers', label: 'Headers' },
              { id: 'params', label: 'Params' },
              { id: 'body', label: 'Body' },
              { id: 'scripts', label: 'Scripts' },
              { id: 'settings', label: 'Settings' },
              { id: 'variables', label: 'Variables' },
            ]}
          />

          <div className="min-h-[200px]">
            {tab === 'auth' && (
              <div className="grid gap-space-3 md:grid-cols-2">
                <Field label="Type">
                  <Select
                    value={draft.auth.type}
                    hideSearch
                    disabled={!canEdit}
                    onChange={(v) => v && setAuth({ type: v as Endpoint['auth']['type'] })}
                    options={[
                      { value: 'oauth', label: 'OAuth 2.0 client credentials' },
                      { value: 'bearer', label: 'Bearer token or API key header' },
                      { value: 'none', label: 'No auth' },
                    ]}
                  />
                </Field>
                {draft.auth.type !== 'none' && (
                  <Field label="Credential comes from" hint="Use the user option when a team's credentials must not be shared with the rest of the workspace.">
                    <Select
                      value={draft.auth.source ?? 'secret'}
                      hideSearch
                      disabled={!canEdit}
                      onChange={(v) => v && setAuth({ source: v as 'secret' | 'user' })}
                      options={[
                        { value: 'secret', label: 'A workspace secret' },
                        { value: 'user', label: 'Each user types it when they run' },
                      ]}
                    />
                  </Field>
                )}
                {draft.auth.type === 'bearer' && (
                  <Field label="Header" hint="Empty sends Authorization: Bearer <token>. X-Api-Key for LangGraph Agent Server deployments.">
                    <Input value={draft.auth.header ?? ''} onChange={(v) => setAuth({ header: v })} disabled={!canEdit} />
                  </Field>
                )}
                {draft.auth.type !== 'none' && draft.auth.source === 'user' && <CredentialField ep={draft} />}
                {draft.auth.type !== 'none' && draft.auth.source !== 'user' && (
                  <Field
                    label="Workspace secret"
                    hint={
                      draft.auth.type === 'oauth'
                        ? 'Holds base64 of client_id:client_secret. Added as Basic auth on the token request only.'
                        : draft.auth.header ? `Holds the key. Added as the ${draft.auth.header} header.` : 'Holds the token. Added as a Bearer header.'
                    }
                  >
                    <Input value={draft.auth.secretName} onChange={(v) => setAuth({ secretName: v })} disabled={!canEdit} />
                  </Field>
                )}
                {draft.auth.type === 'oauth' && (
                  <>
                    <Field label="Token URL">
                      <Input value={draft.auth.tokenUrl} onChange={(v) => setAuth({ tokenUrl: v })} disabled={!canEdit} />
                    </Field>
                    <Field label="Extra token fields" hint="Optional, for example scope=assistants">
                      <Input value={draft.auth.tokenParams} onChange={(v) => setAuth({ tokenParams: v })} disabled={!canEdit} />
                    </Field>
                  </>
                )}
                <div className="md:col-span-2">
                  <Text variant="xs" color="tertiary">
                    The token is fetched inside the sandbox, cached until it expires, and refreshed on a 401. Secret values are set by an admin
                    under Settings, Secrets, and are never shown here or sent to the browser.
                  </Text>
                </div>
              </div>
            )}
            {tab === 'headers' && (
              <KeyValues
                rows={draft.headers}
                canEdit={canEdit}
                withSecret
                onChange={(rows) => set({ headers: rows as Endpoint['headers'] })}
              />
            )}
            {tab === 'params' && (
              <KeyValues
                rows={draft.params.map((p) => ({ ...p, secret: false }))}
                canEdit={canEdit}
                onChange={(rows) => set({ params: rows.map(({ name, value }) => ({ name, value })) })}
              />
            )}
            {tab === 'body' && (
              <Field label="JSON body" hint="{{input}} is the latest user message. {{history_json}} is the whole conversation as a JSON array, for multi-turn assistants. {{assistant}}, {{user_email}}, environment variables, and any dataset field are filled in the same way.">
                <Textarea rows={10} value={draft.body} onChange={(v) => set({ body: v })} disabled={!canEdit} inputClassName="font-mono text-xs" />
              </Field>
            )}
            {tab === 'scripts' && <Scripts ep={draft} set={set} canEdit={canEdit} />}
            {tab === 'settings' && (
              <div className="grid gap-space-3 md:grid-cols-2">
                <Field label="Folder">
                  <Input value={draft.folder} onChange={(v) => set({ folder: v })} disabled={!canEdit} />
                </Field>
                <Field label="Timeout (seconds)">
                  <Input type="number" value={String(draft.timeoutSeconds)} onChange={(v) => set({ timeoutSeconds: Number(v) || 120 })} disabled={!canEdit} />
                </Field>
                <Field label="Output field" hint="Path in the response, for example history.-1.content (-1 is the last item).">
                  <Input value={draft.outputPath} onChange={(v) => set({ outputPath: v })} disabled={!canEdit} />
                </Field>
                <Field label="Context field (optional)" hint="Retrieved context to show next to the answer and pass to evaluators.">
                  <Input value={draft.contextPath} onChange={(v) => set({ contextPath: v })} disabled={!canEdit} />
                </Field>
              </div>
            )}
            {tab === 'variables' && <Variables ep={draft} />}
          </div>
          </>)}

          {draft.kind !== 'existing' && <TestChat ep={draft} environments={environments} />}
        </section>
      ) : (
        <section className="flex flex-1 items-center justify-center">
          <Text color="tertiary">Create an endpoint to start.</Text>
        </section>
      )}
    </div>
  );
}

function Scripts({ ep, set, canEdit }: { ep: Endpoint; set: (p: Partial<Endpoint>) => void; canEdit: boolean }) {
  const extra = ep.extraSecrets ?? [];
  const upd = (i: number, patch: Partial<(typeof extra)[number]>) => set({ extraSecrets: extra.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <div className="flex flex-col gap-space-3">
      <Field
        label="Pre-request script (JavaScript)"
        hint="Runs in the sandbox before every request. Paste the current tool's script as it is: async function prescript(request) can change request.url, request.headers, and request.data, axios and fetch work, and preSimulation() and postSimulation() run around a simulated session. getVaultVariable(name) returns a placeholder; add the real secret below for the host and path it is sent to. Plain code that sets vars and headers also works."
      >
        <Textarea
          rows={10}
          value={ep.prescript ?? ''}
          onChange={(v) => set({ prescript: v })}
          disabled={!canEdit}
          inputClassName="font-mono text-xs"
          placeholder={"async function prescript(request) {\n  const res = await axios({ method: 'POST', url: 'https://api.example.com/security/v2/oauth/token', data: 'grant_type=client_credentials' });\n  request.headers['Authorization'] = 'Bearer ' + res.data.access_token;\n  return request;\n}"}
        />
      </Field>
      <Block title="Secrets for other hosts">
        <Text variant="xs" color="tertiary">
          The sandbox adds this header from a workspace secret on requests to that host (and path, if set), replacing what the script sends. This is
          how a getVaultVariable value reaches the service: for example host api.example.com, path /token-service/v1/get_token, header Authorization,
          value Basic {'{TOKEN_CLIENT_BASIC}'}.
        </Text>
        {extra.map((x, i) => (
          <div key={i} className="flex items-center gap-space-2">
            <Input size="sm" placeholder="Host" value={x.host} onChange={(v) => upd(i, { host: v })} disabled={!canEdit} />
            <Input size="sm" placeholder="Path (optional)" value={x.path ?? ''} onChange={(v) => upd(i, { path: v })} disabled={!canEdit} />
            <Input size="sm" placeholder="Header" value={x.header} onChange={(v) => upd(i, { header: v })} disabled={!canEdit} />
            <Input size="sm" placeholder="Secret name" value={x.value} onChange={(v) => upd(i, { value: v })} disabled={!canEdit} />
            {canEdit && (
              <Button size="sm" variant="plain" color="secondary" leftDecorator={TrashIcon} onClick={() => set({ extraSecrets: extra.filter((_, j) => j !== i) })}>
                Remove
              </Button>
            )}
          </div>
        ))}
        {canEdit && (
          <div>
            <Button size="sm" variant="outlined" color="secondary" leftDecorator={PlusIcon} onClick={() => set({ extraSecrets: [...extra, { host: '', header: 'Authorization', value: '' }] })}>
              Add
            </Button>
          </div>
        )}
      </Block>
    </div>
  );
}

function Variables({ ep }: { ep: Endpoint }) {
  const names = [...new Set([...`${ep.url} ${ep.body} ${ep.params.map((p) => p.value).join(' ')} ${ep.headers.map((h) => h.value).join(' ')}`.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim()))];
  return (
    <div className="flex flex-col gap-space-2">
      <Text variant="sm">Variables this endpoint uses. Each one comes from the selected environment or the dataset column of the same name; {'{{input}}'} is the latest user message.</Text>
      <div className="flex flex-wrap gap-space-2">
        {names.map((n) => (
          <code key={n} className="rounded-sm bg-surface-level-2 px-space-2 py-space-1 font-mono text-xs">{`{{${n}}}`}</code>
        ))}
      </div>
    </div>
  );
}

export function KeyValues({
  rows,
  onChange,
  canEdit,
  withSecret,
}: {
  rows: { name: string; value: string; secret: boolean }[];
  onChange: (rows: { name: string; value: string; secret: boolean }[]) => void;
  canEdit: boolean;
  withSecret?: boolean;
}) {
  const upd = (i: number, patch: Partial<(typeof rows)[number]>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-space-2">
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-space-2">
          <Input size="sm" placeholder="Name" value={r.name} onChange={(v) => upd(i, { name: v })} disabled={!canEdit} />
          <Input
            size="sm"
            placeholder={r.secret ? 'Workspace secret name' : 'Value'}
            value={r.value}
            onChange={(v) => upd(i, { value: v })}
            disabled={!canEdit}
          />
          {withSecret && (
            <Checkbox label="Secret" checked={r.secret} disabled={!canEdit} onCheckedChange={(c) => upd(i, { secret: c === true })} />
          )}
          {canEdit && (
            <Button size="sm" variant="plain" color="secondary" leftDecorator={TrashIcon} onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</Button>
          )}
        </div>
      ))}
      {canEdit && (
        <div>
          <Button size="sm" variant="outlined" color="secondary" leftDecorator={PlusIcon} onClick={() => onChange([...rows, { name: '', value: '', secret: false }])}>
            Add
          </Button>
        </div>
      )}
    </div>
  );
}

/** Send a message to the endpoint and see the reply, before running a dataset. */
function TestChat({ ep, environments }: { ep: Endpoint; environments: Environment[] }) {
  const [envId, setEnvId] = useState<string | undefined>(environments[0]?.id);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [assistant, setAssistant] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const sbRef = useRef<{ sb: Sandbox; key: string } | null>(null);
  const [showRaw, setShowRaw] = useState<number | null>(null);

  // A new sandbox when the endpoint's auth changes; otherwise reuse it between messages.
  const key = JSON.stringify([ep.kind, ep.code, ep.url, ep.auth, ep.headers, ep.extraSecrets, Boolean(ep.prescript?.trim())]);
  useEffect(() => () => void deleteSandbox(sbRef.current?.sb ?? null), []);

  const send = async () => {
    const msg = text.trim();
    if (!msg) return;
    setText('');
    setError(null);
    const idx = turns.length;
    setTurns((t) => [...t, { text: msg, pending: true }]);
    try {
      if (!sbRef.current || sbRef.current.key !== key) {
        await deleteSandbox(sbRef.current?.sb ?? null);
        setStarting(true);
        sbRef.current = { sb: await startSandbox(ep), key };
        setStarting(false);
      }
      // Earlier turns go in {{history_json}}, so multi-turn assistants see the conversation.
      const history = turns.flatMap((t) => (t.result?.ok ? [{ role: 'user', content: t.text }, { role: 'assistant', content: t.result.output }] : []));
      history.push({ role: 'user', content: msg });
      const env = Object.fromEntries((environments.find((e) => e.id === envId)?.vars ?? []).filter((v) => v.name).map((v) => [v.name, v.value]));
      const result = await callEndpoint(sbRef.current.sb, ep, { ...env, input: msg, question: msg, assistant, user_email: email, history, history_json: history });
      setTurns((t) => t.map((x, i) => (i === idx ? { ...x, result, pending: false } : x)));
    } catch (err) {
      setStarting(false);
      setError(errText(err));
      setTurns((t) => t.map((x, i) => (i === idx ? { ...x, pending: false } : x)));
    }
  };

  return (
    <Block
      title="Messages"
      right={
        turns.length > 0 && (
          <Button size="sm" variant="plain" color="secondary" onClick={() => setTurns([])}>
            Clear
          </Button>
        )
      }
    >
      <div className="grid gap-space-2 md:grid-cols-3">
        <Select
          size="sm"
          placeholder="No environment"
          value={envId}
          onChange={(v) => setEnvId(v ?? undefined)}
          options={environments.map((e) => ({ value: e.id, label: e.name }))}
        />
        <Input size="sm" label="assistant" placeholder="Assistant name for {{assistant}}" value={assistant} onChange={setAssistant} />
        <Input size="sm" label="user_email" placeholder="For {{user_email}}" value={email} onChange={setEmail} />
      </div>
      <div className="flex max-h-[360px] flex-col gap-space-3 overflow-auto">
        {turns.map((t, i) => (
          <div key={i} className="flex flex-col gap-space-1">
            <Text variant="sm" weight="medium">{`You: ${t.text}`}</Text>
            {t.pending ? (
              <span className="flex items-center gap-space-2">
                <Spinner size="sm" />
                <Text variant="xs" color="tertiary">
                  {starting ? 'Starting sandbox' : 'Getting response'}
                </Text>
              </span>
            ) : t.result ? (
              <div className="flex flex-col gap-space-1">
                {t.result.ok ? <Text variant="sm">{t.result.output || '(empty output field)'}</Text> : <Text variant="sm" color="error">{t.result.error}</Text>}
                <div className="flex items-center gap-space-2">
                  <Text variant="xs" color="tertiary">{`HTTP ${t.result.status ?? '-'} · ${t.result.latency_ms} ms`}</Text>
                  <Button size="sm" variant="plain" color="secondary" onClick={() => setShowRaw(showRaw === i ? null : i)}>
                    {showRaw === i ? 'Hide logs' : 'View logs'}
                  </Button>
                </div>
                {showRaw === i && <Mono clamp text={`Request\n${pretty(t.result.request)}\n\nResponse\n${pretty(t.result.raw)}`} />}
              </div>
            ) : null}
          </div>
        ))}
      </div>
      {error && (
        <Banner intent="error" title="The message failed">
          {error}
        </Banner>
      )}
      <div className="flex gap-space-2">
        <Input className="flex-1" placeholder="Enter message here" value={text} onChange={setText} onKeyDown={(e) => e.key === 'Enter' && send()} />
        <Button leftDecorator={PaperPlaneRightIcon} onClick={send} disabled={!text.trim()}>
          Send message
        </Button>
      </div>
    </Block>
  );
}

/** Repo, setup, environment, gateway secret and target(inputs) for agent code run in the sandbox. */
function CodeTargetEditor({
  code,
  set,
  timeout,
  setTimeoutSeconds,
  canEdit,
}: {
  code: CodeTarget;
  set: (patch: Partial<CodeTarget>) => void;
  timeout: number;
  setTimeoutSeconds: (n: number) => void;
  canEdit: boolean;
}) {
  return (
    <div className="flex flex-col gap-space-3">
      <div className="grid gap-space-3 md:grid-cols-[1fr_180px]">
        <Field label="Git repo (https)" hint="A repo the sandbox can clone. Private repos are not supported yet.">
          <Input value={code.repo} onChange={(v) => set({ repo: v })} disabled={!canEdit} />
        </Field>
        <Field label="Branch">
          <Input value={code.branch} onChange={(v) => set({ branch: v })} disabled={!canEdit} />
        </Field>
      </div>
      <Field label="Setup command" hint="Runs once per test run in the repo folder, for example installing dependencies and building data. Its output goes to the run log.">
        <Input value={code.setup} onChange={(v) => set({ setup: v })} disabled={!canEdit} />
      </Field>
      <Field
        label="target(inputs) in Python"
        hint="Runs from the repo root for every dataset row, like a notebook target function. inputs holds the row's columns plus input (the question). Return the answer as text."
      >
        <Textarea rows={12} value={code.code} onChange={(v) => set({ code: v })} disabled={!canEdit} className="font-mono" />
      </Field>
      <Block title="Models and environment">
        <div className="grid gap-space-3 md:grid-cols-2">
          <Field label="LLM Gateway key (workspace secret)" hint="The sandbox proxy adds this key to calls to the gateway host, so no key is typed or stored in the sandbox.">
            <Input value={code.gatewaySecret} onChange={(v) => set({ gatewaySecret: v })} disabled={!canEdit} />
          </Field>
          <Field label="Gateway host">
            <Input value={code.gatewayHost} onChange={(v) => set({ gatewayHost: v })} disabled={!canEdit} />
          </Field>
        </div>
        <Field label="Environment variables" hint="Plain settings such as model names. Never put secrets here: they are saved with the app.">
          <KeyValues
            rows={code.env.map((e) => ({ ...e, secret: false }))}
            onChange={(rows) => set({ env: rows.map(({ name, value }) => ({ name, value })) })}
            canEdit={canEdit}
          />
        </Field>
        <Field label="Timeout per row (seconds)">
          <Input type="number" value={String(timeout)} onChange={(v) => setTimeoutSeconds(Math.max(30, Math.min(900, Number(v) || 240)))} disabled={!canEdit} className="max-w-[160px]" />
        </Field>
      </Block>
    </div>
  );
}
