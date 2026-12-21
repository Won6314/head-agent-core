import { processOf, processBirth, isWindows } from '../../core/platform.mjs';
import { pidAlive } from '../../core/liveness.mjs';

// The Antigravity CLI's program name. `agy` is how it is installed on Linux and Windows; the macOS
// Homebrew install runs as `antigravity` (`agy` there is a symlink, and the process listing shows
// the real path — measured 2026-12-21).
export const AGY = /(?:^|[/\\])(?:agy|antigravity)(?:\.exe|\.cmd|\.js|\.mjs)?$/;
// Windows file names are case-insensitive (AGY.EXE, Agy.cmd).
const AGY_WINDOWS = new RegExp(AGY.source, 'i');

// A shell may stand between agy and a hook or the registration command: agy 1.5.13 (Linux)
// launched hooks through `sh -c node ...`; on Windows 1.5.24 (measured) a hook runs without a
// shell and the model's command runs under powershell. Never record a short-lived shell or hook
// as the owner of the conversation.
// `agy acp --process-per-session` (measured on Linux agy 1.6.0) serves its client from one front
// process and runs each conversation in its own child `agy acp --worker …`. With `front`, a worker is
// passed over for the front above it; a worker with no agy above it is its own owner.
const isWorker = (argv) => argv.includes('acp') && argv.includes('--worker');
export function agyOwner(
  pid = process.ppid,
  inspect = processOf,
  birth = processBirth,
  { windows = isWindows, front = false } = {},
) {
  const name = windows ? AGY_WINDOWS : AGY;
  const seen = new Set();
  let worker = null;
  while (pid > 1 && !seen.has(pid)) {
    seen.add(pid);
    const info = inspect(pid);
    if (!info) break;
    if (info.argv.slice(0, 2).some((arg) => name.test(arg))) {
      if (!(front && isWorker(info.argv))) return ownerOf(pid, birth);
      worker ??= pid;
    }
    pid = info.ppid;
  }
  return worker ? ownerOf(worker, birth) : {};
}
function ownerOf(pid, birth) {
  const start = birth(pid);
  return { pid, ...(start ? { start } : {}) };
}

// How an agy process runs its conversation, from its command line (presence `run`):
//   acp      — `agy acp`, the ACP server a client (mobile chat, an editor) holds;
//   print    — `-p`/`--print`/`--prompt`, one turn from the command line;
//   remote   — `--remote-agent`;
//   terminal — anything else: a person at a terminal.
// The start hook's terminal check (wake registration) asks this too.
const RUN_FLAGS = { p: 'print', print: 'print', prompt: 'print', 'remote-agent': 'remote' };
export function runOf(argv) {
  if (!Array.isArray(argv)) return null;
  if (argv.includes('acp')) return 'acp';
  for (const arg of argv) {
    if (!/^--?[a-z-]+(=.*)?$/.test(arg)) continue;
    const flag = RUN_FLAGS[arg.replace(/^--?/, '').split('=')[0]];
    if (flag) return flag;
  }
  return 'terminal';
}

// The single liveness rule for all Antigravity list consumers. `at` is only
// activity/order metadata; legacy presence without a pid is not live.
// `fresh` reads the start time anew instead of from the Windows process listing kept for 5s.
export const antigravityAlive = (presence, { fresh = false, birth = processBirth } = {}) =>
  pidAlive(presence?.pid) && (!presence.start || birth(presence.pid, { fresh }) === presence.start);
