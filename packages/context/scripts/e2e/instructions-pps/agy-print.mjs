// K5: `agy -p` in the isolated home — presence pid/run and the turn owner against the agy -p process, and the
// answers after it ended.   node agy-print.mjs <ROOT>      (writes ROOT/out/print.jsonl)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { paths, AGY, isoEnv, sleep, presence, report, recorder, evalNow } from './agy.mjs';

const [root] = process.argv.slice(2);
const { proj, out } = paths(root);
const rec = recorder(path.join(out, 'print.jsonl'));
const dir = path.join(proj, '.head/state/presence');
fs.mkdirSync(dir, { recursive: true });
const before = new Set(fs.readdirSync(dir));
const child = spawn(AGY, ['-p', 'Run the shell command `sleep 3` once, then reply with exactly: OK-P', '--dangerously-skip-permissions', '--output-format', 'json'], {
  cwd: proj,
  env: isoEnv(root),
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stdout = '';
child.stdout.on('data', (d) => (stdout += d));
child.stderr.on('data', () => {});
let done = false,
  id = null;
child.once('exit', () => (done = true));
const seen = new Map();
while (!done) {
  await sleep(250);
  id ??= fs.readdirSync(dir).find((n) => !before.has(n))?.replace(/^antigravity-|\.json$/g, '');
  if (!id) continue;
  const k = `owner=${report(root, id)?.active?.ownerPid ?? '-'} presence=${presence(root, id)?.pid ?? '-'} run=${presence(root, id)?.run}`;
  seen.set(k, (seen.get(k) || 0) + 1);
}
rec({ step: 'agy -p', printPid: child.pid, id, seen: [...seen], answer: stdout.slice(0, 200), presence: presence(root, id), report: report(root, id) });
rec({ step: 'eval', ...evalNow(root, 'print: agy -p ended', id) });
