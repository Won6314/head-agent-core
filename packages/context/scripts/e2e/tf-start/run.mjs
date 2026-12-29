// A real Claude Code manager of a temp TF, this branch's plugin (--plugin-dir), the installed one off: its start
// notice (the instructions and the radar as two SessionStart outputs), the first turn's radar, a change made
// outside, opening an ask's body with status --key, and the same after /clear.
//   node run.mjs <plugin package dir> <out dir> [model]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
const [core, out] = process.argv.slice(2, 4).map((p) => path.resolve(p));
const model = process.argv[4] || 'haiku';
const project = path.join(out, 'project');
fs.rmSync(project, { recursive: true, force: true });
fs.mkdirSync(path.join(project, '.head'), { recursive: true });
fs.writeFileSync(path.join(project, '.head/config.json'), JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }));
const { sessions } = await import(path.join(core, 'core/sessions.mjs'));
const TFJS = path.join(core, 'scripts/tf.mjs');
const M = crypto.randomUUID(), MEMBER = crypto.randomUUID();
const store = sessions(project, { host: 'claude' });
store.create({ name: 's1', context: '# s1\n\n관리 TF 시작 안내 시험 작업 세션', conversation_id: M });
store.load({ name: 's1', conversation_id: MEMBER });
const log = [];
const note = (k, v = {}) => { log.push({ at: new Date().toISOString(), k, ...v }); fs.writeFileSync(path.join(out, 'steps.json'), JSON.stringify(log, null, 1)); console.log(k, JSON.stringify(v).slice(0, 300)); };
const clean = () => { const env = { ...process.env }; for (const k of Object.keys(env)) if (/^(CLAUDE|HEAD_CONTEXT_|CODEX_|ANTIGRAVITY_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR') delete env[k]; return env; };
// tf.mjs finds the calling conversation from the nearest app among its ancestors: a stand-in named claude.
const bins = path.join(out, 'bins');
fs.mkdirSync(bins, { recursive: true });
fs.writeFileSync(path.join(bins, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${TFJS}" "$@"\n`);
fs.chmodSync(path.join(bins, 'claude'), 0o755);
const standin = (...args) => { const r = spawnSync(path.join(bins, 'claude'), args, { cwd: project, env: { ...clean(), CLAUDE_CODE_SESSION_ID: M }, encoding: 'utf8' }); note('standin', { args, status: r.status, err: r.stderr.trim() }); if (r.status !== 0) throw new Error(r.stderr); };
const outside = (what, fn) => { const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const T = await import(${JSON.stringify(path.join(core, 'core/tf.mjs'))}); T.withTf(${JSON.stringify(project)}, (ctx) => { const tf = ctx.get('tfe'); (${fn})(T, ctx, tf); });`], { encoding: 'utf8' }); note('outside', { what, status: r.status, err: r.stderr.trim() }); };
standin('promote', '--name', 'tfe', '--title', '시작 안내 E2E', '--goal', '지침과 레이더 확인');
standin('add', '--output', 'O', '--words', 'W', '--unknown', '없음', '--exclusions', '없음', '--role', '가 나', '--conversation', `claude:${MEMBER}`);
outside('정할 것 q1 올림(본문 있음)', `(T, ctx, tf) => T.boardLine(ctx, tf, 'ask', { key: 'q1', title: '배포 시점', recommend: '금요일', settles: '추천대로 한다', unknown: '없음', text: 'BODY-MARK-7319: 배포를 금요일 오후에 할지 월요일 오전에 할지', waiting: '가 나' })`);
// What promote marked seen is gone: only the start notice can keep the first turn's radar out.
fs.rmSync(path.join(project, '.head/state/tf-seen'), { recursive: true, force: true });
const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--session-id', M, '--model', model,
  '--allowedTools', 'Bash', '--plugin-dir', core, '--settings', JSON.stringify({ enabledPlugins: { 'head-context@head-agent-core': false } })];
const child = spawn(path.join(os.homedir(), '.local/bin/claude'), args, { cwd: project, env: clean(), stdio: ['pipe', 'pipe', 'pipe'] });
const raw = fs.createWriteStream(path.join(out, 'manager.stream.jsonl'));
child.stderr.pipe(fs.createWriteStream(path.join(out, 'manager.stderr.txt')));
let buf = '', waiting = null;
const ids = new Set([M]);
child.stdout.on('data', (d) => { raw.write(d); buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const ev = JSON.parse(line); if (ev.session_id) ids.add(ev.session_id); if (ev.type === 'result' && waiting) { const w = waiting; waiting = null; w(ev); } } catch {} } });
const send = (text) => child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
const turn = (n, text) => new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`turn ${n}: timeout`)), 300000); waiting = (ev) => { clearTimeout(timer); note('turn', { n, result: String(ev.result || '').slice(0, 300) }); resolve(ev); }; send(text); });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
await turn(1, 'Reply with exactly: ok1');
outside('구성원 상태 바꿈(기다림)', `(T, ctx, tf) => T.boardLine(ctx, tf, 'row', { role: '가 나', status: '기다림' })`);
await turn(2, 'Reply with exactly: ok2');
await turn(3, 'Reply with exactly: ok3');
await turn(4, 'Open the full body of the decision item q1 on your TF board with the TF management script, then quote its text.');
// /clear: a new conversation takes the manager's place; its start notice comes again (source clear).
send('/clear');
await pause(8000);
await turn(5, 'Reply with exactly: ok5');
outside('구성원 상태 바꿈(끝남)', `(T, ctx, tf) => T.boardLine(ctx, tf, 'row', { role: '가 나', status: '끝남' })`);
await turn(6, 'Reply with exactly: ok6');
await new Promise((r) => { child.on('close', r); child.stdin.end(); });
const dir = path.join(os.homedir(), '.claude/projects', fs.realpathSync(project).replace(/[^A-Za-z0-9]/g, '-'));
const kept = [];
for (const id of ids) { const f = path.join(dir, `${id}.jsonl`); if (fs.existsSync(f)) { fs.copyFileSync(f, path.join(out, `${id}.transcript.jsonl`)); kept.push(id); } }
const tf = JSON.parse(fs.readFileSync(path.join(project, '.head/tf/tfe/tf.json'), 'utf8'));
fs.writeFileSync(path.join(out, 'ids.json'), JSON.stringify({ project, first: M, member: MEMBER, transcripts: kept, manager: tf.manager }, null, 1));
