import path from 'node:path';
import { mapSummary, contentBody } from './history.mjs';
import { renderMap, clock, shortStem, branchIndexLines } from './map-view.mjs';
import { isOpen, isMerge } from './lifecycle.mjs';
import { trailLines, TRAIL_COUNT } from './trail.mjs';
import { todoLine, dueSoon } from './todo.mjs';
export const RECENT_COUNT = 3;
export const SUMMARY_LIMIT = 30;
export const TODO_COUNT = 3;
// How long a conversation that cannot be told alive (a desktop app's) is shown in the list.
export const RECENT_DAYS = 7;
export const HOOK_BUDGET = 9000; // characters of one hook output; the host cuts each output at 10,000 (measured on 2.1.303).
const marker = (e) => (e.branch ? `브랜치 ${e.branch} ${e.status}${e.reason ? ` · 이유: ${e.reason}` : ''}` : '');
const cut = (text, n) => {
  const a = Array.from(String(text));
  return a.length > n ? a.slice(0, n).join('') + '…' : String(text);
};
// How a work branch is named to a reader: its own name, or for an automatic 0.6 name
// the short form the map uses plus the label it carried.
export function branchTitle(b) {
  const short = shortStem(b.name);
  return short === b.name ? b.name : `${short} ${b.label || ''}`.trim();
}
// The last save a stem made itself: not the entry a branch merged into it left there, nor an
// index line earlier versions wrote on main for a branch save.
export function lastOwn(g, session, stem) {
  const rows = g.own(session, stem);
  for (let i = rows.length - 1; i >= 0 && i >= rows.length - 200; i--) {
    const e = g.detail(rows[i]);
    if (!isMerge(e) && !e.source) return e;
  }
  return null;
}
// The open work branches of a session, newest activity first, each with its last save.
export function openBranches(g, name) {
  return g
    .branches(name)
    .filter((b) => isOpen(b.status))
    .map((b) => {
      const e = lastOwn(g, name, b.name);
      return {
        ...b,
        title: branchTitle(b),
        last_at: e?.timestamp || b.started || '',
        next: e?.next || '',
        saves: Boolean(e),
      };
    })
    .sort((a, b) => String(b.last_at).localeCompare(String(a.last_at)));
}
// What a conversation receives about its work session comes in two parts, so that the
// part that must arrive never shares a cap with the part that may be long:
//   sessionPart — the work session's name, context.md whole, and the work branch this
//     conversation is on.
//   contextPart — the open work branches and their next, the open to-dos, the record map
//     (git-shaped), the work branches this conversation went through, and this conversation's
//     branch: its recap and newest saves.
// Data only — what the parts mean is in the server instructions. load returns
// both, the start hook sends them as separate outputs.
export function sessionPart(g, { name, stem, conversation = true }) {
  const s = g.session(name),
    b = stem === 'main' ? null : g.header(name, stem);
  const lines = [`# 작업 세션: ${name}`, `작업 세션 폴더: ${path.join(g.topics, name)}`, '', s.context.trim()];
  if (conversation)
    lines.push(
      '',
      `이 대화의 작업 브랜치: ${b ? `${branchTitle({ name: stem, ...b })}${isOpen(b.status) ? '' : ` (${b.status})`}` : '없음(메인)'}`,
    );
  return lines.join('\n');
}
// Saves shown with their body. bodyChars cuts a body to its first characters and points
// at the whole one (read entry); 0 leaves the body out. The newest next stays.
// lineChars (fitting only) shortens the heading and marker lines, and the last next to five
// times that.
function saves(g, name, rows, { bodyChars = null, lineChars = null } = {}) {
  const time = clock(g.timezone),
    ids = g.shortIds(name),
    lines = [],
    fit = (text, n = lineChars) => (lineChars === null ? text : cut(text, n));
  // When the newest entry is one a branch merged in, the next is the one of the last own save.
  const nextOf = (e) => (isMerge(e) ? lastOwn(g, name, e.stem)?.next : e.next);
  rows.forEach((row, i) => {
    const e = g.detail(row),
      last = i === rows.length - 1,
      id = ids.get(row.id),
      body = contentBody(e) || '(본문 없음)';
    const shown =
      bodyChars === null || body.length <= bodyChars
        ? body
        : `${bodyChars ? body.slice(0, bodyChars) + ' …' : ''}(전문: read entry ${id})`;
    lines.push(
      '',
      fit(`### ${id} ${time(row.stamp)} ${mapSummary(e).text}`),
      ...(marker(e) ? [fit(marker(e))] : []),
      shown,
      ...(last && nextOf(e) ? ['', `다음: ${fit(nextOf(e), lineChars * 5)}`] : []),
    );
  });
  return lines;
}
// The newest saves of a whole session, whatever line they are on, without the index lines
// earlier versions left on main.
function sessionSaves(g, name, count) {
  const rows = g.checkpoints(name),
    hidden = branchIndexLines(g, name, rows);
  return rows.filter((r) => !hidden.has(r.id)).slice(-count);
}
export function contextPart(
  g,
  {
    name,
    stem,
    count = RECENT_COUNT,
    limit = SUMMARY_LIMIT,
    todos = [],
    today = '',
    bodyChars = null,
    overview = false,
    // The places this conversation went through (trailOf), at most trailCount branches shown.
    trail = [],
    trailCount = TRAIL_COUNT,
    // Only for fitting (fittedContext): each line to its first lineChars characters, at
    // most branchCount open branches and soonCount due to-dos, the map left out (map:false).
    lineChars = null,
    branchCount = null,
    soonCount = null,
    map: withMap = true,
  },
) {
  const time = clock(g.timezone),
    lines = [],
    fit = (text) => (lineChars === null ? text : cut(text, lineChars));
  const open = openBranches(g, name);
  if (open.length) {
    // This conversation's branch is always among the shown ones.
    const shown =
      branchCount === null || open.length <= branchCount
        ? open
        : [
            ...open.filter((b) => b.name === stem),
            ...open.filter((b) => b.name !== stem).slice(0, branchCount - (open.some((b) => b.name === stem) ? 1 : 0)),
          ].sort((a, b) => open.indexOf(a) - open.indexOf(b));
    lines.push(`## 열린 작업 브랜치 (${open.length})`);
    for (const b of shown)
      lines.push(
        fit(
          `- ${b.title}${!overview && b.name === stem ? ' (이 대화)' : ''} · 마지막 ${b.saves ? time(b.last_at) : '저장 없음'}${b.next ? ` · 다음: ${b.next}` : ''}`,
        ),
      );
    if (shown.length < open.length) lines.push(`(외 ${open.length - shown.length}개 — 전부는 load)`);
  }
  if (todos.length) {
    const due = todos.filter((t) => dueSoon(t, today)),
      soon = soonCount === null ? due : due.slice(0, soonCount),
      rest = todos.filter((t) => !dueSoon(t, today)).slice(0, Math.max(0, TODO_COUNT - soon.length));
    lines.push(
      ...(lines.length ? [''] : []),
      `## 할 일 (열린 ${todos.length}개${due.length ? `, 기한 임박 ${due.length}개` : ''})`,
      ...[...soon, ...rest].map((t) => cut(todoLine(t), 120)),
    );
    if (todos.length > soon.length + rest.length) lines.push('(전체: todo list)');
  }
  const walked = overview ? [] : trailLines(g, trail, { session: name, stem, count: trailCount, lineChars });
  if (walked.length) lines.push(...(lines.length ? [''] : []), ...walked);
  if (withMap) {
    const { lines: map, omitted } = renderMap(g, name, { limit, current: overview ? undefined : stem });
    if (map.length) {
      lines.push(...(lines.length ? [''] : []), '## 흐름 (최신이 위)', ...map.map(fit));
      if (omitted) lines.push(`그 앞 ${omitted}개 — read map`);
    }
  } else lines.push(...(lines.length ? [''] : []), '## 흐름 — 줄여서 뺐습니다(read map)');
  if (overview) {
    const rows = count === 0 ? [] : sessionSaves(g, name, count);
    if (rows.length)
      lines.push('', `## 최근 기록 (작업 세션 전체, ${rows.length}개)`, ...saves(g, name, rows, { bodyChars }));
  } else if (stem !== 'main') {
    const b = g.header(name, stem),
      own = g.own(name, stem),
      recent = count === 0 ? [] : own.slice(-count);
    lines.push(
      ...(lines.length ? [''] : []),
      fit(`## 이 작업 브랜치의 최근 기록: ${branchTitle({ name: stem, ...b })}`),
    );
    if (b.recap)
      lines.push(
        '정리:',
        bodyChars !== null && b.recap.length > bodyChars ? `${b.recap.slice(0, bodyChars)} …` : b.recap,
      );
    if (!recent.length) lines.push('(아직 기록 없음)');
    lines.push(...saves(g, name, recent, { bodyChars, lineChars }));
  }
  return lines.join('\n');
}
// The work context compressed to fit one hook output, never cut off, in this order: fewer
// newest saves (3, 2, 1), each body to its first part with a pointer to the whole, the map
// to 15 then 5 lines, then each line shortened with fewer of the branches gone through and
// the map left out, then fewer open branches (this conversation's stays) and due to-dos with a
// pointer to the rest. The open
// work branches, the to-dos and the last next always stay. The last step is bounded by
// its counts and line lengths, so it fits any budget the hooks use.
export const FIT_STEPS = [
  { count: 3 },
  { count: 2 },
  { count: 1 },
  { count: 1, bodyChars: 1500 },
  { count: 1, bodyChars: 500 },
  { count: 1, bodyChars: 500, limit: 15 },
  { count: 1, bodyChars: 0, limit: 15 },
  { count: 1, bodyChars: 0, limit: 5 },
  { count: 1, bodyChars: 0, limit: 5, lineChars: 300, trailCount: 12 },
  { count: 1, bodyChars: 0, map: false, lineChars: 200, trailCount: 12 },
  { count: 1, bodyChars: 0, map: false, lineChars: 150, branchCount: 30, soonCount: 10, trailCount: 8 },
  { count: 1, bodyChars: 0, map: false, lineChars: 150, branchCount: 10, soonCount: 5, trailCount: 5 },
  { count: 1, bodyChars: 0, map: false, lineChars: 100, branchCount: 3, soonCount: 3, trailCount: 3 },
];
export function fittedContext(g, options, budget) {
  let text = '';
  for (const step of FIT_STEPS) {
    text = contextPart(g, { ...options, ...step });
    if (text.length <= budget) return text;
  }
  return text;
}
export function identity(g, options) {
  return [sessionPart(g, options), contextPart(g, options)].filter(Boolean).join('\n\n');
}
// A work session read without connecting: the same work context, newest saves of the
// whole session, nothing about a conversation.
export function overview(g, options) {
  return [
    sessionPart(g, { ...options, stem: 'main', conversation: false }),
    contextPart(g, { ...options, stem: 'main', overview: true }),
  ]
    .filter(Boolean)
    .join('\n\n');
}
// Work session list (list): name, the first sentence of context.md, the newest
// record summary of the whole session, and how many work branches are open; most recently recorded first.
export const UNCONNECTED = '이 대화는 아직 작업 세션에 연결되지 않았습니다.';
export function topicLine(context) {
  const line =
    context
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#')) || '';
  return cut(line.replace(/^[-*>]\s*/, '').split(/(?<=[.!?。])\s/)[0], 100);
}
export function topicList(g) {
  const rows = g
    .names()
    .map((name) => {
      const last = g.checkpoints(name).at(-1),
        e = last ? g.detail(last) : null;
      return {
        name,
        line: topicLine(g.session(name).context),
        recent: e ? cut(mapSummary(e).text, 80) : '',
        open: openBranches(g, name).length,
        rank: Date.parse(e?.timestamp) || 0,
      };
    })
    .sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
  if (!rows.length) return '아직 작업 세션이 없습니다.';
  return [
    '# 작업 세션 목록 (최근 기록 순)',
    ...rows.map(
      (r) =>
        `- ${r.name} — ${r.line || '(첫 문장 없음)'}${r.recent ? ` (최근: ${r.recent})` : ''}${r.open ? ` (열린 작업 브랜치 ${r.open}개)` : ''}`,
    ),
  ].join('\n');
}
