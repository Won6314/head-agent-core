import fs from 'node:fs';
import path from 'node:path';
import { ID_RE, locations, recordFile, atomicJSON, noSymlink, parsePreviousRef } from './storage.mjs';
import { pidAlive } from './liveness.mjs';
import { processStart, processBirth } from './platform.mjs';
import { maintenanceInput } from './instruction.mjs';
import { atGrain } from './turn-tail.mjs';
import { turnClosed as claudeClosed, background as claudeBackground } from '../hosts/claude/turn.mjs';
import { turnClosed as codexClosed, background as codexBackground } from '../hosts/codex/turn.mjs';
import { turnClosed as agyClosed, background as agyBackground } from '../hosts/antigravity/turn.mjs';

// A conversation's own report of where its last turn left it: the last line of its answer,
// `[[status: ask|wait|report|done | <one line>]]`, read by the app's turn-end hook and kept in
// .head/state/report/<host>-<id>.json as {host, id, active, last, owner?, tokens?, autoCompactOff?,
// background?}:
//   active — the turn running now (its start hook wrote it): {startedAt, ownerPid, ownerStart, maintenance}, or null.
//   last   — how the last turn ended: {at, outcome: ok|error|interrupted, kind, line, error?: what the app said, one
//            line}, or null.
//   owner  — {pid, start}: the app process that ran the last turn, kept after it ended.
//   tokens — the context size when the last turn ended (core/turn-tail.mjs), null when not known.
//   autoCompactOff — Claude only: whether its automatic compaction is turned off (DISABLE_AUTO_COMPACT).
//   background — Claude only: what the last turn's end left running in the background, [{id, name}]; null when the app
//            did not say (a turn that failed or was interrupted), absent when an older hook wrote the report.
// startReport and endReport are the only writers. reportOf reads it for every consumer (the managed TF's
// radar, status and board here; mobile chat and the session map elsewhere) and puts the physical state over
// it: the owner process gone, the app's own record of a turn that ended without the end hook.
// Importing this module does nothing by itself (no file, no stdin, no output, no exit), and it imports
// only by relative paths, so any copy of this plugin folder can be loaded from that folder.
const HOSTS = ['claude', 'codex', 'antigravity'];
const OUTCOMES = ['ok', 'error', 'interrupted'];
const FOOTER = /^\[\[status:\s*(ask|wait|report|done)(?:\s*\|\s*(.+?))?\s*\]\]$/i;
const LINE_MAX = 60;
const ERROR_MAX = 160;
// The last turn counts as one no hook saw when the conversation went idle this long after the file changed.
const STALE_MS = 5000;
const KEEP_MS = 30 * 86_400_000;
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
const oneLine = (text) =>
  String(text ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
// What the report says beside the turn itself, as given or as it was (an older file has none of it).
const facts = (was, given) =>
  Object.fromEntries(
    ['owner', 'tokens', 'autoCompactOff']
      .map((key) => [key, given[key] !== undefined ? given[key] : was[key]])
      .filter(([, value]) => value !== undefined),
  );
// Whether Claude Code's automatic compaction is off for this process.
export const autoCompactOff = (env = process.env) => /^(1|true)$/i.test(env.DISABLE_AUTO_COMPACT || '');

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

// An input that only restores the conversation after mobile chat compacted or cleared it (core/instruction.mjs).
export { maintenanceInput };

const errorLine = (text) => Array.from(oneLine(text)).slice(0, ERROR_MAX).join('');
// The first previous conversation with a last report, or null. Each is named as core/storage.mjs parsePreviousRef
// reads it: a bare id is this app's, one of another app carries its host.
function inherited(project, host, id, previous) {
  for (const from of [previous].flat()) {
    const ref = parsePreviousRef(from, host);
    if (!ref || !HOSTS.includes(ref.host) || (ref.host === host && ref.id === id)) continue;
    const report = readReport(reportFile(project, ref.host, ref.id), ref.host, ref.id)?.value;
    if (report?.last) return report;
  }
  return null;
}

// The start hook: the turn running now. owner: the app process that runs the conversation ({pid, start});
// without its pid nothing is written (a turn left open with no owner to check would never end).
// previous: the conversation a /clear or a handoff replaced with this one (a ref, or a list of them, nearest first). While this
// one has no last report of its own it goes on from that one's.
export function startReport(project, { host, id, text, owner, autoCompactOff, previous } = {}) {
  if (!kept(project) || !id || !owner?.pid) return;
  const maintenance = (typeof text === 'string' && text.trim() === '/compact') || maintenanceInput(text);
  const file = reportFile(project, host, id);
  const was = readReport(file, host, id)?.value || blank(host, id);
  const start = owner.start == null ? null : String(owner.start);
  const prior = was.last ? null : inherited(project, host, id, previous);
  // A Codex /clear can fail before the first token_count of the new rollout.
  const handed = prior?.host === 'codex' ? prior.tokens : undefined;
  const tokens = host === 'codex' && maintenance ? was.tokens ?? handed : was.tokens;
  atomicJSON(file, {
    host,
    id,
    active: { startedAt: Date.now(), ownerPid: owner.pid, ownerStart: start, maintenance },
    last: was.last ?? prior?.last ?? null,
    ...facts(was, { owner: { pid: owner.pid, start }, tokens, autoCompactOff }),
  });
}
// The app process that ran the conversation's last turn ({pid, start}), or null when its report names none.
export const reportOwner = (project, { host, id }) =>
  (kept(project) && readReport(reportFile(project, host, id), host, id)?.value.owner) || null;

// The end hook: outcome ok (text: the answer, its status line read), error or interrupted. tokens, error ({at, text}:
// the last error the turn did not get over) and acted come from core/turn-tail.mjs, all left out when it could not
// be read; an error of this turn makes the outcome error whatever the hook said. A turn that only restored
// (maintenance: ended well, nothing done) keeps the last report as it was, whatever its status line says of the
// restoring; one that failed or acted, or that has no last report to keep, is a report of its own. The file is
// written again all the same (its mtime says a hook saw the turn).
export function endReport(
  project,
  { host, id, outcome, text, maintenanceHint, tokens = null, error = null, acted = false, autoCompactOff, background } = {},
) {
  if (!kept(project) || !id) return;
  if (!OUTCOMES.includes(outcome)) throw new Error(`턴 결과가 유효하지 않습니다: ${outcome}`);
  const file = reportFile(project, host, id);
  const was = readReport(file, host, id)?.value || blank(host, id);
  // An error the app gives with the end itself is at Infinity: this turn's, whatever start was recorded.
  const since = was.active ? atGrain(host, was.active.startedAt) : Infinity;
  const failed = error && error.at >= since ? error : null;
  if (outcome === 'ok' && failed) outcome = 'error';
  const said = outcome === 'ok' ? parseStatusFooter(text) : { kind: null, line: null };
  const why = outcome === 'error' && failed ? errorLine(failed.text) : '';
  if (host === 'codex' && failed && !(tokens > 0)) tokens = was.tokens ?? null;
  const maintenance = was.active?.maintenance === true || maintenanceHint === true;
  const restoredOnly = maintenance && outcome === 'ok' && !acted && Boolean(was.last);
  const last = restoredOnly
    ? was.last
    : { at: Date.now(), outcome, kind: said.kind, line: said.line, ...(why ? { error: why } : {}) };
  atomicJSON(file, {
    host,
    id,
    active: null,
    last,
    ...facts(was, { tokens, autoCompactOff }),
    ...(background === undefined ? {} : { background }),
  });
}
// Claude's background_tasks of a turn's end as the report keeps them; null when the app gave none.
export const backgroundTasks = (given) =>
  Array.isArray(given)
    ? given.map((t) => ({ id: String(t?.id), name: oneLine(t?.description || t?.command || t?.id) }))
    : null;
// What a conversation still runs in the background while its turn rests, by name: [] for nothing, null when that
// cannot be told. Nothing outlives the app process that ran its last turn.
export function backgroundOf(project, { host, id }) {
  if (reportOf(project, { host, id })?.alive === false) return [];
  if (host === 'codex') return codexBackground(project, id);
  if (host === 'antigravity') return agyBackground(project, id);
  const read = readReport(reportFile(project, host, id), host, id);
  if (!read || read.value.active || !Array.isArray(read.value.background)) return null;
  return claudeBackground(project, id, { tasks: read.value.background, since: read.mtimeMs });
}
// Why backgroundOf could not tell.
export function backgroundUnknown(project, { host, id }) {
  if (host !== 'claude') return '대화 기록이나 프로세스를 읽지 못함';
  const value = readReport(reportFile(project, host, id), host, id)?.value;
  return !value || (!value.active && value.background === undefined) ? '옛 훅' : '턴이 오류나 중단으로 끝남';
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
    if (value === 'ok' || value === 'interrupted') return { outcome: value };
    return value?.outcome === 'error' && value.error ? value : null;
  } catch {
    return null;
  }
}

// One conversation's report as it stands: {running, maintenance, last, alive, tokens, autoCompactOff}, or null (no report, a broken one, a bad
// argument, any failure: the consumer goes on as it did without reports). Never writes.
// alive: whether the app process of the last turn is there; null, like tokens and autoCompactOff, when not known.
// idleSince (optional): when the consumer saw the conversation go idle. A report not written within 5 seconds of
// that was not written for its last turn: that last is given as unknown (derived 'stale').
// A turn still open in the file has ended when its owner is gone (derived 'dead', an error) or when the app's own
// record says it ended (derived 'closed'): Codex and Antigravity read their record first, Claude its owner first.
export function reportOf(project, { host, id, idleSince } = {}) {
  try {
    if (!HOSTS.includes(host) || typeof id !== 'string' || !ID_RE.test(id)) return null;
    if (typeof project !== 'string' || !path.isAbsolute(project)) return null;
    const read = readReport(reportFile(project, host, id), host, id);
    if (!read) return null;
    const { active, last, owner, tokens, autoCompactOff } = read.value;
    const known = {
      alive: owner?.pid ? !ownerDead(host, { ownerPid: owner.pid, ownerStart: owner.start }) : null,
      tokens: tokens ?? null,
      autoCompactOff: autoCompactOff ?? null,
    };
    if (active === null) {
      if (Number.isFinite(idleSince) && idleSince - read.mtimeMs > STALE_MS)
        return {
          running: false,
          maintenance: false,
          last: { at: null, outcome: 'ok', kind: null, line: null, derived: 'stale' },
          ...known,
        };
      return { running: false, maintenance: false, last, ...known };
    }
    let ended = null;
    const closed = () => {
      const value = closedBy(host, project, id, active);
      if (value) ended = { derived: 'closed', ...value };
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
        // A restoring turn that ended by itself did no more than restore, as far as can be told: the last report
        // stays, when there is one (as endReport).
        last:
          maintenance && ended.outcome === 'ok' && last
            ? last
            : {
                at: ended.at ?? null,
                outcome: ended.outcome,
                kind: null,
                line: null,
                derived: ended.derived,
                ...(ended.error ? { error: errorLine(ended.error) } : {}),
              },
        ...known,
        tokens: ended.tokens ?? known.tokens,
      };
    return { running: !maintenance, maintenance, last, ...known };
  } catch {
    return null;
  }
}

// A new conversation's start: reports and context sizes (core/turn-tail.mjs) not changed for 30 days go (a
// conversation asleep or gone keeps its last report on the board until then). Only regular .json files; one that
// fails is skipped.
export function pruneReports(project) {
  if (!kept(project)) return;
  const before = Date.now() - KEEP_MS;
  for (const kind of ['report', 'turn-tail']) {
    const dir = noSymlink(path.join(locations(project).state, kind));
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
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
}
