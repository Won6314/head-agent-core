// E4 follow-up: after session/cancel, poll the transcript's last row and reportOf for 40 s (no next turn).
//   node drive-agy-e4b.mjs <out dir, prepared as README.md E4> <plugin package dir>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [dir, plugin] = process.argv.slice(2), project = `${dir}/project`;
const { reportOf } = await import(path.join(plugin, 'core/self-report.mjs'));
const child = spawn('agy', ['acp', '--dangerously-skip-permissions'], { cwd: project, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PLUGIN_DATA: `${dir}/data` } });
let buf = '', n = 0; const waits = new Map();
child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.id != null && !m.method) { const w = waits.get(m.id); if (w) { waits.delete(m.id); w(m); } }
  else if (m.id != null && m.method === 'session/request_permission') { const o = (m.params.options || []).find(x => /allow/.test(x.kind)) || m.params.options?.[0]; child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { outcome: { outcome: 'selected', optionId: o?.optionId } } }) + '\n'); }
  else if (m.id != null && m.method) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } }) + '\n'); } });
const call = (method, params) => new Promise(r => { const id = ++n; waits.set(id, r); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const log = (v) => fs.appendFileSync(`${dir}/steps.jsonl`, JSON.stringify({ at: Date.now(), ...v }) + '\n');
await call('initialize', { protocolVersion: 1, clientInfo: { name: 'e4b', version: '0' }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
const ID = (await call('session/new', { cwd: project, mcpServers: [] })).result.sessionId; log({ mark: `session ${ID}` });
const tail = () => { try { const t = JSON.parse(fs.readFileSync(path.join(project, '.head/state/presence', `antigravity-${ID}.json`), 'utf8')).transcript_path;
  const rows = fs.readFileSync(t, 'utf8').trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const r = rows.at(-1); return `${rows.length} rows, last ${r.step_index} ${r.type} ${r.status} ${r.created_at}`; } catch (e) { return `no transcript (${e.message})`; } };
const pause = (ms) => new Promise(r => setTimeout(r, ms));
const p = call('session/prompt', { sessionId: ID, prompt: [{ type: 'text', text: 'Run the shell command `sleep 40 && echo finished` and then tell me the output.' }] });
for (let i = 0; i < 15; i++) { await pause(1000); if (i % 5 === 4) log({ before: tail() }); }
log({ mark: 'cancel sent' }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: ID } }) + '\n');
log({ answered: (await p).result });
for (let i = 0; i < 40; i++) { await pause(1000); if (i < 5 || i % 10 === 9) log({ after: i + 1, tail: tail(), reportOf: reportOf(project, { host: 'antigravity', id: ID }) }); }
child.kill(); process.exit(0);
