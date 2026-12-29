import path from 'node:path';
import { mapSummary, contentBody } from './history.mjs';
import { renderMap, clock, shortStem, branchIndexLines } from './map-view.mjs';
import { isOpen, isMerge, lineageOf } from './lifecycle.mjs';
import { trailLines, TRAIL_COUNT } from './trail.mjs';
import { ONGOING, aimLine, docBlock, docFile } from './branch-doc.mjs';
import {
  todoState,
  dueSoon,
  overdue,
  overdueLines,
  openTodos,
  stuck,
  stuckLines,
  today as dayIn,
  STUCK_COUNT,
} from './todo.mjs';
import { contractState, onRoster, stateLine } from './contract.mjs';
import { locations, optionalRead, tilde } from './storage.mjs';
import { withGraphRead } from './graph.mjs';
import { contextHash, fixedDocs, parseContext } from './context-file.mjs';
import { readSeen } from './turn-tail.mjs';
export const RECENT_COUNT = 3;
export const SUMMARY_LIMIT = 30;
export const TODO_COUNT = 3;
// How long a conversation that cannot be told alive (a desktop app's) is shown in the list.
export const RECENT_DAYS = 7;
const DOC_CHARS = 3000; // of a branch's document, once the session part is over its budget.
const GOAL_CHARS = 100; // of another branch's goal, in the list of open ones.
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
//     conversation is on, with its document.
//   contextPart — the open work branches and their goals (on main, their next too), the open to-dos, the
//     record map (git-shaped), the work branches this conversation went through, and this conversation's
//     branch: its goal, its recap and newest saves.
// Data only — what the parts mean is in the server instructions. load returns
// both, the start hook sends them as separate outputs.
// budget: over it the document gives way first, to its first DOC_CHARS characters (of one with a contract, what must not be
// lost put first), then context.md.
export function sessionPart(g, { name, stem, conversation = true, budget = Infinity }) {
  const folder = path.join(g.topics, name),
    context = g.session(name).context.trim(),
    whole = conversation ? placeBlock(g, name, stem) : '';
  const render = (what, body, place) =>
    [
      `# 작업 세션: ${name}\n작업 세션 폴더: ${folder}`,
      `## context.md (${what})\n${body}`,
      ...(place ? [place] : []),
    ].join('\n\n');
  const text = render('전체', context, whole);
  if (text.length <= budget) return text;
  const place =
      whole.length > DOC_CHARS
        ? `${placeBlock(g, name, stem, { first: true }).slice(0, DOC_CHARS)}\n…(문서 뒷부분 생략. 일하기 전에 전문을 읽는다: ${tilde(docFile(folder, stem))})`
        : whole,
    shorter = render('전체', context, place);
  if (shorter.length <= budget) return shorter;
  const tail = `\n…(context.md 뒷부분 생략 — 전문: ${path.join(folder, 'context.md')})`,
    room = Math.max(0, budget - render('일부', tail, place).length);
  return render('일부', context.slice(0, room) + tail, place);
}
// The work branch a conversation is on, as it is told: its document, or one line for main and a branch without one.
// first: of a document with a contract that is to be cut, what must not be lost first.
export function placeBlock(g, name, stem, { first = false } = {}) {
  if (stem === 'main') return '이 대화의 작업 브랜치: 없음(메인)';
  const header = g.header(name, stem),
    title = `${branchTitle({ name: stem, ...header })}${isOpen(header.status) ? '' : ` (${header.status})`}`;
  if (header.kind) {
    const dir = path.join(g.topics, name),
      found = contractState({ dir, branch: stem }),
      contract = found
        ? stateLine(found.state, {
            held: Boolean(onRoster(g.root, { session: name, branch: stem })),
            day: (at) => dayIn(g.timezone, Date.parse(at)),
          })
        : '';
    return docBlock({ title, header, file: docFile(dir, stem), time: clock(g.timezone), contract, first: first && Boolean(contract) });
  }
  return [`이 대화의 작업 브랜치: ${title}`, aimLine(stem, header)].filter(Boolean).join('\n');
}
// The document of a place as a conversation has seen it (core/turn-tail.mjs seen.doc); null where there is none.
export const docSeen = (g, { session, stem }) =>
  stem !== 'main' && g.header(session, stem).kind
    ? contextHash([session, stem, placeBlock(g, session, stem)].join('\n'))
    : null;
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
        : `${bodyChars ? body.slice(0, bodyChars) + ' …' : ''}(전문: read entry ${id}, branch: null)`;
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
// The newest saves of a whole session (count 0: all of them), whatever branch they are on, or of the branches `only`
// holds, without the index lines earlier versions left on main.
export function sessionSaves(g, name, count, only = null) {
  const rows = g.checkpoints(name),
    hidden = branchIndexLines(g, name, rows);
  return rows.filter((r) => !hidden.has(r.id) && (!only || only.has(r.stem))).slice(-count);
}
// The to-dos a conversation on `stem` is shown: {work: left on an open branch of its line, backlog, mine: both, in the
// order given, others: how many are left on the other open branches}. On main all of them are, as one list.
export function todoScope(todos, branches, stem) {
  if (stem === 'main') return { work: [], backlog: todos, mine: todos, others: 0 };
  const line = lineageOf(branches, stem),
    open = new Set(branches.filter((b) => isOpen(b.status)).map((b) => b.name)),
    mine = todos.filter((t) => !open.has(t.branch) || line.has(t.branch));
  return {
    work: mine.filter((t) => open.has(t.branch)),
    backlog: mine.filter((t) => !open.has(t.branch)),
    mine,
    others: todos.length - mine.length,
  };
}
const othersLine = ({ others }) => (others ? [`(다른 브랜치의 작업 todo ${others}건 — todo list)`] : []);
// The kinds of a scope with their headings; one list on main.
const todoKinds = ({ work, backlog }, stem) =>
  stem === 'main'
    ? [['할 일', backlog]]
    : [
        ['작업 todo', work],
        ['백로그', backlog],
      ];
// The open work branches of a session, a line each, with their goals. stem: the one this conversation is on, always
// among the shown ones (null: no conversation's); on a branch the next of the others is left out, on main it stays.
// branchCount: at most how many (null: all).
function branchLines(g, name, { stem, branchCount = null, fit = (text) => text }) {
  const open = openBranches(g, name),
    time = clock(g.timezone);
  if (!open.length) return [];
  const mine = open.filter((b) => b.name === stem),
    shown =
      branchCount === null || open.length <= branchCount
        ? open
        : [...mine, ...open.filter((b) => b.name !== stem).slice(0, branchCount - mine.length)].sort(
            (a, b) => open.indexOf(a) - open.indexOf(b),
          ),
    nexts = stem === null || stem === 'main';
  const named = (b) => {
    if (b.name === stem) return `${b.title} (이 대화)`;
    const goal = b.label && !b.title.includes(b.label) ? ` — ${cut(b.label, GOAL_CHARS)}` : '';
    return `${b.title}${b.kind === ONGOING ? ' (계속)' : ''}${goal}`;
  };
  return [
    `## 열린 작업 브랜치 (${open.length})`,
    ...shown.map((b) =>
      fit(
        `- ${named(b)} · 마지막 ${b.saves ? time(b.last_at) : '저장 없음'}${nexts && b.next ? ` · 다음: ${b.next}` : ''}`,
      ),
    ),
    ...(shown.length < open.length ? [`(외 ${open.length - shown.length}개 — 전부는 load)`] : []),
  ];
}
// How the map of a place is read again.
const mapHint = (stem) => `read map, branch: ${stem === 'main' ? 'null' : stem}`;
// The flow map of a branch's line (all of the session on main), with its heading; [] when there is no record.
function mapLines(g, name, { stem, limit, current, fit = (text) => text }) {
  const { lines, omitted } = renderMap(g, name, { stem, limit, current });
  return lines.length
    ? [
        '## 흐름 (최신이 위)',
        ...lines.map((l) => fit(l)),
        ...(omitted ? [`그 앞 ${omitted}개 — ${mapHint(stem)}`] : []),
      ]
    : [];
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
  const fit = (text, n = lineChars) => (lineChars === null ? text : cut(text, n)),
    lines = branchLines(g, name, { stem: overview ? null : stem, branchCount, fit });
  // The ones left undone again and again stand apart, above the rest, and are not listed twice.
  const scope = todoScope(todos, stem === 'main' ? [] : g.branches(name), stem),
    { mine } = scope,
    stuckCount = Math.min(STUCK_COUNT, soonCount ?? STUCK_COUNT),
    apart = stuckLines(mine, today, { count: stuckCount, show: (t) => cut(t, 160) }),
    above = new Set(mine.filter((t) => stuck(t, today)).slice(0, stuckCount));
  if (apart.length) lines.push(...(lines.length ? [''] : []), ...apart);
  for (const [heading, items] of todoKinds(scope, stem)) {
    const others = items.filter((t) => !above.has(t));
    if (!others.length) continue;
    const due = others.filter((t) => dueSoon(t, today)),
      soon = soonCount === null ? due : due.slice(0, soonCount),
      rest = others.filter((t) => !dueSoon(t, today)).slice(0, Math.max(0, TODO_COUNT - soon.length));
    lines.push(
      ...(lines.length ? [''] : []),
      `## ${heading} (열린 ${items.length}개${due.length ? `, 기한 임박 ${due.length}개` : ''})`,
      ...[...soon, ...rest].map((t) => cut(todoState(t, today, { kind: t.defers > 0 || overdue(t, today) }), 120)),
    );
    if (others.length > soon.length + rest.length) lines.push('(전체: todo list)');
  }
  if (scope.others) lines.push(...(lines.length && !mine.length ? [''] : []), ...othersLine(scope));
  const walked = overview ? [] : trailLines(g, trail, { session: name, stem, count: trailCount, lineChars });
  if (walked.length) lines.push(...(lines.length ? [''] : []), ...walked);
  if (withMap) {
    const map = mapLines(g, name, { stem, limit, current: overview ? undefined : stem, fit });
    if (map.length) lines.push(...(lines.length ? [''] : []), ...map);
  } else lines.push(...(lines.length ? [''] : []), `## 흐름 — 줄여서 뺐습니다(${mapHint(stem)})`);
  if (overview) {
    const whole = stem === 'main',
      rows = count === 0 ? [] : sessionSaves(g, name, count, whole ? null : lineageOf(g.branches(name), stem));
    if (rows.length)
      lines.push(
        '',
        `## 최근 기록 (${whole ? '작업 세션 전체' : `작업 브랜치 ${stem} 계통`}, ${rows.length}개)`,
        ...saves(g, name, rows, { bodyChars }),
      );
  } else if (stem !== 'main') {
    const b = g.header(name, stem),
      own = g.own(name, stem),
      recent = count === 0 ? [] : own.slice(-count),
      aim = aimLine(stem, b);
    lines.push(
      ...(lines.length ? [''] : []),
      fit(`## 이 작업 브랜치의 최근 기록: ${branchTitle({ name: stem, ...b })}`),
      ...(aim ? [fit(aim, lineChars * 5)] : []),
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
// work branches, the to-dos, this branch's goal and the last next always stay. The last step is bounded by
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
// whole session (stem: of that branch's line, as the map and the to-dos), nothing about a conversation.
export function overview(g, options) {
  return [
    sessionPart(g, { ...options, stem: 'main', conversation: false }),
    contextPart(g, { ...options, stem: options.stem || 'main', overview: true }),
  ]
    .filter(Boolean)
    .join('\n\n');
}
// How the branches and the map of a resume block give way when it is long, before anything is taken out.
const RESUME_STEPS = [
  { limit: 15 },
  { limit: 5, branchCount: 10, lineChars: 200 },
  { limit: 0, branchCount: 5, lineChars: 150 },
];
// What a resumed conversation gets: it still holds what it was given, so only what changed since then, what is late,
// and where its work stands. {text, seen}: seen is what went in whole (core/turn-tail.mjs markSeen, once it is out).
//   check — a line about the open wiki's state, given at every resume ('' for none).
// Over the budget the last parts go first, each to a line with its path; the branch and its goal always stay.
export function resumePart(project, { session, stem }, { host, id, now = Date.now(), check = '' } = {}) {
  const { topics, timezone } = locations(project),
    dir = path.join(topics, session),
    day = dayIn(timezone, now),
    was = readSeen(project, { host, id }) || {},
    { root, pins } = fixedDocs(project, { session, stem }),
    { doc, block } = withGraphRead(project, (g) => ({
      doc: docSeen(g, { session, stem }),
      block: placeBlock(g, session, stem),
    })),
    context = parseContext(optionalRead(path.join(dir, 'context.md'))).body,
    seen = { context: contextHash(context), doc, ...(root ? { root: root.hash } : {}) },
    open = openTodos(dir),
    branches = stem === 'main' || !open.length ? [] : withGraphRead(project, (g) => g.branches(session)),
    scope = todoScope(open, branches, stem),
    todos = scope.mine,
    isLate = (t) => overdue(t, day) && !stuck(t, day),
    late = todoKinds(scope, stem)
      .map(([heading, items]) => [heading, items.filter(isLate)])
      .filter(([, items]) => items.length),
    changed = pins.filter((d) => was.pins?.[d.path] !== d.hash);
  const here = withGraphRead(project, (g) => {
    const header = stem === 'main' ? null : g.header(session, stem),
      aim = header && aimLine(stem, header);
    return [
      `이 대화의 작업 브랜치: ${header ? branchTitle({ name: stem, ...header }) : '없음(메인)'}`,
      ...(aim ? [aim] : []),
    ].join('\n');
  });
  const where = (step) =>
    withGraphRead(project, (g) => {
      const fit = (text) => (step.lineChars ? cut(text, step.lineChars) : text),
        time = clock(g.timezone),
        ids = g.shortIds(session),
        next = lastOwn(g, session, stem)?.next,
        recent = g.own(session, stem).slice(-RECENT_COUNT);
      return [
        here,
        ...(next ? [`${stem === 'main' ? '메인의 마지막 다음(다른 대화 것일 수 있다)' : '마지막 다음'}: ${fit(next)}`] : []),
        ...(recent.length ? ['최근 기록:'] : []),
        ...recent.map((r) => fit(`- ${ids.get(r.id)} ${time(r.stamp)} ${mapSummary(g.detail(r)).text}`)),
        ...branchLines(g, session, { stem, branchCount: step.branchCount ?? null, fit }),
        ...(step.limit ? mapLines(g, session, { stem, limit: step.limit, current: stem, fit }) : []),
      ].join('\n');
    });
  const parts = [
    was.context !== seen.context && {
      key: 'context',
      text: `### context.md (바뀜)\n${context.trim()}`,
      path: path.join(dir, 'context.md'),
    },
    doc &&
      was.doc !== doc && {
        key: 'doc',
        text: `### 작업 브랜치 문서 (바뀜)\n${block}`,
        path: docFile(dir, stem),
      },
    root &&
      was.root !== root.hash && {
        key: 'root',
        text: `### 위키 루트 (바뀜): ${root.path}\n${root.text}`,
        path: path.join(dir, root.path),
      },
    check && { text: check, path: path.join(dir, 'wiki') },
    (todos.some((t) => stuck(t, day)) || late.length) && {
      text: [
        ...stuckLines(todos, day),
        ...late.flatMap(([heading, items]) => [
          `## 기한 지난 ${heading} (${items.length})`,
          ...overdueLines(items, day, { count: 5, kind: true }),
        ]),
        ...othersLine(scope),
      ].join('\n'),
      path: path.join(dir, 'todo.md'),
    },
    { where: true, text: where(RESUME_STEPS[0]), path: path.join(dir, 'history.md') },
    changed.length && {
      text: ['바뀐 고정 문서(필요할 때 읽는다):', ...changed.map((d) => `- ${path.join(dir, d.path)}`)].join('\n'),
      path: path.join(dir, 'context.md'),
    },
  ].filter(Boolean);
  const render = () =>
    [
      '## 재개 — 이 대화가 마지막으로 받은 뒤 바뀐 것',
      ...parts.map((p) => (p.short ? `${p.where ? `${cut(here, 600)}\n` : ''}(길어서 뺌 — ${p.path})` : p.text)),
    ].join('\n\n');
  const place = parts.find((p) => p.where);
  for (const step of RESUME_STEPS.slice(1)) if (render().length > HOOK_BUDGET) place.text = where(step);
  for (const p of [...parts].reverse()) if (render().length > HOOK_BUDGET) p.short = true;
  for (const key of ['context', 'doc', 'root']) if (parts.some((p) => p.key === key && p.short)) delete seen[key];
  return { text: render(), seen };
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
export const LIST_DEFAULT_CHARS = 4500;
export function topicList(g, { all = false } = {}) {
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
  const header = '# 작업 세션 목록 (최근 기록 순)';
  const lines = rows.map(
    (r) =>
      `- ${r.name} — ${r.line || '(첫 문장 없음)'}${r.recent ? ` (최근: ${r.recent})` : ''}${r.open ? ` (열린 작업 브랜치 ${r.open}개)` : ''}`,
  );
  if (all) return [header, ...lines].join('\n');
  const shown = [];
  let chars = header.length;
  for (const line of lines) {
    if (shown.length > 0 && chars + 1 + line.length + 80 > LIST_DEFAULT_CHARS) break;
    shown.push(line);
    chars += 1 + line.length;
  }
  const rest = lines.length - shown.length;
  return [header, ...shown, ...(rest > 0 ? [`그 외 ${rest}개 — list(all: true)`] : [])].join('\n');
}
