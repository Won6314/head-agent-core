// Shared by the Antigravity drivers: the isolated environment (agy-home.mjs), a raw ACP client, process
// trees, the presence/report files and a fresh-process evaluation (agy-eval.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const paths = (root) => ({
  home: path.join(root, 'home'),
  plugin: path.join(root, 'home/.gemini/config/plugins/head-context'),
  proj: path.join(root, 'proj'),
  out: path.join(root, 'out'),
});
export const AGY = process.env.HEAD_CONTEXT_BIN_AGY || execFileSync('sh', ['-c', 'command -v agy'], { encoding: 'utf8' }).trim();
export function isoEnv(root) {
  const env = { ...process.env, HOME: paths(root).home };
  for (const k of Object.keys(env))
    if (/^(AGENT_TASK_|XDG_RUNTIME_DIR|XDG_DATA_DIRS|HEAD_CONTEXT_|CLAUDE|ANTHROPIC|CODEX_|ANTIGRAVITY_|PLUGIN_DATA)/.test(k)) delete env[k];
  return env;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const readJSON = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
export const presence = (root, id) => readJSON(`${paths(root).proj}/.head/state/presence/antigravity-${id}.json`);
export const report = (root, id) => readJSON(`${paths(root).proj}/.head/state/report/antigravity-${id}.json`);
export const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
// pid, ppid and the first words of the command line (an endpoint flag shortened; no environment).
export function procs() {
  return execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], args: m[3].replace(/--cloud_code_endpoint=\S+/, '--cloud_code_endpoint=…').slice(0, 140) }));
}
export function tree(root) {
  const all = procs(),
    res = [];
  const walk = (p, d) => {
    for (const c of all.filter((x) => x.ppid === p)) {
      res.push(`${'  '.repeat(d)}${c.pid} ${c.args}`);
      walk(c.pid, d + 1);
    }
  };
  const self = all.find((x) => x.pid === root);
  if (self) res.push(`${self.pid} ${self.args}`);
  walk(root, 1);
  return res;
}
export const argvOf = (pid) => {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).slice(0, 3).join(' ');
  } catch {
    return null;
  }
};
export function recorder(file) {
  return (x) => {
    fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), ...x }) + '\n');
    console.log(JSON.stringify(x).slice(0, 600));
  };
}
const here = path.dirname(fileURLToPath(import.meta.url));
export const evalNow = (root, label, ...ids) =>
  JSON.parse(
    execFileSync(process.execPath, [path.join(here, 'agy-eval.mjs'), root, label, ...ids], {
      env: isoEnv(root),
      encoding: 'utf8',
    }),
  );
// While a turn runs: how often each (report.active.ownerPid, presence.pid) pair was seen, every 250 ms.
export function watch(root, id) {
  const seen = new Map();
  let on = true;
  const done = (async () => {
    while (on) {
      const k = `owner=${report(root, id)?.active?.ownerPid ?? '-'} presence=${presence(root, id)?.pid ?? '-'}`;
      seen.set(k, (seen.get(k) || 0) + 1);
      await sleep(250);
    }
  })();
  return async () => {
    on = false;
    await done;
    return [...seen];
  };
}
export function startAcp(root, { pps, log }) {
  const args = ['acp', '--dangerously-skip-permissions', ...(pps ? ['--process-per-session'] : [])];
  const proc = spawn(AGY, args, { cwd: paths(root).proj, env: isoEnv(root), stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map(),
    text = new Map();
  let seq = 0,
    buf = '';
  const cut = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'string' && x.length > 300 ? x.slice(0, 300) + `…[${x.length}]` : x)));
  const w = (dir, msg) => fs.appendFileSync(log, JSON.stringify({ t: new Date().toISOString(), dir, msg: cut(msg) }) + '\n');
  const send = (m) => {
    w('out', m);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  };
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      w('in', m);
      if (m.id != null && !m.method) {
        const x = waiting.get(m.id);
        if (x) {
          waiting.delete(m.id);
          m.error ? x.reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : x.resolve(m.result);
        }
        continue;
      }
      const u = m.params?.update;
      if (m.method === 'session/update' && u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text')
        text.set(m.params.sessionId, (text.get(m.params.sessionId) || '') + u.content.text);
      if (m.id != null && m.method === 'session/request_permission') {
        const o = (m.params.options || []).find((o) => o.kind === 'allow_once' || o.kind === 'allow_always');
        send({ id: m.id, result: { outcome: { outcome: 'selected', optionId: o?.optionId } } });
      }
    }
  });
  proc.stderr.on('data', (d) => fs.appendFileSync(log + '.stderr', d));
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      send({ id, method, params });
    });
  const timed = async (method, params) => {
    const a = Date.now();
    try {
      const r = await rpc(method, params);
      return { ok: true, ms: Date.now() - a, r };
    } catch (e) {
      return { ok: false, ms: Date.now() - a, code: e.code, error: e.message };
    }
  };
  const init = () =>
    rpc('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'hc-e2e', version: '1' },
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
  const open = async () => {
    const id = (await rpc('session/new', { cwd: paths(root).proj, mcpServers: [] })).sessionId;
    await timed('session/set_config_option', { sessionId: id, configId: 'thought_level', value: 'low' });
    return id;
  };
  const resume = async (id) => {
    const r = await timed('session/resume', { sessionId: id, cwd: paths(root).proj, mcpServers: [] });
    await timed('session/set_config_option', { sessionId: id, configId: 'thought_level', value: 'low' });
    return r;
  };
  const prompt = async (id, words) => {
    const r = await timed('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: words }] });
    const answer = text.get(id) || '';
    text.delete(id);
    return { ok: r.ok, ms: r.ms, stop: r.r?.stopReason, error: r.error, code: r.code, answer: answer.slice(0, 200) };
  };
  return { proc, timed, init, open, resume, prompt, exited: new Promise((r) => proc.once('exit', (c, s) => r({ c, s }))) };
}
