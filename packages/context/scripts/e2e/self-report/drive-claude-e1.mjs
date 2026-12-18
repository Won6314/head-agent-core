// E1: one stream-json Claude process (mobile chat holder arguments) with this branch's plugin; a report snapshot per step.
//   node drive-claude-e1.mjs <out dir (new)> <plugin package dir>   (README.md E1)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const [dir, plugin] = process.argv.slice(2);
const proj = path.join(dir, 'project');
fs.mkdirSync(path.join(proj, '.head'), { recursive: true });
const out = fs.createWriteStream(`${dir}/stream.jsonl`);
const id = randomUUID();
const IDLE_COMPACT_INPUT = '(자동 입력 · 유휴 컴팩트 직후) 복원만 해라. 작업 맥락 끝의 「컴팩트 뒤 먼저 할 것」을 따르고, 작업 브랜치면 그 첫 기록(read entry)과 최근 기록(read recent)을 반드시 읽어 최초 목적과 지금 할 일을 확인한다(메인 대화면 이 대화가 남긴 기록과 최근 대화로 확인한다). 그 일이 사용자가 정한 것인지 본 뒤 하던 일을 두세 줄로 정리하고 멈춰서 사용자의 다음 지시를 기다린다.';
const child = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--dangerously-skip-permissions', '--session-id', id, '--model', 'haiku', '--plugin-dir', plugin,
  '--settings', '{"enabledPlugins":{"head-context@head-agent-core":false}}'],
  { cwd: proj, stdio: ['pipe', 'pipe', 'pipe'] });
child.stderr.on('data', d => fs.appendFileSync(`${dir}/stderr.txt`, d));
let buf = '', waiters = [];
child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1);
  let m; try { m = JSON.parse(l); } catch { continue; }
  out.write(JSON.stringify({ at: Date.now(), m }) + '\n');
  for (const w of [...waiters]) if (w.test(m)) { waiters.splice(waiters.indexOf(w), 1); w.done(m); } } });
const until = (test, ms = 240000) => new Promise((done, fail) => { waiters.push({ test, done }); setTimeout(() => fail(new Error('timeout')), ms).unref(); });
const send = (text) => { const u = randomUUID(); fs.appendFileSync(`${dir}/steps.jsonl`, JSON.stringify({ at: Date.now(), send: text.slice(0, 80), uuid: u }) + '\n');
  child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text }, uuid: u }) + '\n'); };
const snap = (what) => {
  const folder = path.join(proj, '.head/state/report');
  const files = fs.existsSync(folder) ? Object.fromEntries(fs.readdirSync(folder).map((n) => [n, { ...JSON.parse(fs.readFileSync(path.join(folder, n), 'utf8')), mtimeMs: fs.statSync(path.join(folder, n)).mtimeMs }])) : {};
  fs.appendFileSync(`${dir}/steps.jsonl`, JSON.stringify({ at: Date.now(), snap: what, files }) + '\n');
};
const result = () => until(m => m.type === 'result');
const pause = (ms) => new Promise(r => setTimeout(r, ms));
try {
  send('Reply with exactly: hello there. Then on the last line write: [[status: wait | e1 first turn]]'); await result(); await pause(1500); snap('T1 footer turn');
  send('Run the bash command `sleep 30 && echo finished` and then tell me the output.'); await pause(9000);
  child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'i1', request: { subtype: 'interrupt' } }) + '\n'); await result(); await pause(1500); snap('T4 interrupt');
  send(IDLE_COMPACT_INPUT); await result(); await pause(1500); snap('T6 restore-only input');
  send('/compact'); await result(); await pause(1500); snap('T7 /compact');
  send('/clear'); await Promise.race([result(), pause(15000)]); await pause(1500); snap('T7 /clear');
  send('Reply with exactly: after clear. Then on the last line write: [[status: report | e1 new id]]'); await result(); await pause(1500); snap('T1 new id');
} catch (e) { fs.appendFileSync(`${dir}/steps.jsonl`, JSON.stringify({ at: Date.now(), error: e.message }) + '\n'); }
child.stdin.end(); setTimeout(() => child.kill(), 5000).unref();
child.on('exit', (c) => { fs.appendFileSync(`${dir}/steps.jsonl`, JSON.stringify({ at: Date.now(), exit: c, firstId: id }) + '\n'); process.exit(0); });
