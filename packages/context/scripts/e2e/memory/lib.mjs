// Shared by the memory real-app checks: the isolated homes, a temp project with work session s1, a
// long-lived stream-json Claude Code, and what a Claude transcript says the start hooks gave.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SESSION_MARK = 'E2E-SESSION-MARK-4417';
export const GLOBAL_MARK = 'E2E-GLOBAL-MARK-8821';
export const HEADER = '# 기억\n';
export const count = (s, w) => String(s).split(w).length - 1;
export const sha = (file) =>
  fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16) : null;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function recorder(file) {
  return (x) => {
    fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), ...x }) + '\n');
    console.log(JSON.stringify(x).slice(0, 400));
  };
}
// ROOT/home is HOME for every app run here: nothing is written under the real home. Claude signs in with
// the real access token given only in its environment (read when a run starts, never written to a file,
// no refresh token: it cannot rotate the real one).
export const homeOf = (root) => {
  const home = path.join(root, 'home');
  fs.mkdirSync(home, { recursive: true });
  return home;
};
const clean = (env) => {
  for (const k of Object.keys(env))
    if (/^(CLAUDE|ANTHROPIC|HEAD_CONTEXT_|CODEX_|ANTIGRAVITY_|PLUGIN_DATA|AGENT_TASK_|XDG_RUNTIME_DIR)/.test(k)) delete env[k];
  return env;
};
export function claudeEnv(root, extra = {}) {
  const token = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude/.credentials.json'), 'utf8')).claudeAiOauth
    .accessToken;
  return { ...clean({ ...process.env }), HOME: homeOf(root), CLAUDE_CODE_OAUTH_TOKEN: token, ...extra };
}
export const isoEnv = (root, extra = {}) => ({ ...clean({ ...process.env }), HOME: homeOf(root), ...extra });
// A project with no first-run question (unless firstRun) and work session s1.
export async function project(pkg, dir, { context = '# s1\n\n영구기억 진짜 앱 확인 작업 세션', firstRun = false } = {}) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, '.head'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.head/config.json'),
    JSON.stringify({
      timezone: 'Asia/Seoul',
      ...(firstRun ? {} : { first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
    }),
  );
  const { sessions } = await import(pathToFileURL(path.join(pkg, 'core/sessions.mjs')));
  const store = sessions(dir, { host: 'claude' });
  store.create({ name: 's1', context, conversation_id: 'e2e-seed' });
  return store;
}
export const memoryFiles = (dir) => ({
  global: path.join(dir, '.head/memory.md'),
  session: path.join(dir, '.head/sessions/s1/memory.md'),
});
const PLUGIN_OFF = JSON.stringify({ enabledPlugins: { 'head-context@head-agent-core': false } });
export const TOOLS = 'ToolSearch,Agent,Bash,mcp__plugin_head-context_session__memory,mcp__plugin_head-context_session__load';
// One long-lived stream-json Claude Code with this checkout as its only head-context.
export function claude(root, pkg, cwd, { id = crypto.randomUUID(), env = {}, model = 'haiku', log, tools = TOOLS } = {}) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--session-id', id,
    '--model', model, '--allowedTools', tools, '--plugin-dir', pkg, '--settings', PLUGIN_OFF];
  const child = spawn(path.join(os.homedir(), '.local/bin/claude'), args, { cwd, env: claudeEnv(root, env), stdio: ['pipe', 'pipe', 'pipe'] });
  const raw = fs.createWriteStream(log);
  child.stderr.pipe(fs.createWriteStream(log + '.stderr'));
  let buf = '',
    waiting = null,
    version = null;
  const ids = new Set([id]);
  child.stdout.on('data', (d) => {
    raw.write(d);
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const ev = JSON.parse(line);
        if (ev.session_id) ids.add(ev.session_id);
        if (ev.type === 'system' && ev.subtype === 'init') version = ev.claude_code_version;
        if (ev.type === 'result' && waiting) {
          const w = waiting;
          waiting = null;
          w(ev);
        }
      } catch {}
    }
  });
  const send = (text) => child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
  const turn = (text, ms = 300000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout: ${text.slice(0, 40)}`)), ms);
      waiting = (ev) => {
        clearTimeout(timer);
        resolve({ result: String(ev.result || '').slice(0, 600), is_error: ev.is_error });
      };
      send(text);
    });
  const close = () => new Promise((r) => (child.on('close', r), child.stdin.end()));
  return { id, ids, turn, send, close, version: () => version };
}
export function claudeRun(root, pkg, cwd, prompt, { env = {}, model = 'haiku', tools = TOOLS } = {}) {
  const r = spawnSync(path.join(os.homedir(), '.local/bin/claude'),
    ['-p', prompt, '--model', model, '--allowedTools', tools, '--plugin-dir', pkg, '--settings', PLUGIN_OFF, '--output-format', 'stream-json', '--verbose'],
    { cwd, env: claudeEnv(root, env), encoding: 'utf8', input: '', timeout: 300000 });
  return r.stdout;
}
export const transcriptDir = (root, cwd) =>
  path.join(homeOf(root), '.claude/projects', fs.realpathSync(cwd).replace(/[^A-Za-z0-9]/g, '-'));
export const rowsOf = (file) =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
// The starts in one Claude transcript, in order: for each, every SessionStart command's own output (hook_success)
// and what the model was given (hook_additional_context).
export function claudeStarts(rows) {
  const starts = [];
  let cur = null;
  const open = (why) => (cur = { why, outputs: [], given: [] }) && starts.push(cur);
  for (const r of rows) {
    if (r.type === 'system' && r.subtype === 'compact_boundary') open('compact');
    const a = r.type === 'attachment' ? r.attachment : null;
    if (!a || a.hookEvent !== 'SessionStart') continue;
    if (!cur) open('start');
    if (a.type === 'hook_success') {
      let text = '';
      try {
        text = a.stdout ? JSON.parse(a.stdout).hookSpecificOutput.additionalContext : '';
      } catch {
        text = a.stdout;
      }
      cur.outputs.push({ part: String(a.command || '').split(' ').slice(-1)[0], text, stderr: a.stderr, exit: a.exitCode });
    }
    if (a.type === 'hook_additional_context') cur.given.push(...(a.content || []));
  }
  return starts;
}
// One start judged for the memory block: where it came from, both marks and the header once, and none cut.
export function judgeStart(start, { global = true, session = true } = {}) {
  const given = start.given.join('\n\n');
  const memory = start.outputs.filter((o) => o.part === 'memory');
  const others = start.outputs.filter((o) => o.part !== 'memory');
  return {
    why: start.why,
    memoryOutputs: memory.map((o) => ({ chars: o.text.length, stderr: o.stderr, exit: o.exit })),
    header: count(given, HEADER),
    global: count(given, GLOBAL_MARK),
    session: count(given, SESSION_MARK),
    globalHeading: count(given, '## 전체 기억'),
    inOtherOutputs: others.some((o) => o.text.includes(HEADER) || o.text.includes(SESSION_MARK)),
    cut: start.given.some((c) => c.includes('Output too large')),
    pass:
      count(given, HEADER) === (global || session ? 1 : 0) &&
      count(given, GLOBAL_MARK) === (global ? 1 : 0) &&
      count(given, SESSION_MARK) === (session ? 1 : 0) &&
      !others.some((o) => o.text.includes(HEADER)) &&
      !start.given.some((c) => c.includes('Output too large')),
  };
}
// Every tool call to the memory tool and its answer in one transcript (Claude).
export function memoryCalls(rows) {
  const calls = new Map();
  for (const r of rows) {
    for (const c of r.type === 'assistant' ? r.message?.content || [] : [])
      if (c.type === 'tool_use' && /memory$/.test(c.name)) calls.set(c.id, { input: c.input, sidechain: Boolean(r.isSidechain) });
    for (const c of r.type === 'user' && Array.isArray(r.message?.content) ? r.message.content : [])
      if (c.type === 'tool_result' && calls.has(c.tool_use_id)) {
        const text = Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('\n') : String(c.content);
        Object.assign(calls.get(c.tool_use_id), { error: Boolean(c.is_error), answer: text.slice(0, 500) });
      }
  }
  return [...calls.values()];
}
