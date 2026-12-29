// E5: a real Claude manager and a real Claude member in one temp TF, this branch's plugin (--plugin-dir), installed one off.
// The member ends turns with status lines; the manager's radar injections are counted in its transcript.
//   node e5.mjs <plugin package dir> <out dir>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
const [core, out] = process.argv.slice(2).map((p) => path.resolve(p));
const project = path.join(out, 'project');
fs.rmSync(project, { recursive: true, force: true });
fs.mkdirSync(path.join(project, '.head'), { recursive: true });
fs.writeFileSync(path.join(project, '.head/config.json'), JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }));
const { sessions } = await import(path.join(core, 'core/sessions.mjs'));
const { reportOf } = await import(path.join(core, 'core/self-report.mjs'));
const TFJS = path.join(core, 'scripts/tf.mjs');
const M = crypto.randomUUID(), MEMBER = crypto.randomUUID();
const store = sessions(project, { host: 'claude' });
store.create({ name: 's1', context: '# s1\n\n자기 보고 시험 작업 세션', conversation_id: M });
store.load({ name: 's1', conversation_id: MEMBER });
const log = [];
const note = (k, v = {}) => { log.push({ at: new Date().toISOString(), k, ...v }); fs.writeFileSync(path.join(out, 'steps.json'), JSON.stringify(log, null, 1)); console.log(k, JSON.stringify(v).slice(0, 300)); };
const clean = () => { const env = { ...process.env }; for (const k of Object.keys(env)) if (/^(CLAUDE|HEAD_CONTEXT_|CODEX_|ANTIGRAVITY_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR') delete env[k]; return env; };
const bins = path.join(out, 'bins');
fs.mkdirSync(bins, { recursive: true });
fs.writeFileSync(path.join(bins, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${TFJS}" "$@"\n`);
fs.chmodSync(path.join(bins, 'claude'), 0o755);
const standin = (...args) => { const r = spawnSync(path.join(bins, 'claude'), args, { cwd: project, env: { ...clean(), CLAUDE_CODE_SESSION_ID: M }, encoding: 'utf8' }); note('standin', { args, status: r.status, err: r.stderr.trim() }); if (r.status !== 0) throw new Error(r.stderr); };
const outside = (what, fn) => { const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const T = await import(${JSON.stringify(path.join(core, 'core/tf.mjs'))}); T.withTf(${JSON.stringify(project)}, (ctx) => { const tf = ctx.get('tfs'); (${fn})(T, ctx, tf); });`], { encoding: 'utf8' }); note('outside', { what, status: r.status, err: r.stderr.trim() }); };
standin('promote', '--name', 'tfs', '--title', '자기 보고 E2E', '--goal', '자가보고 확인');
standin('add', '--output', 'O', '--words', 'W', '--unknown', '없음', '--exclusions', '없음', '--role', '가 나', '--conversation', `claude:${MEMBER}`);
function conversation(id, label) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--session-id', id, '--model', 'haiku',
    '--allowedTools', 'Bash', '--plugin-dir', core, '--settings', JSON.stringify({ enabledPlugins: { 'head-context@head-agent-core': false } })];
  const child = spawn(path.join(os.homedir(), '.local/bin/claude'), args, { cwd: project, env: clean(), stdio: ['pipe', 'pipe', 'pipe'] });
  const raw = fs.createWriteStream(path.join(out, `${label}.stream.jsonl`));
  child.stderr.pipe(fs.createWriteStream(path.join(out, `${label}.stderr.txt`)));
  let buf = '', waiting = null;
  child.stdout.on('data', (d) => { raw.write(d); buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const ev = JSON.parse(line); if (ev.type === 'result' && waiting) { const w = waiting; waiting = null; w(ev); } } catch {} } });
  return {
    turn: (text) => new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`${label}: timeout`)), 300000); waiting = (ev) => { clearTimeout(timer); resolve(ev); }; child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n'); }),
    end: () => new Promise((r) => { child.on('close', r); child.stdin.end(); }),
  };
}
const report = () => reportOf(project, { host: 'claude', id: MEMBER });
const radarSeen = () => { try { return JSON.parse(fs.readFileSync(path.join(project, '.head/state/tf-seen/tfs.json'), 'utf8')).text; } catch { return null; } };
async function turn(c, label, n, text) { const ev = await c.turn(text); note('turn', { conv: label, n, result: String(ev.result || '').slice(0, 200), report: report(), seen: radarSeen() }); return ev; }
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const mgr = conversation(M, 'manager');
const mem = conversation(MEMBER, 'member');
await turn(mgr, 'manager', 1, 'Reply with exactly: ok1');
await turn(mgr, 'manager', 2, 'Reply with exactly: ok2');
await turn(mem, 'member', 1, 'Reply with exactly: 결과를 냈습니다. Then on the last line write: [[status: report | 결과 보고 올림]]');
await turn(mgr, 'manager', 3, 'Reply with exactly: ok3');
await turn(mgr, 'manager', 4, 'Reply with exactly: ok4');
await turn(mem, 'member', 2, 'Reply with exactly: 답을 기다립니다. Then on the last line write: [[status: wait | 관리자 답 대기]]');
await turn(mgr, 'manager', 5, 'Reply with exactly: ok5');
await turn(mgr, 'manager', 6, 'Reply with exactly: ok6');
const long = turn(mem, 'member', 3, 'Run the bash command `sleep 50 && echo finished` in the foreground with the Bash tool (do not run it in the background) and wait for it. Then reply with its output, and on the last line write: [[status: wait | 오래 걸린 일 끝]]');
for (let i = 0; i < 30 && !report()?.running; i++) await pause(1000);
note('member running', { report: report() });
await pause(3000);
await turn(mgr, 'manager', 7, 'Reply with exactly: ok7');
outside('정할 것 q1 올림', `(T, ctx, tf) => T.boardLine(ctx, tf, 'ask', { key: 'q1', title: '물음', recommend: 'A', settles: '추천대로 한다', unknown: '없음', waiting: '가 나' })`);
await turn(mgr, 'manager', 8, 'Reply with exactly: ok8');
await turn(mgr, 'manager', 9, 'Reply with exactly: ok9');
note('member still running?', { report: report() });
await long;
await turn(mgr, 'manager', 10, 'Reply with exactly: ok10');
await mgr.end();
await mem.end();
const dir = path.join(os.homedir(), '.claude/projects', fs.realpathSync(project).replace(/[^A-Za-z0-9]/g, '-'));
for (const [label, id] of [['manager', M], ['member', MEMBER]]) fs.copyFileSync(path.join(dir, `${id}.jsonl`), path.join(out, `${label}.transcript.jsonl`));
fs.writeFileSync(path.join(out, 'ids.json'), JSON.stringify({ project, manager: M, member: MEMBER }, null, 1));
