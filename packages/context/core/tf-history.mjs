import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { connectedTranscript, locations, noSymlink, optionalRead, parsePreviousRef, readLoose, validName } from './storage.mjs';
import { contractFile } from './contract.mjs';
import { endingOf, sessionFacts, trackFacts } from './tf-track.mjs';
import { recordOf as claudeRecord } from '../hosts/claude/turn.mjs';
import { recordOf as codexRecord } from '../hosts/codex/turn.mjs';
import { recordOf as agyRecord } from '../hosts/antigravity/turn.mjs';

// What happened to the tracks of a managed TF, one JSON line an event, only ever added to:
//   .head/tf/<TF>/history.jsonl — {v: 1, id, at (null: not known), event, by: {who: 'manager' | 'member' | 'tool' | 'user',
//     address?}, tf, track_id, role, session, branch, conversation, previous ('<host>:<id>' or null), record: {id, at} | null
//     (the track's last one, or the one that closed it), contract, transcript (files, null when not there), how?, reason?,
//     into?, left?, late? (an older core changed the line; seen afterwards)}
// The events come from comparing the roster history last knew with the roster as it is, in the one place that saves a
// TF (core/tf.mjs withTf); only what a comparison cannot tell (why, by whom, whether a conversation was closed) is handed
// in by who made the change. For that tf.json keeps:
//   logged — {<track_id>: {role, session, branch, conv, waiting, ended, gone, leaving}}, a line as history last knew it;
//   outbox — the events saved with the roster and not yet seen in the file.
// Written under .head/tf/.all.lock only. This module does not load core/tf.mjs.
const RECORD = { claude: claudeRecord, codex: codexRecord, antigravity: agyRecord };
const tfPath = (project, name, file) => path.join(locations(project).root, 'tf', validName(name), file);
const historyFile = (project, name) => noSymlink(tfPath(project, name, 'history.jsonl'));
const lines = (tf) => (tf.members || []).filter((m) => !m.removed_at);
const parsed = (text) =>
  text.split('\n').flatMap((row) => {
    try {
      const event = JSON.parse(row);
      return event?.id ? [event] : [];
    } catch {
      return []; // cut off while it was written: the event is still in the outbox
    }
  });

// ── Comparing ──
// The conversation history knows a line to have. One still being started or brought back (slot) is not on it yet, but
// for the one that was there already.
function shapeOf(m, was) {
  const at = m.id ? `${m.host}:${m.id}` : null;
  return {
    role: m.role,
    session: m.session,
    branch: m.branch ?? null,
    conv: m.slot && at !== was?.conv ? null : at,
    waiting: m.waiting ?? null,
    // Of its own: a branch the manager ends is told once the line goes (내보냄).
    ended: m.closing?.kind === 'end' && (Boolean(was?.ended) || !m.leaving),
    // Seen to be off (core/tf.mjs noteStates), while the same conversation is on the line.
    gone: at && m.gone?.of === at ? { state: m.gone.state, at: m.gone.at, by: m.gone.by } : null,
    leaving: m.leaving ?? null,
  };
}
const shapesOf = (tf, was = tf.logged) => Object.fromEntries(lines(tf).map((m) => [m.track_id, shapeOf(m, was?.[m.track_id])]));
// The roster as it was read, before anything changes it: every line has its track_id from here on.
export function seen(tf) {
  for (const m of lines(tf)) m.track_id ||= randomUUID();
  const times = lines(tf).map((m) => [m.track_id, { added: m.added_at, ended: m.closing?.since }]);
  return { shapes: shapesOf(tf), times: Object.fromEntries(times) };
}
const ORDER = ['맡김', '대화가 붙음', '대화가 바뀜', '불러옴', '기다리기 시작함', '마감', '닫음', '이상 종료', '내보냄'];
// What happened between two shapes of the roster. why(track_id): what the one who changed it says: {by, moved: {how} (the
// conversation left the line), closed: {how, by} (its conversation was closed), out: {how, reason, into, left} (taken
// off), end: {by, reason} (its branch was closed), recalled: {reason} (the conversation on it was brought back)}. Why a line was being taken out (leaving) is on the line itself.
function changes(was, now, why) {
  const out = [];
  for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) {
    const a = was[id],
      b = now[id],
      { by, moved, closed, out: gone, end, recalled } = why(id),
      before = a?.conv ?? null,
      after = b?.conv ?? null,
      say = (event, more) => out.push({ event, by, ...more, track_id: id, line: b || a });
    if (!a) say('맡김', { conversation: after });
    else if (a.ended && b && !b.ended) say('맡김', { conversation: after, how: '다시 열림' });
    if (after && recalled) say('불러옴', { conversation: after, previous: before === after ? null : before, ...recalled });
    else if (after && after !== before) say(before ? '대화가 바뀜' : '대화가 붙음', { conversation: after, previous: before });
    if (b?.waiting && b.waiting.at !== a?.waiting?.at)
      say('기다리기 시작함', { conversation: after || before, reason: b.waiting.for });
    if (!a?.ended && (b ? b.ended : end)) say('마감', { conversation: after || before, ...end });
    // Seen closed already, and not on since: not told twice.
    const shut = a?.gone?.state === 'closed',
      off = b?.gone && b.gone.state !== a?.gone?.state ? b.gone : null;
    if (off?.state === 'closed')
      say('닫음', { conversation: after, how: '밖에서 닫음', by: off.by ? { who: off.by } : TOOL, at: off.at });
    if (off?.state === 'crashed') say('이상 종료', { conversation: after, by: TOOL, reason: off.at });
    if (before && !after) {
      if (closed) {
        if (!shut) say('닫음', { conversation: before, ...closed });
      } else if (b && (moved || !shut)) say('대화가 바뀜', { conversation: null, previous: before, ...moved });
    }
    const { end: how, reason, into, by: manager } = a?.leaving || {};
    if (!b && !a.ended && !end)
      say('내보냄', { conversation: before, ...(manager && { how, reason, into, by: { who: 'manager', address: manager } }), ...gone });
  }
  return out.sort((x, y) => ORDER.indexOf(x.event) - ORDER.indexOf(y.event));
}
const TOOL = { who: 'tool' };
// What an older core changed, told of the lines as they are on disk: when only where the line itself says it.
function lateChanges(tf, disk) {
  const at = {
    맡김: ({ how }, { added }) => (how ? null : added),
    '기다리기 시작함': ({ line }) => line.waiting.at,
    닫음: (e) => e.at,
    마감: (_e, { ended }) => ended,
  };
  return changes(tf.logged || {}, disk.shapes, (id) => ({ by: TOOL, out: tf.logged?.[id]?.leaving ? {} : { how: '옛 판이 뺌' } })).map((e) => ({
    ...e,
    at: at[e.event]?.(e, disk.times[e.track_id]) || null,
    late: true,
  }));
}
// Whether the roster is not as history knows it.
export const behind = (tf) =>
  lines(tf).some((m) => !m.track_id) || changes(tf.logged || {}, shapesOf(tf), () => ({})).length > 0;

// ── Writing ──
const there = (file) => (file && fs.existsSync(file) ? file : null);
const quietly = (fn) => {
  try {
    return fn() ?? null;
  } catch {
    return null;
  }
};
export const recordId = ({ session, branch }, at) => `${session}/${branch}@${at}`;
function recordAt(project, line, ended) {
  if (!line.branch) return null;
  const facts = sessionFacts(project, line.session),
    end = ended && !facts.error ? endingOf(facts, line) : null;
  if (end) return end.record ? { id: end.record, at: end.record.slice(end.record.lastIndexOf('@') + 1) } : null;
  const { last } = trackFacts(project, line);
  return last ? { id: recordId(line, last.at), at: last.at } : null;
}
function transcriptOf(project, conversation) {
  const { host, id } = parsePreviousRef(conversation) || {};
  return RECORD[host] ? there(connectedTranscript(project, host, id)) || there(RECORD[host](project, id)) : null;
}
function written(project, tf, { event, line, at, by, track_id, conversation, previous = null, ...more }) {
  const { role, session, branch } = line,
    dir = path.join(locations(project).topics, validName(session));
  return {
    v: 1,
    id: randomUUID(),
    at,
    event,
    by,
    tf: tf.name,
    track_id,
    role,
    session,
    branch,
    conversation,
    previous,
    record: quietly(() => recordAt(project, line, event === '마감' || event === '내보냄')),
    contract: branch ? quietly(() => there(contractFile({ dir, branch }))) : null,
    transcript: quietly(() => transcriptOf(project, conversation || previous)),
    ...Object.fromEntries(Object.entries(more).filter(([, value]) => value)),
  };
}
function append(project, name, events) {
  if (!events.length) return true;
  try {
    const file = historyFile(project, name),
      text = optionalRead(file),
      known = new Set(parsed(text).map((e) => e.id)),
      add = events.filter((e) => !known.has(e.id)).map((e) => `${JSON.stringify(e)}\n`);
    if (add.length) fs.appendFileSync(file, (text && !text.endsWith('\n') ? '\n' : '') + add.join(''));
    return true;
  } catch (error) {
    console.error(`head-context: 관리 TF '${name}'의 이력을 쓰지 못했습니다(다음에 다시 씁니다): ${error.message}`);
    return false;
  }
}
// The events of one saving of a TF, put on it (logged, outbox) to be saved with it. disk: the roster as it was read
// (seen; none: a TF just made); why: as changes takes it. Returns what puts them in the file once the TF is saved: cut
// off between the two, the next saving does.
export function log(project, tf, { disk = { shapes: {}, times: {} }, why, at }) {
  const waiting = append(project, tf.name, tf.outbox || []) ? [] : tf.outbox;
  for (const m of lines(tf)) m.track_id ||= randomUUID();
  const now = shapesOf(tf, disk.shapes),
    events = [...lateChanges(tf, disk), ...changes(disk.shapes, now, why).map((e) => ({ ...e, at: e.at || at }))];
  tf.logged = now;
  tf.outbox = [...waiting, ...events.map((e) => written(project, tf, e))];
  return () => append(project, tf.name, tf.outbox);
}

// ── Reading ──
const versionOf = (file) => {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return stat ? `${stat.size}:${stat.mtimeMs}` : '-';
};
// One TF's history read once per process while its two files stay as they were.
const read = new Map();
// Every event of a TF in the order it happened; one whose time is not known comes right after its track was given out.
export function historyOf(project, name) {
  const files = ['history.jsonl', 'tf.json'].map((file) => tfPath(project, name, file)),
    version = files.map(versionOf).join('/'),
    known = read.get(files[0]);
  if (known?.version === version) return known.events;
  const events = new Map();
  for (const e of [...parsed(optionalRead(files[0])), ...(readLoose(files[1])?.outbox || [])]) if (!events.has(e.id)) events.set(e.id, e);
  const all = [...events.values()],
    given = new Map();
  for (const e of all) if (e.event === '맡김' && e.at && !given.has(e.track_id)) given.set(e.track_id, e.at);
  const time = (e) => Date.parse(e.at ?? given.get(e.track_id)) || 0,
    rank = (e) => (!e.at ? 1 : e.event === '맡김' ? 0 : 2),
    sorted = all.sort((a, b) => time(a) - time(b) || rank(a) - rank(b));
  read.set(files[0], { version, events: sorted });
  return sorted;
}
const names = (project) => {
  try {
    return fs
      .readdirSync(path.join(locations(project).root, 'tf'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name);
  } catch {
    return [];
  }
};
export const partiesOf = (e) => [e.conversation, e.previous].filter(Boolean);
const MOVES = ['맡김', '대화가 붙음', '대화가 바뀜', '불러옴', '닫음', '이상 종료'];
// The event that closed a conversation ('<host>:<id>'), when nothing put it on a line after that; null else.
export function closedLast(project, conversation) {
  const last = names(project)
    .flatMap((name) => quietly(() => historyOf(project, name)) || [])
    .filter((e) => e.at && MOVES.includes(e.event) && partiesOf(e).includes(conversation))
    .reduce((a, b) => (a && Date.parse(a.at) > Date.parse(b.at) ? a : b), null);
  return last?.event === '닫음' ? last : null;
}
