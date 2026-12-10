// Calls the team's assistant API the way their current tool does: from a
// LangSmith sandbox, not from anyone's laptop. The app itself has no network,
// so it starts a short-lived sandbox and runs a small Python script there.
//
// Credentials: the sandbox's auth proxy adds headers from LangSmith workspace
// secrets on requests to the matching host. The script never sees a secret,
// and neither does the browser. For OAuth, the proxy adds
// "Authorization: Basic {SECRET}" on the token host; the script then uses the
// returned access token for the API call.
import { call, sleep } from './ls';
import { getCredential, needsUserCredential } from './credentials';
import type { Endpoint, LlmConfig } from './types';

export interface CallResult {
  ok: boolean;
  status: number | null;
  latency_ms: number;
  output: string;
  context: string;
  raw: unknown;
  request: { url: string; body: unknown };
  error: string | null;
  /** The conversation: one user and one assistant message, or a whole simulated session. */
  messages?: { role: string; content: string }[];
  turns?: number;
}

export interface SimOptions {
  scenario: string;
  persona: string;
  firstMessage: string;
  maxTurns: number;
}

export interface Sandbox {
  id: string;
  name: string;
}

const hostOf = (url: string) => {
  try {
    return new URL(url.replace(/\{\{[^}]+\}\}/g, 'x')).host;
  } catch {
    return '';
  }
};

/** Proxy rules that put the endpoint's secrets on its outgoing requests. */
function proxyRules(ep: Endpoint | null, llm: LlmConfig | null) {
  const rules: unknown[] = [];
  // Agent code run in the sandbox calls models through the LLM Gateway. The proxy adds the
  // gateway key from a workspace secret, in both header forms clients use.
  const gw = ep?.kind === 'code' && ep.code?.gatewaySecret && ep.code.gatewayHost ? ep.code : null;
  if (gw) {
    rules.push({
      name: 'gateway',
      match_hosts: [gw.gatewayHost],
      headers: [
        { name: 'Authorization', type: 'workspace_secret', value: `Bearer {${gw.gatewaySecret}}` },
        { name: 'X-Api-Key', type: 'workspace_secret', value: `{${gw.gatewaySecret}}` },
      ],
    });
  }
  if (llm?.secretName && !(gw && hostOf(llm.url) === gw.gatewayHost && llm.secretName === gw.gatewaySecret)) {
    const h = hostOf(llm.url);
    if (h) rules.push({ name: 'llm', match_hosts: [h], headers: [{ name: llm.headerName, type: 'workspace_secret', value: `${llm.headerPrefix}{${llm.secretName}}` }] });
  }
  if (!ep || ep.kind === 'code' || ep.kind === 'existing') return rules;
  for (const [i, x] of (ep.extraSecrets ?? []).entries()) {
    if (x.host && x.header && x.value) rules.push({ name: `extra${i}`, match_hosts: [x.host], ...(x.path ? { match_paths: [x.path] } : {}), headers: [{ name: x.header, type: 'workspace_secret', value: x.value.includes('{') ? x.value : `{${x.value}}` }] });
  }
  const userCred = needsUserCredential(ep);
  const apiHost = hostOf(ep.url);
  const apiHeaders = ep.headers
    .filter((h) => h.secret && h.name && h.value)
    .map((h) => ({ name: h.name, type: 'workspace_secret', value: `{${h.value}}` }));
  if (!userCred && ep.auth.type === 'bearer' && ep.auth.secretName) {
    apiHeaders.push(
      ep.auth.header
        ? { name: ep.auth.header, type: 'workspace_secret', value: `{${ep.auth.secretName}}` }
        : { name: 'Authorization', type: 'workspace_secret', value: `Bearer {${ep.auth.secretName}}` }
    );
  }
  if (apiHost && apiHeaders.length) rules.push({ name: 'api', match_hosts: [apiHost], headers: apiHeaders });
  if (!userCred && ep.auth.type === 'oauth' && ep.auth.secretName) {
    const tokenHost = hostOf(ep.auth.tokenUrl);
    // The proxy replaces a header the script sets, and the token and the API
    // often share a host behind an API gateway, so Basic auth goes on the token path only.
    if (tokenHost) {
      let tokenPath = '';
      try {
        tokenPath = new URL(ep.auth.tokenUrl).pathname;
      } catch {
        // leave unset
      }
      rules.push({
        name: 'token',
        match_hosts: [tokenHost],
        ...(tokenPath && tokenPath !== '/' ? { match_paths: [tokenPath] } : {}),
        headers: [{ name: 'Authorization', type: 'workspace_secret', value: `Basic {${ep.auth.secretName}}` }],
      });
    }
  }
  return rules;
}

export type OnLog = (msg: string, level?: 'info' | 'error') => void;

const shellQuote = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;

/** Environment for agent code: the endpoint's variables, placeholder provider keys (the proxy
 *  swaps in the real gateway key), and no tracing from inside the sandbox. */
function codeEnv(ep: Endpoint) {
  const vars: [string, string][] = [
    ['OPENAI_API_KEY', 'set-by-proxy'],
    ['ANTHROPIC_API_KEY', 'set-by-proxy'],
    ['LANGSMITH_TRACING', 'false'],
    ['LANGCHAIN_DISABLE_GATEWAY', '1'],
    ['TOKENIZERS_PARALLELISM', 'false'],
    ...(ep.code?.env ?? []).filter((v) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)).map((v) => [v.name, v.value] as [string, string]),
  ];
  return vars.map(([k, v]) => `export ${k}=${shellQuote(v)}`).join('\n') + '\n';
}

/** Clones the repo and runs its setup once, in the background so no single API call
 *  outlasts the host's timeout. Streams the setup log's new lines to onLog. */
async function setupCode(sb: Sandbox, ep: Endpoint, onLog: OnLog) {
  const c = ep.code!;
  if (!/^https:\/\/[^\s'"]+$/.test(c.repo)) throw new Error('The repo must be an https git URL.');
  const script = [
    '. /tmp/env.sh',
    'rm -rf /tmp/repo',
    `(git clone -q --depth 1 -b ${shellQuote(c.branch || 'main')} ${shellQuote(c.repo)} /tmp/repo && cd /tmp/repo && echo "cloned $(git rev-parse --short HEAD)" && sh -c ${shellQuote(c.setup || 'true')}) > /tmp/setup.log 2>&1`,
    'echo $? > /tmp/setup.done',
  ].join('\n');
  const put = await exec(sb, `printf '%s' "$ENVSH" > /tmp/env.sh && printf '%s' "$TARGET" > /tmp/target.py && printf '%s' "$CODECALL" > /tmp/code_call.py && printf '%s' "$SETUP" > /tmp/setup.sh && rm -f /tmp/setup.done && (nohup sh /tmp/setup.sh > /dev/null 2>&1 &) && echo started`, { ENVSH: codeEnv(ep), TARGET: c.code, CODECALL: CODE_CALL, SETUP: script }, 60);
  if (put.exit_code !== 0) throw new Error(`Could not start setup: ${(put.stderr || put.stdout).slice(0, 300)}`);
  onLog(`Setup started: clone ${c.repo} (${c.branch || 'main'}), then: ${c.setup}`);
  let seen = 0;
  for (let i = 0; i < 180; i++) {
    await sleep(5000);
    const st = await exec(sb, 'cat /tmp/setup.done 2>/dev/null; echo "---"; cat /tmp/setup.log 2>/dev/null | tail -n 400', {}, 30);
    const [done, log = ''] = st.stdout.split('---\n');
    const lines = log.split('\n').filter((l) => l.trim());
    if (lines.length < seen) seen = 0;
    for (const l of lines.slice(seen)) onLog(`setup: ${l.slice(0, 300)}`);
    seen = lines.length;
    if (done.trim()) {
      if (done.trim() !== '0') throw new Error(`Setup failed (exit ${done.trim()}). See the run log.`);
      onLog('Setup finished.');
      return;
    }
  }
  throw new Error('Setup took longer than 15 minutes.');
}

export async function startSandbox(
  ep: Endpoint | null,
  llm: LlmConfig | null = null,
  apiSecrets: { url: string; header: string; secretName: string }[] = [],
  onLog: OnLog = () => {}
): Promise<Sandbox> {
  const name = `test-run-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const box = await call<{ id: string; status: string }>('POST /api/v2/sandboxes/boxes', {
    body: {
      name,
      persistent: false,
      idle_ttl_seconds: 900,
      labels: { purpose: 'offline-evals-app' },
      proxy_config: {
        rules: [
          ...proxyRules(ep, llm),
          ...apiSecrets
            .filter((a) => a.secretName && hostOf(a.url))
            .map((a, i) => ({ name: `evalapi${i}`, match_hosts: [hostOf(a.url)], headers: [{ name: a.header || 'Authorization', type: 'workspace_secret', value: a.secretName.includes('{') ? a.secretName : `{${a.secretName}}` }] })),
        ],
      },
    },
  });
  for (let i = 0; i < 40 && box.status !== 'ready'; i++) {
    await sleep(1000);
    box.status = (await call<{ status: string }>(`GET /api/v2/sandboxes/boxes/${name}/status`)).status;
  }
  if (box.status !== 'ready') throw new Error(`The sandbox did not start (status: ${box.status}).`);
  const sb = { id: box.id, name };
  // Write the script once; each call then just runs it. The first command on a
  // fresh sandbox can outlast the host's API timeout while it warms up, and this
  // command is safe to repeat, so retry it.
  const putCmd = `printf '%s' "$SCRIPT" > /tmp/call.py && printf '%s' "$PRE" > /tmp/pre.js && printf '%s' "$EVALJS" > /tmp/eval.js && python3 -c 'import sys; print(sys.version_info[0])'`;
  let put: ExecResult | null = null;
  for (let attempt = 0; !put; attempt++) {
    try {
      put = await exec(sb, putCmd, { SCRIPT, PRE: PRE_WRAPPER, EVALJS: EVAL_WRAPPER }, 60);
    } catch (err) {
      if (attempt >= 3 || !/timed out|timeout/i.test(String((err as Error)?.message ?? err))) throw err;
      await sleep(2000);
    }
  }
  if (put.exit_code !== 0 || !put.stdout.trim().startsWith('3')) {
    throw new Error(`The sandbox could not run Python: ${(put.stderr || put.stdout).slice(0, 300)}`);
  }
  if (ep?.kind === 'code' && ep.code) await setupCode(sb, ep, onLog);
  if (ep?.kind !== 'code' && ep?.prescript?.trim()) {
    const node = await exec(sb, 'node --version', {}, 30);
    if (node.exit_code !== 0) throw new Error('This endpoint has a prescript, but the sandbox has no Node.js to run it.');
  }
  return sb;
}

export async function deleteSandbox(sb: Sandbox | null) {
  if (!sb) return;
  try {
    await call(`DELETE /api/v2/sandboxes/boxes/${sb.name}`);
  } catch {
    // Non-persistent with an idle timeout, so it goes away regardless.
  }
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exit_code: number;
}

async function exec(sb: Sandbox, command: string, env: Record<string, string>, timeout: number) {
  return call<ExecResult>(`POST /api/v2/sandboxes/${sb.id}/execute`, {
    body: { command, timeout_seconds: timeout, run_config: { env_vars: env } },
  });
}

/** One request to the endpoint with one set of variables (an example's inputs, or a chat turn). */
export async function callEndpoint(
  sb: Sandbox,
  ep: Endpoint,
  vars: Record<string, unknown>,
  opts: { sim?: SimOptions; llm?: LlmConfig | null } = {}
): Promise<CallResult> {
  if (ep.kind === 'existing') {
    const field = ep.answerField || 'answer';
    const v = vars[field];
    const output = v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    return {
      ok: v != null && output !== '',
      status: null,
      latency_ms: 0,
      output,
      context: '',
      raw: null,
      request: { url: `dataset column: ${field}`, body: null },
      error: v == null || output === '' ? `This row has no "${field}" column to score.` : null,
      messages: [
        { role: 'user', content: String(vars.input ?? '') },
        { role: 'assistant', content: output },
      ],
    };
  }
  if (ep.kind === 'code') {
    const res = await exec(sb, 'cd /tmp/repo && . /tmp/env.sh && PY=/tmp/repo/.venv/bin/python && { [ -x "$PY" ] || PY=python3; } && "$PY" /tmp/code_call.py', { JOB: JSON.stringify({ vars }) }, ep.timeoutSeconds + 30);
    const line = res.stdout.trim().split('\n').pop() ?? '';
    try {
      return JSON.parse(line) as CallResult;
    } catch {
      return { ok: false, status: null, latency_ms: 0, output: '', context: '', raw: null, request: { url: 'target(inputs)', body: vars }, error: (res.stderr || res.stdout || 'No reply from the sandbox').slice(-1500) };
    }
  }
  const job = {
    mode: opts.sim ? 'sim' : 'single',
    sim: opts.sim ? { ...opts.sim, max_turns: opts.sim.maxTurns, first: opts.sim.firstMessage } : null,
    llm: opts.llm ? { url: opts.llm.url, model: opts.llm.model } : null,
    prescript: ep.prescript ?? '',
    method: ep.method,
    url: ep.url,
    headers: ep.headers.filter((h) => !h.secret && h.name).map((h) => [h.name, h.value]),
    params: ep.params.filter((p) => p.name).map((p) => [p.name, p.value]),
    body: ep.body,
    auth: ep.auth.type === 'oauth' ? { token_url: ep.auth.tokenUrl, token_params: ep.auth.tokenParams } : null,
    bearer: ep.auth.type === 'bearer',
    bearer_header: ep.auth.type === 'bearer' ? ep.auth.header ?? '' : '',
    output_path: ep.outputPath,
    context_path: ep.contextPath,
    timeout: ep.timeoutSeconds,
    vars,
  };
  const budget = opts.sim ? (ep.timeoutSeconds + 60) * Math.max(1, opts.sim.maxTurns) : ep.timeoutSeconds + 30;
  const env: Record<string, string> = { JOB: JSON.stringify(job) };
  if (needsUserCredential(ep)) {
    const cred = getCredential(ep.id);
    if (!cred) throw new Error(`Enter your team's credential for "${ep.name}" before running.`);
    env.CRED = cred;
  }
  const res = await exec(sb, 'python3 /tmp/call.py', env, budget);
  const line = res.stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(line) as CallResult;
  } catch {
    return {
      ok: false,
      status: null,
      latency_ms: 0,
      output: '',
      context: '',
      raw: null,
      request: { url: ep.url, body: null },
      error: (res.stderr || res.stdout || 'No reply from the sandbox').slice(0, 500),
    };
  }
}

/** One chat completion from the configured model, e.g. to try an evaluator prompt. */
export async function callLlm(sb: Sandbox, llm: LlmConfig, messages: { role: string; content: string }[]): Promise<string> {
  const job = { mode: 'llm', llm: { url: llm.url, model: llm.model }, messages };
  const res = await exec(sb, 'python3 /tmp/call.py', { JOB: JSON.stringify(job) }, 150);
  const line = res.stdout.trim().split('\n').pop() ?? '';
  let r: { ok?: boolean; output?: string; error?: string };
  try {
    r = JSON.parse(line);
  } catch {
    throw new Error((res.stderr || res.stdout || 'No reply from the sandbox').slice(0, 500));
  }
  if (!r.ok) throw new Error(r.error ?? 'The model call failed');
  return r.output ?? '';
}

/** Programmatic evaluator: runs validate() with Node in the sandbox. */
export async function runJsEvaluator(sb: Sandbox, code: string, args: Record<string, unknown>): Promise<unknown> {
  const res = await exec(sb, 'python3 /tmp/call.py', { JOB: JSON.stringify({ mode: 'js', code, args }) }, 90);
  const r = JSON.parse(res.stdout.trim().split('\n').pop() || '{}') as { ok?: boolean; result?: unknown; error?: string };
  if (!r.ok) throw new Error(r.error ?? (res.stderr || 'The evaluator did not return'));
  return r.result;
}

/** API-based evaluator: one HTTP call, score read from the response. */
export async function runApiEvaluator(sb: Sandbox, api: { method: string; url: string; body: string; scorePath: string; reasonPath: string }, args: Record<string, unknown>) {
  const job = { mode: 'api', api: { method: api.method, url: api.url, body: api.body, score_path: api.scorePath, reason_path: api.reasonPath }, args };
  const res = await exec(sb, 'python3 /tmp/call.py', { JOB: JSON.stringify(job) }, 150);
  const r = JSON.parse(res.stdout.trim().split('\n').pop() || '{}') as { ok?: boolean; result?: unknown; reason?: string; error?: string };
  if (!r.ok) throw new Error(r.error ?? (res.stderr || 'The evaluator API did not reply'));
  return { result: r.result, reason: r.reason ?? '' };
}

// Runs the endpoint's prescript with Node. Two styles work:
//  - scripts from the team's current eval tool: async function prescript(request) { ... } that
//    changes request.url, request.headers, or request.data (axios style), plus
//    optional preSimulation() and postSimulation(); getVaultVariable(name)
//    returns a placeholder, and the real secret is added by the sandbox proxy
//    (see "Secrets for other hosts");
//  - plain code that sets vars and headers.
/** Runs the endpoint's target(inputs) once, from the repo root, and prints a CallResult line. */
const CODE_CALL = String.raw`import importlib.util, json, os, sys, time, traceback
job = json.loads(os.environ["JOB"])
sys.path.insert(0, "/tmp/repo")
os.chdir("/tmp/repo")
v = job["vars"]
out = {"ok": False, "status": None, "latency_ms": 0, "output": "", "context": "", "raw": None,
       "request": {"url": "target(inputs)", "body": v}, "error": None}
t = time.time()
try:
    spec = importlib.util.spec_from_file_location("target", "/tmp/target.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    t = time.time()
    r = mod.target(v)
    if isinstance(r, dict):
        out["raw"] = r
        r = r.get("output", r.get("answer", json.dumps(r, default=str)))
    if isinstance(r, list):
        r = "".join(x.get("text", "") if isinstance(x, dict) else str(x) for x in r)
    out["output"] = "" if r is None else str(r)
    out["ok"] = True
    out["status"] = 200
except BaseException:
    out["error"] = traceback.format_exc()[-2000:]
out["latency_ms"] = int((time.time() - t) * 1000)
out["messages"] = [{"role": "user", "content": str(v.get("input", ""))}, {"role": "assistant", "content": out["output"]}]
print()
print(json.dumps(out, ensure_ascii=False, default=str))
`;

const PRE_WRAPPER = String.raw`
const vars = JSON.parse(process.env.VARS || '{}');
const request = JSON.parse(process.env.REQ || '{}');
request.headers = request.headers || {};
const headers = {};
const vault = (n) => 'vault:' + n;
globalThis.maxim = globalThis.bifrost = {
  getVaultVariable: vault, getVariable: (n) => vars[n], setVariable: (n, v) => { vars[n] = v; },
};
async function axios(cfg) {
  if (typeof cfg === 'string') cfg = { url: cfg };
  const h = Object.assign({}, cfg.headers || {});
  let body = cfg.data;
  if (body != null && typeof body !== 'string' && !(body instanceof URLSearchParams)) {
    body = /x-www-form-urlencoded/i.test(h['Content-Type'] || h['content-type'] || '') ? new URLSearchParams(body).toString() : JSON.stringify(body);
    if (!h['Content-Type'] && !h['content-type']) h['Content-Type'] = 'application/json';
  }
  if (cfg.auth) h['Authorization'] = 'Basic ' + Buffer.from(cfg.auth.username + ':' + cfg.auth.password).toString('base64');
  let url = cfg.url;
  if (cfg.params) url += (url.includes('?') ? '&' : '?') + new URLSearchParams(cfg.params).toString();
  const r = await fetch(url, { method: (cfg.method || 'GET').toUpperCase(), headers: h, body });
  const t = await r.text();
  let data = t; try { data = JSON.parse(t); } catch (e) {}
  if (r.status >= 400) { const err = new Error('Request failed with status code ' + r.status + ': ' + t.slice(0, 300)); err.response = { status: r.status, data }; throw err; }
  return { status: r.status, data, headers: Object.fromEntries(r.headers) };
}
axios.get = (url, cfg = {}) => axios({ ...cfg, url, method: 'GET' });
axios.post = (url, data, cfg = {}) => axios({ ...cfg, url, data, method: 'POST' });
axios.request = axios;
globalThis.axios = axios;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const hook = process.env.HOOK || '';
const tail = hook
  ? 'if (typeof ' + hook + ' === "function") await ' + hook + '();'
  : 'if (typeof prescript === "function") { const r = await prescript(request); if (r && typeof r === "object") Object.assign(request, r); }';
(async () => {
  await new AsyncFunction('vars', 'headers', 'env', 'request', 'require', (process.env.PRE_USER || '') + '\n;' + tail)(vars, headers, vars, request, require);
  Object.assign(request.headers, headers);
  console.log(JSON.stringify({ vars, request }));
})().catch((e) => console.log(JSON.stringify({ error: String(e && e.stack || e) })));
`;

// Programmatic evaluators: validate(output, expectedOutput, input, context, messages).
const EVAL_WRAPPER = String.raw`
const a = JSON.parse(process.env.ARGS || '{}');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
(async () => {
  const f = new AsyncFunction('args', (process.env.CODE || '') + '\n;return await validate(args.output, args.expectedOutput, args.input, args.context, args.messages, args);');
  const r = await f(a);
  console.log(JSON.stringify({ ok: true, result: r === undefined ? null : r }));
})().catch((e) => console.log(JSON.stringify({ ok: false, error: String(e && e.stack || e) })));
`;

// Runs inside the sandbox. Standard library only.
const SCRIPT = String.raw`
import json, os, re, subprocess, time, urllib.request, urllib.parse, urllib.error

job = json.loads(os.environ["JOB"])

def fill(text, v, as_json=False):
    def rep(m):
        name = m.group(1).strip()
        val = v.get(name, "")
        if as_json and name.endswith("_json"):
            return json.dumps(val, ensure_ascii=False)
        if not isinstance(val, str):
            val = json.dumps(val, ensure_ascii=False)
        return json.dumps(val, ensure_ascii=False)[1:-1] if as_json else val
    return re.sub(r"\{\{([^}]+)\}\}", rep, text)

def pick(obj, path):
    if not path:
        return None
    cur = obj
    for part in path.split("."):
        if isinstance(cur, list):
            try:
                cur = cur[int(part)]
            except (ValueError, IndexError):
                return None
        elif isinstance(cur, dict):
            cur = cur.get(part)
        else:
            return None
    return cur

def text(v):
    if v is None:
        return ""
    return v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)

def request(method, url, data=None, headers=None, timeout=60):
    h = {"User-Agent": "langsmith-test-runs/1.0"}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read().decode("utf-8", "replace")

def token():
    cache = "/tmp/token.json"
    try:
        t = json.load(open(cache))
        if t["exp"] > time.time() + 30:
            return t["access_token"]
    except Exception:
        pass
    form = {"grant_type": "client_credentials"}
    form.update(dict(urllib.parse.parse_qsl(job["auth"].get("token_params") or "")))
    # The sandbox proxy adds "Authorization: Basic <secret>" to this request,
    # unless the user typed their own credential for this run.
    th = {"Content-Type": "application/x-www-form-urlencoded"}
    if os.environ.get("CRED"):
        th["Authorization"] = "Basic " + os.environ["CRED"]
    _, body = request("POST", job["auth"]["token_url"], urllib.parse.urlencode(form).encode(), th)
    t = json.loads(body)
    json.dump({"access_token": t["access_token"], "exp": time.time() + int(t.get("expires_in", 300))}, open(cache, "w"))
    return t["access_token"]

def node(script, env_extra, timeout=90):
    env = dict(os.environ, **env_extra)
    p = subprocess.run(["node", script], env=env, capture_output=True, text=True, timeout=timeout)
    lines = p.stdout.strip().splitlines()
    return json.loads(lines[-1]) if lines else {"error": p.stderr[:400] or "no output"}

def prescript(v, req, hook=""):
    if not (job.get("prescript") or "").strip():
        return v, req
    r = node("/tmp/pre.js", {"PRE_USER": job["prescript"], "VARS": json.dumps(v), "REQ": json.dumps(req), "HOOK": hook})
    if r.get("error"):
        raise Exception(("%s failed: " % (hook or "Prescript")) + r["error"][:400])
    return r["vars"], r["request"]

def llm(messages):
    # The sandbox proxy adds the model key to this request.
    body = json.dumps({"model": job["llm"]["model"], "messages": messages, "temperature": 0.7}).encode()
    status, resp = request("POST", job["llm"]["url"], body, {"Content-Type": "application/json"}, 120)
    return json.loads(resp)["choices"][0]["message"]["content"]

def do_call(v):
    out = {"ok": False, "status": None, "latency_ms": 0, "output": "", "context": "", "raw": None,
           "request": {"url": "", "body": None}, "error": None}
    try:
        def build(v):
            url = fill(job["url"], v)
            if job["params"]:
                q = urllib.parse.urlencode([(k, fill(val, v)) for k, val in job["params"]])
                url += ("&" if "?" in url else "?") + q
            headers = {k: fill(val, v) for k, val in job["headers"]}
            body_text = fill(job["body"], v, as_json=True) if job["body"].strip() and job["method"] != "GET" else None
            try:
                data = json.loads(body_text) if body_text else None
            except ValueError:
                data = body_text
            return {"url": url, "method": job["method"], "headers": headers, "data": data}
        req0 = build(v)
        v2, req = prescript(v, json.loads(json.dumps(req0)))
        if v2 != v:
            rebuilt = build(v2)
            if req["url"] == req0["url"]:
                req["url"] = rebuilt["url"]
            if req.get("data") == req0["data"]:
                req["data"] = rebuilt["data"]
            for k, val in rebuilt["headers"].items():
                if req["headers"].get(k) == req0["headers"].get(k):
                    req["headers"][k] = val
        v = v2
        url, headers = req["url"], dict(req.get("headers") or {})
        data = req.get("data")
        body_text = None if data is None else (data if isinstance(data, str) else json.dumps(data, ensure_ascii=False))
        extra_headers = {k: val for k, val in headers.items() if k.lower() == "authorization"}
        out["request"] = {"url": url, "body": data}
        status, resp = None, ""
        for attempt in range(2):
            if job["auth"] and "Authorization" not in (extra_headers or {}):
                headers["Authorization"] = "Bearer " + token()
            elif job.get("bearer") and os.environ.get("CRED") and job.get("bearer_header"):
                headers[job["bearer_header"]] = os.environ["CRED"]
            elif job.get("bearer") and os.environ.get("CRED") and "Authorization" not in (extra_headers or {}):
                headers["Authorization"] = "Bearer " + os.environ["CRED"]
            start = time.time()
            try:
                status, resp = request(job["method"], url, body_text.encode() if body_text else None, headers, job["timeout"])
            except urllib.error.HTTPError as e:
                status, resp = e.code, e.read().decode("utf-8", "replace")
            out["latency_ms"] = int((time.time() - start) * 1000)
            if status == 401 and job["auth"] and attempt == 0:
                try:
                    os.remove("/tmp/token.json")
                except OSError:
                    pass
                continue
            break
        out["status"] = status
        try:
            raw = json.loads(resp)
        except ValueError:
            raw = resp
        out["raw"] = raw
        if 200 <= status < 300:
            out["ok"] = True
            out["output"] = text(pick(raw, job["output_path"])) if job["output_path"] else text(raw)
            out["context"] = text(pick(raw, job["context_path"]))
        else:
            out["error"] = "HTTP %s: %s" % (status, text(raw)[:400])
    except Exception as e:
        out["error"] = "%s: %s" % (type(e).__name__, e)
    return out

SIM_SYSTEM = """You are role-playing a user talking to an assistant, to test it.
Scenario: %s
Persona: %s
Write only your next message to the assistant, in the same language as the scenario.
When your goal is met, or the conversation cannot go further, reply with exactly END."""

def turn_vars(base, msgs):
    v = dict(base)
    v["input"] = msgs[-1]["content"]
    v["question"] = msgs[-1]["content"]
    v["history"] = msgs
    v["history_json"] = msgs
    return v

mode = job.get("mode", "single")
if mode == "llm":
    try:
        print(json.dumps({"ok": True, "output": llm(job["messages"])}, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"ok": False, "error": "%s: %s" % (type(e).__name__, e)}))
elif mode == "js":
    r = node("/tmp/eval.js", {"CODE": job["code"], "ARGS": json.dumps(job["args"])}, 60)
    print(json.dumps(r, ensure_ascii=False))
elif mode == "api":
    try:
        a = job["api"]
        body = fill(a.get("body") or "", job["args"], as_json=True) if a.get("method", "POST") != "GET" else None
        status, resp = request(a.get("method", "POST"), fill(a["url"], job["args"]), body.encode() if body else None, {"Content-Type": "application/json"}, 120)
        raw = json.loads(resp)
        print(json.dumps({"ok": True, "result": pick(raw, a.get("score_path") or "score"), "reason": text(pick(raw, a.get("reason_path") or "")), "raw": raw}, ensure_ascii=False))
    except urllib.error.HTTPError as e:
        print(json.dumps({"ok": False, "error": "HTTP %s: %s" % (e.code, e.read().decode("utf-8", "replace")[:300])}))
    except Exception as e:
        print(json.dumps({"ok": False, "error": "%s: %s" % (type(e).__name__, e)}))
elif mode == "sim":
    sim = job["sim"]
    msgs, total, last = [], 0, None
    try:
        prescript(dict(job["vars"]), {}, "preSimulation")
        for turn in range(int(sim["max_turns"])):
            if turn == 0 and (sim.get("first") or "").strip():
                user = sim["first"]
            else:
                convo = [{"role": "assistant" if m["role"] == "user" else "user", "content": m["content"]} for m in msgs]
                if not convo:
                    convo = [{"role": "user", "content": "Start the conversation."}]
                user = llm([{"role": "system", "content": SIM_SYSTEM % (sim["scenario"], sim.get("persona") or "a typical employee")}] + convo).strip()
                if user.upper().startswith("END") or (user.split() or [""])[-1].strip(" .!").upper() == "END":
                    break
            msgs.append({"role": "user", "content": user})
            last = do_call(turn_vars(job["vars"], msgs))
            total += last["latency_ms"]
            if not last["ok"]:
                break
            msgs.append({"role": "assistant", "content": last["output"]})
    except Exception as e:
        last = last or {"ok": False, "status": None, "output": "", "context": "", "raw": None, "request": {"url": "", "body": None}}
        last["ok"] = False
        last["error"] = "Simulator: %s: %s" % (type(e).__name__, e)
    try:
        prescript(dict(job["vars"]), {}, "postSimulation")
    except Exception:
        pass
    out = last or {"ok": False, "status": None, "output": "", "context": "", "raw": None,
                   "request": {"url": "", "body": None}, "error": "The simulator ended before the first message."}
    out["latency_ms"] = total
    out["messages"] = msgs
    out["turns"] = len([m for m in msgs if m["role"] == "user"])
    print(json.dumps(out, ensure_ascii=False))
else:
    v = dict(job["vars"])
    first = {"role": "user", "content": text(v.get("input", ""))}
    v.setdefault("history", [first])
    v.setdefault("history_json", [first])
    out = do_call(v)
    out["messages"] = [first] + ([{"role": "assistant", "content": out["output"]}] if out["ok"] else [])
    out["turns"] = 1
    print(json.dumps(out, ensure_ascii=False))
`;
