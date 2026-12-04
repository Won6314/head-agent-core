import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pidAlive } from '../../core/liveness.mjs';
import { isLinux, isMac, isWindows, processBirth, refreshWindowsProcesses } from '../../core/platform.mjs';

export const appData = () => path.join(os.homedir(), '.gemini', 'antigravity-cli');
export const keyDir = () => path.join(appData(), 'plugin_data', 'head-context', 'wake');
export const keyFile = ({ pid, start }) =>
  path.join(keyDir(), `${pid}-${crypto.createHash('sha256').update(String(start)).digest('hex').slice(0, 16)}.json`);
export const lockFile = (id) => path.join(appData(), 'presence', `${id}.lock`);

// A key goes only when its process is surely gone: dead, or alive with another start time.
// A start time that cannot be read right now (null) keeps the key.
const keyGone = (value, alive, birth) => {
  if (!Number.isInteger(value?.pid) || !alive(value.pid)) return true;
  if (!value.start) return false;
  const now = birth(value.pid);
  return now !== null && now !== value.start;
};

export function pruneKeys({ alive = pidAlive, birth = processBirth, refresh = refreshWindowsProcesses } = {}) {
  let names;
  try {
    names = fs.readdirSync(keyDir());
  } catch {
    return;
  }
  // One new process listing for all keys, none kept from before a pid was reused. When it
  // cannot be made, no start time is readable and every live key stays.
  const start = names.some((name) => name.endsWith('.json')) && !refresh() ? () => null : birth;
  for (const name of names) {
    const file = path.join(keyDir(), name);
    try {
      if (name.endsWith('.json')) {
        let value;
        try {
          value = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {
          fs.rmSync(file, { force: true });
          continue;
        }
        if (keyGone(value, alive, start)) fs.rmSync(file, { force: true });
      } else if (name.endsWith('.tmp') && fs.statSync(file).mtimeMs < Date.now() - 3600000)
        fs.rmSync(file, { force: true });
    } catch {}
  }
}

export function claimAsk(owner) {
  if (!Number.isInteger(owner.pid) || !owner.start) return false;
  // Asked already: every later call of this process stops here, so pruning runs once per process.
  if (fs.existsSync(keyFile(owner))) return false;
  pruneKeys();
  fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
  let fd;
  try {
    fd = fs.openSync(keyFile(owner), 'wx', 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST')
      console.error(`head-context: 깨우기 등록 요청을 남기지 못했습니다(${error.code || error.name}).`);
    return false;
  }
  fs.writeSync(
    fd,
    JSON.stringify({ pid: owner.pid, start: owner.start, asked_at: new Date().toISOString() }, null, 2) + '\n',
  );
  fs.closeSync(fd);
  return true;
}

// The agy that asked for registration: the nearest of `links` (a process and its ancestors,
// nearest first, { pid, start }) with a request marker of its own (claimAsk: `<pid>-<start
// hash>.json` holding that pid and start). A link whose start was read counts only with a marker
// of that start, so a marker left by an earlier process of a reused pid is passed over; a link
// whose start cannot be read (agy, from inside the Windows sandbox) counts by its pid alone.
// More than one marker for that link, or none for any link: {}.
export function askedOwner(links) {
  let names;
  try {
    names = fs.readdirSync(keyDir());
  } catch {
    return {};
  }
  for (const { pid, start } of links) {
    const marks = [];
    for (const name of names) {
      if (!name.startsWith(`${pid}-`) || !name.endsWith('.json')) continue;
      try {
        const value = JSON.parse(fs.readFileSync(path.join(keyDir(), name), 'utf8'));
        if (
          value?.pid === pid &&
          value.start &&
          (start == null || String(value.start) === start) &&
          path.basename(keyFile(value)) === name
        )
          marks.push({ pid, start: value.start });
      } catch {}
    }
    if (marks.length) return marks.length === 1 ? marks[0] : {};
  }
  return {};
}

export function writeKey(owner, { address, token }) {
  let previous;
  try {
    previous = JSON.parse(fs.readFileSync(keyFile(owner), 'utf8'));
  } catch {
    previous = {};
  }
  const { pid, start } = owner;
  const asked_at = previous.asked_at;
  const value = {
    pid,
    start,
    ...(asked_at ? { asked_at } : {}),
    address,
    token,
    registered_at: new Date().toISOString(),
  };
  fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
  const temp = `${keyFile(owner)}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, keyFile(owner));
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

export function readKey(owner) {
  try {
    const value = JSON.parse(fs.readFileSync(keyFile(owner), 'utf8'));
    if (value.pid !== owner.pid || String(value.start) !== String(owner.start)) return null;
    return value;
  } catch {
    return null;
  }
}

export function portOf(address) {
  const match = /^(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(address);
  const port = match ? Number(match[2]) : 0;
  return port >= 1 && port <= 65535 ? port : null;
}

export function holdsLock(pid, id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return false;
  try {
    const real = fs.realpathSync(lockFile(id));
    if (isLinux) {
      for (const name of fs.readdirSync(`/proc/${pid}/fd`)) {
        try {
          if (fs.readlinkSync(`/proc/${pid}/fd/${name}`) === real) return true;
        } catch {}
      }
    } else if (isMac) {
      const out = execFileSync('lsof', ['-a', '-p', String(pid), '-Fn', '--', real], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return out.split('\n').includes(`n${real}`);
    } else if (isWindows) return windowsHoldsLock(pid, real);
  } catch {}
  return false;
}

// Windows has no /proc or lsof: the built-in Restart Manager lists the processes that have a
// file open. Only the query calls are made (no RmShutdown/RmRestart). RmGetList answers
// ERROR_MORE_DATA (234) until the array is large enough.
// https://learn.microsoft.com/windows/win32/api/restartmanager/nf-restartmanager-rmgetlist
const RM_HOLDERS = String.raw`$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class HeadContextLockHolders {
  [StructLayout(LayoutKind.Sequential)]
  struct RM_UNIQUE_PROCESS { public int dwProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType;
    public uint AppStatus;
    public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmStartSession(out uint pSessionHandle, int dwSessionFlags, StringBuilder strSessionKey);
  [DllImport("rstrtmgr.dll")]
  static extern int RmEndSession(uint pSessionHandle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmRegisterResources(uint pSessionHandle, uint nFiles, string[] rgsFilenames, uint nApplications, RM_UNIQUE_PROCESS[] rgApplications, uint nServices, string[] rgsServiceNames);
  [DllImport("rstrtmgr.dll")]
  static extern int RmGetList(uint dwSessionHandle, out uint pnProcInfoNeeded, ref uint pnProcInfo, [In, Out] RM_PROCESS_INFO[] rgAffectedApps, ref uint lpdwRebootReasons);
  public static int[] Of(string file) {
    uint session;
    int rc = RmStartSession(out session, 0, new StringBuilder(33));
    if (rc != 0) throw new Win32Exception(rc);
    try {
      rc = RmRegisterResources(session, 1, new string[] { file }, 0, null, 0, null);
      if (rc != 0) throw new Win32Exception(rc);
      uint needed, count = 0, reasons = 0;
      RM_PROCESS_INFO[] found = new RM_PROCESS_INFO[0];
      for (int attempt = 1; (rc = RmGetList(session, out needed, ref count, found, ref reasons)) == 234; attempt++) {
        if (attempt == 8) throw new Win32Exception(rc);
        found = new RM_PROCESS_INFO[needed];
        count = needed;
      }
      if (rc != 0) throw new Win32Exception(rc);
      int[] pids = new int[count];
      for (int i = 0; i < count; i++) pids[i] = found[i].Process.dwProcessId;
      return pids;
    } finally {
      RmEndSession(session);
    }
  }
}
'@
[HeadContextLockHolders]::Of($env:HEAD_CONTEXT_LOCK_PATH) | ForEach-Object { $_ }
`;
// The lock path goes in through the environment, never into the script text.
export function windowsHoldsLock(pid, file, run = execFileSync) {
  try {
    const out = run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(RM_HOLDERS, 'utf16le').toString('base64')],
      {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, HEAD_CONTEXT_LOCK_PATH: file },
      },
    );
    return String(out)
      .split(/\r?\n/)
      .some((line) => line.trim() === String(pid));
  } catch {
    return false;
  }
}
