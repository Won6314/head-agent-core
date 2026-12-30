import path from 'node:path';
import { locations, parsePreviousRef, tilde, validName } from './storage.mjs';
import { docFile } from './branch-doc.mjs';
import { stateLine } from './contract.mjs';
import { ABANDONED, isMerge } from './lifecycle.mjs';
import { clock } from './map-view.mjs';
import { today } from './todo.mjs';
import { dayOf, lastTurn } from './conversation-state.mjs';
import { historyOf, partiesOf, recordId, workedOn } from './tf-history.mjs';
import { ownRecords, sessionFacts } from './tf-track.mjs';
import { E, address, contractOf, managerNow, allTfs, namedLine, seated, stateOn } from './tf.mjs';

// Bringing an old conversation of a managed TF back (scripts/tf.mjs recall): which one and on which track, how far it knows
// what went on, and what it is told first. Reads only; the roster is changed by core/tf.mjs (bringBack, broughtBack).

// The conversation asked for and the track it goes back on: {ref: {host, id}, line (that has the conversation, or whose it
// was; null when it is gone), session, branch, role}. By an address, the track it is on, or was on last; by a line or a track, the
// conversation on it, or the last one there was. E84 for one this TF does not know.
export function recalled(project, tf, { ref, role, track }) {
  const events = historyOf(project, tf.name),
    lines = seated(tf),
    at = (line, { session, branch, role } = line) => ({ line: line || null, session, branch, role }),
    // Where the conversation itself worked, which on an older line is not always the line's branch: that line is none of its then.
    // The next one's event says where that one worked.
    ofEvent = (e, who) => {
      const its = events.filter((x) => x.track_id === e.track_id && x.conversation === who),
        own = its.findLast((x) => x.branch) || its.at(-1) || e,
        line = lines.find((m) => m.track_id === e.track_id);
      return at(line && line.session === own.session && line.branch === own.branch ? line : null, own);
    };
  if (ref) {
    const on = lines.find((m) => address(m) === address(ref)),
      last = events.findLast((e) => partiesOf(e).includes(address(ref))),
      had = lines.find((m) => (m.previous || []).some((entry) => address(parsePreviousRef(entry, m.host)) === address(ref)));
    if (!on && !last && !had) E.E84(address(ref));
    // One left by a recall cut off: the track it was on before that.
    if (on && !on.slot) return { ref, ...at(on) };
    const before = () => {
      const { source: _source, ...place } = workedOn(project, had, address(ref));
      return at(place.branch === had.branch ? had : null, { ...place, role: had.role });
    };
    return { ref, ...(last ? ofEvent(last, address(ref)) : on ? at(on) : before()), ...(on && { line: on }) };
  }
  const line = role && namedLine(tf, role);
  if (role && !line) E.E11(role);
  const ids = [...new Set(events.map((e) => e.track_id))].filter((id) => track && id.startsWith(track));
  if (track && ids.length !== 1) E.E85(ids.length ? `'${track}'로 시작하는 트랙이 ${ids.length}개입니다. 더 길게 주세요.` : `이 TF의 이력에 트랙 '${track}'이 없습니다.`);
  const id = line ? line.track_id : ids[0],
    own = line || lines.find((m) => m.track_id === id),
    last = events.findLast((e) => e.track_id === id && partiesOf(e).length),
    found = address(own) || (last && partiesOf(last)[0]) || address(parsePreviousRef(own?.previous?.at(-1), own?.host));
  if (!found) E.E85('그 트랙에 있던 대화를 알 수 없습니다. history로 찾아 --conversation으로 주세요.');
  return { ref: parsePreviousRef(found), ...(own ? at(own) : ofEvent(last, found)) };
}

// When a conversation last knew what went on: {at, turn: whether that is the end of its last turn (else its last record in
// that session)}, or null. Asked before it is turned on: after that it is another.
export function knewUntil(project, ref, session) {
  const ended = lastTurn(project, ref.host, ref.id)?.ended;
  if (Number.isFinite(Date.parse(ended))) return { at: ended, turn: true };
  const facts = sessionFacts(project, session),
    last = facts.error ? null : ownRecords(facts, address(ref)).at(-1);
  return last ? { at: last.timestamp, turn: false } : null;
}

// Whether it died after that, though it was closed or taken off its line since: its turn was cut off then too.
export const crashedSince = (project, tf, ref, since) =>
  historyOf(project, tf.name).some(
    (e) => e.event === '이상 종료' && e.conversation === address(ref) && (!since || Date.parse(e.at) > Date.parse(since.at)),
  );

// What a contract that begins again and was not agreed on yet says of that ({at} or {branch}, core/contract.mjs begin), when the
// conversation does not know of it; null else.
export function startsAgain(found, since) {
  const { again, given } = found?.contract || {};
  return again && !found.state.everAgreed && (!since || Date.parse(given.at) > Date.parse(since.at)) ? again : null;
}

const SHOWN = 10;
const CLOSINGS = ['닫음', '이상 종료', '내보냄'];
const CLOSED_BY = { 마감: '일을 마치고 닫음', 기다림: '기다리려고 닫음', '갈아 끼움': '다른 대화로 바꾸며 닫음' };
function closedLine(project, tf, who) {
  const e = historyOf(project, tf.name).findLast((e) => e.at && CLOSINGS.includes(e.event) && partiesOf(e).includes(who));
  if (!e) return '';
  const why =
    e.event === '내보냄' ? `내보냄${e.reason ? `: ${e.reason}` : ''}` : e.event === '이상 종료' ? '이상 종료를 알아챔' : CLOSED_BY[e.how] || e.how || '닫음';
  return ` ${dayOf(project, e.at)}에 ${e.event === '내보냄' && e.left === 'kept' ? '명단에서 빠졌습니다' : '닫혔습니다'}(${why}).`;
}
// The records left on the track after `since`, the newest first, the one the manager ended it with too; of one that was
// dropped also why, which is on the branch above.
function recordLines(project, { session, branch }, since) {
  const { entries = [] } = sessionFacts(project, session),
    after = entries
      .filter((e) => (e.stem === branch && !isMerge(e)) || (isMerge(e) && e.branch === branch && e.status === ABANDONED))
      .filter((e) => !since || Date.parse(e.timestamp) > Date.parse(since.at))
      .reverse(),
    time = clock(locations(project).timezone),
    left = after.length - SHOWN;
  return [
    `- 마지막 턴 뒤 이 트랙의 기록: ${after.length ? `${after.length}건` : '없음'}`,
    ...after
      .slice(0, SHOWN)
      .map((e) => `  - ${time(e.timestamp)} ${e.conversation || '대화 모름'}: ${isMerge(e) ? `중단: ${e.reason}` : e.summary} (read entry ${recordId({ session, branch: e.stem }, e.timestamp)})`),
    ...(left > 0 ? [`  - 외 ${left}건: read recent, branch: "${branch}"`] : []),
  ];
}
// What of a contract that begins again is old. before: the branch that was dropped, when it goes on under another.
const oldContract = (before) =>
  `. ${before ? `전의 브랜치 '${before}'의 계약과 설명은` : '끝난 일의 계약과 처음 받은 설명은'} 옛것입니다. 새 계약은 지금 기록과 관리자의 말로 쓰고, 맡긴 쪽 글과 다르면 맡긴 쪽이 이번에 적은 것이 지금 것입니다. ${before ? '전의' : '끝난 일의'} 설명에 있던 값은 사용자 말씀이 아닙니다`;
function contractLine(project, { session, branch }, since, { begun, ended, before }) {
  const found = contractOf(project, { session, branch }),
    file = tilde(docFile(path.join(locations(project).topics, validName(session)), branch));
  if (!found) return `- 계약: 없음. 문서: ${file}`;
  const { contract: c, state } = found,
    line = stateLine(state, { held: true, day: (iso) => today(locations(project).timezone, Date.parse(iso)) }),
    times = [c.given?.at, c.reopened?.at, ...(c.merged || []).flatMap((m) => [m.at, m.answer?.at])],
    later = (at) => Boolean(at) && (!since || Date.parse(at) > Date.parse(since.at)),
    changed = times.some(later),
    what = [
      ...(state.why && later(c.reopened?.at) ? [`합의가 풀림(${state.why.replace(/\s+/g, ' ')})`] : []),
      ...(state.last && later(c.merged.at(-1).at) ? [`합친 글 ${state.last.n}`] : []),
    ].join(', '),
    said = begun
      ? `${ended ? '끝났던 일을 다시 맡기는 것이라 ' : ''}계약을 새로 맺습니다${ended || before ? oldContract(before) : ''}`
      : changed
        ? `그 뒤 바뀌었습니다${what && `: ${what}`}`
        : '그 뒤 바뀌지 않았습니다';
  return `- 계약: ${line}. ${said}. 문서: ${file}`;
}
// What a conversation brought back is told first. member: its line now; was: the track it was on ({session, branch}); since:
// knewUntil; begun: a contract begins (startsAgain: one that began before it was told so); ended: the branch had been closed; crashed: it had died; place: what a member is told.
export function firstMessage(project, tf, { member, was, why, since, begun, ended, crashed, prompt, place }) {
  const time = clock(locations(project).timezone),
    dir = path.join(locations(project).topics, validName(was.session)),
    another = was.branch !== member.branch;
  const knew = !since
    ? '이 대화가 언제까지의 상황을 아는지는 알 수 없습니다.'
    : since.turn
      ? `이 대화의 마지막 턴은 ${time(since.at)}에 끝났습니다.`
      : `이 대화의 마지막 저장은 ${time(since.at)}입니다(턴이 끝난 때는 모름).`;
  return [
    `[관리 TF '${tf.title}'] 이 대화를 다시 불렀습니다. 까닭: ${why}`,
    '',
    `${knew}${closedLine(project, tf, address(member))} 마지막 턴 뒤에 바뀐 것이 있을 수 있습니다. 기억하는 상황과 아래가 다르면 아래가 맞습니다.`,
    `- 트랙: ${member.session}/${member.branch}`,
    `- 지금 관리자: ${address(managerNow(allTfs(project), tf))}. 보고는 이 주소로만 합니다.`,
    contractLine(project, member, since, { begun, ended, before: another ? was.branch : startsAgain(contractOf(project, member), since)?.branch }),
    ...recordLines(project, was, since),
    ...(crashed ? ['- 하던 턴과 백그라운드 일은 끊겼습니다. 어디까지 되었는지 결과부터 확인하세요.'] : []),
    ...(another ? [`- 전의 브랜치 '${was.branch}'은 중단되었습니다. 기록과 문서: ${tilde(path.join(dir, 'history.md'))}, ${tilde(docFile(dir, was.branch))}`] : []),
    ...(prompt ? [`- 이어서 할 일: ${prompt.trim()}`] : []),
    '',
    '위 기록과 문서, 일하던 파일의 지금 내용을 읽고, 무엇이 바뀌었고 이제 무엇을 할지 이해한 것을 먼저 관리자에게 보내세요. 보내기 전에는 파일을 고치거나 새 일을 시작하지 않습니다.',
    '',
    place,
  ].join('\n');
}
// The line of the TF on a work branch that another conversation than ref has, one being closed too; null for none.
export function takenBy(project, tf, { session, branch }, ref) {
  const m = seated(tf).find((m) => m.id && !m.slot && m.session === session && m.branch === branch && address(m) !== address(ref));
  return m ? { line: m, state: stateOn(project, tf, m) } : null;
}
