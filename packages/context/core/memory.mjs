import { optionalRead, atomicText, noSymlink } from './storage.mjs';
import { locked } from './lock.mjs';
// Short permanent memory: two small files of one-line items that go in at start, compaction,
// /clear and load (the work session's sessions/<name>/memory.md and the project's
// .head/memory.md). One item a line, the ID line first:
//   <!-- head-context memory · next 6 -->
//   - [m1] 2026-12-19 · <text> · 근거: <evidence>
// A limit counts the stored line whole, in code points. A line out of format, or longer than
// the layer's per-item limit, stays in the file but is neither counted nor put in. Counted
// lines go in in file order while the count and the running total stay within the layer's
// limits; the rest are over the limit (told in one line, and an add is refused until the file
// is back within them). Removed IDs are not reused.
export const MEMORY_LIMITS = {
  session: { items: 12, total: 2500, item: 300, label: '작업 세션 기억' },
  global: { items: 8, total: 1200, item: 250, label: '전체 기억' },
};
export const STALE_DAYS = 45;
export const MEMORY_HEADER =
  '이 항목들은 출처가 붙은 과거 결정·정정·함정의 단서입니다. 사용자의 지금 지시, 프로젝트 지침, context.md, 실제 코드·파일과 다르면 실제 쪽을 따르고 낡은 항목은 memory 도구로 고치거나 지우세요.';
// Scope: none < session < all. No value is no limit (all); a value not known is session (closed).
const RANK = { none: 0, session: 1, all: 2 };
const empty = (v) => v === undefined || v === null || v === '';
export const scopeValue = (v) => (empty(v) ? 'all' : typeof v === 'string' && Object.hasOwn(RANK, v) ? v : 'session');
export const narrowestScope = (values) => values.map(scopeValue).reduce((a, b) => (RANK[b] < RANK[a] ? b : a), 'all');
// What a connection records: only when some value is given (otherwise nothing is written).
export const recordedScope = (values) => (values.some((v) => !empty(v)) ? narrowestScope(values) : undefined);

const ITEM = /^-\s*\[m(\d+)\]\s+(\d{4}-\d{2}-\d{2})\s+·\s+(.+?)\s+·\s+근거:\s*(.+)$/;
const ANY_ID = /^-\s*\[m(\d+)\]/;
const ID_LINE = /^<!-- head-context memory · next (\d+) -->$/;
const idLine = (next) => `<!-- head-context memory · next ${next} -->`;
const size = (s) => Array.from(s).length;
const number = (n) => n.toLocaleString('en-US');
// One file's lines: the ID line aside, every other line as it is.
function split(text) {
  let marked = 0;
  const rest = [];
  for (const line of text.split('\n')) {
    const m = ID_LINE.exec(line.trim());
    if (m) marked = Math.max(marked, Number(m[1]));
    else rest.push(line);
  }
  while (rest.length && !rest.at(-1).trim()) rest.pop();
  let next = marked;
  for (const line of rest) {
    const m = ANY_ID.exec(line.trim());
    if (m) next = Math.max(next, Number(m[1]) + 1);
  }
  return { rest, next: Math.max(next, 1) };
}
function parse(text, limits) {
  const { rest, next } = split(text);
  const counted = [];
  let unparsed = 0;
  for (const raw of rest) {
    const line = raw.trim();
    if (!line) continue;
    const m = ITEM.exec(line);
    if (m && size(line) <= limits.item) counted.push({ id: `m${m[1]}`, date: m[2], line, length: size(line) });
    else unparsed++;
  }
  const shown = [],
    over = [];
  let total = 0;
  for (const item of counted) {
    if (!over.length && shown.length + 1 <= limits.items && total + item.length <= limits.total) {
      shown.push(item);
      total += item.length;
    } else over.push(item);
  }
  return { shown, over, unparsed, used: counted.reduce((n, i) => n + i.length, 0), next, rest };
}
export function readMemory(file, limits) {
  const read = parse(optionalRead(noSymlink(file)), limits);
  delete read.rest;
  return read;
}
const write = (file, next, lines) => atomicText(file, [idLine(next), ...lines].join('\n') + '\n');
// Adds one line at the end, or refuses (nothing written) with the limit it would pass.
export function addMemory(file, limits, { text, evidence, date }) {
  noSymlink(file);
  return locked(file, () => {
    const read = parse(optionalRead(file), limits);
    const id = `m${read.next}`,
      line = `- [${id}] ${date} · ${text} · 근거: ${evidence}`,
      length = size(line);
    const counted = read.shown.length + read.over.length;
    const passed =
      length > limits.item
        ? `항목당 ${number(limits.item)}자`
        : counted + 1 > limits.items
          ? `항목 수 ${number(limits.items)}개`
          : read.used + length > limits.total
            ? `총 ${number(limits.total)}자`
            : null;
    if (passed) return { refused: passed, length };
    write(file, read.next + 1, [...read.rest, line]);
    return { id };
  });
}
// Takes out the line of `id` (counted or not); the next number stays as it was.
export function removeMemory(file, id) {
  noSymlink(file);
  return locked(file, () => {
    const { rest, next } = split(optionalRead(file));
    const at = rest.findIndex((l) => ANY_ID.exec(l.trim())?.[1] === id.slice(1));
    if (at < 0) return false;
    write(
      file,
      next,
      rest.filter((_, i) => i !== at),
    );
    return true;
  });
}
const days = (from, to) => Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
// The text that goes in: '' when neither layer has an item (no header either).
export function memoryBlock({ global, session, name, today }) {
  const layer = (read, title) => {
    if (!read?.shown.length) return [];
    const lines = read.shown.map((i) => {
      const n = days(i.date, today);
      return n > STALE_DAYS ? `${i.line} (${n}일 지남)` : i.line;
    });
    return ['', title, ...lines, ...(read.over.length ? [`(상한 밖 ${read.over.length}개 — memory list)`] : [])];
  };
  const parts = [
    ...layer(global, `## 전체 기억 (${global?.shown.length}/${MEMORY_LIMITS.global.items})`),
    ...layer(session, `## 작업 세션 기억: ${name} (${session?.shown.length}/${MEMORY_LIMITS.session.items})`),
  ];
  return parts.length ? ['# 기억', MEMORY_HEADER, ...parts].join('\n') : '';
}
// The list at the end of every memory tool answer.
export function memoryList(read, title, limits) {
  const items = [...read.shown, ...read.over];
  return [
    `## ${title} (${number(items.length)}/${number(limits.items)} · ${number(read.used)}/${number(limits.total)}자 · 남은 ${number(limits.total - read.used)}자)`,
    ...(items.length ? items.map((i) => i.line) : ['(항목 없음)']),
    ...(read.over.length ? [`(상한 밖 ${read.over.length}개)`] : []),
    ...(read.unparsed ? [`(형식이 맞지 않거나 항목당 상한을 넘어 넣지 않는 줄 ${read.unparsed}개)`] : []),
  ].join('\n');
}
