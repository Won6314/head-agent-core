import fs from 'node:fs';
import path from 'node:path';
import { locations, recordFile, atomicJSON, readLoose } from './storage.mjs';
import { locked, hold } from './lock.mjs';
import { maintenanceInput } from './instruction.mjs';
import { usageOf as claudeUsage, USAGE_LINE as CLAUDE_LINE } from '../hosts/claude/turn.mjs';
import { usageOf as codexUsage, USAGE_LINE as CODEX_LINE } from '../hosts/codex/turn.mjs';
import { usageOf as agyUsage, USAGE_LINE as AGY_LINE } from '../hosts/antigravity/turn.mjs';

// How far a conversation's context has grown since its last save or notice, read from the app's own record of it
// and kept in .head/state/turn-tail/<host>-<id>.json:
//   transcript, offset — the record file and how far it was read;
//   current — the context size (tokens) of the last call; anchor — the size at the last save or notice;
//   savedAt — when this conversation last wrote a record (epoch ms), until the call that saved is found (pending);
//   lastSaveCall — {at, tokens} of the last call that asked for a save;
//   error — {at, text} of the last error no later call got over; acted — this turn did more than read to restore;
//   seen — {context, root, pins: {path: hash}}: the fixed documents last put into this conversation;
//   notice, told — the wiki notice waiting for the next turn, and the last one given.
// This module is the only writer. A hook takes the file's lock for at most 0.5 seconds and goes without on a miss.
export const GROWTH = 100_000;
const SAVE_WINDOW = 120_000;
const SAVE_LATE = 5000;
const TRIES = 5;
const WAIT_MS = 100;
const BACKFILL_MIN = 256 * 1024;
const BACKFILL_MAX = 16 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
// Asked when used, not at load: these modules and this one may be loaded in either order.
const HOSTS = {
  claude: () => ({ usageOf: claudeUsage, line: CLAUDE_LINE }),
  codex: () => ({ usageOf: codexUsage, line: CODEX_LINE }),
  antigravity: () => ({ usageOf: agyUsage, line: AGY_LINE }),
};

const kept = (project) =>
  typeof project === 'string' && path.isAbsolute(project) && fs.existsSync(path.join(project, '.head'));
export const tailFile = (project, host, id) => recordFile(locations(project).state, 'turn-tail', id, host);
const blank = (host, id) => ({
  host,
  id,
  transcript: null,
  offset: 0,
  current: null,
  anchor: null,
  savedAt: null,
  lastSaveCall: null,
  error: null,
  acted: false,
  seen: null,
  notice: null,
  told: null,
});
const readState = (file, host, id) => ({ ...blank(host, id), ...readLoose(file), host, id });

// A record's times are whole seconds in Antigravity: a time of ours is compared at that grain.
export const atGrain = (host, ms) => (host === 'antigravity' ? Math.floor(ms / 1000) * 1000 : ms);

// The state after `rows` (usageOf's, in the order of the record). Pure.
export function fold(state, rows) {
  const s = { ...state };
  const codex = s.host === 'codex';
  const since = s.savedAt === null ? null : atGrain(s.host, s.savedAt);
  // Of several save calls in one stretch the last one before the save counts.
  const target = since === null || codex ? -1 : rows.findLastIndex((r) => r.saveCall && r.at <= since);
  const inWindow = () => s.lastSaveCall && s.lastSaveCall.at <= since && since - s.lastSaveCall.at <= SAVE_WINDOW;
  const settle = (tokens) => {
    s.anchor = tokens;
    s.savedAt = null;
    s.lastSaveCall = null;
  };
  rows.forEach((row, i) => {
    if (row.acted) s.acted = true;
    if (row.error) s.error = { at: row.at, text: row.error };
    if (row.compact) {
      s.anchor = s.current = s.lastSaveCall = null;
      if (since !== null && row.at >= since) s.savedAt = null;
      return;
    }
    const tokens = row.tokens;
    if (!(tokens > 0)) return;
    if (!row.error) s.error = null;
    if (row.saveCall) s.lastSaveCall = { at: row.at, tokens };
    if (s.savedAt !== null && codex && row.at >= since) {
      settle(tokens);
      s.current = tokens;
      return;
    }
    if (s.savedAt !== null && !codex && i >= target) {
      if (row.saveCall || inWindow()) {
        settle(s.lastSaveCall.tokens);
        s.current = Math.max(s.current ?? 0, tokens);
        return;
      }
      if (row.at > since + SAVE_LATE) settle(s.current ?? tokens);
    }
    s.current = tokens;
    if (s.anchor === null || tokens < s.anchor) s.anchor = tokens;
  });
  if (s.savedAt !== null && !codex && inWindow()) settle(s.lastSaveCall.tokens);
  return s;
}

// How much the context grew since the last save or notice; 0 when that is not known. A save whose call has not
// been read yet counts from the size now.
export function growth(state) {
  const { anchor, current, savedAt } = state;
  const from = savedAt === null ? anchor : Math.max(anchor ?? 0, current ?? 0);
  return from === null || current === null ? 0 : current - from;
}

const parsed = (host, id, lines) => {
  const { usageOf, line } = HOSTS[host]();
  return lines.flatMap((text) => {
    if (!line.test(text)) return [];
    let row;
    try {
      row = JSON.parse(text);
    } catch {
      return [];
    }
    const usage = usageOf(row, id);
    return usage && Number.isFinite(usage.at) ? [usage] : [];
  });
};
// The whole lines from `offset` on, and where the last of them ends.
function linesFrom(fd, offset, size) {
  const lines = [];
  let rest = Buffer.alloc(0),
    at = offset;
  while (at < size) {
    const chunk = Buffer.alloc(Math.min(CHUNK, size - at));
    const n = fs.readSync(fd, chunk, 0, chunk.length, at);
    if (!n) break;
    at += n;
    const data = Buffer.concat([rest, chunk.subarray(0, n)]);
    const end = data.lastIndexOf(10);
    if (end >= 0) lines.push(...data.toString('utf8', 0, end).split('\n'));
    rest = data.subarray(end + 1);
  }
  return { lines, offset: at - rest.length };
}
// A conversation without a state (or whose record is another file now, or a shorter one): what its last calls
// say, read from the end. Its size now is where the count begins, so one long already does not ring at once.
function begin(state, fd, size, transcript) {
  const { host, id, seen, notice, told, savedAt } = state;
  const fresh = { ...blank(host, id), seen, notice, told, savedAt, transcript };
  for (let bytes = BACKFILL_MIN; ; bytes *= 4) {
    const from = Math.max(0, size - Math.min(bytes, BACKFILL_MAX));
    const read = linesFrom(fd, from, size);
    if (from > 0) read.lines.shift(); // cut
    const rows = parsed(host, id, read.lines);
    const whole = from === 0 || bytes >= BACKFILL_MAX;
    if (!whole && !rows.some((r) => r.compact || r.tokens > 0)) continue;
    const next = { ...fold(fresh, rows), offset: read.offset, acted: false };
    return savedAt === null ? { ...next, anchor: next.current, lastSaveCall: null } : next;
  }
}
// The state brought up to the end of the record.
function catchUp(state, transcript) {
  if (!transcript) return state;
  let fd;
  try {
    fd = fs.openSync(transcript, 'r');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return state.transcript === transcript ? state : { ...state, transcript, offset: 0 };
  }
  try {
    const size = fs.fstatSync(fd).size;
    if (state.transcript !== transcript || size < state.offset) return begin(state, fd, size, transcript);
    const { lines, offset } = linesFrom(fd, state.offset, size);
    return { ...fold(state, parsed(state.host, state.id, lines)), offset };
  } finally {
    fs.closeSync(fd);
  }
}

// fn(state) → the state to write, or null for none; the state it gave. A hook waits at most 0.5 seconds for the
// lock (undefined on a miss); a tool waits as every tool does.
function change(project, { host, id }, fn, { tool = false } = {}) {
  if (!kept(project) || !id || !Object.hasOwn(HOSTS, host)) return undefined;
  const file = tailFile(project, host, id);
  const run = () => {
    const next = fn(readState(file, host, id));
    if (next) atomicJSON(file, next);
    return next;
  };
  if (tool) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return locked(file, run);
  }
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAIT_MS);
    const held = hold(file);
    if (!held) continue;
    try {
      return run();
    } finally {
      held.release();
    }
  }
  return undefined;
}

// A turn starts: how many tokens to tell the conversation it grew by, or 0. The count starts again from here before
// anything is said: a notice that fails to go out is missed once, never repeated on every turn. An input that only
// compacts or restores is not told; the next turn is.
export function beginTurn(project, { host, id, transcript, text }) {
  const quiet = (typeof text === 'string' && text.trim() === '/compact') || maintenanceInput(text);
  let grown = 0;
  change(project, { host, id }, (state) => {
    const next = { ...catchUp(state, transcript), acted: false };
    if (quiet || growth(next) < GROWTH) return next;
    grown = growth(next);
    return { ...next, anchor: next.current };
  });
  return grown;
}
// A turn ended: {tokens, error, acted} for its report (core/self-report.mjs); null when the state was held.
export function endTurn(project, { host, id, transcript }) {
  const state = change(project, { host, id }, (was) => catchUp(was, transcript));
  return state ? { tokens: state.current, error: state.error, acted: state.acted } : null;
}
// The conversation wrote a new record (core/sessions.mjs save): the call that did is found at the next read.
export const markSaved = (project, { host, id, at = Date.now() }) =>
  change(project, { host, id }, (state) => ({ ...state, savedAt: at }), { tool: true });
// The fixed documents just put into the conversation: only the ones given change.
export const markSeen = (project, { host, id }, seen, { tool = false } = {}) =>
  change(project, { host, id }, (state) => ({ ...state, seen: { ...state.seen, ...seen } }), { tool });
export const readSeen = (project, { host, id }) =>
  (kept(project) && id && readLoose(tailFile(project, host, id))?.seen) || null;
