import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

// Every operating-system difference of the plugin is asked here; no other file reads
// process.platform. What differs per app (a Claude inbox needing its auth line, the Mac
// Codex app being woken, the Windows proxy to the Codex engine) stays with that app and
// asks these names.
const OS = process.platform;
export const isWindows = OS === 'win32';
export const isMac = OS === 'darwin';
export const isLinux = OS === 'linux';

// A process's parent and command line, read from the process table:
//   Linux   — /proc/<pid>/cmdline and stat.
//   Windows — no ps: one PowerShell call lists every process (id, parent, command line, birth),
//             kept for a few seconds so a walk up the ancestors costs one call.
//   others  — ps.
// null when the process is not there or cannot be read.
function linuxProcess(pid) {
  try {
    const argv = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    return { argv, ppid };
  } catch {
    return null;
  } // gone or not readable: no such process to report
}
function psProcess(pid) {
  try {
    const out = execFileSync('ps', ['-o', 'ppid=', '-o', 'args=', '-p', String(pid)], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim();
    const m = /^(\d+)\s+(.*)$/.exec(out);
    if (!m) return null;
    return { ppid: Number(m[1]), argv: m[2].split(/\s+/) };
  } catch {
    return null;
  } // ps exits non-zero for a pid that is gone
}
export const splitCommandLine = (line) => [...String(line || '').matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
// Birth is the creation time as UTC .NET ticks, the Windows answer of processBirth.
export const WINDOWS_PROCESS_QUERY =
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine,@{n='Birth';e={if ($_.CreationDate) {[string]($_.CreationDate.ToUniversalTime().Ticks)}}} | ConvertTo-Json -Compress";
export const parseWindowsProcesses = (out) =>
  new Map(
    [].concat(JSON.parse(out) || []).map((r) => [
      Number(r.ProcessId),
      {
        ppid: Number(r.ParentProcessId),
        argv: splitCommandLine(r.CommandLine),
        birth: r.Birth ? String(r.Birth) : null,
      },
    ]),
  );
// Only a listing that succeeded is kept; after a failure the next call asks again. `fresh` and
// refresh() list anew, so a pid reused within the 5 seconds is read as the new process; a new
// listing that fails leaves nothing kept (null), never the old one.
export function windowsProcessReader(run = execFileSync, now = Date.now) {
  let table = null;
  const list = () => {
    table = null;
    try {
      const out = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PROCESS_QUERY], {
        encoding: 'utf8',
        timeout: 15000,
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
      });
      table = { at: now(), byPid: parseWindowsProcesses(out) };
      return true;
    } catch {
      return false;
    }
  };
  const read = (pid, { fresh = false } = {}) => {
    if ((fresh || !table || now() - table.at > 5000) && !list()) return null;
    return table.byPid.get(Number(pid)) || null;
  };
  read.refresh = list;
  return read;
}
const windowsProcess = windowsProcessReader();
// Where a process's identity decides (wake, key pruning), Windows lists every process anew once;
// false when that listing failed. Elsewhere processes are read anew on every call: true.
export const refreshWindowsProcesses = () => !isWindows || windowsProcess.refresh();
export const processOf = (pid) => (isLinux ? linuxProcess(pid) : isWindows ? windowsProcess(pid) : psProcess(pid));

// A Windows process and its ancestors, nearest first, at most `limit` pids, from one PowerShell
// call. agy runs the model's commands in a sandbox where CIM is refused and agy's own name and
// start time cannot be read, but a parent pid can: OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)
// and NtQueryInformationProcess(ProcessBasicInformation). The walk stops at a pid it cannot open.
// [] when the call fails. The pid goes in through the environment, never into the script text.
// https://learn.microsoft.com/windows/win32/api/winternl/nf-winternl-ntqueryinformationprocess
const WINDOWS_ANCESTORS = String.raw`$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HeadContextAncestors {
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_BASIC_INFORMATION { public IntPtr ExitStatus; public IntPtr PebBaseAddress; public IntPtr AffinityMask; public IntPtr BasePriority; public IntPtr UniqueProcessId; public IntPtr InheritedFromUniqueProcessId; }
  [DllImport("ntdll.dll")]
  static extern int NtQueryInformationProcess(IntPtr process, int infoClass, ref PROCESS_BASIC_INFORMATION info, int size, out int returned);
  [DllImport("kernel32.dll")]
  static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);
  public static long Parent(int pid) {
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return -1;
    try {
      PROCESS_BASIC_INFORMATION info = new PROCESS_BASIC_INFORMATION();
      int returned;
      if (NtQueryInformationProcess(h, 0, ref info, Marshal.SizeOf(info), out returned) != 0) return -1;
      return info.InheritedFromUniqueProcessId.ToInt64();
    } finally {
      CloseHandle(h);
    }
  }
}
'@
$x = [long]$env:HEAD_CONTEXT_PID
$limit = [int]$env:HEAD_CONTEXT_LIMIT
for ($i = 0; $i -lt $limit -and $x -gt 0; $i++) {
  $x
  $x = [HeadContextAncestors]::Parent([int]$x)
}
`;
export function windowsAncestors(pid, { limit = 8, run = execFileSync } = {}) {
  try {
    const out = run(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(WINDOWS_ANCESTORS, 'utf16le').toString('base64'),
      ],
      {
        encoding: 'utf8',
        timeout: 15000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, HEAD_CONTEXT_PID: String(pid), HEAD_CONTEXT_LIMIT: String(limit) },
      },
    );
    const pids = [];
    for (const line of String(out).split(/\r?\n/)) {
      const value = Number(line.trim());
      if (!line.trim() || !Number.isInteger(value) || value <= 0 || pids.includes(value)) break;
      pids.push(value);
    }
    return pids.slice(0, limit);
  } catch {
    return [];
  }
}

// A process's start time (clock ticks since boot), Linux only: elsewhere null.
export function processStart(pid) {
  if (!isLinux) return null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] || null;
  } catch {
    return null;
  } // gone: no start time
}

// Antigravity records process identity on every supported OS. Keep the older
// Linux-only processStart contract used by Claude/Codex evidence unchanged.
export function processBirth(pid, { fresh = false } = {}) {
  if (isLinux) return processStart(pid);
  if (isWindows) return windowsProcess(pid, { fresh })?.birth ?? null;
  try {
    const value = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      timeout: 2000,
      env: { ...process.env, LC_ALL: 'C' },
    });
    return value.trim() || null;
  } catch {
    return null;
  }
}

// A Unix socket file at an absolute path. On Windows (AF_UNIX) it is not reported as a
// socket, so being there is enough.
export const socketThere = (file) => {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return false;
  if (isWindows) {
    try {
      fs.lstatSync(file);
      return true;
    } catch (e) {
      return Boolean(e?.code) && e.code !== 'ENOENT' && e.code !== 'ENOTDIR';
    }
  }
  try {
    return fs.statSync(file).isSocket();
  } catch {
    return false;
  } // not there
};

// The record index needs node:sqlite: Node 22.13 and later (22.5 to 22.12 only behind a flag).
// It is loaded on first use, so an older Node still starts the tool server and the hooks, and
// they say what is wrong instead of failing: Claude Code remembers a server that failed to
// start and skips it in every new conversation of the account for a while.
let sqliteModule = null;
export function sqlite() {
  if (!sqliteModule) {
    // 24.11.1 emits only this warning at require time. Do not mute other warnings.
    const emit = process.emitWarning;
    try {
      process.emitWarning = function (warning, ...args) {
        if (String(warning).startsWith('SQLite is an experimental feature')) return;
        return emit.call(this, warning, ...args);
      };
      sqliteModule = createRequire(import.meta.url)('node:sqlite');
    } catch {
      throw new Error(runtimeNeed());
    } finally {
      process.emitWarning = emit;
    }
  }
  return sqliteModule;
}
// Said as what is missing (node:sqlite), not only a version: 23.0 to 23.3 are past 22.13 and still lack it.
const runtimeNeed = () =>
  `head-context는 node:sqlite를 쓸 수 있는 Node(22.13 이상)가 필요합니다. 지금 node(${process.version}, ${process.execPath})는 node:sqlite를 불러오지 못합니다. PATH에서 먼저 잡히는 node를 바꾼 뒤 대화를 다시 여세요.`;
// What keeps this Node from running the plugin, or null.
export function runtimeProblem() {
  try {
    sqlite();
    return null;
  } catch (error) {
    return error.message;
  }
}
