import fs from 'node:fs';
import path from 'node:path';
import { parseHistory, branchBlocks } from './history.mjs';
import { branchHeader } from './branch-format.mjs';
import { brief, contractState } from './contract.mjs';
import { ABANDONED, isMerge, isOpen, openAt } from './lifecycle.mjs';
import { openTodos, overdue, today } from './todo.mjs';
import { locations, noSymlink, optionalRead, readError, readLoose, recordFile, validName } from './storage.mjs';

// What a managed TF's track (one work branch of a work session) and the conversations on it look like now, read
// straight from the session's history.md and todo.md and the connection files. Reads only and takes no lock, so it
// may be asked while the roster is held (core/tf.mjs withTf). What cannot be read is {error}, never a guess.

const versionOf = (file) => {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return stat ? `${stat.size}:${stat.mtimeMs}` : '-';
};
// One session read once per process while its two files stay as they were.
const read = new Map();
// {headers: Map(work branch → declaration), entries, todos (open)} of a work session, or {error}.
export function sessionFacts(project, session) {
  try {
    const dir = noSymlink(path.join(locations(project).topics, validName(session)));
    if (!fs.existsSync(dir)) throw new Error(`작업 세션 '${session}'이 없습니다.`);
    const history = noSymlink(path.join(dir, 'history.md')),
      version = [history, path.join(dir, 'todo.md')].map(versionOf).join('/'),
      known = read.get(dir);
    if (known?.version === version) return known.facts;
    const text = optionalRead(history),
      headers = new Map();
    for (const { name, body } of branchBlocks(text)) {
      if (headers.has(name)) throw new Error(`작업 브랜치 선언 중복: ${name}`);
      headers.set(name, branchHeader(body));
    }
    const facts = { headers, entries: parseHistory(text), todos: openTodos(dir) };
    read.set(dir, { version, facts });
    return facts;
  } catch (error) {
    return { error: readError(error) };
  }
}
// One track: {status, next, last: {at, conversation} | null, recap, todo: {open, due, overdue}, contract: {stage, turn,
// questions: how many wait} | null (core/contract.mjs; never what either side wrote)}, or {error}. next and
// last are of the newest record on the branch itself (a branch merged into it is none); todo counts the open items
// tagged with the branch: how many, the earliest date ('' for none), how many are past theirs.
export function trackFacts(project, { session, branch }) {
  const facts = sessionFacts(project, session);
  if (facts.error) return facts;
  const header = facts.headers.get(branch);
  if (!header) return { error: `작업 브랜치 '${branch}'의 선언이 없습니다.` };
  try {
    const last = facts.entries.findLast((e) => e.stem === branch && !isMerge(e)),
      todos = facts.todos.filter((t) => t.branch === branch),
      { topics, timezone } = locations(project),
      day = today(timezone),
      contract = contractState({ dir: path.join(topics, session), branch });
    return {
      status: header.status,
      next: last?.next || '',
      last: last ? { at: last.timestamp, conversation: last.conversation } : null,
      recap: header.recap,
      todo: {
        open: todos.length,
        due: todos.map((t) => t.due).filter(Boolean).sort()[0] || '',
        overdue: todos.filter((t) => overdue(t, day)).length,
      },
      contract: contract && brief(contract.state),
    };
  } catch (error) {
    return { error: readError(error) };
  }
}
// How a track was closed, from its session's facts: {since, by, text, record}, or null while it is open. since: the
// time of the record that closed it; by: the conversation that did; text: the first line of its own recap, or why it was
// dropped; record: the ID of the track's last record ('' when it has none), as read entry takes it.
export function endingOf(facts, { session, branch }) {
  const header = facts.headers?.get(branch);
  if (!header || isOpen(header.status)) return null;
  const last = facts.entries.findLast((e) => e.stem === branch && !isMerge(e)),
    dropped = facts.entries.findLast((e) => isMerge(e) && e.branch === branch && e.status === ABANDONED),
    from = header.status === ABANDONED ? dropped : last,
    said = header.status === ABANDONED ? `중단: ${dropped?.reason || ''}` : header.recap.split('\n').find((l) => l.trim()) || '';
  return {
    since: from?.timestamp || header.started,
    by: from?.conversation || '',
    text: Array.from(said.trim()).slice(0, 200).join(''),
    record: last ? `${session}/${branch}@${last.timestamp}` : '',
  };
}
// Whether a place (placeOf) is on the track or on a work branch opened under it.
export function onTrack(headers, place, { session, branch }) {
  if (place?.session !== session) return false;
  const seen = new Set();
  for (let stem = place.branch; stem && stem !== 'main' && !seen.has(stem); stem = headers.get(stem)?.parent) {
    if (stem === branch) return true;
    seen.add(stem);
  }
  return false;
}
// The records a conversation left itself (what a branch merged or dropped left above it is none, nor is one that ended a
// track in place of the conversation on it).
export const ownRecords = (facts, conversation) =>
  facts.entries.filter((e) => e.conversation === conversation && !e.behalf && !isMerge(e));
// Where a conversation works, as its connection file says: {session, branch (as written; null: main), at, bound_at}.
// at: the branch it is on now, the nearest open one at or above `branch` ('main' when none). null when it is connected to no
// work session; {session, branch, error} when the session cannot be read.
export function placeOf(project, host, id) {
  let bound;
  try {
    bound = readLoose(recordFile(locations(project).state, 'conversations', id, host));
  } catch {
    return null;
  }
  if (!bound?.session) return null;
  const place = { session: bound.session, branch: bound.branch || null, bound_at: bound.bound_at || null };
  if (!place.branch) return { ...place, at: 'main' };
  const { headers, error } = sessionFacts(project, place.session);
  return error ? { ...place, error } : { ...place, at: openAt(place.branch, (stem) => headers.get(stem)) };
}
