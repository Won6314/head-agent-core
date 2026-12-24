import fs from 'node:fs';
import path from 'node:path';
import { optionalRead, atomicText, noSymlink } from './storage.mjs';
import { locked } from './lock.mjs';
// To-dos belong to the work session, not to a branch or a conversation: a branch closes,
// the to-do stays. One line each in the session's todo.md, the format earlier tools wrote with tags after it:
//   - [ ] 2026-09-18 기한 2026-09-23(수) "사용자 원문" · [needs_decision]
//   - [ ] ... "..." · [브랜치 X] · [needs_decision]   (work left on the work branch X)
//   - [ ] ... · [auto_readonly] · [미룸 2회 · 첫 기한 2026-09-10 · 경과 9일 · 사유: ...]
//   - [x] ...                                   (done)
//   - [-] ... · [버림 2026-09-24 · 사유: ...]   (given up)
// auto_readonly: read-only checking anyone may finish without asking the user; needs_decision: the user decides.
// A line of an earlier tool carries no kind and is read as needs_decision.
const WEEKDAY = '일월화수목금토',
  DATE = /^\d{4}-\d{2}-\d{2}$/;
const LINE = /^\s*-\s*\[( |x|X|-)\]\s*(\d{4}-\d{2}-\d{2})?(?:\s+기한\s+(\d{4}-\d{2}-\d{2})(?:\([^)]*\))?)?\s*(.*)$/;
const TAG = /\s+·\s+\[(auto_readonly|needs_decision|브랜치 [A-Za-z0-9가-힣._-]+|미룸 [^[\]]*|버림 [^[\]]*)\]$/;
const DEFER = /^미룸 (\d+)회 · 첫 기한 (\d{4}-\d{2}-\d{2}) · 경과 (\d+)일/;
export const TODO_KINDS = { auto_readonly: '읽기 전용 확인', needs_decision: '결정 필요' };
export const TODO_LIMIT = 12;
export const STUCK_COUNT = 5;
const STUCK_DEFERS = 2,
  STUCK_DAYS = 7;
const todoFile = (dir) => noSymlink(path.join(dir, 'todo.md'));
// The calendar day in the project's time zone (the computer's when unset).
export function today(timeZone, now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(now),
  );
}
const dayOf = (iso) => Date.parse(`${iso}T00:00:00Z`);
const weekday = (iso) => WEEKDAY[new Date(dayOf(iso)).getUTCDay()];
const dayAfter = (iso) => new Date(dayOf(iso) + 86400000).toISOString().slice(0, 10);
const daysPast = (due, day) => (due && day ? Math.max(0, Math.round((dayOf(day) - dayOf(due)) / 86400000)) : 0);
// A date that is on the calendar (not 2026-02-31).
const realDate = (iso) =>
  DATE.test(iso) && !Number.isNaN(dayOf(iso)) && new Date(dayOf(iso)).toISOString().slice(0, 10) === iso;
const flat = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const reasonText = (text) => flat(text).replace(/\[/g, '(').replace(/\]/g, ')').replace(/"/g, "'");
const dueText = (due) => (due ? ` 기한 ${due}(${weekday(due)})` : '');
const branchTag = (branch) => (branch ? ` · [브랜치 ${branch}]` : '');
function parseLine(line, index) {
  const m = LINE.exec(line);
  if (!m) return null;
  let raw = m[4].trim(),
    branch = null,
    kind = null,
    defer = null,
    drop = null;
  for (let tag; (tag = TAG.exec(raw)); raw = raw.slice(0, tag.index)) {
    const text = tag[1];
    if (text.startsWith('미룸 ')) {
      const d = defer === null && DEFER.exec(text);
      if (!d) break;
      defer = { tag: text, count: Number(d[1]), first: d[2], elapsed: Number(d[3]) };
    } else if (text.startsWith('버림 ')) {
      if (drop !== null) break;
      drop = text;
    } else if (text.startsWith('브랜치 ')) {
      if (branch !== null) break;
      branch = text.slice('브랜치 '.length);
    } else {
      if (kind !== null) break;
      kind = text;
    }
  }
  return {
    index,
    line,
    done: m[1] !== ' ',
    created: m[2] || '',
    due: m[3] || '',
    text: raw.replace(/^"(.*)"$/s, '$1'),
    raw,
    branch,
    marked: kind,
    kind: kind || 'needs_decision',
    defers: defer?.count || 0,
    first: defer?.first || '',
    elapsed: defer?.elapsed || 0,
  };
}
const parseTodo = (text) => text.split('\n').map(parseLine).filter(Boolean);
const openOf = (text) => parseTodo(text).filter((t) => !t.done);
// Open items: dated ones first by due date, then the rest newest first.
const inOrder = (items) =>
  items.sort(
    (a, b) =>
      (a.due ? 0 : 1) - (b.due ? 0 : 1) ||
      a.due.localeCompare(b.due) ||
      b.created.localeCompare(a.created) ||
      b.index - a.index,
  );
export const openTodos = (dir) => inOrder(openOf(optionalRead(todoFile(dir))));
// Due tomorrow or earlier.
export const dueSoon = (t, day) => Boolean(t.due) && t.due <= dayAfter(day);
export const overdue = (t, day) => Boolean(t.due) && Boolean(day) && t.due < day;
// Days an item has gone past its dates in all: what the put-offs before added up to and the days past this one.
export const elapsedDays = (t, day) => (t.elapsed || 0) + daysPast(t.due, day);
// Put off again and again, or long past: the ones shown apart until someone does or drops them.
export const stuck = (t, day) => (t.defers || 0) >= STUCK_DEFERS || elapsedDays(t, day) >= STUCK_DAYS;

// Show total days past all deadlines only when that adds to the current delay.
export function todoState(t, day, { kind = true } = {}) {
  const late = daysPast(t.due, day),
    elapsed = elapsedDays(t, day);
  return `- ${[
    t.due && `기한 ${t.due}${late ? `(D+${late})` : ''}`,
    t.defers && `미룸 ${t.defers}회`,
    elapsed > late && `누적 경과 ${elapsed}일`,
    kind && TODO_KINDS[t.kind],
    t.text,
  ]
    .filter(Boolean)
    .join(' · ')}`;
}
export const listOrder = (items, day) => [...items.filter((t) => stuck(t, day)), ...items.filter((t) => !stuck(t, day))];
// The part of the work context for the items left undone again and again; [] when there is none.
export const stuckLines = (items, day, { count = STUCK_COUNT, show = (line) => line } = {}) => {
  const all = items.filter((t) => stuck(t, day)),
    shown = all.slice(0, count);
  return all.length
    ? [
        `## 계속 밀리고 있는 할 일 (${all.length}) — 지금 바로 착수할지, 안 할 일이면 버릴지(drop) 정하세요`,
        ...shown.map((t) => show(todoState(t, day))),
        ...(all.length > shown.length ? [`(외 ${all.length - shown.length}건 — todo list)`] : []),
      ]
    : [];
};
// The overdue items as lines, at most `count`.
export const overdueLines = (items, day, { count = Infinity, kind = false } = {}) => [
  ...items.slice(0, count).map((t) => todoState(t, day, { kind })),
  ...(items.length > count ? [`(외 ${items.length - count}건 — todo list)`] : []),
];
const SETTLE =
  '했으면 todo done, 뒤로 옮기면 defer(due), 하지 않을 일이면 drop(reason). 사용자가 정할 일이면 먼저 물으세요.';
// Why a save that would close a work branch is refused; '' when nothing is overdue.
export function closeRefusal(dir, day) {
  const late = openTodos(dir).filter((t) => overdue(t, day));
  return late.length
    ? [
        `이 작업 세션에 기한이 지난 할 일이 ${late.length}건 있어 작업 브랜치를 닫지 않았습니다. 기록하지 않았습니다.`,
        ...overdueLines(late, day),
        `하나씩 정리한 뒤 다시 저장하세요: ${SETTLE}`,
        '기록을 먼저 남기려면 next를 주어 저장하세요(브랜치는 열린 채 남습니다).',
      ].join('\n')
    : '';
}
const NOT_ADDED = '넣지 않았습니다.';
// Adds one item, everything checked under the lock of the file it goes into. other: the name of the work session
// when it is not this conversation's. {line} when added, {same} when it is there already; a refusal throws.
export function addTodo(dir, { text, due, kind, timeZone, now = Date.now(), other = null }) {
  const clean = flat(text),
    day = today(timeZone, now);
  if (!clean) throw new Error('text(할 일)가 필요합니다.');
  if (!due)
    throw new Error(
      `기한(due: YYYY-MM-DD)이 필요합니다. 날짜를 정해 다시 넣거나, 이 작업에서 이어 할 일이면 save의 next에 적으세요. ${NOT_ADDED}`,
    );
  if (!realDate(due) || due < day)
    throw new Error(`due는 오늘 이후의 실제 날짜(YYYY-MM-DD)입니다. ${NOT_ADDED}`);
  if (!Object.hasOwn(TODO_KINDS, kind ?? ''))
    throw new Error(
      `kind가 필요합니다. auto_readonly: 사용자에게 묻지 않고 읽기 전용으로 확인하고 끝낼 수 있는 일. needs_decision: 사용자가 정해야 하는 일. ${NOT_ADDED}`,
    );
  const file = todoFile(dir),
    quoted = clean.startsWith('"') ? clean : `"${clean.replace(/"/g, "'")}"`,
    line = `- [ ] ${day}${dueText(due)} ${quoted} · [${kind}]`;
  return locked(file, () => {
    const prior = optionalRead(file),
      open = inOrder(openOf(prior)),
      item = parseLine(line, 0),
      same = open.find((t) => t.text === item.text && t.due === item.due);
    if (same) return { same };
    const late = open.filter((t) => overdue(t, day));
    if (other && (late.length || open.length >= TODO_LIMIT))
      throw new Error(
        [
          `작업 세션 '${other}'에 기한 지난 할 일 ${late.length}건, 열린 할 일 ${open.length}건이 있어 넣지 않았습니다. 그 세션의 대화나 비서에게 정리를 요청하고, 넣으려던 내용을 함께 전하세요.`,
          ...overdueLines(late, day, { count: 5 }),
        ].join('\n'),
      );
    if (late.length)
      throw new Error(
        [
          `이 작업 세션에 기한이 지난 할 일이 ${late.length}건 있습니다.`,
          ...overdueLines(late, day),
          `하나씩 정리한 뒤 다시 넣으세요: ${SETTLE}`,
          NOT_ADDED,
        ].join('\n'),
      );
    if (open.length >= TODO_LIMIT)
      throw new Error(
        `열린 할 일이 ${open.length}건입니다(상한 ${TODO_LIMIT}건). 끝난 것은 done, 하지 않을 것은 drop으로 정리한 뒤 다시 넣으세요. ${NOT_ADDED}`,
      );
    atomicText(file, prior + (prior && !prior.endsWith('\n') ? '\n' : '') + line + '\n');
    return { line };
  });
}
// The one open item `match` fits, its line written again as edit(item) gives it; nothing changes when it fits none
// or several.
function changeTodo(dir, match, edit) {
  const needle = String(match || '')
    .trim()
    .toLowerCase();
  if (!needle) throw new Error('match(고를 항목 원문의 일부)가 필요합니다.');
  const file = todoFile(dir);
  return locked(file, () => {
    const text = optionalRead(file),
      hits = openOf(text).filter((t) => t.line.toLowerCase().includes(needle));
    if (hits.length !== 1) return { changed: false, hits };
    const lines = text.split('\n'),
      line = edit(hits[0]);
    lines[hits[0].index] = line;
    atomicText(file, lines.join('\n'));
    return { changed: true, hits, item: parseLine(line, hits[0].index) };
  });
}
export const doneTodo = (dir, match) => changeTodo(dir, match, (t) => t.line.replace('[ ]', '[x]'));
// A new date. Moving one that had a date counts: how often, its first date and the days it went past them stay on
// the line in one tag.
export function deferTodo(dir, { match, due, reason, timeZone, now = Date.now() }) {
  const day = today(timeZone, now);
  if (!due) throw new Error('defer에는 새 기한(due: YYYY-MM-DD)이 필요합니다. 옮기지 않았습니다.');
  if (!realDate(due) || due < day)
    throw new Error('due는 오늘 이후의 실제 날짜(YYYY-MM-DD)입니다. 옮기지 않았습니다.');
  return changeTodo(dir, match, (t) => {
    if (t.due && due <= t.due)
      throw new Error(`새 기한은 지금 기한(${t.due})보다 뒤여야 합니다. 옮기지 않았습니다.`);
    const why = reasonText(reason),
      tag = t.due
        ? ` · [미룸 ${t.defers + 1}회 · 첫 기한 ${t.first || t.due} · 경과 ${elapsedDays(t, day)}일${why ? ` · 사유: ${why}` : ''}]`
        : '';
    return `- [ ]${t.created ? ` ${t.created}` : ''}${dueText(due)} ${t.raw}${branchTag(t.branch)}${t.marked ? ` · [${t.marked}]` : ''}${tag}`;
  });
}
export function dropTodo(dir, { match, reason, timeZone, now = Date.now() }) {
  const why = reasonText(reason);
  if (!why) throw new Error('drop에는 reason(하지 않기로 한 이유)이 필요합니다. 버리지 않았습니다.');
  return changeTodo(
    dir,
    match,
    (t) => `${t.line.trimEnd().replace('[ ]', '[-]')} · [버림 ${today(timeZone, now)} · 사유: ${why}]`,
  );
}
