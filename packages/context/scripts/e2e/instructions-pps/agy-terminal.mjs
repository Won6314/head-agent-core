// K5: a terminal agy (tmux on its own socket, the isolated home) — presence pid/run, the turn owner, the wake
// registration and send started/queued while it runs and after it ends.
//   node agy-terminal.mjs <ROOT>      (writes ROOT/out/terminal.jsonl; needs tmux)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { paths, AGY, isoEnv, sleep, presence, report, recorder, evalNow, argvOf } from './agy.mjs';

const [root] = process.argv.slice(2);
const { proj, out, home } = paths(root);
const rec = recorder(path.join(out, 'terminal.jsonl'));
const socket = `hc-e2e-${process.pid}`;
const tmux = (...args) => execFileSync('tmux', ['-L', socket, ...args], { encoding: 'utf8', env: isoEnv(root) });
const dir = path.join(proj, '.head/state/presence');
fs.mkdirSync(dir, { recursive: true });
const keys = path.join(home, '.gemini/antigravity-cli/plugin_data/head-context/wake');
// The wake key holds the agy's address and token: only its owner fields and whether a token is there are read.
const keyOwners = () =>
  fs.existsSync(keys)
    ? fs.readdirSync(keys).filter((f) => f.endsWith('.json')).map((f) => {
        const v = JSON.parse(fs.readFileSync(path.join(keys, f), 'utf8'));
        return { pid: v.pid, start: v.start, registered: typeof v.token === 'string' && v.token.length > 0 };
      })
    : [];
const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
tmux('new-session', '-d', '-s', 't', '-x', '200', '-y', '50', '-c', proj, `${AGY} --effort low --dangerously-skip-permissions -i ${q('Run the shell command `sleep 3` once, then reply with exactly: OK-T')}`);
// A fresh home shows agy's first-run screens: keep the default theme; leave the data-collection box unticked.
const onboarding = [];
function stepOnboarding() {
  const screen = tmux('capture-pane', '-p', '-t', 't');
  const keys = screen.includes('Choose your color scheme')
    ? ['Enter']
    : screen.includes('[x] Yes, I agree to help improve')
      ? ['Enter']
      : screen.includes('[ ] Yes, I agree to help improve')
        ? ['Down', 'Right', 'Enter']
        : null;
  if (!keys) return;
  onboarding.push(keys.join('+'));
  for (const k of keys) tmux('send-keys', '-t', 't', k);
}
const seen = new Map();
let id = null;
for (let i = 0; i < 960; i++) {
  await sleep(250);
  if (!id && i % 4 === 0) stepOnboarding();
  id ??= fs.readdirSync(dir)[0]?.replace(/^antigravity-|\.json$/g, '');
  if (!id) continue;
  const r = report(root, id);
  const k = `owner=${r?.active?.ownerPid ?? '-'} presence=${presence(root, id)?.pid ?? '-'} run=${presence(root, id)?.run}`;
  seen.set(k, (seen.get(k) || 0) + 1);
  if (r?.last && !r.active && keyOwners().some((k) => k.registered)) break;
}
const agyPid = presence(root, id)?.pid;
rec({ step: 'terminal first turn', onboarding, id, agyPid, agyArgv: argvOf(agyPid), seen: [...seen], wakeKeys: keyOwners(), presence: presence(root, id), report: report(root, id) });
rec({ step: 'eval', ...evalNow(root, 'terminal 1: running, registered', id) });
await sleep(20000);
rec({ step: 'after the woken turn', report: report(root, id), screen: tmux('capture-pane', '-p', '-t', 't').split('\n').filter((l) => /T-|OK|eval/.test(l)).slice(-8) });
tmux('kill-server');
await sleep(2000);
rec({ step: 'eval', ...evalNow(root, 'terminal 2: agy gone', id) });
