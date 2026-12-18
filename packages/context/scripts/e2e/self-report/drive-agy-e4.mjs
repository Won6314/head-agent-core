// E4: an own `agy acp` for a temp project whose .agents/hooks.json runs this branch's hook; a report snapshot per step.
//   node drive-agy-e4.mjs <out dir, prepared as README.md E4> <plugin package dir>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [dir, plugin] = process.argv.slice(2), project = `${dir}/project`;
const { reportOf } = await import(path.join(plugin, 'core/self-report.mjs'));
const child = spawn('agy', ['acp', '--dangerously-skip-permissions'], { cwd: project, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PLUGIN_DATA: `${dir}/data` } });
child.stderr.on('data', d => fs.appendFileSync(`${dir}/stderr.txt`, d));
let buf = '', n = 0; const waits = new Map();
child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  fs.appendFileSync(`${dir}/stream.jsonl`, JSON.stringify({ at: Date.now(), m }) + '\n');
  if (m.id != null && !m.method) { const w = waits.get(m.id); if (w) { waits.delete(m.id); w(m); } }
  else if (m.id != null && m.method === 'session/request_permission') { const o = (m.params.options || []).find(x => /allow/.test(x.kind)) || m.params.options?.[0]; child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { outcome: { outcome: 'selected', optionId: o?.optionId } } }) + '\n'); }
  else if (m.id != null && m.method) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } }) + '\n'); } });
const call = (method, params) => new Promise(r => { const id = ++n; waits.set(id, r); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const log = (v) => fs.appendFileSync(`${dir}/steps.jsonl`, JSON.stringify({ at: Date.now(), ...v }) + '\n');
let ID;
const snap = (what) => {
  const file = path.join(project, '.head/state/report', `antigravity-${ID}.json`);
  const raw = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  log({ snap: what, file: raw, mtimeMs: raw && fs.statSync(file).mtimeMs, reportOf: reportOf(project, { host: 'antigravity', id: ID }) });
};
await call('initialize', { protocolVersion: 1, clientInfo: { name: 'e4', version: '0' }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
const s = (await call('session/new', { cwd: project, mcpServers: [] })).result; ID = s.sessionId; log({ mark: `session ${ID} pid ${child.pid}` });
const prompt = async (text) => { log({ send: text.slice(0, 60) }); const r = await call('session/prompt', { sessionId: ID, prompt: [{ type: 'text', text }] }); log({ answered: r.result || r.error }); return r; };
const pause = (ms) => new Promise(r => setTimeout(r, ms));
await prompt('Reply with exactly: hello there. Then on the last line write: [[status: done | e4 greeted]]'); await pause(2000); snap('T1 footer turn');
const p = prompt('Run the shell command `sleep 40 && echo finished` and then tell me the output.');
await pause(15000); snap('during long turn');
log({ mark: 'cancel sent' }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: ID } }) + '\n'); await p; await pause(3000); snap('after session/cancel');
await prompt('/compact'); await pause(3000); snap('after /compact');
await prompt('Reply with exactly: after compact.'); await pause(3000); snap('T2 no footer');
log({ mark: 'end' }); child.kill(); process.exit(0);
