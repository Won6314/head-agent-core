import fs from 'node:fs';
import path from 'node:path';
import { locations, recordFile, atomicJSON, noSymlink } from './storage.mjs';
import { pidAlive } from './liveness.mjs';
import { processStart, processBirth } from './platform.mjs';
import { turnClosed as claudeClosed } from '../hosts/claude/turn.mjs';
import { turnClosed as codexClosed } from '../hosts/codex/turn.mjs';
import { turnClosed as agyClosed } from '../hosts/antigravity/turn.mjs';

// A conversation's own report of where its last turn left it: the last line of its answer,
// `[[status: ask|wait|report|done | <one line>]]`, read by the app's turn-end hook and kept in
// .head/state/report/<host>-<id>.json as {host, id, active, last}:
//   active — the turn running now (its start hook wrote it): {startedAt, ownerPid, ownerStart, maintenance}, or null.
//   last   — how the last turn ended: {at, outcome: ok|error|interrupted, kind, line}, or null.
// startReport and endReport are the only writers. reportOf reads it for every consumer (the managed TF's
// radar, status and board here; mobile chat and the session map elsewhere) and puts the physical state over
// it: the owner process gone, the app's own record of a turn that ended without the end hook.
// Importing this module does nothing by itself (no file, no stdin, no output, no exit), and it imports
// only by relative paths, so any copy of this plugin folder can be loaded from that folder.
const HOSTS = ['claude', 'codex', 'antigravity'];
const ID = /^[A-Za-z0-9_-]+$/;
const OUTCOMES = ['ok', 'error', 'interrupted'];
const FOOTER = /^\[\[status:\s*(ask|wait|report|done)(?:\s*\|\s*(.+?))?\s*\]\]$/i;
const LINE_MAX = 60;
// The last turn counts as one no hook saw when the conversation went idle this long after the file changed.
const STALE_MS = 5000;
const KEEP_MS = 30 * 86_400_000;
// Mobile chat's automatic inputs that only restore (its compact-input.js owns these two marks).
const AUTO_INPUT = '(자동 입력 · ';
const RESTORE_ONLY = '복원만 해라';
const CLOSED = { claude: claudeClosed, codex: codexClosed, antigravity: agyClosed };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Only a project with a .head folder keeps reports.
const kept = (project) =>
  typeof project === 'string' && path.isAbsolute(project) && fs.existsSync(path.join(project, '.head'));
const reportFile = (project, host, id) => recordFile(locations(project).state, 'report', id, host);
const wellFormed = (v, host, id) =>
  isObject(v) &&
  v.host === host &&
  v.id === id &&
  (v.active === null || (isObject(v.active) && Number.isFinite(v.active.startedAt))) &&
  (v.last === null || (isObject(v.last) && OUTCOMES.includes(v.last.outcome)));
// The file and its mtime; null when it is missing, unreadable, not JSON or not of the report's shape.
function readReport(file, host, id) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const mtimeMs = fs.fstatSync(fd).mtimeMs;
    const value = JSON.parse(fs.readFileSync(fd, 'utf8'));
    return wellFormed(value, host, id) ? { value, mtimeMs } : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
const blank = (host, id) => ({ host, id, active: null, last: null });

// The status line at the end of an answer. Only the last non-blank line counts, and not inside a code fence.
// clean: the answer without that line (and one blank line before it).
export function parseStatusFooter(text) {
  if (typeof text !== 'string') return { kind: null, line: null, clean: '' };
  try {
    const lines = text.split(/\r?\n/);
    const fenced = [];
    let fence = null;
    for (const l of lines) {
      const t = l.trimStart();
      if (fence === null) {
        const open = /^(`{3,}|~{3,})/.exec(t);
        if (open) fence = open[1][0];
        fenced.push(Boolean(open));
      } else {
        fenced.push(true);
        if (t.startsWith(fence.repeat(3))) fence = null;
      }
    }
    let i = lines.length - 1;
    while (i >= 0 && lines[i].trim() === '') i--;
    if (i < 0 || fenced[i]) return { kind: null, line: null, clean: text };
    const m = FOOTER.exec(lines[i].trim());
    if (!m) return { kind: null, line: null, clean: text };
    const said = (m[2] ?? '')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const before = lines.slice(0, i);
    if (before.length && before.at(-1).trim() === '') before.pop();
    return {
      kind: m[1].toLowerCase(),
      line: Array.from(said).slice(0, LINE_MAX).join('') || null,
      clean: before.join('\n'),
    };
  } catch {
    return { kind: null, line: null, clean: text };
  }
}

// An input that only restores the conversation after mobile chat compacted or cleared it: a maintenance turn.
export const maintenanceInput = (text) => {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  return t.startsWith(AUTO_INPUT) && t.includes(RESTORE_ONLY);
};

// The start hook: the turn running now. owner: the app process that runs the conversation ({pid, start});
// without its pid nothing is written (a turn left open with no owner to check would never end).
export function startReport(project, { host, id, text, owner } = {}) {
  if (!kept(project) || !id || !owner?.pid) return;
  const maintenance = (typeof text === 'string' && text.trim() === '/compact') || maintenanceInput(text);
  const file = reportFile(project, host, id);
  const was = readReport(file, host, id)?.value || blank(host, id);
  atomicJSON(file, {
    host,
    id,
    active: {
      startedAt: Date.now(),
      ownerPid: owner.pid,
      ownerStart: owner.start == null ? null : String(owner.start),
      maintenance,
    },
    last: was.last,
  });
}

// The end hook: outcome ok (text: the answer, its status line read), error or interrupted. A maintenance turn
// keeps the last report as it was; the file is written again all the same (its mtime says a hook saw the turn).
export function endReport(project, { host, id, outcome, text, maintenanceHint } = {}) {
  if (!kept(project) || !id) return;
  if (!OUTCOMES.includes(outcome)) throw new Error(`턴 결과가 유효하지 않습니다: ${outcome}`);
  const file = reportFile(project, host, id);
  const was = readReport(file, host, id)?.value || blank(host, id);
  let last = was.last;
  if (!(was.active?.maintenance === true || maintenanceHint === true)) {
    if (outcome === 'ok') {
      const f = parseStatusFooter(text);
      last = { at: Date.now(), outcome: 'ok', kind: f.kind, line: f.line };
    } else last = { at: Date.now(), outcome, kind: null, line: null };
  }
  atomicJSON(file, { host, id, active: null, last });
}

// The owner process recorded at the start is gone: its pid does not answer, or the pid is another process now
// (its start time read the way it was recorded differs; not compared when either is unknown).
function ownerDead(host, active) {
  if (!pidAlive(active.ownerPid)) return true;
  if (active.ownerStart == null) return false;
  const now = host === 'antigravity' ? processBirth(active.ownerPid) : processStart(active.ownerPid);
  return now != null && String(now) !== String(active.ownerStart);
}
function closedBy(host, project, id, active) {
  try {
    const value = CLOSED[host](project, id, active);
    return value === 'ok' || value === 'interrupted' ? value : null;
  } catch {
    return null;
  }
}

// One conversation's report as it stands: {running, maintenance, last}, or null (no report, a broken one, a bad
// argument, any failure: the consumer goes on as it did without reports). Never writes.
// idleSince (optional): when the consumer saw the conversation go idle. A report not written within 5 seconds of
// that was not written for its last turn: that last is given as unknown (derived 'stale').
// A turn still open in the file has ended when its owner is gone (derived 'dead', an error) or when the app's own
// record says it ended (derived 'closed'): Codex and Antigravity read their record first, Claude its owner first.
export function reportOf(project, { host, id, idleSince } = {}) {
  try {
    if (!HOSTS.includes(host) || typeof id !== 'string' || !ID.test(id)) return null;
    if (typeof project !== 'string' || !path.isAbsolute(project)) return null;
    const read = readReport(reportFile(project, host, id), host, id);
    if (!read) return null;
    const { active, last } = read.value;
    if (active === null) {
      if (Number.isFinite(idleSince) && idleSince - read.mtimeMs > STALE_MS)
        return {
          running: false,
          maintenance: false,
          last: { at: null, outcome: 'ok', kind: null, line: null, derived: 'stale' },
        };
      return { running: false, maintenance: false, last };
    }
    let ended = null;
    const closed = () => {
      const value = closedBy(host, project, id, active);
      if (value) ended = { derived: 'closed', outcome: value };
    };
    const dead = () => {
      if (ownerDead(host, active)) ended = { derived: 'dead', outcome: 'error' };
    };
    if (host === 'claude') {
      dead();
      if (!ended) closed();
    } else {
      closed();
      if (!ended) dead();
    }
    const maintenance = active.maintenance === true;
    if (ended)
      return {
        running: false,
        maintenance: false,
        last: maintenance
          ? last
          : { at: null, outcome: ended.outcome, kind: null, line: null, derived: ended.derived },
      };
    return { running: !maintenance, maintenance, last };
  } catch {
    return null;
  }
}

// A new conversation's start: reports not changed for 30 days go (a conversation asleep or gone keeps its
// last report on the board until then). Only regular .json files; one that fails is skipped.
export function pruneReports(project) {
  if (!kept(project)) return;
  const dir = noSymlink(path.join(locations(project).state, 'report'));
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const before = Date.now() - KEEP_MS;
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const file = path.join(dir, name);
      const stat = fs.lstatSync(file);
      if (stat.isFile() && stat.mtimeMs < before) fs.unlinkSync(file);
    } catch {
      /* skipped: the next start tries again */
    }
  }
}
