import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { connectedTranscript, locations, noSymlink, optionalRead, parsePreviousRef, readLoose, validName } from './storage.mjs';
import { contractFile } from './contract.mjs';
import { ABANDONED, isMerge } from './lifecycle.mjs';
import { endingOf, placeOf, sessionFacts, trackFacts } from './tf-track.mjs';
import { recordOf as claudeRecord } from '../hosts/claude/turn.mjs';
import { recordOf as codexRecord } from '../hosts/codex/turn.mjs';
import { recordOf as agyRecord } from '../hosts/antigravity/turn.mjs';

// What happened to the tracks of a managed TF, one JSON line an event, only ever added to:
//   .head/tf/<TF>/history.jsonl — {v: 1, id, at (null: not known), event, by: {who: 'manager' | 'member' | 'tool' | 'user',
//     address?}, tf, track_id, role, session, branch, conversation, previous ('<host>:<id>' or null), record: {id, at} | null
//     (the track's last one, or the one that closed it), contract, transcript (files, null when not there), how?, reason?,
//     into?, left?, late? (an older core changed the line; seen afterwards), filled? (put in later from what was kept of the time
//     before there was a history), source? (what of it was worked out, and from what: GUESSED)}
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
// What happened between two shapes of the roster. why(track_id): what the one who changed it says: {by, given: {reason} (why it was given out), moved: {how} (the
// conversation left the line), closed: {how, by} (its conversation was closed), out: {how, reason, into, left} (taken
// off), end: {by, reason} (its branch was closed), recalled: {reason} (the conversation on it was brought back)}. Why a line was being taken out (leaving) is on the line itself.
function changes(was, now, why) {
  const out = [];
  for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) {
    const a = was[id],
      b = now[id],
      { by, given: begun, moved, closed, out: gone, end, recalled } = why(id),
      before = a?.conv ?? null,
      after = b?.conv ?? null,
      say = (event, more) => out.push({ event, by, ...more, track_id: id, line: b || a });
    if (!a) say('맡김', { conversation: after, ...begun });
    else if (a.ended && b && !b.ended) say('맡김', { conversation: after, how: '다시 열림' });
    if (after && recalled) say('불러옴', { conversation: after, previous: before === after ? null : before, ...recalled });
    else if (after && after !== before) say(before ? '대화가 바뀜' : '대화가 붙음', { conversation: after, previous: before });
    if (b?.waiting && !b.waiting.none && b.waiting.at !== a?.waiting?.at)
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
const managersOf = (tf) => new Set([keyOf(tf.manager), ...(tf.manager?.previous || []).map((p) => keyOf(parsePreviousRef(p, tf.manager.host)))]);
const givenOut = (events, id) => events.find((e) => e.track_id === id && e.event === '맡김')?.at;
// Whether recent says that a line given out at `since` was let go.
const letGoSince = (tf, line, since) =>
  (tf.recent || []).some((r) => {
    const said = saidRecent(r);
    return said?.event === '내보냄' && said.role === line.role && (!said.session || samePlace(said, line)) && !(Date.parse(r.at) < Date.parse(since));
  });
// How the branch of a line history knows was closed, for one an older core ended or took off: {by, reason, at}, or null when it is
// not closed, or the line is off it (gone) for another reason: its branch was dropped, or recent says that it was let go.
function endedLate(project, tf, id, gone) {
  const was = tf.logged[id],
    end = was.branch ? endingOf(sessionFacts(project, was.session), was) : null;
  if (!end) return null;
  const dropped = () => sessionFacts(project, was.session).headers.get(was.branch).status === ABANDONED;
  if (gone && (dropped() || letGoSince(tf, was, givenOut(eventsOf(project, tf.name), id)))) return null;
  return { by: end.by ? { who: managersOf(tf).has(end.by) ? 'manager' : 'member', address: end.by } : TOOL, reason: end.text, at: end.since };
}
// What an older core changed, told of the lines as they are on disk: when only where the line itself, or how its branch was closed,
// says it. Whether the conversation of one that ended was closed is not known.
function lateChanges(project, tf, disk) {
  const at = {
    맡김: ({ how }, { added }) => (how ? null : added),
    '기다리기 시작함': ({ line }) => line.waiting.at,
    닫음: (e) => e.at,
    마감: (e, times) => e.at || times?.ended,
  };
  const why = (id) => {
    const was = tf.logged?.[id],
      now = disk.shapes[id],
      end = was && !was.ended && !was.leaving && (!now || now.ended) ? endedLate(project, tf, id, !now) : null;
    return { by: TOOL, out: was?.leaving ? {} : { how: '옛 판이 뺌' }, ...(end && { end }) };
  };
  return changes(tf.logged || {}, disk.shapes, why).map((e) => ({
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
function written(project, tf, { event, line, at, by, track_id, conversation, previous = null, id = randomUUID(), record, ...more }) {
  // One let go before tracks may not say its session, or its branch.
  const { role, session = null, branch = null } = line,
    dir = () => path.join(locations(project).topics, validName(session));
  return {
    v: 1,
    id,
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
    record: record ?? quietly(() => recordAt(project, line, event === '마감' || event === '내보냄')),
    contract: branch ? quietly(() => there(contractFile({ dir: dir(), branch }))) : null,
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
    events = [...lateChanges(project, tf, disk), ...changes(disk.shapes, now, why).map((e) => ({ ...e, at: e.at || at }))];
  tf.logged = now;
  tf.outbox = [...waiting, ...events.map((e) => written(project, tf, e))];
  return () => append(project, tf.name, tf.outbox);
}

// ── Filling in what was before ── (scripts/tf.mjs history-fill)
// From four places: the lines on the roster now; the lines older cores let go (.head/backup/tf-<TF>-before-tracks.json, and
// the ones still in tf.json that no saving has moved there yet); recent; and the records on the branch of each such track. What a
// place does not say is not guessed, but for the last: who left a record there was on the track then.
// Before tracks a line was not one branch: where a conversation of before worked is asked of it (workedOn), not of the line.
// An event's id comes from what it is of, so filling in again adds nothing.
export const GUESSED = { 기록: '기록에서 짐작', '브랜치: 기록': '브랜치는 기록에서 짐작', '브랜치: 연결 파일': '브랜치는 연결 파일에서 짐작' };
export const FILLED_FROM = { line: '지금 줄', backup: '백업', recent: '최근', record: '기록' };
const LEFT = { closed: '대화 닫음', kept: '대화 남김' };
const LEFT_SAID = Object.fromEntries(Object.entries(LEFT).map(([left, text]) => [text, left]));
const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const keyOf = (ref) => (ref ? `${ref.host}:${ref.id}` : null);
const samePlace = (a, b) => a.session === b.session && (a.branch ?? null) === (b.branch ?? null);
function linesBefore(project, tf) {
  const kept = readLoose(noSymlink(path.join(locations(project).root, 'backup', `tf-${validName(tf.name)}-before-tracks.json`))),
    all = [...(kept?.members || []), ...(tf.members || []).filter((m) => m.removed_at)],
    key = (m) => JSON.stringify([m.role, m.added_at, m.id]);
  return [...new Map(all.map((m) => [key(m), m])).values()];
}
// One line of recent that says a track ended or was let go: {role?, session?, branch?, event, ...}, or null. One let go is
// '<role> (<session>/<branch>) · 대화 닫음 · <reason>', the last two when there are any.
function saidRecent(r) {
  const place = (track) => ({ session: track.slice(0, track.indexOf('/')), branch: track.slice(track.indexOf('/') + 1) });
  if (r.track) return { ...place(r.track), event: '마감', reason: r.text, at: r.at, id: r.record || '' };
  if (r.kind !== '풀림') return null;
  const [named, ...rest] = String(r.text).split(' · '),
    [, role, track] = /^(.*?)(?: \(([^()\s]+\/[^()\s]+)\))?$/.exec(named) || [],
    left = LEFT_SAID[rest[0]];
  return { role, ...(track && place(track)), event: '내보냄', how: left && LEFT[left], left, reason: rest.slice(left ? 1 : 0).join(' · '), at: r.at };
}
// The work branch a conversation of a line worked on: {session, branch, source? (GUESSED)}. A line that was a track from the start
// says it. On an older one (legacy) it is asked of the conversation: the branch of its last record in that session, else the one
// in its connection file when that is in the same session, else the line's. One that session does not have is not known (null).
export function workedOn(project, { session, branch = null, legacy }, conversation) {
  const { headers, entries = [] } = session ? sessionFacts(project, session) : {},
    { host, id } = parsePreviousRef(conversation) || {},
    place = (branch, source) => ({ session, branch: branch && headers && !headers.has(branch) ? null : branch, ...(source && { source }) });
  if (!legacy) return place(branch);
  const last = entries.findLast((e) => e.conversation === conversation && e.stem !== 'main' && !isMerge(e) && !e.behalf);
  if (last) return place(last.stem, '브랜치: 기록');
  const at = host ? placeOf(project, host, id) : null;
  return at?.branch && at.session === session ? place(at.branch, '브랜치: 연결 파일') : place(branch);
}
// The events of a TF that can be filled in and its history does not have: {events (not yet written), added and there: how many
// by where they come from, unread: the sessions that could not be read}.
function fillable(project, tf) {
  const known = eventsOf(project, tf.name),
    now = lines(tf),
    managers = managersOf(tf),
    found = [],
    unread = new Set();
  const conversationsOf = (m) => [...new Set((m.previous || []).map((p) => keyOf(parsePreviousRef(p, m.host))).filter(Boolean))];
  const say = (source, track, event, { at = null, conversation = null, previous = null, ...more }) => {
    const { role, session, added_at } = track.line;
    found.push({
      source,
      event: {
        // Of a track, one of each kind and conversation; what recent says, one each time.
        id: `fill:${hash(tf.name, role, session, added_at ?? null, event, conversation, previous, ...(source === 'recent' ? [at] : []))}`,
        event,
        at,
        by: TOOL,
        ...more,
        conversation,
        previous,
        track_id: track.track_id,
        line: track.line,
        filled: true,
      },
    });
  };
  // A line given to the first conversation there was, and each one that took over from another, up to the last (conv).
  const begun = (source, track, before, conv) => {
    say(source, track, '맡김', { at: track.line.added_at, conversation: before[0] ?? conv });
    before.forEach((previous, i) => {
      const next = before[i + 1] ?? conv;
      if (next !== previous) say(source, track, '대화가 바뀜', { conversation: next, previous });
    });
  };
  // Given out when there was a history: all of it is there.
  const whole = (id) => known.some((e) => e.track_id === id && e.event === '맡김' && !e.how && !e.late && !e.filled);
  const before = linesBefore(project, tf),
    // Older still when a conversation came to it since, which makes it a track like any other (core/tf.mjs sit).
    older = (m) => Boolean(m.legacy) || before.some((x) => x.added_at === m.added_at && x.role === m.role),
    tracks = now.map((m) => ({ track_id: m.track_id, line: { ...m, legacy: older(m) }, now: true, whole: whole(m.track_id) }));
  for (const track of tracks.filter((t) => !t.whole)) {
    const m = track.line,
      { conv } = shapeOf(m, tf.logged?.[track.track_id]),
      before = conversationsOf(m),
      first = before[0] ?? conv;
    begun('line', track, before, conv);
    // The first one came with the line; when a later one did is not kept.
    if (first) say('line', track, '대화가 붙음', { at: m.added_at, conversation: first });
    if (conv && conv !== first) say('line', track, '대화가 붙음', { conversation: conv });
  }
  for (const m of before) {
    if (now.some((x) => x.added_at === m.added_at && x.role === m.role)) continue;
    const { role, session, branch, added_at } = m,
      track = { track_id: `f-${hash(tf.name, role, session, added_at)}`, line: { role, session, branch, added_at, legacy: true }, gone: Boolean(m.removed_at) },
      conversation = m.id ? `${m.host}:${m.id}` : null;
    tracks.push(track);
    begun('backup', track, conversationsOf(m), conversation);
    if (m.removed_at) say('backup', track, '내보냄', { at: m.removed_at, conversation, how: LEFT[m.left], left: m.left, reason: m.removed_reason });
  }
  for (const r of tf.recent || []) {
    const said = saidRecent(r);
    if (!said) continue;
    const { role, session, branch, event, id, ...more } = said,
      sure = { session, branch },
      // The end of a line still on its way out: its own history tells it.
      leaving = event === '마감' && now.some((m) => (m.leaving || m.closing) && samePlace(m, sure) && !(Date.parse(m.added_at) > Date.parse(r.at))),
      // The end of one an older core took off that was told as taken out: dropped, or opened again since.
      asOut = (e) => event === '마감' && e.late && !e.at && !letGoSince(tf, e, givenOut(known, e.track_id)) && !(Date.parse(r.at) < Date.parse(givenOut(known, e.track_id))),
      // Written down as it happened already.
      told = known.some(
        (e) =>
          !e.filled &&
          ['마감', '내보냄'].includes(e.event) &&
          (session ? samePlace(e, sure) : e.role === role) &&
          (asOut(e) || (id && e.record ? e.record.id === id : Math.abs(Date.parse(e.at) - Date.parse(r.at)) < 10000)),
      );
    if (leaving) continue;
    if (told) {
      found.push({ source: 'recent', told });
      continue;
    }
    // Whose end it is: one of before that nothing says the end of yet, or one an older core took off.
    const ending = (t) => !t.now && !t.gone && t.line.role === (role ?? branch) && (!session || t.line.session === session),
      late = known.find((e) => e.late && !e.at && e.event === '내보냄' && event === '내보냄' && e.role === role && (!session || samePlace(e, sure))),
      own = tracks.find((t) => ending(t) && Date.parse(t.line.added_at) <= Date.parse(r.at)),
      same = tracks.find((t) => t.recent && (session ? samePlace(t.line, sure) : t.line.role === role));
    let track = late ? { track_id: late.track_id, line: late } : own || same;
    if (!track) {
      track = { track_id: `f-${hash(tf.name, session ?? null, branch ?? role)}`, line: { role: role ?? branch, session, branch }, recent: true };
      tracks.push(track);
    } else if (!track.now && !late && session) Object.assign(track.line, sure);
    if (own) own.recent = own.gone = true;
    const facts = id ? sessionFacts(project, session) : {},
      closer = facts.entries?.find((e) => e.stem === branch && recordId(sure, e.timestamp) === id)?.conversation || null,
      led = managers.has(closer);
    say('recent', track, event, {
      ...more,
      conversation: late?.conversation ?? (led ? null : closer),
      ...(closer && { by: { who: led ? 'manager' : 'member', address: closer } }),
      ...(id && { record: { id, at: id.slice(id.lastIndexOf('@') + 1) } }),
    });
  }
  for (const track of tracks) {
    const { session, branch } = track.line;
    if (!branch || track.whole) continue;
    const { entries, error } = sessionFacts(project, session),
      first = new Map();
    if (error) unread.add(session);
    for (const e of entries || [])
      if (e.stem === branch && !isMerge(e) && !e.behalf && parsePreviousRef(e.conversation)?.host && !managers.has(e.conversation) && !first.has(e.conversation))
        first.set(e.conversation, e.timestamp);
    for (const [conversation, at] of first) say('record', track, '대화가 붙음', { at, conversation, source: '기록', record: { id: recordId({ session, branch }, at), at } });
  }
  const on = new Set(now.map((m) => keyOf(m.id && m)));
  for (const { source, event } of found)
    if (['line', 'backup'].includes(source) && event.conversation && !on.has(event.conversation)) {
      const { source: from, ...place } = workedOn(project, event.line, event.conversation);
      Object.assign(event, { line: { ...event.line, ...place } }, from && place.branch && { source: from });
    }
  return { ...missing(known, found), tracks: new Set(tracks.map((t) => t.track_id)).size, unread: [...unread] };
}
// Which of the events found are to go in: not one there already with its time; nor one without a time where there is one of the
// same. A track is given out once, and how a conversation came to it is known when that was written down as it happened. Of
// two found of the same, the first that knows when.
function missing(known, found) {
  const arrivals = ['대화가 붙음', '대화가 바뀜', '불러옴'],
    arrived = (a, b) => a.conversation && arrivals.includes(a.event) && arrivals.includes(b.event) && !b.filled && b.at && a.conversation === b.conversation,
    alike = (a, b) =>
      a.event === b.event &&
      (a.event === '맡김' ? !b.how : a.conversation === b.conversation && (a.event !== '대화가 바뀜' || (a.previous ?? null) === (b.previous ?? null))),
    same = (a, b) => a.track_id === b.track_id && (alike(a, b) || arrived(a, b)),
    ids = new Set(known.map((e) => e.id)),
    count = () => Object.fromEntries(Object.keys(FILLED_FROM).map((source) => [source, 0])),
    added = count(),
    there = count(),
    picked = new Map();
  for (const { source, event, told } of found) {
    const is = event && (source === 'recent' ? ids.has(event.id) : ids.has(event.id) || known.some((e) => same(event, e) && (e.at || !event.at)));
    const twin = event && !is && picked.get(event.id);
    if (told || is) there[source]++;
    else if (!twin || (!twin.event.at && event.at)) picked.set(event.id, { source, event });
  }
  for (const { source } of picked.values()) added[source]++;
  return { events: [...picked.values()].map(({ event }) => event), added, there };
}
// Fills in the history of a TF (inside withTf): written first, then the lines it has no word of yet are known as they are now, so
// that the saving after it tells nothing of them twice. Returns {tracks, added, there, unread, save: whether the TF is to be saved}.
export function fill(project, tf, { dry = false } = {}) {
  const { events, ...said } = fillable(project, tf),
    shapes = shapesOf(tf),
    fresh = Object.keys(shapes).filter((id) => !tf.logged?.[id]);
  if (dry) return { ...said, save: false };
  if (!append(project, tf.name, events.map((e) => written(project, tf, e)))) throw new Error(`관리 TF '${tf.name}'의 이력을 채우지 못했습니다.`);
  // The end of one on its way out is not among them: the saving after this tells it.
  for (const id of fresh) tf.logged = { ...tf.logged, [id]: { ...shapes[id], ended: false } };
  return { ...said, save: fresh.length > 0 };
}

// ── Reading ──
const versionOf = (file) => {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return stat ? `${stat.size}:${stat.mtimeMs}` : '-';
};
// One TF's history read once per process while its two files stay as they were.
const read = new Map();
// Every event of a TF as it was written, the ones not in the file yet too.
function eventsOf(project, name) {
  const [file, tf] = ['history.jsonl', 'tf.json'].map((file) => tfPath(project, name, file)),
    events = new Map();
  for (const e of [...parsed(optionalRead(file)), ...(readLoose(tf)?.outbox || [])]) if (!events.has(e.id)) events.set(e.id, e);
  return [...events.values()];
}
// Every event of a TF in the order it happened; one whose time is not known comes right after its track was given out, the end of
// the track after all else of it, and not at all when filling in found the time of the same.
export function historyOf(project, name) {
  const files = ['history.jsonl', 'tf.json'].map((file) => tfPath(project, name, file)),
    version = files.map(versionOf).join('/'),
    known = read.get(files[0]);
  if (known?.version === version) return known.events;
  const events = eventsOf(project, name),
    kind = (e) => JSON.stringify([e.track_id, e.event, e.conversation, e.event === '대화가 바뀜' ? e.previous : null]),
    timed = new Set(events.filter((e) => e.filled && e.at).map(kind)),
    all = events.filter((e) => e.at || !timed.has(kind(e))),
    given = new Map(),
    latest = new Map(),
    off = (e) => !e.at && e.event === '내보냄';
  for (const e of all) {
    if (e.event === '맡김' && e.at && !given.has(e.track_id)) given.set(e.track_id, e.at);
    if (e.at && !(Date.parse(latest.get(e.track_id)) > Date.parse(e.at))) latest.set(e.track_id, e.at);
  }
  const time = (e) => Date.parse(e.at ?? (off(e) ? latest : given).get(e.track_id)) || 0,
    // The first conversation came with the track.
    rank = (e) => (off(e) ? 4 : !e.at ? 2 : e.event === '맡김' ? 0 : e.event === '대화가 붙음' && e.at === given.get(e.track_id) ? 1 : 3),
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
