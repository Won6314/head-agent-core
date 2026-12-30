import { kindOf, kindKey } from './instruction.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseHistory, branchBlocks, contentBody } from './history.mjs';
import {
  identity,
  overview,
  sessionPart,
  placeBlock,
  docSeen,
  sessionSaves,
  todoScope,
  fittedContext,
  topicList,
  openBranches,
  lastOwn,
  RECENT_COUNT,
  SUMMARY_LIMIT,
} from './recovery.mjs';
import { withGraph, withGraphRead, resolveRef, idSession, queryWords, checkpointId } from './graph.mjs';
import { conversationKey, chainOf, recoveryText } from './conversation-map.mjs';
import { clock } from './map-view.mjs';
import {
  branchText,
  branchHeader,
  withStatus,
  withRecap,
  withDeclaration,
  editBlock,
  legacyBranches,
} from './branch-format.mjs';
import {
  GOAL,
  NO_DOCUMENT,
  courseMissing,
  courseUnwritten,
  courseWritten,
  contractDoc,
  declared,
  docFile,
  docText,
  emptyPlan,
  fillCourse,
  filled,
  readCourse,
  reminder,
  sameAim,
} from './branch-doc.mjs';
import * as C from './contract.mjs';
import { takeBranchNotices } from './branch-notice.mjs';
import { checkGoal } from './branch-check.mjs';
import { isOpen, isMerge, openAt, lineageOf, withBelow, OPEN, CLOSED, ABANDONED } from './lifecycle.mjs';
import { trailOf } from './trail.mjs';
import {
  openTodos,
  addTodo,
  doneTodo,
  deferTodo,
  dropTodo,
  closeRefusal,
  branchFilter,
  kindOf as todoKind,
  overdue,
  listOrder,
  stuckLines,
  todoState,
  TODO_KINDS,
  today,
} from './todo.mjs';
import {
  validName,
  optionalRead,
  readState,
  noSymlink,
  locations,
  recordFile,
  atomicJSON,
  atomicText,
  records,
  entry,
  line,
  parsePreviousRef,
  formatPreviousRef,
  tilde,
} from './storage.mjs';
import { locked } from './lock.mjs';
import { beginTurn, markSaved, markSeen, quietInput, startWiki } from './turn-tail.mjs';
import { E as TF_REFUSED, PLUGIN_ROOT, belowTrack, comingBack, managerAddress, managesOpen, syncTracks, tracksBelow } from './tf.mjs';
import { activeWiki, hasWiki, noWiki, wikiAction, ROOT_CHARS } from './wiki.mjs';
import { fixedBundle, contextHash, parseContext, wikiRoot } from './context-file.mjs';
import {
  MEMORY_LIMITS,
  narrowestScope,
  recordedScope,
  readMemory,
  addMemory,
  removeMemory,
  memoryBlock,
  memoryList,
} from './memory.mjs';
export * from './storage.mjs';

export const CONTEXT_REQUIRED =
  '방향(context)이 필요합니다. 목적 없는 작업 세션은 만들지 않습니다. 사용자와 이 작업 세션의 목적을 정한 뒤 그 내용을 context로 주세요. 작업 세션은 만들어지지 않았습니다.';
export const RECAP_REQUIRED =
  '다음이 없는 저장은 작업 브랜치를 닫습니다. 이 작업 브랜치에서 한 일 전체를 정리해 recap으로 주세요. 이어 갈 일이 남았다면 next를 주세요.';
export const RECAP_REFUSED =
  '다음이 있는 저장에는 recap을 받지 않습니다. 정리는 작업 브랜치를 닫는 저장(다음 없음)에만 씁니다.';
export const NOT_CONNECTED = '이 대화는 아직 작업 세션에 연결되지 않았습니다. 먼저 작업 세션을 불러오거나 만드세요.';
// Characters of branch notices (core/branch-notice.mjs) given at once. Antigravity moves a large tool answer to a file
// the model does not read: the answer to a save there has less.
const NOTICE_CHARS = 4000;
const AGY_SAVE_NOTICE_CHARS = 1200;
const MAIN = ['main', '메인'];
const MIGRATOR = fileURLToPath(new URL('../scripts/migrate-single-history.mjs', import.meta.url));
const oneLine = (text) => String(text ?? '').trim();
// The work branch a save names: null is main and nothing else is; any other value is a name.
function saveStem(branch) {
  if (branch === null) return 'main';
  if (typeof branch !== 'string' || !branch.trim())
    throw new Error(
      '작업 브랜치 이름은 비어 있을 수 없습니다. 작업 브랜치 없이 메인에 남길 기록은 branch: null입니다.',
    );
  if (branch === 'null')
    throw new Error(
      "문자열 'null'은 작업 브랜치 이름으로 쓸 수 없습니다. 메인에 남길 기록은 JSON null(branch: null)을 주세요. 기록하지 않았습니다.",
    );
  if (MAIN.includes(branch))
    throw new Error(
      '메인은 작업 브랜치가 아닙니다. 작업 브랜치 없이 메인에 남길 기록은 branch: null을 주세요. 기록하지 않았습니다.',
    );
  return validName(branch);
}
const placeName = (stem) => (stem === 'main' ? '메인' : `작업 브랜치 '${stem}'`);
// One line of text, cut to n characters.
const clip = (t, n = 80) => {
  const a = Array.from(String(t).replace(/\s+/g, ' ').trim());
  return a.length > n ? `${a.slice(0, n).join('')}…` : a.join('');
};
// A find excerpt: the body line (not the heading or a marker line) holding the most query
// words, cut to EXCERPT_CHARS where it holds the most of them, starting a little before the
// first. None when the words are only in the heading or marker lines, or the line is the
// summary already shown.
const MARKER_LINE = /^(##|대화:|대신 끝냄:|요약:|상태:|브랜치:|기록:|이유:|이름표:|참조파일:)/;
const EXCERPT_CHARS = 80;
const EXCERPT_LEAD = 20;
function excerpt(e, words) {
  let best = '',
    most = 0;
  for (const raw of e.body.split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim(),
      lower = line.toLocaleLowerCase();
    if (!line || MARKER_LINE.test(line)) continue;
    const count = words.filter((w) => lower.includes(w)).length;
    if (count > most) [best, most] = [line, count];
  }
  if (!best || best.includes(e.summary)) return '';
  // Each word's places in characters (not UTF-16 units), then the window holding most words.
  const lower = best.toLocaleLowerCase(),
    places = words.map((w) => {
      const out = [];
      for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + 1))
        out.push(Array.from(lower.slice(0, i)).length);
      return { length: Array.from(w).length, out };
    });
  let start = 0,
    held = -1;
  for (const at of places.flatMap((p) => p.out).sort((a, b) => a - b)) {
    const from = Math.max(0, at - EXCERPT_LEAD),
      count = places.filter((p) => p.out.some((i) => i >= from && i + p.length <= from + EXCERPT_CHARS)).length;
    if (count > held) [start, held] = [from, count];
  }
  return start ? '…' + clip(Array.from(best).slice(start).join(''), EXCERPT_CHARS) : clip(best, EXCERPT_CHARS);
}
// What find answers: one line per record — the ID entry opens (the short ID, or
// `session/shortID` when the search ran over every session), time, work branch, summary —
// and under it the excerpt. Nothing found in a session that has the query words in other
// sessions names those sessions instead. branch: the work branch whose line was searched ('' for a whole session);
// outside: how many records of the session match off that line, told on a last line.
function findText(g, results, { scope, query, file, branch = '', outside = 0 }) {
  const words = queryWords(query),
    time = clock(g.timezone);
  const beside = outside ? `계통 밖 ${outside}건 — branch: null로 다시 찾으세요.` : '';
  if (results.length)
    return results
      .map((e) => {
        const session = idSession(e.id),
          short = g.shortIds(session).get(e.id),
          cut = query ? excerpt(e, words) : '';
        return `${scope ? short : `${session}/${short}`} ${time(e.timestamp)} ${e.stem} · ${e.summary}${cut ? `\n    ${cut}` : ''}`;
      })
      .concat(beside || [])
      .join('\n');
  const none = branch ? `(없음: 작업 브랜치 ${branch} 계통)` : '(없음)';
  if (beside) return `${none} ${beside}`;
  if (!scope || !query || file) return none;
  const elsewhere = new Map();
  for (const e of g.find({ query, limit: 0 })) {
    const session = idSession(e.id);
    if (session !== scope) elsewhere.set(session, (elsewhere.get(session) || 0) + 1);
  }
  if (!elsewhere.size) return none;
  const counts = [...elsewhere]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([session, n]) => `${session} ${n}건`);
  return `${branch ? none : `(없음: 작업 세션 ${scope})`} 다른 작업 세션에 있음: ${counts.join(', ')} — read find에 name=<작업 세션>과 branch: null을 주어 다시 찾으세요.`;
}
// What each conversation is doing, for choosing where a message goes: a copy's task,
// the work branch's name (its topic), the last thing a person said to it, and on main
// (which has no topic) main's last save. A copy with a task carries its parent's words
// as its own history, so only its task is shown.
export function doing(c, branch, last) {
  const parts = [
    c.task && `맡은 일: "${clip(c.task)}"`,
    branch && `주제: ${branch}`,
    c.said && !(c.task && c.kind === 'copy') && `최근 지시: "${clip(c.said)}"`,
    last && `마지막 저장: ${clip(last)}`,
  ].filter(Boolean);
  return parts.join(' · ') || '(아직 지시 없음)';
}
// The files a save refers to (its 참조파일 line): each resolved as the graph resolves a
// record's paths (`~/`, absolute, then the work session folder)
// and written as a `~/` path. What does not resolve to a file is written as given and named
// back, so the model can see which would not be followed.
export function referenceFiles(files, dirs) {
  if (files === undefined) return { files: [], missing: [], folders: [] };
  if (!Array.isArray(files) || files.some((f) => typeof f !== 'string'))
    throw new Error('files는 경로 문자열의 목록이어야 합니다.');
  const written = [],
    missing = [],
    folders = [];
  for (const raw of files) {
    const value = raw
      .trim()
      .replace(/^`(.*)`$/, '$1')
      .trim();
    if (!value) continue;
    if (/[`\r\n]/.test(value)) throw new Error('files의 경로에는 백틱이나 줄바꿈을 넣을 수 없습니다.');
    const found = resolveRef(value, dirs);
    let shown = found ? tilde(found) : value;
    if (!found) {
      const plain = value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value;
      const folder = [...(path.isAbsolute(plain) ? [plain] : dirs.map((d) => path.resolve(d, plain)))].find((f) => {
        try {
          return fs.statSync(f).isDirectory();
        } catch {
          return false;
        }
      });
      if (folder) {
        shown = tilde(folder);
        folders.push(shown);
      } else {
        if (path.isAbsolute(plain)) shown = tilde(plain);
        missing.push(shown);
      }
    }
    if (!written.includes(shown)) written.push(shown);
  }
  return { files: written, missing, folders };
}
// What the answer to a save says about files that will not be followed.
function referenceNotice({ missing, folders }) {
  return [
    missing.length && `참조파일 중 찾지 못한 경로(적은 그대로 남김): ${missing.join(', ')}`,
    folders.length && `참조파일 중 폴더(기록에서 파일 찾기에는 걸리지 않음): ${folders.join(', ')}`,
  ]
    .filter(Boolean)
    .map((l) => `\n${l}`)
    .join('');
}
// Host hooks, both optional:
//   hostInfo(conversation_id) — what the host knows about one conversation right now
//     ({host_session_id, pid, title, entrypoint, ...}); kept on the connection so the
//     conversation can be addressed when its process is gone.
//   live(known) — the conversations alive now ([{conversation_id, title, address,
//     last_at}]); `known` is the connection records, for what only they remember.
//   peers — the other apps' conversations of this project ([{host, live}], live as above),
//     listed beside this host's own: one list for Claude Code and Codex alike.
export function sessions(
  project,
  { host = 'claude', hostInfo = () => ({}), live = () => [], peers = [], now = () => Date.now() } = {},
) {
  const { root, topics, state, timezone } = locations(project);
  const directory = (name) => {
    validName(name);
    if (name.startsWith('_')) throw new Error('보관 폴더는 작업 세션이 아닙니다.');
    return noSymlink(path.join(topics, name));
  };
  // fromHost: another app's conversation, one this one took over from.
  const connection = (id, fromHost = host) =>
    id ? readState(recordFile(state, 'conversations', id, fromHost), null) : null;
  // The work branch a conversation is on: the one it is attached to while that one is open, else
  // the nearest open branch above it (main if none).
  const effective = (bound, g) => openAt(bound?.branch || 'main', (stem) => g.header(bound.session, stem));
  // The connection holds the place the conversation is at now; where it has been is what its records
  // say (core/trail.mjs). `moves` is the list earlier versions kept here.
  const bind = (name, stem, id, extra = {}) => {
    if (!id) throw new Error('conversation_id가 필요합니다 (호스트 연결이 채웁니다).');
    const { moves: _dropped, ...rest } = connection(id) || {};
    let info = {};
    try {
      info = hostInfo(id) || {};
    } catch {
      /* the host's files cannot be read now: the connection keeps what it had */
    }
    const clean = Object.fromEntries(
      Object.entries({ ...info, ...extra }).filter(([, v]) => v !== undefined && v !== null && v !== ''),
    );
    atomicJSON(recordFile(state, 'conversations', id, host), {
      ...rest,
      ...clean,
      host,
      conversation_id: id,
      session: name,
      branch: stem === 'main' ? null : stem,
      bound_at: new Date(now()).toISOString(),
    });
  };
  const resolve = (id, g) => {
    const bound = connection(id);
    if (!bound?.session || !g.names().includes(bound.session)) throw new Error(NOT_CONNECTED);
    return { ...bound, stem: effective(bound, g) };
  };
  // A session whose work branches are still in files of their own is read but not written.
  const requireConverted = (session) => {
    const count = legacyBranches(directory(session)).length;
    if (count)
      throw new Error(
        [
          `작업 세션 '${session}'은 옛 기록 형식입니다(work/<작업 브랜치>/history.md ${count}개). 읽기는 되지만 쓰지 않습니다. 이번 요청은 기록하지 않았습니다.`,
          '사용자에게 알리고 동의를 받은 뒤 변환하고 같은 요청을 다시 하세요. 원본은 .head/backup/에 남습니다.',
          `미리 보기: node "${MIGRATOR}" "${project}" --dry-run`,
          `변환: node "${MIGRATOR}" "${project}"`,
        ].join('\n'),
      );
  };
  // What a history.md says now: its text and what a change decides on.
  const readHistory = (file) => {
    const text = optionalRead(file),
      entries = parseHistory(text),
      headers = new Map(),
      used = new Set(entries.map((e) => e.timestamp));
    for (const { name, body } of branchBlocks(text)) {
      if (headers.has(name)) throw new Error(`작업 브랜치 선언 중복: ${name}`);
      headers.set(name, branchHeader(body));
    }
    let time = now();
    const doc = {
      headers,
      own: (stem) => entries.filter((e) => e.stem === stem),
      openAt: (stem) => openAt(stem, (s) => headers.get(s)),
      // A time no record of the file has yet.
      stamp: () => {
        while (used.has(new Date(time).toISOString())) time++;
        const stamp = new Date(time).toISOString();
        used.add(stamp);
        return stamp;
      },
    };
    return { text, doc };
  };
  // Every change of a session's records: under the lock of its history.md, read it, let `make`
  // decide on what it holds now, and write once — {edits: [[branch, edit of its declaration]],
  // add: [texts to append], files: [{file, text}], result}. The files are written before history.md, so a declaration
  // there always has its document. Only appending is an append; an edited declaration rewrites the file in one step.
  // The index follows after the lock is released.
  const write = (session, make) => {
    requireConverted(session);
    const file = path.join(directory(session), 'history.md');
    const { result, changed } = locked(file, () => {
      const { text, doc } = readHistory(file);
      const { edits = [], add = [], files = [], result } = make(doc);
      const edited = edits.reduce((t, [stem, edit]) => editBlock(t, stem, edit), text),
        added = add.join('');
      for (const f of files) atomicText(f.file, f.text);
      if (edited !== text) atomicText(file, edited + added);
      else if (added) fs.appendFileSync(file, added);
      return { result, changed: edited !== text || Boolean(added) };
    });
    if (changed) withGraph(project, () => {}, [file]);
    return result;
  };
  // The declaration of a new work branch. It forks at the newest record of its parent; a parent
  // that has none yet has nothing to inherit but its own fork point.
  const declaration = (doc, { session, name, label, kind, parent, started }) => {
    const own = doc.own(parent),
      last = own.at(-1),
      header = doc.headers.get(parent);
    return `\n\n${branchText({
      name,
      label,
      kind,
      session,
      parent,
      anchor: last ? last.timestamp : header?.anchor,
      anchorId: last
        ? checkpointId(session, parent, last.timestamp, own.filter((e) => e.timestamp === last.timestamp).length)
        : header?.anchor_id,
      started,
    })}`;
  };
  // Why nothing can be opened under `above`, or null.
  const parentRefusal = (doc, above) => {
    if (above === 'main') return null;
    const header = doc.headers.get(above);
    if (!header) return '부모 작업 브랜치가 없습니다.';
    return isOpen(header.status)
      ? null
      : `부모 작업 브랜치 '${above}'은 닫혀 있습니다(상태: ${header.status}). 그 아래에 열려면 먼저 attach해 다시 열거나 열린 상위 브랜치를 주세요.`;
  };
  const newBranchName = (branch) => {
    if (!branch || !String(branch).trim())
      throw new Error('작업 브랜치 이름(branch)이 필요합니다. 그 일을 나타내는 짧은 이름을 주세요.');
    if (branch === 'null') throw new Error("문자열 'null'은 작업 브랜치 이름으로 쓸 수 없습니다.");
    validName(branch);
    if (MAIN.includes(branch)) throw new Error('main/메인은 메인의 예약 이름입니다.');
  };
  // The parent a declaration names: undefined when it names none.
  const namedParent = (parent) => {
    if (parent === 'null')
      throw new Error(
        "문자열 'null'은 부모 작업 브랜치 이름으로 쓸 수 없습니다. 메인 아래에 열려면 parent: 'main'을 주세요.",
      );
    if (parent === undefined) return undefined;
    return MAIN.includes(parent) ? 'main' : validName(parent);
  };
  // Whether a branch has a save of its own since it was declared; what a branch merged into it is none.
  const savedSince = (doc, name, header) => {
    const since = Date.parse(header.declared || header.started);
    return doc.own(name).some((e) => !isMerge(e) && !e.source && Date.parse(e.timestamp) >= since);
  };
  const otherParent = (name, header, parent) =>
    parent !== undefined && parent !== header.parent
      ? `작업 브랜치 '${name}'의 상위는 ${header.parent === 'main' ? '메인' : header.parent}입니다. 상위는 옮기지 않습니다. parent를 빼고 다시 부르세요.`
      : null;
  // What declaring `name` comes to on a history.md as it is now, from a conversation on `here`: {mode, parent} — open
  // (a new branch), again (declared anew before its first save), attach (a document for a branch opened without one) —
  // or {refusal}.
  const decide = (doc, { name, parent, here }) => {
    const header = doc.headers.get(name);
    if (!header) {
      const refusal = parentRefusal(doc, parent ?? 'main');
      return refusal ? { refusal } : { mode: 'open', parent: parent ?? doc.openAt(here) };
    }
    if (header.status === ABANDONED)
      return { refusal: `'${name}'은 중단한 작업 브랜치입니다. 이어 갈 일이면 새 이름으로 선언하세요(branch create).` };
    if (!isOpen(header.status))
      return {
        refusal: `작업 브랜치 '${name}'은 이미 있고 끝났습니다. 그 일을 이어 가려면 attach로 다시 열고, 다른 일이면 새 이름으로 선언하세요.`,
      };
    const mine = doc.openAt(here) === name;
    if (!header.kind && !mine)
      return {
        refusal: `작업 브랜치 '${name}'이 이미 있습니다. 그 일을 이으려면 attach한 뒤 다시 부르고, 다른 일이면 다른 이름을 주세요.`,
      };
    if (header.kind && savedSince(doc, name, header))
      return {
        refusal: `작업 브랜치 '${name}'이 이미 있습니다. 목표는 첫 저장 뒤 바뀌지 않습니다. 이어 가려면 attach하고, 목표가 달라졌으면 recap으로 닫거나 abandon하고 새 이름으로 선언하세요.`,
      };
    if (header.kind && !mine)
      return {
        refusal: `작업 브랜치 '${name}'은 이미 있습니다(이 대화의 자리가 아님). 그 일을 이으려면 attach하고, 다른 일이면 다른 이름을 주세요.`,
      };
    const refusal = otherParent(name, header, parent);
    return refusal ? { refusal } : { mode: header.kind ? 'again' : 'attach', parent: header.parent };
  };
  // The same for a managed TF's track, which its manager names: also `use`, a branch taken as it is (opened again when
  // closed). given: the fields of the declaration, all left out when the manager gave none.
  const decideTrack = (doc, { name, parent, given }) => {
    const header = doc.headers.get(name);
    if (!header || header.status === ABANDONED) return decide(doc, { name, parent, here: 'main' });
    if (header.kind)
      return sameAim(header, given)
        ? { mode: 'use', parent: header.parent }
        : {
            refusal: `작업 브랜치 '${name}'은 다른 목표로 이미 선언되어 있습니다(${header.kind}: ${header.label}). 이어 갈 일이면 --goal·--ongoing을 빼고, 다른 일이면 새 이름을 주세요.`,
          };
    if (Object.values(given).every((v) => v === undefined)) return { mode: 'use', parent: header.parent };
    const refusal = otherParent(name, header, parent);
    return refusal ? { refusal } : { mode: 'attach', parent: header.parent };
  };
  // What a declaration writes: its document (files, when it has more than that) and the declaration itself.
  const declare = (doc, { session, name, mode, parent, aim, files }) => {
    files ??= [{ file: docFile(directory(session), name), text: docText(name, aim) }];
    const { label, kind } = aim,
      header = doc.headers.get(name);
    if (mode === 'open')
      return { files, add: [declaration(doc, { session, name, label, kind, parent, started: doc.stamp() })] };
    const at = mode === 'attach' || header.declared ? doc.stamp() : '';
    return {
      files,
      edits: [
        [
          name,
          (block) => {
            const edited = withDeclaration(block, { label, kind, declared: at });
            return isOpen(header.status) ? edited : withStatus(edited, OPEN);
          },
        ],
      ],
    };
  };
  const DECLARE_CHANGED = '그 사이 브랜치의 상태가 바뀌어 쓰지 않았습니다. 같은 요청을 다시 하세요.';
  // A decision made before the goal was checked holds only while the records still say the same.
  const requireSame = (plan, found) => {
    if (found.mode !== plan.mode || found.parent !== plan.parent) throw new Error(DECLARE_CHANGED);
  };
  // Why the project sends a goal back (core/branch-check.mjs), or null. Asked with no lock held, before any writing.
  const sentBack = (session, name, { kind, aim }) => {
    const { ok, reason } = kind === GOAL ? checkGoal(project, { session, branch: name, goal: aim }) : { ok: true };
    return ok ? null : reason;
  };
  const COURSE_ONLY = (branch) =>
    `작업 브랜치 '${branch}'은 과정(course)만 비어 있습니다. 쓰지 않았습니다. branch(action: "create", branch: "${branch}", course: 어떤 순서로 하고 무엇을 누구에게 맡길지)로 다시 부르세요. 더할 자료나 아직 모르는 것은 input으로 줍니다.`;
  // A branch opened for the conversation on it, whose document waits for its course: the course (and more input) goes in,
  // the rest of the document stays as it is. What else was given is not used, and the answer says so.
  const fillIn = ({ session, branch, file, given, conversation_id }) => {
    if (emptyPlan(given, ['course']).length)
      throw new Error(COURSE_ONLY(branch));
    const more = filled(given);
    write(session, () => {
      const text = optionalRead(file);
      if (!courseUnwritten(text)) throw new Error(DECLARE_CHANGED);
      return { files: [{ file, text: fillCourse(text, more) }] };
    });
    markDoc(conversation_id);
    const unused = ['goal', 'ongoing', 'problem', 'constraints', 'output', 'parent'].filter((key) => given[key] !== undefined),
      note = unused.length ? ` ${unused.join('·')}은 쓰지 않았습니다(문서에 있는 그대로입니다).` : '';
    return `과정을 적었습니다.${note}\n\n${withGraphRead(project, (g) => placeBlock(g, session, branch))}`;
  };

  // ── The contract of a subcontracted track (core/contract.mjs) ──
  // Decided and written here, under the lock of the session's history.md. A write puts the document first and contract.json
  // after it: cut off between the two, the call was not made, and the same call goes in again. Only a contract that
  // begins is written before its document, so that no branch is left without one.
  const whereOf = (session, branch) => ({ dir: directory(session), branch });
  const nowIso = () => new Date(now()).toISOString();
  const dayOf = (iso) => today(timezone, Date.parse(iso));
  const lineOf = (session, branch) => C.onRoster(root, { session, branch });
  const stateText = (state, held = true) => C.stateLine(state, { held, day: dayOf });
  // The document of a branch, or for one whose file is gone what its declaration says.
  const docOf = (session, branch, header) =>
    optionalRead(docFile(directory(session), branch)) ||
    docText(branch, { kind: header.kind || GOAL, aim: header.label || branch, contract: true });
  const contractJson = (where, contract) => ({ file: C.contractFile(where), text: `${JSON.stringify(contract, null, 2)}\n` });
  const briefing = (where, prompt, { fresh, ended } = {}) => {
    const file = C.briefingFile(where),
      text = C.briefed(fresh ? '' : optionalRead(file), prompt, dayOf(nowIso()), { ended: ended && dayOf(ended) });
    return text ? { file, text, line: C.briefingLine(file, text) } : null;
  };
  // What subcontracting a branch comes to: {kind: 'new' (a contract begins) | 'goOn' (it has one that has not ended),
  // from, existing: as core/contract.mjs begin, output: the document's, empty: the fields still needed, over: the branch had
  // been closed (ended: when its contract was, if it had one)}, or {refusal}.
  // Reads only: asked with the roster held, and again inside write.
  const contractPlan = (session, branch, header, draft) => {
    const plan = { kind: 'new', from: null, existing: false, output: '', empty: C.blanksOf(draft) };
    if (!header || header.status === ABANDONED) return { ...plan, fresh: true };
    const c = C.readContract(whereOf(session, branch));
    if (c?.error) return { refusal: `${c.error}. 새 하청을 받지 않았습니다.` };
    if (c && !c.ended && isOpen(header.status)) return { ...plan, kind: 'goOn', empty: [] };
    const text = header.kind ? optionalRead(docFile(directory(session), branch)) : '',
      output = readCourse(text).output || '',
      own = C.blanksOf(draft, ['output']).length > 0;
    return {
      ...plan,
      existing: Boolean(text),
      over: header.status === CLOSED,
      ended: c?.ended?.at || null,
      output,
      from: output && own ? 'document' : null,
      empty: plan.empty.filter((key) => key !== 'output' || !output),
    };
  };
  const requireSameContract = (was, now) => {
    if (now.refusal || ['kind', 'from', 'existing'].some((key) => now[key] !== was[key])) throw new Error(DECLARE_CHANGED);
  };
  const requireNoMark = (given) => {
    const row = C.badLine(given);
    if (row !== null) throw new Error(C.BAD_LINE(row));
  };
  // The files of a contract that begins: the one before kept, contract.json, the description, the document. aim: of a
  // branch declared with it; ended: when the work before on it ended, before: the branch that was dropped for this one.
  const beginContract = ({ session, branch, header, plan, draft, prompt, by, aim, ended, before }) => {
    const where = whereOf(session, branch),
      was = plan.fresh ? '' : optionalRead(C.contractFile(where)),
      contract = C.begin({ given: draft, document: plan.output, existing: plan.existing, again: ended ? { at: ended, [C.OLD_DOCUMENT]: readCourse(optionalRead(docFile(where.dir, branch))) } : before ? { branch: before } : null, by, at: nowIso() }),
      said = (prompt || ended) && briefing(where, prompt, { fresh: plan.fresh, ended }),
      text = aim ? docText(branch, aim) : docOf(session, branch, header),
      line = stateText(C.stateOf(contract, text));
    return [
      ...(was ? [{ file: C.keptFile(where, was), text: was }] : []),
      contractJson(where, contract),
      ...(said ? [said] : []),
      { file: docFile(where.dir, branch), text: contractDoc(text, { line, questions: [], briefing: said?.line, ...(ended && { old: { output: contract.given.from !== 'document', words: true, unknown: true, exclusions: true, course: true } }) }) },
    ];
  };
  // The files of a contract gone on with: nothing once it is agreed on.
  const goOnContract = ({ session, branch, header, contract, prompt }) => {
    const where = whereOf(session, branch),
      text = docOf(session, branch, header),
      state = C.stateOf(contract, text);
    if (state.stage === 'agreed') return [];
    const said = prompt && briefing(where, prompt);
    return [
      ...(said ? [said] : []),
      { file: docFile(where.dir, branch), text: contractDoc(text, { line: stateText(state), briefing: said?.line }) },
    ];
  };
  // What the manager is to be told, with the command it runs: this copy's script by its path, so that a manager of an
  // older version can run it too. line: the track's line (onRoster).
  const managerOfLine = (line) => (line?.tf && managerAddress(project, line.tf)) || '주소는 관리 스크립트 address 관리자';
  const contractCommand = (line, branch, rest = '') =>
    `\`node ${path.join(PLUGIN_ROOT, 'scripts', 'tf.mjs')} contract --role ${/\s/.test(line?.role) ? JSON.stringify(line.role) : line?.role || branch}${rest}\``;
  const tellManager = (line, branch, what, rest) =>
    `관리자(${managerOfLine(line)})에게 ${what} 알리고, 부를 명령도 함께 보내세요: ${contractCommand(line, branch, rest)}`;
  const requireHere = (session, stem, branch) => {
    const here = historyNow(session).openAt(stem);
    if (here !== branch)
      throw new Error(
        `이 대화는 지금 '${session}/${here === 'main' ? '메인' : here}'에 있습니다. branch(action: "attach", branch: "${branch}")로 옮긴 뒤 다시 부르세요. 쓰지 않았습니다.`,
      );
  };
  // The address of the conversation on the line when it is another one than id; '' when it is this one or none is there (one
  // still being started is not there yet).
  const otherOnLine = (line, id) =>
    line?.id && !line.slot && !(line.host === host && line.id === id) ? `${line.host}:${line.id}` : '';
  // The side of the one who took the track is written by the conversation on its line; with none there, by one that is on
  // the branch.
  const requireSeated = (line, id) => {
    const other = otherOnLine(line, id);
    if (other) throw new Error(`이 트랙은 다른 대화(${other})가 맡고 있어 쓰지 않았습니다. 그 대화가 계약을 냅니다.`);
  };
  const released = (file) =>
    `이 브랜치는 관리 TF에서 풀려 합의할 상대가 없습니다. 쓰지 않았습니다. 문서를 직접 고치세요: ${tilde(file)}`;
  const names = (keys) => keys.map((key) => `${C.FIELD_NAME[key]}(${key})`).join('·');
  // One write of a side: make(contract, state, text) → {doc: what changes in the document (without its state line), next:
  // the contract after it, result}; nothing is written without next. What it decides on is read inside the lock.
  const changeContract = (session, branch, make) =>
    write(session, (doc) => {
      const where = whereOf(session, branch),
        contract = C.readContract(where);
      if (!contract) throw new Error(DECLARE_CHANGED);
      if (contract.error) throw new Error(`${contract.error}. 쓰지 않았습니다.`);
      const text = docOf(session, branch, doc.headers.get(branch)),
        { doc: change, next, result } = make(contract, C.stateOf(contract, text), text);
      if (!next) return { result };
      if (!change) return { files: [contractJson(where, next)], result };
      const file = docFile(where.dir, branch),
        edited = contractDoc(text, change),
        line = stateText(C.stateOf(next, edited));
      return { files: [{ file, text: contractDoc(edited, { line }) }, contractJson(where, next)], result };
    });
  // The one who took the track hands in its side and the course (branch create on a track with a contract). Of a track let
  // go only the course and the material are taken, as for a branch without a contract.
  const handIn = ({ session, stem, branch, contract, given, conversation_id }) => {
    requireHere(session, stem, branch);
    const file = docFile(directory(session), branch),
      by = conversationKey(host, conversation_id);
    if (contract.error) throw new Error(`${contract.error}. 쓰지 않았습니다. 관리자에게 알리세요.`);
    const line = lineOf(session, branch),
      ignored = (keys) => {
        const unused = keys.filter((key) => given[key] !== undefined);
        return unused.length ? ` ${unused.join('·')}은 쓰지 않았습니다(문서에 있는 그대로입니다).` : '';
      },
      aims = ['goal', 'ongoing', 'problem', 'constraints', 'parent'];
    if (!line) {
      if (['words', 'unknown', 'exclusions'].some((key) => given[key] !== undefined)) throw new Error(released(file));
      const has = readCourse(docOf(session, branch, { label: '' }));
      if (has.course && !has.old.course)
        throw new Error(
          `작업 브랜치 '${branch}'의 과정은 이미 적혀 있어 쓰지 않았습니다. 고치려면 문서를 직접 고치세요: ${tilde(file)}`,
        );
      if (emptyPlan(given, ['course']).length) throw new Error(COURSE_ONLY(branch));
      const more = filled(given);
      requireNoMark({ course: more.course, input: more.input });
      write(session, (doc) => ({
        files: [{ file, text: contractDoc(docOf(session, branch, doc.headers.get(branch)), { course: more.course, material: more.input }) }],
      }));
      markDoc(conversation_id);
      return `과정을 적었습니다.${ignored([...aims, 'output'])}\n\n${withGraphRead(project, (g) => placeBlock(g, session, branch))}`;
    }
    requireSeated(line, conversation_id);
    const done = changeContract(session, branch, (c, state, text) => {
      if (c.taken)
        throw new Error(
          `이 대화 쪽의 글은 이미 냈습니다. 바꾸지 않았습니다. 달라진 것은 merge로 합친 글에 적으세요. 과정은 문서를 직접 고칩니다: ${tilde(file)}`,
        );
      const has = readCourse(text),
        empty = C.blanksOf(given, [...C.FIELDS, ...(has.course && !has.old.course ? [] : ['course'])]);
      if (has.old?.course && empty.includes('course'))
        throw new Error(
          `문서의 과정은 끝난 일의 과정(지금 것이 아님)이라 내지 않았습니다. 이번 일을 어떤 순서로 하고 무엇을 누구에게 맡길지 course로 새로 주세요. 빈 칸: ${names(empty)}.`,
        );
      if (empty.length)
        throw new Error(
          `이 트랙의 계약에 빈 칸이 있어 내지 않았습니다. 빈 칸: ${names(empty)}. 이해한 대로 적고, 없으면 "없음"이라고 적습니다. 모르는 것이 있으면 먼저 관리자에게 묻거나 ask로 남기세요.`,
        );
      requireNoMark(given);
      const next = C.take(c, { given, by, at: nowIso() });
      return {
        doc: { course: given.course?.trim(), material: given.input?.trim() },
        next,
        result: { contract: next, waits: state.blanks.length > 0 },
      };
    });
    const note = ignored(aims);
    if (done.waits)
      return `이 대화의 글을 냈습니다.${note} 관리자는 아직 자기 글을 적지 않아 두 글을 보이지 않습니다. ${tellManager(line, branch, '냈다고', ' --output <…> --words <…> --unknown <…> --exclusions <…>')}\n그때까지 읽고 조사하되 만들지 않습니다. 관리자가 적었다고 알리면 branch(action: "contract", branch: "${branch}")로 두 글을 읽고 합칩니다.`;
    return `이 대화의 글을 냈습니다.${note} 이제 두 글이 모두 보입니다. 견주어 branch(action: "merge", branch: "${branch}", output, words, unknown, exclusions, differences)로 합친 글을 쓰세요. 다른 곳과 한쪽에만 있던 것은 differences에 짚습니다. 합의 전에는 읽고 조사하되 만들지 않습니다.\n\n${shownContract(session, branch, conversation_id)}`;
  };
  // What the merge, ask and contract actions of the branch tool stand on: the branch this conversation is on, its contract
  // and its line. kept: the action writes, so somebody has to be there to agree.
  const onContract = (branch, conversation_id, { writes = true } = {}) => {
    newBranchName(branch);
    const { session, stem } = withGraphRead(project, (g) => resolve(conversation_id, g));
    requireConverted(session);
    requireHere(session, stem, branch);
    const contract = C.readContract(whereOf(session, branch));
    if (!contract)
      throw new Error(`작업 브랜치 '${branch}'에는 계약이 없습니다. 쓰지 않았습니다. 계약은 하청받은 트랙에만 있습니다.`);
    if (contract.error) throw new Error(`${contract.error}. 관리자에게 알리세요.`);
    const line = lineOf(session, branch);
    if (writes) {
      if (!line) throw new Error(released(docFile(directory(session), branch)));
      requireSeated(line, conversation_id);
    }
    return { session, line, by: conversationKey(host, conversation_id) };
  };
  // The one who took the track writes the merged contract: a new number for the other side to agree on, unless only what is
  // not known changed in one agreed on.
  const mergeContract = ({ branch, conversation_id, ...given }) => {
    const { session, line, by } = onContract(branch, conversation_id);
    const done = changeContract(session, branch, (c, state) => {
      if (!c.taken || state.blanks.length)
        throw new Error(
          `${c.taken ? '관리자가 자기 글을 아직 적지 않았습니다.' : '이 대화의 글을 아직 내지 않았습니다(create).'} 합치지 않았습니다.`,
        );
      const empty = C.blanksOf(given, [...C.FIELDS, 'differences']);
      if (empty.length)
        throw new Error(`합친 글에 빈 칸이 있어 합치지 않았습니다. 빈 칸: ${names(empty)}. 없으면 "없음"이라고 적습니다.`);
      requireNoMark(given);
      const { last } = state,
        same = (key) => given[key].replace(/\r\n?/g, '\n').trim() === last[key],
        agreed = state.stage === 'agreed' && ['output', 'words', 'exclusions'].every(same);
      if (agreed && same('unknown')) return { result: { same: last.n } };
      const next = C.goOn(
        agreed
          ? C.learn(c, given)
          : C.merge(c, { given, by, at: nowIso(), why: state.stage === 'agreed' ? '맡은 쪽이 다시 합침' : state.why }),
      );
      const now = next.merged.at(-1),
        before = c.merged.findLast((m) => m.answer?.agree);
      return {
        doc: { fields: now, questions: next.questions },
        next,
        result: { n: now.n, learned: agreed, again: Boolean(before), moved: Boolean(before) && before.output !== now.output },
      };
    });
    if (done.same) return `합의한 글 ${done.same}과 같아 바뀐 것이 없습니다. 쓰지 않았습니다.`;
    if (done.learned) return `합의한 글 ${done.n}에서 아직 모르는 것만 고쳤습니다. 합의는 그대로입니다. 함께 준 differences는 쓰지 않았습니다(합의한 글의 것 그대로입니다).`;
    const lower = done.moved ? tracksBelow(project, { host, id: conversation_id }) : [];
    return [
      `합친 글 ${done.n}번을 썼습니다. ${tellManager(line, branch, `합친 글 ${done.n}에 답해 달라고`)}\n답이 없는 것은 합의가 아닙니다. 그때까지 읽고 조사하되 ${done.again ? '바뀐 부분은 ' : ''}만들지 않습니다.`,
      ...(lower.length
        ? [
            `이 트랙의 아웃풋이 바뀌었습니다. 아래 트랙도 다시 맞출지 정하세요: ${lower.map((role) => `'${role}'`).join(', ')} — contract --role <줄> --reopen <까닭>`,
          ]
        : []),
    ].join('\n\n');
  };
  const askContract = ({ branch, conversation_id, question, holds }) => {
    const { session, line, by } = onContract(branch, conversation_id),
      empty = Object.entries({ question, holds }).filter(([, value]) => !value?.trim());
    if (empty.length)
      throw new Error(`물음을 남기지 않았습니다. 빈 칸: ${empty.map(([key]) => key).join('·')}. 물음과, 답이 올 때까지 만들지 않을 부분을 함께 적습니다.`);
    const n = changeContract(session, branch, (c) => {
      const next = C.goOn(C.ask(c, { question, holds, by, at: nowIso() }));
      return { doc: { questions: next.questions }, next, result: next.questions.at(-1).n };
    });
    return `물음 ${n}번을 문서에 남겼습니다. ${tellManager(line, branch, `물음 ${n}이 있다고`, ` --answer ${n} --text <답>`)}\n걸린 부분은 답이 올 때까지 만들지 않습니다. 물음이 남아 있으면 마감되지 않습니다.`;
  };
  const readsContract = ({ branch, conversation_id }) => {
    const { session } = onContract(branch, conversation_id, { writes: false });
    return shownContract(session, branch, conversation_id);
  };
  // The side of the one who subcontracted (scripts/tf.mjs contract). act: 'read', 'correct', 'agree', 'disagree', 'answer' or
  // 'reopen'; n: the number it names; text; upper: the output of the contract above. role: the line, for what is said.
  const giverContract = ({ session, branch, role, act, by, n, text: said, upper, ...draft }) => {
    const where = whereOf(session, branch),
      there = C.contractState(where);
    if (!there) TF_REFUSED.E75(role);
    if (there.contract.error) throw new Error(`${there.contract.error}. 파일을 고치거나 remove --keep으로 푸세요.`);
    if (act === 'read') return C.forGiver(there.contract, there.state, { line: stateText(there.state), upper });
    const at = nowIso(),
      stands = (state) => `지금 상태: ${stateText(state)}`,
      // The merged contract that is answered: the last one, not answered yet.
      asked = (state) => {
        if (!state.last || state.last.answer) TF_REFUSED.E78(`답할 합친 글이 없습니다. ${stands(state)}`);
        return state.last;
      };
    return changeContract(session, branch, (c, state) => {
      if (act === 'correct') {
        if (c.taken && !state.blanks.length) TF_REFUSED.E76(state.stage === 'agreed');
        requireNoMark(draft);
        const next = C.correct(c, { given: draft, by, at }),
          left = C.blanksOf(next.given);
        const what = left.length
          ? `남은 빈 칸: ${left.map((key) => `${C.FIELD_NAME[key]}(--${key})`).join('·')}.`
          : c.taken
            ? '이제 두 글이 모두 보입니다. 맡은 쪽이 합칠 차례입니다: branch(action: "contract")로 읽고 merge.'
            : '맡은 쪽이 자기 글을 낼 때까지 보이지 않습니다.';
        // The output of the document was this side's until now.
        return { next, ...(c.again?.at && c.given.from === 'document' && !next.given.from && { doc: { old: { output: true } } }), result: `맡긴 쪽의 글을 적었습니다. ${what}` };
      }
      if (act === 'agree') {
        const last = asked(state);
        if (last.n !== n) TF_REFUSED.E77({ role, n: last.n });
        if (state.differs) TF_REFUSED.E77({ role, n, differs: state.differs });
        const next = C.goOn(C.answerMerged(c, { agree: true, text: '', by, at })),
          left = state.open.length
            ? ` 답을 기다리는 물음이 남아 있습니다: ${state.open.map((q) => `${q.n}. ${q.text} (걸린 부분: ${q.holds})`).join(' / ')}. 걸린 부분은 답이 올 때까지 만들지 않고, 그 전에는 마감되지 않습니다.`
            : '';
        return { doc: {}, next, result: `합친 글 ${n}에 합의했습니다.${left}` };
      }
      if (act === 'disagree') {
        const { n } = asked(state);
        return {
          doc: {},
          next: C.goOn(C.answerMerged(c, { agree: false, text: said, by, at })),
          result: `합친 글 ${n}에 아니라고 답했습니다. 맡은 쪽이 다시 합칠 차례입니다.`,
        };
      }
      if (act === 'answer') {
        const q = c.questions.find((q) => q.n === n);
        if (!q) TF_REFUSED.E78(`물음 ${n}이 없습니다. ${stands(state)}`);
        if (q.answer) TF_REFUSED.E78(`물음 ${n}에는 이미 답했습니다: ${q.answer.text}. ${stands(state)}`);
        const next = C.goOn(C.answerQuestion(c, { n, text: said, by, at }));
        return {
          doc: { questions: next.questions },
          next,
          result: `물음 ${n}에 답했습니다. 이 답으로 아웃풋, 하지 않을 것, 사용자 말씀이 바뀌면 맡은 쪽이 merge로 다시 맞춥니다.`,
        };
      }
      if (!state.everAgreed) TF_REFUSED.E78(`풀 합의가 없습니다. ${stands(state)}`);
      if (state.turn === 'given') TF_REFUSED.E78(`다시 합친 글 ${state.last.n}이 답을 기다립니다. 다른 점은 --disagree <무엇이 다른가>로 답하세요. ${stands(state)}`);
      const why = [state.why, said].filter(Boolean).join(' / ');
      return {
        doc: {},
        next: C.goOn(C.reopen(c, { why, by, at })),
        result: '합의를 풀었습니다. 바뀐 부분만 멈추고 나머지는 계속합니다. 맡은 쪽이 다시 합칠 차례입니다.',
      };
    });
  };
  // What a save on a branch with a contract comes to: refused, or {files: contract.json when it changes, unread: why it
  // cannot be read}. Only a branch with a line is held to its contract; one that was let go is not.
  const contractAtSave = ({ contract, state, session, branch, closes, conversation_id, by, at }) => {
    const line = lineOf(session, branch);
    if (contract.error) {
      if (line && closes) throw new Error(`${contract.error}. 마감하지 않았습니다. 관리자에게 알리세요.`);
      return { unread: contract.error };
    }
    const file = (next) => ({ files: [contractJson(whereOf(session, branch), next)] });
    if (!closes) {
      if (!line) return {};
      if (!contract.taken && !contract.questions.length)
        throw new Error(
          `이 트랙의 계약에 이 대화의 글도 물음도 없어 기록하지 않았습니다. branch(action: "create", branch: "${branch}", output, words, unknown, exclusions, course)로 글을 내거나 branch(action: "ask", branch: "${branch}", question, holds)로 물음을 남긴 뒤 같은 save를 다시 부르세요.`,
        );
      return contract.ended ? file(C.goOn(contract)) : {};
    }
    const other = otherOnLine(line, conversation_id);
    if (other)
      throw new Error(
        `이 트랙은 다른 대화(${other})가 맡고 있어 마감하지 않았습니다. 남길 기록이면 next를 주어 저장하세요.`,
      );
    if (line && state.stage !== 'agreed')
      throw new Error(
        `이 트랙의 계약이 합의 전(${C.stageText(state)})이라 마감하지 않았습니다. ${C.nextStep(state, managerOfLine(line))}. 이어 갈 일이면 next를 주어 저장하고, 그만두려면 branch(action: "abandon")입니다.`,
      );
    if (line && state.open.length)
      throw new Error(
        `답을 기다리는 물음이 ${state.open.length}개 있어 마감하지 않았습니다: ${state.open.map((q) => `${q.n}. ${q.text}`).join(' / ')}. 관리자의 답을 받은 뒤 같은 save를 다시 부르세요.`,
      );
    return file(C.finish(contract, { by, at }));
  };
  const shownContract = (session, branch, id) => {
    const { contract, state } = C.contractState(whereOf(session, branch)),
      line = lineOf(session, branch),
      held = Boolean(line);
    return C.forTaker(contract, state, {
      line: stateText(state, held),
      held,
      seated: Boolean(line?.id && line.host === host && line.id === id),
    });
  };

  const historyNow = (session) => readHistory(path.join(directory(session), 'history.md')).doc;
  const todos = (name) => openTodos(directory(name));
  // Those of them this conversation is shown where it works (todoScope); all when that cannot be read.
  const shownTodos = (name, conversation_id) => {
    const open = todos(name);
    let shown = open;
    if (open.length)
      aside(() => {
        shown = withGraphRead(project, (g) =>
          todoScope(open, g.branches(name), effective(connection(conversation_id), g)),
        ).mine;
      });
    return shown;
  };
  const trail = (g, conversation_id) => (conversation_id ? trailOf(g, conversationKey(host, conversation_id)) : []);
  const work = (g, name, stem, { count = RECENT_COUNT, limit = SUMMARY_LIMIT, conversation_id } = {}) =>
    identity(g, {
      name,
      stem,
      count,
      limit,
      trail: trail(g, conversation_id),
      todos: todos(name),
      today: today(timezone, now()),
    });
  // Load = choose the work session and the work branch this conversation works on, and
  // return the work context. Without a branch the conversation keeps the branch it had in
  // this session, or works on main. Nothing else is closed or moved.
  const load = ({ name, branch, history_count = RECENT_COUNT, map_limit = SUMMARY_LIMIT, conversation_id } = {}) => {
    if (!Number.isInteger(history_count) || history_count < 0) throw new Error('history_count는 0 이상의 정수입니다.');
    const placed = withGraphRead(project, (g) => {
      const previous = connection(conversation_id),
        selected = name || previous?.session;
      if (!selected) throw new Error('작업 세션 이름이 필요합니다.');
      g.session(selected);
      let stem,
        closed = false;
      if (branch === undefined || branch === '')
        stem = previous?.session === selected ? effective(previous, g) : 'main';
      else if (MAIN.includes(branch)) stem = 'main';
      else {
        validName(branch);
        const header = g.header(selected, branch);
        if (!header) throw new Error(`작업 브랜치 '${branch}'이 없습니다. 새로 열려면 branch create로 선언합니다.`);
        if (header.status === ABANDONED) throw new Error('중단한 작업 브랜치입니다. 기록은 read로 읽으세요.');
        stem = branch;
        closed = header.status === CLOSED;
      }
      if (!closed) bind(selected, stem, conversation_id);
      return { session: selected, stem, closed };
    });
    // Attaching to a closed branch opens it again; its next closing save merges once more.
    if (placed.closed) {
      if (!conversation_id) throw new Error('conversation_id가 필요합니다 (호스트 연결이 채웁니다).');
      write(placed.session, (doc) => {
        const status = doc.headers.get(placed.stem)?.status;
        if (status === ABANDONED) throw new Error('중단한 작업 브랜치입니다. 기록은 read로 읽으세요.');
        return status === CLOSED ? { edits: [[placed.stem, (block) => withStatus(block, OPEN)]] } : {};
      });
      bind(placed.session, placed.stem, conversation_id);
      tracks({ session: placed.session }, conversation_id);
    }
    return withGraphRead(project, (g) =>
      work(g, placed.session, placed.stem, { count: history_count, limit: map_limit, conversation_id }),
    );
  };
  // The wiki open where a conversation is (core/wiki.mjs activeWiki), or null. Where that is is asked only of a work
  // session that has a wiki.
  const openWiki = (conversation_id) => {
    const session = connection(conversation_id)?.session;
    if (!session || !hasWiki(project, session)) return null;
    const place = locate({ conversation_id });
    return place && activeWiki(project, place.session, place.stem);
  };
  // A tool answer that holds the work context, with the fixed documents of the conversation's place after it and what
  // is wrong with its wiki. Antigravity moves a large tool answer to a file the model does not read: there the
  // documents stay out, not counted as seen, and its next PreInvocation puts them in (hosts/antigravity/hook.mjs).
  // before: the conversation's connection before this call; the documents seen at another place are not this one's.
  const withFixed = (text, conversation_id, before) => {
    const place = conversation_id && locate({ conversation_id });
    if (!place) return text;
    let check = '';
    aside(() => {
      const wiki = activeWiki(project, place.session, place.stem);
      check = startWiki(project, { host, id: conversation_id }, wiki, { tool: true });
    });
    if (host === 'antigravity') {
      const bound = connection(conversation_id),
        moved = before?.session !== bound?.session || (before?.branch ?? null) !== (bound?.branch ?? null);
      aside(() =>
        markSeen(
          project,
          { host, id: conversation_id },
          { ...placeSeen(place), ...(moved ? { root: undefined, pins: undefined } : {}) },
          { tool: true, pendingFixed: true },
        ),
      );
      return [text, check].filter(Boolean).join('\n\n');
    }
    const { parts, seen } = fixedBundle(project, place);
    aside(() =>
      markSeen(project, { host, id: conversation_id }, { ...placeSeen(place), ...seen }, { tool: true }),
    );
    return [text, ...parts, check].filter(Boolean).join('\n\n');
  };
  // What a conversation given the session part of a place has seen: context.md and the document of the work branch.
  const placeSeen = (place) => ({
    context: contextHash(parseContext(optionalRead(path.join(directory(place.session), 'context.md'))).body),
    doc: withGraphRead(project, (g) => docSeen(g, place)),
  });
  // The document went in with the answer to branch create or attach; what is kept as seen of context.md stays.
  const markDoc = (conversation_id) =>
    aside(() => {
      const { doc } = placeSeen(locate({ conversation_id }));
      markSeen(project, { host, id: conversation_id }, { doc }, { tool: true });
    });
  // A work branch closed: its last record (own), its recap, and the entry on the open branch above it (to).
  const closeEdits = (doc, { stem, own, summary, recap, conversation }) => {
    const to = doc.openAt(doc.headers.get(stem).parent),
      merged = entry({
        summary,
        history: recap,
        status: CLOSED,
        branch: stem,
        conversation,
        stem: to,
        timestamp: doc.stamp(),
      });
    return { to, edits: [[stem, (block) => withStatus(withRecap(block, recap), CLOSED)]], add: [own, merged] };
  };
  // A work branch dropped: the entry on the open branch above it (to), at `since`.
  const dropEdits = (doc, { stem, reason, conversation }) => {
    const header = doc.headers.get(stem),
      to = doc.openAt(header.parent),
      last = doc.own(stem).findLast((e) => !isMerge(e)),
      since = doc.stamp();
    const dropped = entry({
      summary: last?.summary || stem,
      history: header.recap || '중단했습니다.',
      status: ABANDONED,
      branch: stem,
      reason,
      conversation,
      stem: to,
      timestamp: since,
    });
    return { to, since, edits: [[stem, (block) => withStatus(block, ABANDONED)]], add: [dropped] };
  };
  // A managed TF's manager (by) ends a track in place of the conversation on it (member: its address, or null): end 끝남 or
  // 흡수됨 (into: where) closes it, 그만둠 drops it, whatever its contract is at. Neither conversation is moved. {already:
  // true} when the branch is closed by now.
  const finishTrack = ({ session, branch, end, reason, into, role, member, by, since }) =>
    write(session, (doc) => {
      const header = doc.headers.get(branch);
      if (!header) throw new Error(`작업 브랜치 '${session}/${branch}'이 없습니다.`);
      if (!isOpen(header.status)) return { result: { already: true } };
      // The conversation on it went on after that (since), on it or on a branch below it: not ended.
      const line = withBelow([...doc.headers].map(([name, { parent }]) => ({ name, parent })), [branch]);
      if (since && [...line].flatMap((stem) => doc.own(stem)).some((e) => e.conversation === member && !e.behalf && Date.parse(e.timestamp) > Date.parse(since)))
        return { result: { goesOn: true } };
      const lower = belowTrack(project, { session, branch });
      if (lower) TF_REFUSED.E67(lower, '내보내지', '먼저 그 TF를 닫은 뒤 다시 하세요.');
      if (end === '그만둠') {
        const { edits, add } = dropEdits(doc, { stem: branch, reason: `관리자가 내보냄: ${reason}`, conversation: by });
        return { edits, add, result: { already: false } };
      }
      const late = openTodos(directory(session)).filter((t) => t.branch === branch && overdue(t, today(timezone, now())));
      if (late.length) TF_REFUSED.E83(role, late.length, { session, branch });
      const found = C.contractState(whereOf(session, branch)),
        contract = found && !found.contract.error ? found : null,
        unagreed = contract && contract.state.stage !== 'agreed' ? ` 계약은 합의 전이었다(${C.stageText(contract.state)}).` : '',
        summary = `관리자가 내보냄(${end}): ${reason}`,
        timestamp = doc.stamp(),
        own = entry({
          summary,
          history: `관리자(${by})가 트랙을 끝냈다. 맡았던 대화: ${member || '없음'}. 까닭: ${reason}.${into ? ` 흡수된 곳: ${into}.` : ''}${unagreed}`,
          conversation: by,
          behalf: member || '없음',
          stem: branch,
          timestamp,
        }),
        recap = `관리자가 내보냄 · ${into ? `${end}(${into})` : end}: ${reason}`,
        { edits, add } = closeEdits(doc, { stem: branch, own, summary, recap, conversation: by });
      return {
        edits,
        add,
        files: contract ? [contractJson(whereOf(session, branch), C.finish(contract.contract, { by, at: timestamp }))] : [],
        result: { already: false },
      };
    });
  // One record on the work branch `branch` names (null: main), and with it what the name asks for:
  // it moves this conversation there, and no next closes the branch. A name not declared yet is refused.
  // Everything is checked before the file is locked; the file is written once.
  // {text: the answer, written: whether a new record was written (not one it repeats), place: the branch saved on
  // ({session, stem}; null when it closed), moved: whether the conversation is on another branch now, undocumented:
  // whether the branch, still open, has no document}.
  const saveRecord = ({ summary, history, next, recap, files, branch, conversation_id }) => {
    const stem = saveStem(branch),
      going = oneLine(next),
      wrap = oneLine(recap),
      closes = stem !== 'main' && !going;
    if (typeof history !== 'string' || !history.trim()) throw new Error('history(본문)가 필요합니다.');
    entry({ summary, history, next });
    if (stem === 'main' && wrap)
      throw new Error('메인 기록에는 recap을 받지 않습니다. 정리는 작업 브랜치를 닫는 저장에만 씁니다.');
    if (stem !== 'main' && going && wrap) throw new Error(RECAP_REFUSED);
    if (closes && !wrap) throw new Error(RECAP_REQUIRED);
    if (closes) entry({ summary, history: wrap });
    const bound = withGraphRead(project, (g) => resolve(conversation_id, g)),
      session = bound.session,
      refs = referenceFiles(files, [directory(session)]),
      conversation = conversationKey(host, conversation_id);
    const done = write(session, (doc) => {
      const header = doc.headers.get(stem);
      if (stem !== 'main' && !header)
        throw new Error(
          `작업 브랜치 '${stem}'이 없어 기록하지 않았습니다. 작업 브랜치는 선언으로만 열립니다. branch(action: "create", branch: "${stem}", goal: 이 일을 끝내는 사건 한 줄, problem: 무엇이 안 되고 있나, output: 끝나면 나와 있을 것, input: 사용자의 말 원문과 볼 자료와 아직 모르는 것, course: 일이 어떻게 흘러갈지)를 부른 뒤 같은 save를 다시 부르세요. 이미 있는 브랜치에 남기려던 것이면 그 이름을 주세요(지금 이 대화의 자리: ${bound.stem === 'main' ? '메인' : bound.stem}).`,
        );
      if (header?.status === ABANDONED)
        throw new Error(
          `'${stem}'은 중단한 작업 브랜치입니다. 기록은 read로 읽고, 이어 갈 일이면 새 이름으로 선언하세요(branch create).`,
        );
      const contract = header ? C.contractState(whereOf(session, stem)) : null;
      if (header && !contract && courseMissing(directory(session), stem))
        throw new Error(
          `이 브랜치의 일하는 예상 과정에서 과정이 비어 있어 기록하지 않았습니다. branch(action: "create", branch: "${stem}", course: 어떤 순서로 하고 무엇을 누구에게 맡길지)를 부른 뒤 같은 save를 다시 부르세요. 더할 자료나 아직 모르는 것은 input으로 줍니다.`,
        );
      const timestamp = doc.stamp(),
        own = entry({ summary, history, next, files: refs.files, conversation, stem, timestamp });
      const same = repeated(doc, { stem, header, own, conversation, closes, recap: wrap });
      if (same) return { result: { same, to: closes ? doc.openAt(header.parent) : stem } };
      const { files: contracted = [], unread = '' } =
        contract ? contractAtSave({ ...contract, session, branch: stem, closes, conversation_id, by: conversation, at: timestamp }) : {};
      const lower = closes && belowTrack(project, { session, branch: stem });
      if (lower)
        TF_REFUSED.E67(
          lower,
          '마감하지',
          '먼저 그 TF의 관리자 대화에서 관리 스크립트 close --all close로 닫은 뒤 같은 save를 다시 부르세요. 이어 갈 일이 남았으면 next를 주세요.',
        );
      const refusal = closes && closeRefusal(directory(session), today(timezone, now()), stem);
      if (refusal) throw new Error(refusal);
      if (!closes)
        return {
          edits: header && header.status !== OPEN ? [[stem, (block) => withStatus(block, OPEN)]] : [],
          add: [own],
          files: contracted,
          result: { reopened: header?.status === CLOSED, to: stem, undocumented: Boolean(header && !header.kind), unread },
        };
      const { to, ...closed } = closeEdits(doc, { stem, own, summary, recap: wrap, conversation });
      return { ...closed, files: contracted, result: { to, unread } };
    });
    // Repeating a save writes nothing; the place is put right if it was not moved then.
    bind(session, done.to, conversation_id);
    const leaving = tracks({ session }, conversation_id);
    if (done.same)
      return {
        text: `같은 기록이 이미 있어(${done.same}) 새로 쓰지 않았습니다. 이 대화의 자리: ${placeName(done.to)}.${leaving}`,
        written: false,
      };
    const how = done.reopened
      ? `닫힌 작업 브랜치 '${stem}'을 다시 열어 기록했습니다.`
      : `${placeName(stem)}에 기록했습니다.`;
    const lines = [`작업 세션 '${session}': ${how}`, `요약: ${oneLine(summary)}`];
    if (going) lines.push(`다음: ${going}`);
    if (done.unread) lines.push(`${done.unread}. 기록은 남겼습니다.`);
    if (closes) {
      lines.push(
        `다음이 없어 작업 브랜치를 닫아 ${placeName(done.to)}에 합쳤습니다. 이 대화는 이제 ${placeName(done.to)}에 있습니다.`,
      );
      const above = done.to === 'main' ? '' : withGraphRead(project, (g) => lastOwn(g, session, done.to)?.next || '');
      if (above) lines.push(`${done.to}의 다음: ${above}`);
      const left = todos(session).filter((t) => t.branch === stem).length;
      if (left) lines.push(`남은 작업 todo ${left}건은 백로그로 봅니다. 브랜치를 다시 열면 돌아옵니다.`);
    }
    return {
      text: lines.join('\n') + leaving + referenceNotice(refs),
      written: true,
      place: closes ? null : { session, stem },
      moved: bound.stem !== done.to,
      undocumented: Boolean(done.undocumented),
    };
  };
  // A side note about the conversation's own state: a failure never changes what the tool did or answers.
  const aside = (fn) => {
    try {
      fn();
    } catch (error) {
      console.error(`head-context: ${error.message}`);
    }
  };
  // The managed TFs told of a change of a work session's branches (core/tf.mjs syncTracks); a failure never fails the
  // change. What this conversation is told when its own track ended with it ('' else).
  const tracks = (what, conversation_id) => {
    let own;
    aside(() => {
      own = syncTracks(project, what).find((c) => c.host === host && c.id === conversation_id);
    });
    return own
      ? `\n관리 TF '${own.title}' 명단에서 빠졌습니다. 이 턴이 끝나면 이 대화가 닫힙니다. 관리자에게 보낼 마지막 보고는 지금 하세요. 다른 일을 더 하면 닫히지 않습니다.`
      : '';
  };
  const save = (args) => {
    const { text, written, place, moved, undocumented } = saveRecord(args);
    if (!written) return text;
    const id = args.conversation_id,
      said = [text];
    let notices = { texts: [], own: false },
      aim;
    if (!worker()) {
      // A closing save gives only what is for this conversation: what waits on the branch it is back on goes in at the
      // next turn, which a managed TF's member, closed after this, does not have.
      aside(() => {
        const limit = host === 'antigravity' ? AGY_SAVE_NOTICE_CHARS : NOTICE_CHARS;
        notices = branchNotices(id, { where: 'save', place: () => place, limit });
      });
      aside(() => {
        aim = goalAt(id);
      });
    }
    if (moved && aim) said.push(`이 작업 브랜치의 목표: ${aim.goal}`);
    said.push(...notices.texts);
    aside(() => {
      const { remind, askDoc } = markSaved(project, { host, id }, { aim, reset: moved || notices.own, undocumented });
      if (remind) said.push(goalReminder(aim));
      if (askDoc) said.push(NO_DOCUMENT);
    });
    return said.join('\n\n');
  };
  // The time of the record a save repeats: the last one this conversation left on that branch,
  // equal but for its time, with the branch already as the save would leave it.
  const repeated = (doc, { stem, header, own, conversation, closes, recap }) => {
    if (closes ? header.status !== CLOSED || header.recap !== recap : stem !== 'main' && header.status !== OPEN)
      return null;
    const last = doc.own(stem).findLast((e) => e.conversation === conversation && !isMerge(e) && !e.source),
      [now] = parseHistory(own);
    return last && last.summary === now.summary && last.next === now.next && contentBody(last) === contentBody(now)
      ? last.timestamp
      : null;
  };
  // The user gave the work up: the branch and the entry on the open branch above it, in one write.
  const abandon = ({ branch, reason, conversation_id }) => {
    line(reason, 'reason');
    const bound = withGraphRead(project, (g) => resolve(conversation_id, g)),
      name = branch || (bound.stem === 'main' ? null : bound.stem);
    if (!name || MAIN.includes(name)) throw new Error('중단할 작업 브랜치를 주세요. 메인은 중단하지 않습니다.');
    validName(name);
    const by = conversationKey(host, conversation_id);
    const { to, since } = write(bound.session, (doc) => {
      const header = doc.headers.get(name);
      if (!header) throw new Error('작업 브랜치가 없습니다.');
      if (!isOpen(header.status)) throw new Error(`작업 브랜치 '${name}'은 이미 닫혀 있습니다.`);
      const other = C.readContract(whereOf(bound.session, name)) && otherOnLine(lineOf(bound.session, name), conversation_id);
      if (other)
        throw new Error(
          `이 트랙은 다른 대화(${other})가 맡고 있어 중단하지 않았습니다. 그 대화가 중단하거나, 관리자가 명단에서 뺀 뒤 중단합니다.`,
        );
      const lower = belowTrack(project, { session: bound.session, branch: name });
      if (lower)
        TF_REFUSED.E67(lower, '중단하지', '먼저 그 TF의 관리자 대화에서 close --all close로 닫은 뒤 다시 하세요.');
      const { to, since, ...dropped } = dropEdits(doc, { stem: name, reason, conversation: by });
      return { ...dropped, result: { to, since } };
    });
    if (bound.stem === name) bind(bound.session, to, conversation_id);
    const end = { since, by, text: `중단: ${reason.trim()}` };
    const leaving = tracks({ session: bound.session, ended: { session: bound.session, branch: name, end } }, conversation_id);
    return `작업 브랜치 '${name}'을 중단하고 ${placeName(to)}에 중단 기록을 남겼습니다.${bound.stem === name ? ` 이 대화는 이제 ${placeName(to)}에 있습니다.` : ''}${leaving}`;
  };
  // Alive conversations under their work session and work branch. What "alive" means is
  // the host's: a running process, or where processes come and go on their own (the
  // desktop app), recent activity. The core keeps no state about it.
  // A copy run by a program (a fork or worker, kind 'copy') whose parent is alive is shown
  // once, under that parent (children), not again on its own line.
  const tree = ({ name } = {}) =>
    withGraphRead(project, (g) => {
      const all = records(path.join(state, 'conversations'));
      const titles = new Map();
      // A conversation its starter marked as a person's (HEAD_CONTEXT_PERSON) is one, whatever
      // runs it (a headless claude -p behind a phone app).
      const rows = [{ host, live }, ...peers].flatMap((source) => {
        const known = new Map(all.filter((c) => c.host === source.host).map((c) => [c.conversation_id, c]));
        let list = [];
        try {
          list = source.live(known) || [];
        } catch {
          list = [];
        }
        return list.map((c) => {
          const bound = known.get(c.conversation_id),
            inSession = bound?.session && g.names().includes(bound.session);
          const kind = bound?.person ? 'person' : kindKey(c.entrypoint || bound?.entrypoint);
          return {
            ...c,
            host: source.host,
            kind,
            parent: kind === 'copy' ? c.parent || bound?.parent || null : null,
            session: inSession ? bound.session : null,
            stem: inSession ? effective(bound, g) : 'main',
            children: [],
          };
        });
      });
      const byId = new Map(rows.map((r) => [r.conversation_id, r]));
      // Nest copies under a live parent; a loop or a missing parent leaves the copy where it is.
      const top = [];
      for (const r of rows) {
        let p = r.parent && byId.get(r.parent),
          guard = 0;
        for (let a = p; a && guard < 32; a = a.parent && byId.get(a.parent), guard++)
          if (a === r) {
            p = null;
            break;
          }
        if (p && p !== r) p.children.push(r);
        else top.push(r);
      }
      // People first, then copies whose parent is gone; newest first within each.
      top.sort((a, b) => (a.kind === 'copy') - (b.kind === 'copy'));
      if (name) g.session(name);
      const names = name ? [name] : [...new Set(rows.filter((r) => r.session).map((r) => r.session))].sort();
      const out = {
        timezone: g.timezone,
        sessions: names.map((s) => {
          const mine = top.filter((r) => r.session === s);
          const main = lastOwn(g, s, 'main');
          const branches = openBranches(g, s).map((b) => {
            titles.set(`${s}\0${b.name}`, b.title);
            const e = lastOwn(g, s, b.name);
            return {
              name: b.name,
              title: b.title,
              next: b.next,
              last_at: b.last_at,
              last_summary: e?.summary || null,
              conversations: mine.filter((r) => r.stem === b.name),
            };
          });
          return {
            name: s,
            main: { last_summary: main?.summary || null, last_at: main?.timestamp || null },
            conversations: mine.filter((r) => r.stem === 'main'),
            branches,
          };
        }),
        loose: name ? [] : top.filter((r) => !r.session),
      };
      const fill = (r, last) => {
        r.doing = doing(
          r,
          r.stem !== 'main' ? titles.get(`${r.session}\0${r.stem}`) : undefined,
          r.kind === 'copy' ? null : last,
        );
        r.children.forEach((k) => fill(k));
      };
      for (const s of out.sessions) {
        s.conversations.forEach((r) => fill(r, s.main.last_summary));
        for (const b of s.branches) b.conversations.forEach((r) => fill(r));
      }
      out.loose.forEach((r) => fill(r));
      return out;
    });
  // Where to send, as the calling app's send tool takes it: a Claude conversation's inbox
  // (uds:…) for Claude's SendMessage, claude:<id> for Codex's send; a Codex conversation is
  // codex:<id> for both.
  const addressOf = (c) => {
    if (c.host === 'codex') return `codex:${c.conversation_id}`;
    if (c.host === 'antigravity') return `antigravity:${c.conversation_id}`;
    if (c.host === 'claude' && host === 'antigravity') return `claude:${c.conversation_id}`;
    if (c.host === 'claude' && host === 'codex') return `claude:${c.conversation_id}`;
    return c.address || '(모름)';
  };
  const APP = { claude: 'Claude', codex: 'Codex' };
  const conversations = ({ name, conversation_id } = {}) => {
    const data = tree({ name }),
      time = clock(data.timezone);
    // One conversation and, indented under it, the copies it started.
    const show = (c, pad = '  ') => {
      const head = [
        c.title && `이름 ${c.title}`,
        `보낼 곳 ${addressOf(c)}`,
        APP[c.host] || c.host,
        c.kind === 'person' ? '사람' : kindOf(c.entrypoint),
        c.last_at && `마지막 ${time(new Date(c.last_at).toISOString())}`,
        host !== c.host && c.reachable === false && '지금은 받지 못함(실행 중이 아님)',
      ]
        .filter(Boolean)
        .join(' · ');
      return [
        `${pad}- ${head}${c.conversation_id === conversation_id ? ' (이 대화)' : ''}`,
        `${pad || '  '}  하는 일: ${c.doing}`,
        ...(c.children || []).flatMap((k) => show(k, `${pad}    `)),
      ];
    };
    const how =
      host === 'codex' || host === 'antigravity' ? 'send(threadId: 보낼 곳, prompt)' : 'SendMessage(to: 보낼 곳)';
    const lines = [
      '# 살아 있는 대화 (작업 세션 → 작업 브랜치 → 대화)',
      `보내기: ${how}. 이름은 여러 대화가 같을 수 있어 보낼 곳을 그대로 씁니다. 보낼 곳은 대화가 다시 시작하면 바뀌므로 방금 읽은 이 목록의 것을 씁니다.`,
    ];
    for (const s of data.sessions) {
      const has = s.conversations.length || s.branches.some((b) => b.conversations.length);
      lines.push('', `## ${s.name}`);
      if (s.conversations.length) lines.push('- 메인', ...s.conversations.flatMap((r) => show(r)));
      for (const b of s.branches)
        if (b.conversations.length) lines.push(`- 작업 브랜치 ${b.title}`, ...b.conversations.flatMap((r) => show(r)));
      if (!has) lines.push('(살아 있는 대화 없음)');
    }
    if (data.loose.length) lines.push('', '## 작업 세션 없음', ...data.loose.flatMap((r) => show(r, '')));
    if (lines.length === 2) lines.push('', '(살아 있는 대화 없음)');
    return lines.join('\n');
  };
  // branch: a work branch's to-dos, null the backlog; left out, all of them, or for add the branch this conversation
  // is on (on main or for another work session, the backlog).
  const todo = ({ action, text, due, kind, match, reason, name, branch, conversation_id }) => {
    const bound = connection(conversation_id),
      own = bound?.session,
      target = name || withGraphRead(project, (g) => resolve(conversation_id, g)).session,
      dir = directory(target),
      time = { timeZone: timezone, now: now() },
      day = today(timezone, time.now);
    const { headers, here } = withGraphRead(project, (g) => {
      g.session(target);
      return {
        headers: new Map(g.branches(target).map((b) => [b.name, b])),
        here: target === own ? effective(bound, g) : 'main',
      };
    });
    const only = branchFilter(branch, headers);
    if (action === 'add') {
      const on = branch !== undefined ? branch : here === 'main' ? null : here,
        other = target === own ? null : target;
      const { line, same } = addTodo(dir, { text, due, kind, branch: on, headers, ...time, other });
      return same
        ? `같은 할 일이 이미 있습니다: 기한 ${same.due} · ${TODO_KINDS[same.kind]}(${same.kind})`
        : `작업 세션 '${target}' 할 일에 더했습니다.\n${line}`;
    }
    const CHANGES = {
      done: () => [doneTodo(dir, match, only), (r) => `끝냄: ${r.hits[0].text}`],
      defer: () => [deferTodo(dir, { match, only, due, reason, ...time }), (r) => `미룸: ${todoState(r.item, day).slice(2)}`],
      drop: () => [dropTodo(dir, { match, only, reason, ...time }), (r) => `버림: ${r.hits[0].text}`],
    };
    if (Object.hasOwn(CHANGES, action ?? '')) {
      const [r, answer] = CHANGES[action]();
      if (r.changed) return answer(r);
      return r.hits.length
        ? [
            `맞는 열린 할 일이 ${r.hits.length}개라 바꾸지 않았습니다. match를 좁혀 주세요.`,
            ...r.hits.map((t) => todoState(t, day)),
          ].join('\n')
        : '맞는 열린 할 일이 없습니다.';
    }
    if (action === 'list') {
      const open = listOrder(openTodos(dir).filter(only), day),
        label = (t) => (t.branch && todoKind(t, headers) === 'backlog' ? `백로그(닫힌 브랜치 ${t.branch})` : t.branch);
      return open.length
        ? [`# 할 일: ${target} (열린 ${open.length}개)`, ...open.map((t) => todoState(t, day, { label: label(t) }))].join(
            '\n',
          )
        : `작업 세션 '${target}'에 열린 할 일이 없습니다.`;
    }
    throw new Error('action은 add/list/done/defer/drop입니다.');
  };
  // session_branch goes with session_name (a start file's branch): it places a conversation
  // that has no place of its own or to take over; a closed or missing branch means main.
  const locate = ({ conversation_id, session_name, session_branch = null, origins = [] }) => {
    return withGraphRead(project, (g) => {
      const names = g.names(),
        cached = connection(conversation_id);
      let place = null;
      if (cached?.session && names.includes(cached.session)) place = { session: cached.session, branch: cached.branch };
      else
        for (const link of origins) {
          const bound = connection(link.conversation_id, link.host || host);
          if (bound?.session && names.includes(bound.session)) {
            place = { session: bound.session, branch: bound.branch, from: link };
            break;
          }
        }
      if (!place && session_name && names.includes(session_name))
        place = { session: session_name, branch: session_branch || null };
      return place && { session: place.session, stem: effective(place, g), from: place.from || null };
    });
  };
  // Facts about a conversation that are not its place (a person's mark), kept on its
  // connection file whether or not it works in a session.
  const note = (id, info) => {
    if (!id) return;
    const previous = connection(id) || {};
    atomicJSON(recordFile(state, 'conversations', id, host), { ...previous, ...info, host, conversation_id: id });
  };
  // A conversation of any app put on a work branch by the one who manages it, the branch opened or not yet. Returns what
  // puts its connection file back as it was.
  const placeAt = ({ session, branch, host: of, id }) => {
    const file = recordFile(state, 'conversations', id, of),
      was = optionalRead(file),
      { moves: _dropped, ...rest } = connection(id, of) || {};
    atomicJSON(file, { ...rest, host: of, conversation_id: id, session, branch, bound_at: new Date(now()).toISOString() });
    return () => (was ? atomicText(file, was) : fs.rmSync(file, { force: true }));
  };
  // The memory scope of a conversation (core/memory.mjs): the narrowest of this process's
  // variable, the value on its connection, this start's request (a start file) and the
  // connections of the conversations it takes over. Putting memory in, load and the tool all use it.
  const memoryScope = ({ conversation_id, request = null, origins = [] }) =>
    narrowestScope([
      process.env.HEAD_CONTEXT_MEMORY,
      connection(conversation_id)?.memory,
      request?.memory,
      ...origins.map((o) => connection(o.conversation_id, o.host || host)?.memory),
    ]);
  const globalMemory = () => path.join(root, 'memory.md');
  const sessionMemory = (name) => path.join(directory(name), 'memory.md');
  // The memory text that goes in ('' when there is none): none — nothing; session — the work
  // session's layer only; all — both, the project's when `global`.
  const memoryPart = ({ conversation_id, session = null, request = null, origins = [], global = true }) => {
    const scope = memoryScope({ conversation_id, request, origins });
    if (scope === 'none') return '';
    return memoryBlock({
      global: scope === 'all' && global ? readMemory(globalMemory(), MEMORY_LIMITS.global) : null,
      session: session ? readMemory(sessionMemory(session), MEMORY_LIMITS.session) : null,
      name: session,
      today: today(timezone, now()),
    });
  };
  const memory = ({ action, scope = 'session', text, evidence, id, conversation_id }) => {
    const allowed = memoryScope({ conversation_id });
    if (allowed === 'none') throw new Error('이 대화는 기억을 읽거나 고치지 않습니다(범위: none).');
    if (scope === 'global' && allowed === 'session')
      throw new Error('이 대화는 전체 기억을 읽거나 고치지 않습니다(범위: session).');
    const clean = (v) =>
      String(v ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    if (action === 'add' && (!clean(text) || !clean(evidence)))
      throw new Error('add에는 text(내용)와 evidence(근거)가 필요합니다.');
    if (action === 'remove' && !(typeof id === 'string' && /^m\d+$/.test(id)))
      throw new Error('remove에는 id(예: m3)가 필요합니다.');
    const limits = scope === 'global' ? MEMORY_LIMITS.global : MEMORY_LIMITS.session;
    let file, title, added;
    if (scope === 'global') {
      if (action !== 'list') fs.mkdirSync(root, { recursive: true });
      [file, title, added] = [globalMemory(), '전체 기억', '전체 기억에 더했습니다'];
    } else {
      const name = withGraphRead(project, (g) => resolve(conversation_id, g)).session;
      [file, title, added] = [sessionMemory(name), `작업 세션 기억: ${name}`, `작업 세션 '${name}' 기억에 더했습니다`];
    }
    const list = () => memoryList(readMemory(file, limits), title, limits);
    if (action === 'add') {
      const r = addMemory(file, limits, {
        text: clean(text),
        evidence: clean(evidence),
        date: today(timezone, now()),
      });
      if (r.refused)
        throw new Error(
          `Memory Full: ${limits.label}의 ${r.refused} 상한을 넘어 쓰지 않았습니다(이 줄 ${r.length.toLocaleString('en-US')}자). 사용자에게 한 줄로 확인한 뒤 바꿀 항목을 remove하고 다시 add하세요.\n\n${list()}`,
        );
      return `${added}: [${r.id}]\n\n${list()}`;
    }
    if (action === 'remove') {
      if (!removeMemory(file, id)) throw new Error(`[${id}]이 없습니다.\n\n${list()}`);
      return `지웠습니다: [${id}]\n\n${list()}`;
    }
    if (action === 'list') return list();
    throw new Error('action은 add/remove/list입니다.');
  };
  // What a turn's start tells a conversation whose context grew by `grown` tokens since its last save or notice
  // (core/turn-tail.mjs beginTurn): to save, with the to-dos that keep being put off and the root of the open
  // wiki (its first ROOT_CHARS characters); one that works in no work session, to propose one.
  const growthNotice = ({ conversation_id, grown }) => {
    const amount = Math.round(grown / 10000),
      session = connection(conversation_id)?.session;
    if (!session || !fs.existsSync(path.join(directory(session), 'context.md')))
      return `head-context: 이 대화의 컨텍스트가 약 ${amount}만 토큰 늘었습니다. 이번 대화로 끝날 일인지 돌아보고, 이어지거나 기준이 쌓일 일이면 작업 세션으로 묶자고 사용자에게 제안하세요.`;
    let root = null;
    aside(() => {
      const place = hasWiki(project, session) && locate({ conversation_id });
      if (place) root = wikiRoot(project, place);
    });
    const text = root && Array.from(root.text);
    return [
      `head-context: 마지막 저장이나 알림 뒤로 컨텍스트가 약 ${amount}만 토큰 늘었습니다. 세부로 시야가 좁아지기 전에 지금까지의 판단·결론과 다음 할 일을 save로 정리하세요.`,
      stuckLines(shownTodos(session, conversation_id), today(timezone, now())).join('\n'),
      root &&
        `## 열린 위키의 루트: ${root.path}\n${text.slice(0, ROOT_CHARS).join('')}${text.length > ROOT_CHARS ? `\n…(뒷부분 생략 — 전문: ${path.join(directory(session), root.path)})` : ''}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  };
  // The branch with a goal a conversation is on: {session, branch, goal, declared}, or null (main, a standing duty, a
  // branch without a document).
  const goalAt = (conversation_id) => {
    const bound = connection(conversation_id);
    if (!bound?.session || !bound.branch) return null;
    return withGraphRead(project, (g) => {
      const branch = effective(bound, g),
        header = branch === 'main' ? null : g.header(bound.session, branch);
      return header?.kind === GOAL
        ? { session: bound.session, branch, goal: header.label, declared: header.declared || header.started }
        : null;
    });
  };
  const goalReminder = ({ goal, declared }) => reminder({ goal, day: clock(timezone)(declared).split(' ')[0] });
  // A worker is given no branch notice and its turns and saves are not counted.
  const worker = () => process.env.AGENT_TASK_WORKER === '1';
  const branchNotices = (id, { where, place, limit = NOTICE_CHARS }) =>
    takeBranchNotices(project, {
      host,
      id,
      where,
      place,
      limit,
      headerOf: (session, branch) =>
        withGraphRead(project, (g) => {
          if (g.errors.some((e) => e.name === session))
            throw new Error(`작업 세션 '${session}'의 기록을 읽지 못해 남겨 둡니다.`);
          return g.header(session, branch);
        }),
      clearedOf: (fromHost, cid) => parsePreviousRef(connection(cid, fromHost)?.cleared, fromHost),
    });
  // What a conversation is told as a turn starts: front — the notices for its branch; rest — its goal again, that its
  // context grew, what is wrong with the open wiki. Each fails on its own. restarted: its start text goes in with this
  // same turn.
  const turnStart = ({ conversation_id, transcript, text, restarted = false }) => {
    const rest = [];
    let notices = { texts: [], own: false },
      aim;
    if (!quietInput(text) && !worker()) {
      aside(() => {
        notices = branchNotices(conversation_id, { where: 'turn', place: () => locate({ conversation_id }) });
      });
      aside(() => {
        aim = goalAt(conversation_id);
      });
    }
    aside(() => {
      const { grown, notice, remind } = beginTurn(project, {
        host,
        id: conversation_id,
        transcript,
        text,
        openWiki: () => openWiki(conversation_id),
        aim,
        reset: notices.own || restarted,
      });
      if (remind) rest.push(goalReminder(aim));
      if (grown) aside(() => rest.push(growthNotice({ conversation_id, grown })));
      if (notice) rest.push(notice);
    });
    return { front: notices.texts, rest };
  };
  return {
    connection,
    memoryScope,
    memoryPart,
    memory,
    openWiki,
    wiki({ conversation_id, ...args }) {
      const { session, stem } = withGraphRead(project, (g) => resolve(conversation_id, g)),
        wiki = activeWiki(project, session, stem);
      if (!wiki) throw new Error(noWiki(directory(session)));
      return wikiAction(project, wiki, args, { day: today(timezone, now()) });
    },
    // The load tool's answer carries the work session's fixed documents and memory; the loads inside
    // branch do not (they would go in again on every branch opened).
    load: (args = {}) => {
      const before = connection(args.conversation_id);
      return [
        withFixed(load(args), args.conversation_id, before),
        memoryPart({
          conversation_id: args.conversation_id,
          session: connection(args.conversation_id)?.session,
          global: false,
        }),
      ]
        .filter(Boolean)
        .join('\n\n');
    },
    save,
    todo,
    conversations,
    tree,
    note,
    names: () => withGraphRead(project, (g) => g.names()),
    list: ({ all = false } = {}) =>
      withGraphRead(project, (g) =>
        [topicList(g, { all }), ...g.errors.map((e) => `${e.name}: 읽기 실패 — ${e.error}`)].join('\n'),
      ),
    // One work session's open branches, for adapters outside the core.
    view: (name) =>
      withGraphRead(project, (g) => ({
        name,
        branches: openBranches(g, name).map((b) => ({
          name: b.name,
          title: b.title,
          next: b.next,
          last_at: b.last_at,
        })),
      })),
    create({ name, context, conversation_id }) {
      // 목적 없는 작업 세션은 만들지 않는다: 방향이 없거나 공백뿐이면 폴더를 만들기 전에 거절한다.
      if (context !== undefined && typeof context !== 'string') throw new Error('context는 문자열이어야 합니다.');
      if (context === undefined || !context.trim()) throw new Error(CONTEXT_REQUIRED);
      const dir = directory(name);
      fs.mkdirSync(topics, { recursive: true });
      try {
        fs.mkdirSync(dir);
      } catch (e) {
        if (e.code === 'EEXIST') return `작업 세션 '${name}'이 이미 있습니다. 덮어쓰지 않았습니다.`;
        throw e;
      }
      fs.writeFileSync(path.join(dir, 'context.md'), context, { flag: 'wx' });
      withGraph(project, () => {}, [path.join(dir, 'context.md')]);
      const before = connection(conversation_id);
      return withFixed(load({ name, conversation_id }), conversation_id, before);
    },
    // A work branch for a conversation still to come (a managed TF's track), no conversation moved: declared when there
    // is none (under parent, main when left out), given its document when it has none and fields are given, else taken
    // as it is; opened again when closed. checkTrack decides that and has the goal checked, writing nothing; openTrack
    // writes it (plan: what checkTrack returned; without one, a branch there already, whose line goes on). Both return
    // the decision. A new track begins a contract with the one who subcontracts it (output, words, unknown,
    // exclusions; before: the branch that was dropped, whose work it goes on with), or goes on with the one its branch has: contract is contractPlan's; when its `empty` names fields,
    // the track is not to be opened. prompt: the description, by: that conversation.
    checkTrack({ session, branch, parent, output, words, unknown, exclusions, ...given }) {
      newBranchName(branch);
      const above = namedParent(parent),
        draft = { output, words, unknown, exclusions };
      requireConverted(session);
      const doc = historyNow(session),
        header = doc.headers.get(branch),
        { refusal, ...found } = decideTrack(doc, { name: branch, parent: above, given });
      if (refusal) throw new Error(refusal);
      const contract = contractPlan(session, branch, header, draft);
      if (contract.refusal) throw new Error(contract.refusal);
      if (contract.empty.length) return { ...found, contract };
      if (contract.kind === 'new') requireNoMark(draft);
      if (found.mode === 'use' && header.kind) return { ...found, contract };
      const aim = declared(given, { contract: true }),
        why = sentBack(session, branch, aim);
      if (why) throw new Error(`목표를 되돌려받았습니다: ${why} 목표를 고쳐 다시 띄우세요.`);
      return { ...found, contract, aim };
    },
    openTrack({ session, branch, parent, plan, prompt, by, before, output, words, unknown, exclusions, ...given }) {
      return write(session, (doc) => {
        const header = doc.headers.get(branch),
          draft = { output, words, unknown, exclusions },
          found = decideTrack(doc, { name: branch, parent: namedParent(parent), given });
        if (plan) requireSame(plan, found);
        else if (found.mode !== 'use') throw new Error(found.refusal || `작업 브랜치 '${branch}'이 없습니다.`);
        const contract = plan ? contractPlan(session, branch, header, draft) : { kind: 'goOn' };
        if (plan) requireSameContract(plan.contract, contract);
        const there = contract.kind === 'goOn' && C.readContract(whereOf(session, branch));
        const files =
          contract.kind === 'new'
            ? beginContract({
                session,
                branch,
                header,
                plan: contract,
                draft,
                prompt,
                by,
                aim: plan.aim,
                ended: contract.over ? contract.ended || doc.own(branch).at(-1)?.timestamp || header.started : null,
                before,
              })
            : there && !there.error
              ? goOnContract({ session, branch, header, contract: there, prompt })
              : [];
        if (found.mode === 'use')
          return {
            files,
            edits: header.status === OPEN ? [] : [[branch, (block) => withStatus(block, OPEN)]],
            result: found,
          };
        return { ...declare(doc, { session, name: branch, ...found, aim: plan.aim, files }), result: found };
      });
    },
    // The same for a conversation put on a new line for the branch it is on (add, join): checkSeat decides, reading
    // only, and seatContract writes. join: the one who subcontracts writes its side later. contractOf: what a branch
    // has now, {contract, state, text} or null.
    checkSeat({ session, branch, join = false, ...draft }) {
      requireConverted(session);
      const contract = contractPlan(session, branch, historyNow(session).headers.get(branch), draft);
      if (contract.refusal) throw new Error(contract.refusal);
      if (contract.kind === 'goOn') return contract;
      if (!contract.existing) TF_REFUSED.E80({ session, branch });
      if (join) return contract;
      if (contract.empty.length) TF_REFUSED.E79(contract.empty, '묶지');
      requireNoMark(draft);
      return contract;
    },
    seatContract({ session, branch, plan, by, ...draft }) {
      write(session, (doc) => {
        const header = doc.headers.get(branch),
          now = contractPlan(session, branch, header, draft);
        requireSameContract(plan, now);
        return {
          files:
            now.kind === 'new'
              ? beginContract({ session, branch, header, plan: now, draft, by })
              : goOnContract({ session, branch, header, contract: C.readContract(whereOf(session, branch)) }),
        };
      });
    },
    contract: giverContract,
    finishTrack,
    placeAt,
    contractOf: ({ session, branch }) => C.contractState(whereOf(session, branch)),
    branch({ action, branch, parent, conversation_id, reason, ...given }) {
      if (action === 'attach') {
        if (!branch) throw new Error('branch가 필요합니다.');
        requireConverted(withGraphRead(project, (g) => resolve(conversation_id, g)).session);
        const text = load({ branch, conversation_id });
        markDoc(conversation_id);
        return text;
      }
      if (action === 'abandon') return abandon({ branch, reason, conversation_id });
      const other = { merge: mergeContract, ask: askContract, contract: readsContract }[action];
      if (other) return other({ branch, conversation_id, ...given });
      if (action !== 'create') throw new Error('action은 create/attach/abandon/merge/contract/ask입니다.');
      newBranchName(branch);
      const above = namedParent(parent),
        { session, stem } = withGraphRead(project, (g) => resolve(conversation_id, g)),
        asked = { name: branch, parent: above, here: stem };
      requireConverted(session);
      const doc = historyNow(session),
        file = docFile(directory(session), branch),
        there = doc.headers.get(branch),
        contract = there && isOpen(there.status) ? C.readContract(whereOf(session, branch)) : null;
      if (contract) return handIn({ session, stem, branch, contract, given: { ...given, parent }, conversation_id });
      const alone = ['words', 'unknown', 'exclusions'].filter((key) => given[key] !== undefined);
      if (alone.length)
        throw new Error(
          `작업 브랜치 '${branch}'에는 계약이 없어 ${alone.join('·')}를 받지 않습니다. 쓰지 않았습니다. 계약은 하청받은 트랙에만 있습니다. 사용자 말씀과 아직 모르는 것은 input에, 빼는 것은 constraints에 적으세요.`,
        );
      const written = there && isOpen(there.status) ? optionalRead(file) : '';
      if (courseUnwritten(written)) {
        if (doc.openAt(stem) !== branch) throw new Error(decide(doc, asked).refusal);
        return fillIn({ session, branch, file, given: { ...given, parent }, conversation_id });
      }
      if (given.course !== undefined && given.goal === undefined && given.ongoing === undefined && courseWritten(written))
        throw new Error(
          `작업 브랜치 '${branch}'의 과정은 이미 적혀 있어 쓰지 않았습니다. 고치려면 문서를 직접 고치세요: ${tilde(file)}`,
        );
      const aim = declared(given),
        plan = decide(doc, asked);
      if (plan.refusal) throw new Error(plan.refusal);
      const why = sentBack(session, branch, aim);
      if (why)
        throw new Error(
          `목표를 되돌려받아 열지 않았습니다(아무것도 쓰지 않음): ${why}\n목표를 고쳐 branch create를 다시 부르세요.`,
        );
      write(session, (doc) => {
        requireSame(plan, decide(doc, asked));
        return declare(doc, { session, name: branch, ...plan, aim });
      });
      const done = {
        open: `'${branch}'을 열었습니다(상위: ${plan.parent === 'main' ? '메인' : plan.parent}).`,
        again: `'${branch}'을 다시 선언했습니다.`,
        attach: `'${branch}'에 문서를 붙였습니다.`,
      }[plan.mode];
      try {
        bind(session, branch, conversation_id);
      } catch (error) {
        throw new Error(
          `작업 브랜치 ${done} 그러나 이 대화를 옮기지 못했습니다(${error.message}). branch(action: "attach", branch: "${branch}")로 이어 가세요.`,
          { cause: error },
        );
      }
      tracks({ session }, conversation_id);
      markDoc(conversation_id);
      const block = withGraphRead(project, (g) => placeBlock(g, session, branch));
      return `작업 브랜치 ${done} 이 대화는 이제 여기에 있습니다.\n\n${block}`;
    },
    // branch: a work branch (map, find and overview read its line, lineageOf; the others that branch), null the whole
    // session; left out, as each action does on its own (callers in code only: the read tool asks for it).
    inspect({
      action = 'map',
      name,
      branch,
      all = false,
      limit = 30,
      count = 5,
      id,
      file,
      query,
      depth = 2,
      conversation_id,
    }) {
      if (all && action !== 'branch') throw new Error('all은 branch 조회에서만 씁니다.');
      if (MAIN.includes(branch)) branch = 'main';
      return (action === 'files' ? withGraph : withGraphRead)(project, (g) => {
        const previous = connection(conversation_id),
          selected = name || previous?.session,
          named = typeof branch === 'string' && branch !== 'main';
        if (action === 'entry') {
          if (!id) throw new Error('id가 필요합니다.');
          return g.entry(id, selected, branch).body;
        }
        const requireSession = () => {
          if (!selected) throw new Error('작업 세션 이름이 필요합니다.');
        };
        const requireBranch = () => {
          requireSession();
          g.session(selected);
          if (named && !g.header(selected, branch))
            throw new Error(
              `작업 브랜치 '${branch}'이 작업 세션 '${selected}'에 없습니다. 세션 전체를 보려면 branch: null입니다.`,
            );
        };
        if (action === 'find') {
          if (!file && !query) throw new Error('find에는 file 또는 query가 필요합니다.');
          if (named) {
            requireBranch();
            const line = lineageOf(g.branches(selected), branch),
              { inside, outside } = g.findWithin(line, { file, query, session: selected, limit });
            return findText(g, inside, { scope: selected, query, file, branch, outside });
          }
          const scope =
            name || (!path.isAbsolute(file || '') && !(file || '').startsWith('~/') ? previous?.session : undefined);
          return findText(g, g.find({ file, query, session: scope, limit }), { scope, query, file });
        }
        if (action === 'conversation') {
          if (id && id !== 'current') return g.conversationView(id, { session: name, limit });
          // This conversation is the one the host names, exactly: never another its ID begins.
          if (!conversation_id)
            throw new Error('이 대화의 ID를 알 수 없습니다. 읽을 대화의 id를 주세요(호스트 연결이 채우지 않았습니다).');
          return g.conversationView(conversationKey(host, conversation_id), { session: name, limit, exact: true });
        }
        if (action === 'branch' && all) {
          if (name || branch) throw new Error('branch 조회에서 all: true는 name·branch와 함께 쓸 수 없습니다.');
          return g.activityOverview({ all: true, limit });
        }
        requireSession();
        if (action === 'files') return g.files(selected, { id, branch, depth });
        requireBranch();
        if (action === 'branch')
          return branch ? g.branchView(selected, branch, { limit }) : g.activityOverview({ session: selected, limit });
        if (action === 'map') {
          const walked = trail(g, conversation_id);
          return g.map(
            selected,
            branch,
            limit,
            walked.filter((p) => p.session === selected).map((p) => p.stem),
          );
        }
        if (action === 'overview')
          return overview(g, {
            name: selected,
            stem: named ? branch : 'main',
            todos: openTodos(directory(selected)),
            today: today(timezone, now()),
          });
        if (action === 'recent') {
          const bodies = (list) => list.map((e) => e.body).join('\n\n') || '(기록 없음)';
          if (branch === null) return bodies(sessionSaves(g, selected, count).map((r) => g.detail(r)));
          const stem = branch || (!name && previous ? effective(previous, g) : 'main');
          return bodies(g.recent(selected, stem, count));
        }
        throw new Error('action은 overview/map/recent/entry/find/files/conversation/branch입니다.');
      });
    },
    // Current work context of a connected conversation, without changing the connection.
    identity({ conversation_id }) {
      const bound = connection(conversation_id);
      if (!bound?.session) return '';
      return withGraphRead(project, (g) =>
        g.names().includes(bound.session) ? work(g, bound.session, effective(bound, g), { conversation_id }) : '',
      );
    },
    // Start hook, run at every start (startup, resume, /clear, compact). A conversation
    // the core already knows keeps its place. A new one takes the place of the first
    // ancestor that holds one (`origins`, nearest first: the conversation it continues,
    // the one /clear replaced, the one it was copied from; `host` when another app's) — session and branch whole —
    // or the session named for it, on main. Nothing is opened or closed here.
    // Where a conversation works, without changing anything: a conversation the core
    // already knows keeps its place. A new one takes the place of the first ancestor that
    // holds one (`origins`, nearest first: the conversation it continues, the one /clear
    // replaced, the one it was copied from) — session and branch whole — or the session
    // named for it, on main. Several start hooks may ask at once; the answer is the same.
    locate,
    recovery({ place, source, starts = [], read }) {
      const chain = chainOf(
        connection,
        starts.map((s) => ({ ...s, host: s.host || host })),
      );
      const calls = [];
      if (typeof read === 'function')
        for (const item of chain) {
          try {
            const found = read(item.id, item.transcript, item.host);
            if (Array.isArray(found))
              calls.push(...found.map(({ summary, at }) => ({ summary, at, conversation: item.id, host: item.host })));
          } catch {
            /* an unreadable transcript contributes no calls */
          }
        }
      return withGraphRead(project, (g) =>
        recoveryText(g, {
          project,
          place,
          source,
          host,
          chain,
          calls,
          trail: trail(g, starts[0]?.id),
          manager: managesOpen(
            project,
            chain.map((item) => ({ host: item.host || host, id: item.id })),
          ),
        }),
      );
    },
    // Start hook: give the conversation its place (nothing is opened or closed here).
    // The memory scope given at this start (info.memory: a start file's) or taken over goes on the
    // connection, narrowing only; a conversation without a place keeps it too. One being brought back to a track
    // (core/tf.mjs comingBack) stays where that put it, its branch open or not: null.
    start({ conversation_id, session_name, session_branch, origins = [], info = {} }) {
      const place = locate({ conversation_id, session_name, session_branch, origins });
      const m = recordedScope([
        connection(conversation_id)?.memory,
        info.memory,
        ...origins.map((o) => connection(o.conversation_id, o.host || host)?.memory),
      ]);
      if (comingBack(project, { host, id: conversation_id })) {
        note(conversation_id, Object.fromEntries(Object.entries({ ...info, memory: m }).filter(([, v]) => v !== undefined && v !== null && v !== '')));
        return null;
      }
      if (!place) {
        if (m !== undefined) note(conversation_id, { memory: m });
        return null;
      }
      const ref = (l) => formatPreviousRef(l.host || host, l.conversation_id, host);
      const replaced = origins.filter(
        (l) => (l.kind === 'continued' || l.kind === 'clear') && parsePreviousRef({ id: l.conversation_id }),
      );
      const previous = [...new Set(replaced.map(ref))];
      // `previous` holds both kinds; the one a /clear replaced is also kept by itself, for its report
      // (core/self-report.mjs startReport).
      const cleared = replaced.find((l) => l.kind === 'clear');
      bind(place.session, place.stem, conversation_id, {
        ...info,
        memory: m,
        ...(previous.length ? { previous } : {}),
        ...(cleared ? { cleared: ref(cleared) } : {}),
      });
      return place;
    },
    growthNotice,
    turnStart,
    // The fixed documents of a place (core/context-file.mjs), and what a conversation has seen once they went in.
    fixed: (place) => fixedBundle(project, place),
    placeSeen,
    // The two parts of the work context for a place as the start hook sends them: the
    // work session part cut down to `headBudget` and the work context to `budget`.
    // conversation_id: whose way over the branches is shown (or the first of `starts`, as recovery takes them).
    parts({ session, stem }, { budget = Infinity, headBudget = Infinity, conversation_id, starts = [] } = {}) {
      const cid = conversation_id || starts[0]?.id;
      return withGraphRead(project, (g) => ({
        head: sessionPart(g, { name: session, stem, budget: headBudget }),
        context: fittedContext(
          g,
          { name: session, stem, trail: trail(g, cid), todos: todos(session), today: today(timezone, now()) },
          budget,
        ),
      }));
    },
  };
}
