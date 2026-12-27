import fs from 'node:fs';
import path from 'node:path';
import { locations, recordFile, atomicJSON, readLoose } from './storage.mjs';
import { locked, hold } from './lock.mjs';
import { maintenanceInput } from './instruction.mjs';
import { checkWiki, noticeOf } from './wiki.mjs';
import { usageOf as claudeUsage, USAGE_LINE as CLAUDE_LINE, recordOf as claudeRecord } from '../hosts/claude/turn.mjs';
import { usageOf as codexUsage, USAGE_LINE as CODEX_LINE, recordOf as codexRecord } from '../hosts/codex/turn.mjs';
import { usageOf as agyUsage, USAGE_LINE as AGY_LINE, recordOf as agyRecord } from '../hosts/antigravity/turn.mjs';

// How far a conversation's context has grown since its last save or notice, read from the app's own record of it
// and kept in .head/state/turn-tail/<host>-<id>.json:
//   transcript, offset — the record file and how far it was read;
//   current — the context size (tokens) of the last call; anchor — the size at the last save or notice;
//   savedAt — when this conversation last wrote a record (epoch ms), until the call that saved is found (pending);
//   lastSaveCall — {at, tokens} of the last call that asked for a save;
//   error — {at, text} of the last error no later call got over; acted — this turn did more than read to restore;
//   seen — {context, doc, root, pins: {path: hash}}: the fixed documents last put into this conversation (doc: the
//     document of its work branch, null where there is none);
//   pendingFixed — an Antigravity load or create left the fixed documents for the next invocation;
//   notice — what was wrong with the open wiki when the last turn ended, waiting for the next one: {session, wiki,
//     print, text, once} (core/wiki.mjs noticeOf); told — the ones this conversation was given: [{session, wiki, print}];
//   aim — {session, branch, count}: the turns started and records saved on a branch with a goal since the goal last
//     went into the conversation; null elsewhere. askedDoc — it was told once that its branch has no document;
//   wikiSyncPending — the last turn's end could not index the wiki (its lock was held): the next turn does.
// No other lock is waited for while a state is held.
// This module is the only writer. A hook takes the file's lock for at most 0.5 seconds and goes without on a miss.
export const GROWTH = 100_000;
const REMIND_EVERY = 20; // turns and saves
const SAVE_WINDOW = 120_000;
const SAVE_LATE = 5000;
const TRIES = 5;
const WAIT_MS = 100;
const BACKFILL_MIN = 256 * 1024;
const BACKFILL_MAX = 16 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
// Asked when used, not at load: these modules and this one may be loaded in either order.
const HOSTS = {
  claude: () => ({ usageOf: claudeUsage, line: CLAUDE_LINE, recordOf: claudeRecord }),
  codex: () => ({ usageOf: codexUsage, line: CODEX_LINE, recordOf: codexRecord }),
  antigravity: () => ({ usageOf: agyUsage, line: AGY_LINE, recordOf: agyRecord }),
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
  pendingFixed: false,
  notice: null,
  told: [],
  wikiSyncPending: false,
  aim: null,
  askedDoc: false,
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
  const { host, id, seen, pendingFixed, notice, told, wikiSyncPending, aim, askedDoc, savedAt } = state;
  const carried = { seen, pendingFixed, notice, told, wikiSyncPending, aim, askedDoc, savedAt };
  const fresh = { ...blank(host, id), ...carried, transcript };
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

// Whether the conversation did something a save would keep after `since` (epoch ms): true, false, or null when its
// record is not there or does not reach back to `since` in its last BACKFILL_MAX bytes. Read from the record itself,
// never from the state above: an older hook moves that state's offset without knowing of worked.
export function workedAfter(project, { host, id, since }) {
  let fd;
  try {
    fd = fs.openSync(HOSTS[host]().recordOf(project, id), 'r');
  } catch {
    return null;
  }
  try {
    const size = fs.fstatSync(fd).size,
      from = atGrain(host, since);
    for (let bytes = BACKFILL_MIN; ; bytes *= 4) {
      const start = Math.max(0, size - Math.min(bytes, BACKFILL_MAX));
      const { lines } = linesFrom(fd, start, size);
      if (start > 0) lines.shift(); // cut
      const rows = parsed(host, id, lines);
      if (rows.some((r) => r.worked && (r.began ?? r.at) > from)) return true;
      if (start === 0 || rows.some((r) => r.at <= from)) return false;
      if (bytes >= BACKFILL_MAX) return null;
    }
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

const sameWiki = (a, b) => Boolean(a && b && a.session === b.session && a.wiki === b.wiki);
const saidOnce = (state, notice) => (sameWiki(state.notice, notice) ? state.notice.once || [] : []);
const given = (state, { session, wiki, print }) => {
  const was = (state.told || []).filter((t) => !(sameWiki(t, { session, wiki }) && t.print === print));
  return { ...state, told: [...was, { session, wiki, print }] };
};
// A check of the open wiki (core/wiki.mjs checkWiki; null: none is open) kept for the next turn. The same set of
// problems is given to a conversation once; what is said once and was not given yet stays with it.
function waiting(state, check) {
  const next = { ...state, wikiSyncPending: false };
  if (!check) return next;
  const notice = noticeOf(check, saidOnce(state, check)),
    told = (state.told || []).some((t) => sameWiki(t, notice) && t.print === notice.print);
  return { ...next, notice: notice.text && (notice.once.length || !told) ? notice : null };
}
// The wiki notice waiting for this turn, given once and only while the wiki it is about is the one open; an index
// put off at the last turn's end is made first. '' for none.
function wikiNotice(project, who, state, openWiki) {
  const wiki = openWiki();
  const check = state.wikiSyncPending ? wiki && checkWiki(project, wiki, { hook: true }) : undefined;
  let text = '';
  change(project, who, (now) => {
    const next = check === undefined ? now : waiting(now, check),
      notice = next.notice;
    text = '';
    if (!notice || !sameWiki(notice, wiki)) return { ...next, notice: null };
    text = notice.text;
    return { ...given(next, notice), notice: null };
  });
  return text;
}

// The count of a turn or a save on the branch with a goal the conversation is on ({session, branch}; null: none,
// undefined: not known, or not to be counted): {aim: what the state keeps, remind: whether the goal is said again now}.
// reset: the goal goes in with this turn or save by other means.
function counted({ aim: was }, { aim, reset = false }) {
  if (aim === undefined) return { aim: was, remind: false };
  if (!aim) return { aim: null, remind: false };
  const { session, branch } = aim,
    same = was?.session === session && was.branch === branch,
    count = reset ? 0 : (same ? was.count : 0) + 1,
    remind = count >= REMIND_EVERY;
  return { aim: { session, branch, count: remind ? 0 : count }, remind };
}
// An input that only compacts or restores: no turn of the work.
export const quietInput = (text) => (typeof text === 'string' && text.trim() === '/compact') || maintenanceInput(text);

// A turn starts: {grown: how many tokens to tell the conversation it grew by, or 0, notice: the wiki notice, or '',
// remind: whether to remind it of its goal (aim, reset: counted)}.
// The count starts again from here before anything is said: a notice that fails to go out is missed once, never
// repeated on every turn. An input that only compacts or restores is told nothing; the next turn is.
// openWiki: the wiki open where the conversation is (core/wiki.mjs activeWiki), asked only when something waits.
export function beginTurn(project, { host, id, transcript, text, openWiki = () => null, aim, reset }) {
  const quiet = quietInput(text);
  let grown = 0,
    remind = false,
    notice = '';
  const state = change(project, { host, id }, (state) => {
    const next = { ...catchUp(state, transcript), acted: false };
    if (quiet) return next;
    ({ aim: next.aim, remind } = counted(next, { aim, reset }));
    if (growth(next) < GROWTH) return next;
    grown = growth(next);
    return { ...next, anchor: next.current };
  });
  if (!quiet && (state?.notice || state?.wikiSyncPending))
    try {
      notice = wikiNotice(project, { host, id }, state, openWiki);
    } catch (error) {
      console.error(`head-context: ${error.message}`); // the growth found above is still told
    }
  return { grown, notice, remind };
}
// A turn ended: {tokens, error, acted} for its report (core/self-report.mjs); null when the state was held.
export function endTurn(project, { host, id, transcript }) {
  const state = change(project, { host, id }, (was) => catchUp(was, transcript));
  return state ? { tokens: state.current, error: state.error, acted: state.acted } : null;
}
// A turn ended with a wiki open (null: none): it is indexed, and what is wrong with it waits for the next turn.
export function endWiki(project, { host, id }, wiki) {
  if (!wiki) return;
  const check = checkWiki(project, wiki, { hook: true });
  change(project, { host, id }, (state) => (check ? waiting(state, check) : { ...state, wikiSyncPending: true }));
}
// The open wiki (null: none) indexed as a conversation is given its context: what is wrong with it, said here even
// when it was before, and nothing left waiting. '' for nothing.
export function startWiki(project, { host, id }, wiki, { tool = false } = {}) {
  if (!wiki) return '';
  const check = checkWiki(project, wiki, { hook: !tool });
  if (!check) {
    console.error('head-context: 위키 잠금을 얻지 못해 색인하지 않았습니다.');
    return '';
  }
  let { text } = noticeOf(check);
  change(
    project,
    { host, id },
    (state) => {
      const notice = noticeOf(check, saidOnce(state, check));
      text = notice.text;
      return { ...(text ? given(state, notice) : state), notice: null, wikiSyncPending: false };
    },
    { tool },
  );
  return text;
}
// The conversation wrote a new record (core/sessions.mjs save): the call that did is found at the next read.
// {remind: whether to remind it of its goal (aim, reset: counted), askDoc: whether to tell it that the branch it saved
// on has no document (undocumented), once in a conversation}.
export function markSaved(project, { host, id, at = Date.now() }, { aim, reset, undocumented = false } = {}) {
  let remind = false,
    askDoc = false;
  change(
    project,
    { host, id },
    (state) => {
      const count = counted(state, { aim, reset });
      remind = count.remind;
      askDoc = undocumented && !state.askedDoc;
      return { ...state, savedAt: at, aim: count.aim, askedDoc: state.askedDoc || askDoc };
    },
    { tool: true },
  );
  return { remind, askDoc };
}
// The fixed documents just put into the conversation: only the ones given change. The goal of its branch is among them,
// so the count starts again.
export const markSeen = (project, who, seen, { tool = false, pendingFixed } = {}) =>
  change(
    project,
    who,
    (state) => ({
      ...state,
      seen: { ...state.seen, ...seen },
      pendingFixed: pendingFixed ?? state.pendingFixed,
      aim: null,
    }),
    { tool },
  );
export function readFixedState(project, { host, id }) {
  const state = kept(project) && id && readLoose(tailFile(project, host, id));
  return { seen: state?.seen || null, pendingFixed: state?.pendingFixed === true };
}
export const readSeen = (project, who) => readFixedState(project, who).seen;
