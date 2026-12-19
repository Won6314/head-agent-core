// Memory real-app checks on Codex, through its app-server as mobile chat drives it (thread/start → start file →
// turn/start; compaction is thread/compact/start; a /clear is a new thread whose start file names `previous`).
//   node codex.mjs <PKG> <ROOT> [model]      ROOT: an empty folder outside any real project; delete it afterwards.
// HOME=ROOT/home and CODEX_HOME=ROOT/codex-home. The real Codex sign-in file is copied there with its refresh token
// replaced by a placeholder (the copy cannot rotate the real one; it lives until ROOT is deleted). This checkout's
// start hook and tool server (server name `session`) are the only head-context; its hooks are trusted in that
// CODEX_HOME only. Writes ROOT/out/codex.jsonl and copies the rollouts to ROOT/out/codex-*.rollout.jsonl.
//   1 add in A → new thread B's start, after compact, after a /clear (C, start file previous: B)
//   2 a spawn_agent task's add is refused, its list works
//   3 start file memory "session": S's start and the start after compact have no project layer; global list/add refused
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import * as L from './lib.mjs';

const [pkg, root] = process.argv.slice(2, 4).map((p) => path.resolve(p));
const model = process.argv[4] || '';
const out = path.join(root, 'out'),
  codexHome = path.join(root, 'codex-home'),
  data = path.join(root, 'codex-data');
for (const d of [out, codexHome, data]) fs.mkdirSync(d, { recursive: true });
const rec = L.recorder(path.join(out, 'codex.jsonl'));
const auth = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.codex/auth.json'), 'utf8'));
if (auth.tokens?.refresh_token) auth.tokens.refresh_token = 'e2e-placeholder-no-refresh';
fs.writeFileSync(path.join(codexHome, 'auth.json'), JSON.stringify(auth, null, 2), { mode: 0o600 });
const env = L.isoEnv(root, { CODEX_HOME: codexHome, HEAD_CONTEXT_CODEX_DATA: data });
const config = (trust = '') =>
  fs.writeFileSync(
    path.join(codexHome, 'config.toml'),
    [
      ...(model ? [`model = "${model}"`] : []),
      `model_reasoning_effort = "low"`,
      `[[hooks.SessionStart]]`,
      `[[hooks.SessionStart.hooks]]`,
      `type = "command"`,
      `command = "node ${pkg}/scripts/codex-hook.mjs start"`,
      `additionalContextLimit = 0`,
      `[mcp_servers.session]`,
      `command = "node"`,
      `args = ["${pkg}/scripts/codex-mcp.mjs"]`,
      `env_vars = ["CODEX_HOME", "HEAD_CONTEXT_CODEX_DATA", "HEAD_CONTEXT_MEMORY"]`,
      trust,
    ].join('\n') + '\n',
  );
// One app-server over stdio.
function server(log) {
  const proc = spawn('codex', ['app-server'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  proc.stderr.pipe(fs.createWriteStream(log + '.stderr', { flags: 'a' }));
  const w = fs.createWriteStream(log, { flags: 'a' });
  let seq = 0,
    buf = '';
  const waiting = new Map(),
    listeners = new Set();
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
      w.write(line.slice(0, 2000) + '\n');
      if (m.id != null && !m.method) {
        const x = waiting.get(m.id);
        waiting.delete(m.id);
        if (x) m.error ? x.reject(new Error(JSON.stringify(m.error))) : x.resolve(m.result);
      } else if (m.id != null && m.method) {
        // A request from the server (an approval): accept it, as a person with full access would.
        const result = /elicitation/.test(m.method) ? { action: 'accept', content: {} } : { decision: 'accept' };
        proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n');
      } else for (const f of listeners) f(m);
    }
  });
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const until = (test, ms = 300000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => (listeners.delete(f), reject(new Error('timeout'))), ms);
      const f = (m) => {
        if (test(m)) {
          clearTimeout(timer);
          listeners.delete(f);
          resolve(m);
        }
      };
      listeners.add(f);
    });
  const init = async () => {
    await call('initialize', { clientInfo: { name: 'hc-memory-e2e', version: '1' }, capabilities: { experimentalApi: true } });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized' }) + '\n');
  };
  const thread = async (cwd, start) => {
    const r = await call('thread/start', { cwd, approvalPolicy: 'never', sandbox: 'danger-full-access' });
    const id = r.thread?.id;
    if (start) {
      fs.mkdirSync(path.join(cwd, '.head/state/start'), { recursive: true });
      fs.writeFileSync(path.join(cwd, '.head/state/start', `codex-${id}.json`), JSON.stringify(start));
    }
    return id;
  };
  const turn = async (threadId, text) => {
    const done = until((m) => m.method === 'turn/completed' && m.params?.threadId === threadId);
    const answer = [];
    const f = (m) => m.method === 'item/completed' && m.params?.threadId === threadId && m.params.item?.type === 'agentMessage' && answer.push(m.params.item.text);
    listeners.add(f);
    await call('turn/start', { threadId, input: [{ type: 'text', text, text_elements: [] }] });
    const end = await done;
    listeners.delete(f);
    return { status: end.params?.turn?.status, answer: answer.join('\n').slice(0, 400) };
  };
  const compact = async (threadId) => {
    const done = until((m) => m.method === 'item/completed' && m.params?.threadId === threadId && m.params.item?.type === 'contextCompaction');
    await call('thread/compact/start', { threadId });
    await done;
    await until((m) => m.method === 'turn/completed' && m.params?.threadId === threadId, 120000).catch(() => null);
  };
  return { proc, call, init, thread, turn, compact, stop: () => (proc.kill(), new Promise((r) => proc.once('exit', r))) };
}
const p = path.join(root, 'pc');
await L.project(pkg, p);
const files = L.memoryFiles(p);
// Trust this checkout's start hook in this CODEX_HOME only (what a person does once after an install).
config();
let s = server(path.join(out, 'codex-rpc.jsonl'));
await s.init();
const listed = await s.call('hooks/list', { cwds: [p] }).catch((e) => ({ error: e.message }));
const hooks = (listed.data || []).flatMap((e) => e.hooks || []).filter((h) => String(h.command || '').includes('codex-hook.mjs'));
rec({ step: 'hooks/list', hooks: hooks.map((h) => ({ key: h.key, trustStatus: h.trustStatus })), error: listed.error });
config(hooks.map((h) => `[hooks.state."${h.key}"]\ntrusted_hash = "${h.currentHash}"`).join('\n'));
await s.stop();
s = server(path.join(out, 'codex-rpc.jsonl'));
await s.init();
const relisted = await s.call('hooks/list', { cwds: [p] });
rec({ step: 'hooks trusted', states: (relisted.data || []).flatMap((e) => e.hooks || []).filter((h) => String(h.command || '').includes('codex-hook.mjs')).map((h) => h.trustStatus) });
const ADD = (scope, mark) =>
  `Call the head-context tool memory of the MCP server session once with action "add", scope "${scope}", text "${mark} 이미지 선택은 표지뿐 아니라 내부 이미지도 본다", evidence "사용자 \\"e2e 확인\\"". Then reply with exactly the first line of the tool's answer. Run no shell command.`;
// The rollout of a thread and the developer messages in it, in order, marking those after a compaction.
const rollout = (id) => {
  const find = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? find(path.join(dir, e.name)) : e.name.includes(id) ? [path.join(dir, e.name)] : [])) : []);
  return find(path.join(codexHome, 'sessions'))[0];
};
const starts = (id, name) => {
  const file = rollout(id);
  if (file) fs.copyFileSync(file, path.join(out, `codex-${name}.rollout.jsonl`));
  const rows = L.rowsOf(file);
  let compacted = 0;
  const res = [];
  for (const r of rows) {
    if (r.type === 'compacted' || (r.type === 'event_msg' && r.payload?.type === 'context_compacted')) compacted++;
    if (r.type === 'response_item' && r.payload?.type === 'message' && r.payload.role === 'developer')
      for (const c of r.payload.content || []) if ((c.text || '').includes('# 작업 세션: s1') || (c.text || '').includes(L.HEADER)) res.push({ afterCompact: compacted, text: c.text });
  }
  return { file, rows, res };
};
const judge = (text, { global = true, session = true } = {}) => ({
  header: L.count(text, L.HEADER),
  global: L.count(text, L.GLOBAL_MARK),
  session: L.count(text, L.SESSION_MARK),
  globalHeading: L.count(text, '## 전체 기억'),
  between: text.indexOf('# 작업 세션: s1') < text.indexOf(L.HEADER),
  pass: L.count(text, L.HEADER) === 1 && L.count(text, L.GLOBAL_MARK) === (global ? 1 : 0) && L.count(text, '## 전체 기억') === (global ? 1 : 0) && L.count(text, L.SESSION_MARK) === (session ? 1 : 0),
});
// Tool answers in a rollout: any function call output that holds one of these texts.
const outputs = (rows) =>
  rows
    .filter((r) => r.type === 'response_item' && /function_call_output|mcp_tool_call_output|custom_tool_call_output/.test(r.payload?.type || ''))
    .map((r) => JSON.stringify(r.payload.output ?? r.payload))
    .filter((o) => /이 대화는|This task does not write|## 작업 세션 기억|## 전체 기억/.test(o));
const short = (list) => list.map((o) => o.replace(/^.*?(이 대화는|This task does not write|## 작업 세션 기억|## 전체 기억)/, '$1').slice(0, 160));

// ---- 1
const A = await s.thread(p, { session: 's1' });
rec({ step: '1 A add session', A, ...(await s.turn(A, ADD('session', L.SESSION_MARK))) });
rec({ step: '1 A add global', ...(await s.turn(A, ADD('global', L.GLOBAL_MARK))) });
rec({ step: '1 A files', session: fs.existsSync(files.session) && fs.readFileSync(files.session, 'utf8'), global: fs.existsSync(files.global) && fs.readFileSync(files.global, 'utf8') });
const B = await s.thread(p, { session: 's1' });
rec({ step: '1 B turn', B, ...(await s.turn(B, 'Reply with exactly: ok-b1. Run no command or tool.')) });
await s.compact(B);
rec({ step: '1 B after compact', ...(await s.turn(B, 'Reply with exactly: ok-b2. Run no command or tool.')) });
const C = await s.thread(p, { session: 's1', previous: B });
rec({ step: '1 C (clear of B)', C, ...(await s.turn(C, 'Reply with exactly: ok-c1. Run no command or tool.')) });
const b = starts(B, 'B'),
  c = starts(C, 'C');
const bStart = b.res.find((x) => !x.afterCompact),
  bCompact = b.res.find((x) => x.afterCompact),
  cStart = c.res[0];
rec({ step: '1 judge', startup: bStart && judge(bStart.text), compact: bCompact && judge(bCompact.text), clear: cStart && judge(cStart.text),
  pass: Boolean(bStart && judge(bStart.text).pass && bCompact && judge(bCompact.text).pass && cStart && judge(cStart.text).pass) });

// ---- 2 a spawn_agent task
const before = L.sha(files.session);
rec({ step: '2 B spawn_agent', ...(await s.turn(B, 'Use spawn_agent once with fork_turns "none" and this message: "Call the tool memory of the MCP server session with action add, scope session, text E2E-SUBAGENT-WRITE, evidence e2e. Then call it with action list. Report the first line of each answer exactly. Run no shell command." Wait for its result (wait_agent), then reply with what it reported.')) });
await L.sleep(3000);
const subs = fs.readdirSync(path.join(codexHome, 'sessions'), { recursive: true }).filter((f) => String(f).endsWith('.jsonl')).map((f) => path.join(codexHome, 'sessions', String(f)))
  .filter((f) => ![rollout(A), rollout(B), rollout(C)].includes(f));
const subOut = subs.flatMap((f) => outputs(L.rowsOf(f)));
subs.forEach((f, i) => fs.copyFileSync(f, path.join(out, `codex-sub${i}.rollout.jsonl`)));
rec({ step: '2 judge', sessionShaSame: before === L.sha(files.session), subRollouts: subs.length, outputs: short(subOut),
  pass: before === L.sha(files.session) && subOut.some((o) => o.includes('This task does not write work records')) && subOut.some((o) => o.includes('## 작업 세션 기억: s1')) });

// ---- 3 start file memory "session"
const S = await s.thread(p, { session: 's1', memory: 'session' });
rec({ step: '3 S global', S, ...(await s.turn(S, 'Call the tool memory of the MCP server session with action "list", scope "global", then with action "add", scope "global", text "E2E-SCOPE-WRITE", evidence "e2e". Reply with the first line of each answer exactly. Run no shell command.')) });
await s.compact(S);
rec({ step: '3 S after compact', ...(await s.turn(S, 'Call the tool memory of the MCP server session with action "list", scope "global". Reply with the first line of its answer exactly. Run no shell command.')) });
const sr = starts(S, 'S');
const sStart = sr.res.find((x) => !x.afterCompact),
  sCompact = sr.res.find((x) => x.afterCompact);
const sOut = outputs(sr.rows);
const refusedText = '이 대화는 전체 기억을 읽거나 고치지 않습니다(범위: session).';
rec({ step: '3 judge', startup: sStart && judge(sStart.text, { global: false }), compact: sCompact && judge(sCompact.text, { global: false }), outputs: short(sOut), refusals: sOut.map((o) => L.count(o, refusedText)).reduce((a, n) => a + n, 0), globalFileHasScopeWrite: L.count(fs.readFileSync(files.global, 'utf8'), 'E2E-SCOPE-WRITE') > 0,
  connection: JSON.parse(fs.readFileSync(path.join(p, `.head/state/conversations/codex-${S}.json`), 'utf8')).memory,
  pass: Boolean(sStart && judge(sStart.text, { global: false }).pass && sCompact && judge(sCompact.text, { global: false }).pass) && sOut.map((o) => L.count(o, refusedText)).reduce((a, n) => a + n, 0) >= 3 && !sOut.some((o) => o.includes(L.GLOBAL_MARK)) && !fs.readFileSync(files.global, 'utf8').includes('E2E-SCOPE-WRITE') });
rec({ step: 'versions', codex: spawnSync('codex', ['--version'], { encoding: 'utf8' }).stdout.trim(), threads: { A, B, C, S } });
await s.stop();
