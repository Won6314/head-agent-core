// Check 5: in a project with no memory file, the start texts are the same as the version before the memory layer.
//   node same.mjs <BASE_PKG> <PKG> <ROOT> [model]      BASE_PKG: the earlier packages/context (e.g. git archive of it)
// Claude Code (real app, HOME=ROOT/home): the same project, restored from one snapshot at the same path, gets a
// start, /compact and /clear with each version; every SessionStart command's output is compared once IDs, dates and
// times are masked. The candidate's memory command gives nothing. Codex and Antigravity: their start hook scripts get
// the same inputs (startup, compact, a /clear by start file previous; Antigravity start, CHECKPOINT restore, /clear)
// with each version and the outputs are compared the same way (hook level, no app).
// Writes ROOT/out/same.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as L from './lib.mjs';

const [base, pkg, root] = process.argv.slice(2, 5).map((p) => path.resolve(p));
const model = process.argv[5] || 'haiku';
const out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });
const rec = L.recorder(path.join(out, 'same.jsonl'));
const mask = (t) =>
  String(t)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '<time>')
    .replace(/\d{4}-\d{2}-\d{2}/g, '<date>')
    .replace(/\b\d{2}-\d{2} \d{2}:\d{2}\b/g, '<mmdd hhmm>')
    .replace(/\b\d{2}:\d{2}(:\d{2})?\b/g, '<hh:mm>')
    .replace(/\b[0-9a-f]{5}\b/g, '<short>');
const snap = path.join(root, 'snapshot'),
  p = path.join(root, 'p5');
await L.project(pkg, snap);
const restore = () => (fs.rmSync(p, { recursive: true, force: true }), fs.cpSync(snap, p, { recursive: true }));

// ---- Claude (E2E_SAME_HOOKS_ONLY=1 runs the hook-level part only)
const runClaude = async (which) => {
  restore();
  const c = L.claude(root, which, p, { env: { HEAD_CONTEXT_SESSION: 's1', HEAD_CONTEXT_PERSON: '1' }, model, log: path.join(out, `same-${which === pkg ? 'new' : 'base'}.stream.jsonl`) });
  await c.turn('Reply with exactly: ok-1');
  await c.turn('/compact');
  await c.turn('Reply with exactly: ok-2');
  c.send('/clear');
  await L.sleep(8000);
  await c.turn('Reply with exactly: ok-3');
  await c.close();
  const dir = L.transcriptDir(root, p);
  const rows = [...c.ids].map((id) => L.rowsOf(path.join(dir, `${id}.jsonl`)));
  // Starts in order (start, compact, then the /clear conversation's start), each command's output.
  return rows.flatMap((r) => L.claudeStarts(r)).map((s) => Object.fromEntries(s.outputs.map((o) => [o.part, mask(o.text)])));
};
if (!process.env.E2E_SAME_HOOKS_ONLY) {
  const before = await runClaude(base),
    after = await runClaude(pkg);
  const claude = before.map((b, i) => {
    const a = after[i] || {};
    const parts = [...new Set([...Object.keys(b), ...Object.keys(a)])];
    return { start: i, differ: parts.filter((k) => k !== 'memory' && b[k] !== a[k]), memory: a.memory ?? null, parts: parts.length };
  });
  rec({ step: '5 claude', starts: [before.length, after.length], claude, pass: before.length === after.length && before.length >= 3 && claude.every((c) => !c.differ.length && !c.memory) });
  fs.writeFileSync(path.join(out, 'same-claude-diff.json'), JSON.stringify({ before, after }, null, 1));
}

// ---- Codex and Antigravity hook scripts
const node = (which, script, input, env, args = []) => {
  const r = spawnSync(process.execPath, [path.join(which, 'scripts', script), ...args], { input: JSON.stringify(input), env: L.isoEnv(root, env), encoding: 'utf8' });
  return mask(r.stdout) + (r.stderr ? `\nSTDERR ${mask(r.stderr)}` : '');
};
const codex = (which) => {
  restore();
  const data = path.join(root, `cx-${which === pkg ? 'new' : 'base'}`);
  fs.rmSync(data, { recursive: true, force: true });
  const env = { HEAD_CONTEXT_CODEX_DATA: data, CODEX_HOME: path.join(root, 'cx-home') };
  const start = (id, v) => (fs.mkdirSync(path.join(p, '.head/state/start'), { recursive: true }), fs.writeFileSync(path.join(p, '.head/state/start', `codex-${id}.json`), JSON.stringify(v)));
  const run = (id, source) => node(which, 'codex-hook.mjs', { hook_event_name: 'SessionStart', session_id: id, source, cwd: p, transcript_path: `/x/rollout-${id}.jsonl` }, env, ['start']);
  start('11111111-1111-4111-8111-111111111111', { session: 's1' });
  const s = run('11111111-1111-4111-8111-111111111111', 'startup');
  const c = run('11111111-1111-4111-8111-111111111111', 'compact');
  start('22222222-2222-4222-8222-222222222222', { session: 's1', previous: '11111111-1111-4111-8111-111111111111' });
  return [s, c, run('22222222-2222-4222-8222-222222222222', 'clear')];
};
const agy = (which) => {
  restore();
  const data = path.join(root, `agy-${which === pkg ? 'new' : 'base'}`);
  fs.rmSync(data, { recursive: true, force: true });
  const file = path.join(root, 'agy-transcript.jsonl');
  const rows = [{ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\nhi\n</USER_REQUEST>', source: 'USER_EXPLICIT', status: 'DONE', created_at: '2026-12-19T00:00:00Z' }];
  const save = () => fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  save();
  const start = (id, v) => (fs.mkdirSync(path.join(p, '.head/state/start'), { recursive: true }), fs.writeFileSync(path.join(p, '.head/state/start', `antigravity-${id}.json`), JSON.stringify(v)));
  const run = (id, event) => node(which, 'antigravity-hook.mjs', { conversationId: id, cwd: p, hookEventName: event, invocationNum: 0, transcriptPath: file }, { PLUGIN_DATA: data });
  start('a1', { session: 's1' });
  const s = run('a1', 'SessionStart');
  rows.push({ step_index: 1, type: 'CHECKPOINT', content: '# Resuming', source: 'SYSTEM', status: 'DONE', created_at: '2026-12-19T00:01:00Z' });
  save();
  const r = run('a1', 'PreInvocation');
  start('a2', { session: 's1', previous: 'a1' });
  return [s, r, run('a2', 'SessionStart')];
};
// Codex and Antigravity put the server instructions in their start text: those gained the Memory section on purpose,
// so the earlier version's instructions are swapped for this one's before comparing (as they appear in the JSON output).
const { pathToFileURL } = await import('node:url');
const told = async (which, host) => JSON.stringify((await import(pathToFileURL(path.join(which, 'core/mcp.mjs')))).instructionsFor(host)).slice(1, -1);
for (const [name, fn] of [['codex', codex], ['antigravity', agy]]) {
  const was = await told(base, name),
    now = await told(pkg, name);
  const b = fn(base).map((x) => x.replaceAll(mask(was), mask(now))),
    a = fn(pkg);
  rec({ step: `5 ${name} (hook level)`, instructionsSwapped: b.map((x) => x.includes(mask(now))), same: b.map((x, i) => x === a[i]), chars: a.map((x) => x.length), pass: b.every((x, i) => x === a[i]) && a.every((x) => x.length > 0) });
  fs.writeFileSync(path.join(out, `same-${name}-hooks.json`), JSON.stringify({ base: b, candidate: a }, null, 1));
}
