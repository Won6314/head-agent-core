// K3 + K4 (pps) / K5 (one `agy acp`): run the isolated agy over ACP and record, step by step, the process tree,
// the presence and turn owners and what a fresh process answers (agy-eval.mjs).
//   node agy-acp.mjs <ROOT> pps|single       (ROOT made by agy-home.mjs; writes ROOT/out/<mode>.jsonl)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { paths, startAcp, tree, sleep, presence, report, alive, argvOf, recorder, evalNow, watch } from './agy.mjs';

const [root, mode] = process.argv.slice(2);
const pps = mode === 'pps';
const { plugin, out, proj } = paths(root);
const rec = recorder(path.join(out, `${mode}.jsonl`));
const { markWoken } = await import(pathToFileURL(path.join(plugin, 'hosts/antigravity/threads.mjs')));
const { instructionsFor } = await import(pathToFileURL(path.join(plugin, 'core/mcp.mjs')));
const a = startAcp(root, { pps, log: path.join(out, `acp-${mode}.jsonl`) });
const front = a.proc.pid;
rec({ step: 'start', driver: process.pid, agy: front, pps });
await a.init();
const turn = async (id, words) => {
  const stop = watch(root, id);
  const r = await a.prompt(id, words);
  return { ...r, seen: await stop() };
};
const owners = (ids) =>
  Object.fromEntries(ids.map((id) => [id.slice(0, 8), { presence: presence(root, id)?.pid, presenceArgv: argvOf(presence(root, id)?.pid), report: report(root, id) }]));

const X = await a.open();
rec({ step: 'turn X', X, ...(await turn(X, 'Run the shell command `sleep 6` once, then reply with exactly: OK-X1')) });
// K3: the start hook's system message carries the shared part + the Antigravity part whole.
const rows = fs.readFileSync(presence(root, X).transcript_path, 'utf8').split('\n').filter(Boolean);
const want = instructionsFor('antigravity');
const hits = rows.filter((l) => l.includes('Tools in this app (Antigravity)')).map((l) => JSON.parse(l));
const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const k3 = {
  rowsWithAppPart: hits.length,
  types: hits.map((r) => r.type),
  whole: hits.flatMap(strings).filter((s) => s.includes(want)).length,
  lastSentence: hits.flatMap(strings).filter((s) => s.includes('MCP-dependent work stays in this conversation or goes to an agent.')).length,
  wantLength: want.length,
};
rec({ step: 'K3 start instructions in transcript', ...k3 });
fs.writeFileSync(path.join(out, `k3-${mode}-system-message.txt`), hits.flatMap(strings).find((s) => s.includes(want)) || '');
const Y = await a.open();
rec({ step: 'turn Y', Y, ...(await turn(Y, 'Reply with exactly: OK-Y1. Do not call any tool.')) });
rec({ step: 'tree after turns', tree: tree(front), owners: owners([X, Y]) });
rec({ step: 'markWoken', X: markWoken(proj, X), Y: markWoken(proj, Y) });
rec({ step: 'eval', ...evalNow(root, `${mode} 1: after turns`, X, Y) });
rec({ step: 'close X, Y', X: await a.timed('session/close', { sessionId: X }), Y: await a.timed('session/close', { sessionId: Y }) });
await sleep(2500);
rec({ step: 'tree after close', tree: tree(front) });
rec({ step: 'eval', ...evalNow(root, `${mode} 2: X, Y closed (pps: their workers down)`, X, Y) });

// A turn's owner killed mid-turn.
rec({ step: 'resume X', ...(await a.resume(X)) });
const stop = watch(root, X);
const running = a.prompt(X, 'Run the shell command `sleep 25` once, then reply with exactly: OK-X3');
let victim = null;
for (let i = 0; i < 160 && !victim; i++) {
  await sleep(250);
  const pid = report(root, X)?.active?.ownerPid;
  if (pid && alive(pid) && presence(root, X)?.at > new Date(Date.now() - 20000).toISOString()) victim = pid;
}
await sleep(3000);
rec({ step: 'turn owner before kill', ownerPid: victim, ownerArgv: argvOf(victim), presencePid: presence(root, X)?.pid, presenceArgv: argvOf(presence(root, X)?.pid), tree: tree(front) });
rec({ step: 'eval', ...evalNow(root, `${mode} 3a: X turn running`, X) });
if (victim) process.kill(victim, 'SIGKILL');
// One `agy acp` is the turn's owner itself: it dies without answering the prompt.
const result = await Promise.race([running, a.exited.then((e) => ({ agyExited: e }))]);
rec({ step: 'kill -9 the turn owner', victim, result, seen: await stop() });
await sleep(1500);
rec({ step: 'eval', ...evalNow(root, `${mode} 3b: X turn owner killed mid-turn`, X, Y) });

if (alive(front)) a.proc.kill('SIGTERM');
await a.exited;
await sleep(2000);
rec({ step: 'agy gone', alive: alive(front), left: tree(front) });
rec({ step: 'eval', ...evalNow(root, `${mode} 4: agy acp gone`, X, Y) });
