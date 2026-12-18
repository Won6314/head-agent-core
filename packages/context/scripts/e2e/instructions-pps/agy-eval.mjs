// One fresh process (HOME = the isolated home): what the head-context copy in that home answers for the given
// conversations — listed (antigravityLive), ended, heldNow, send (antigravityPeer.send, resume:false) and reportOf.
//   node agy-eval.mjs <ROOT> <label> <id>...     Prints one JSON line.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, label, ...ids] = process.argv.slice(2);
const plugin = path.join(root, 'home/.gemini/config/plugins/head-context'),
  proj = path.join(root, 'proj');
const load = (f) => import(pathToFileURL(path.join(plugin, f)));
const { antigravityLive, readPresence } = await load('hosts/antigravity/threads.mjs');
const { antigravityPeer } = await load('hosts/antigravity/peer.mjs');
const { heldNow } = await load('core/app-turn.mjs');
const { ended } = await load('hosts/antigravity/turn.mjs');
const { reportOf } = await load('core/self-report.mjs');
const listed = antigravityLive(proj).map((r) => r.conversation_id);
const version = JSON.parse(fs.readFileSync(path.join(plugin, '.claude-plugin/plugin.json'), 'utf8')).version;
const code = fs.readFileSync(path.join(plugin, 'hosts/antigravity/process.mjs'), 'utf8').includes('front = false') ? '0.10.12-dev' : version;
const out = { label, code, conv: {} };
for (const id of ids) {
  const p = readPresence(proj, id);
  let argv = null;
  try {
    argv = fs.readFileSync(`/proc/${p?.pid}/cmdline`, 'utf8').split('\0').filter(Boolean).slice(1, 3).join(' ');
  } catch {}
  let send;
  try {
    send = await antigravityPeer.send(`antigravity:${id}`, `eval ${label}`, { project: proj, from: 'claude:e2e', fromName: 'e2e', resume: false });
  } catch (e) {
    send = `error: ${e.message}`;
  }
  out.conv[id.slice(0, 8)] = {
    presence: p && { pid: p.pid, run: p.run, woken_by: p.woken_by?.pid ?? null },
    presenceArgv: argv,
    listed: listed.includes(id),
    ended: p ? ended(p) : null,
    heldNow: heldNow(proj, 'antigravity', id),
    send,
    report: reportOf(proj, { host: 'antigravity', id }),
  };
}
console.log(JSON.stringify(out));
