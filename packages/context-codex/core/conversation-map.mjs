import { mapSummary } from './history.mjs';
import { clock } from './map-view.mjs';
import { branchTitle, lastOwn } from './recovery.mjs';
import { isOpen, isMerge } from './lifecycle.mjs';
import { wikiRoot } from './context-file.mjs';
import { HOST_RE, ID_RE, parsePreviousRef } from './storage.mjs';

export function conversationKey(host, id) {
  if (typeof host !== 'string' || !HOST_RE.test(host) || typeof id !== 'string' || !ID_RE.test(id))
    throw new Error('대화 ID가 유효하지 않습니다.');
  return `${host}:${id}`;
}

// The conversations `starts` ([{host?, id, transcript?}]) go on from, themselves first, breadth first. A bare previous
// id is of the same app as the conversation that names it; a node has a host only when it is known.
export function chainOf(connection, starts) {
  const queue = [...starts],
    seen = new Set(),
    result = [];
  while (queue.length && result.length < 32) {
    const { host, id, transcript } = queue.shift();
    const key = host ? `${host}:${id}` : id;
    if (seen.has(key)) continue;
    seen.add(key);
    const bound = connection(id, host);
    result.push({ ...(host ? { host } : {}), id, transcript: transcript || bound?.transcript_path || null });
    if (Array.isArray(bound?.previous))
      for (const entry of bound.previous) {
        const previous = parsePreviousRef(entry, host);
        if (previous) queue.push(previous);
      }
  }
  return result;
}

export function conversationRecords(g, { host, chain, calls }) {
  const records = new Map();
  const add = (row, detail = g.detail(row)) =>
    records.set(row.id, { ...detail, session: row.session, stamp: row.stamp });
  for (const item of chain) for (const row of g.byConversation(conversationKey(item.host || host, item.id))) add(row);
  const ordered = calls.filter((call) => Number.isFinite(call.at)).sort((a, b) => a.at - b.at);
  if (ordered.length) {
    const candidates = g
      .stampedBetween(ordered[0].at - 5000, ordered.at(-1).at + 600000)
      .map((row) => ({ row, detail: g.detail(row), at: Date.parse(row.stamp) }))
      .sort((a, b) => a.at - b.at);
    const used = new Set();
    for (const call of ordered) {
      const key = conversationKey(call.host || host, call.conversation);
      const found = candidates.find(
        ({ row, detail, at }) =>
          !used.has(row.id) &&
          detail.explicit_summary === call.summary.trim() &&
          detail.source === '' &&
          detail.status === '열림' &&
          !detail.branch &&
          !detail.record &&
          (detail.conversation === '' || detail.conversation === key) &&
          call.at - 5000 <= at &&
          at <= call.at + 600000,
      );
      if (found) {
        used.add(found.row.id);
        add(found.row, found.detail);
      }
    }
  }
  return [...records.values()].sort((a, b) => Date.parse(a.stamp) - Date.parse(b.stamp));
}

const cut = (text, n) => {
  const chars = Array.from(text);
  return chars.length > n ? chars.slice(0, n).join('') + '…' : text;
};

// The work branches of `trail` are one line each in the work context (core/trail.mjs), so their
// records are left out here and counted; the branch the conversation is on (stem) stays. What a
// close or an abandon left on the branch above is no record of its own: neither listed nor counted.
export function renderConversationMap(g, all, { session, stem, trail = [] }) {
  const folded = new Set(
    trail
      .filter((p) => p.stem !== 'main' && !(p.session === session && p.stem === stem) && g.header(p.session, p.stem))
      .map((p) => `${p.session}\0${p.stem}`),
  );
  const ownAll = all.filter((r) => !isMerge(r)),
    records = ownAll.filter((r) => !folded.has(`${r.session}\0${r.stem}`));
  const lines = [
    '## 이 대화가 남긴 기록 (최신이 위)',
    '이 대화와 /clear·이어짐으로 이어진 앞 대화가 저장한 기록이다. 본문은 `read entry <짧은 ID>, branch: null`로 읽는다(다른 작업 세션의 줄은 name도 준다).',
  ];
  const ordered = [...records].sort((a, b) => Date.parse(b.stamp) - Date.parse(a.stamp) || b.id.localeCompare(a.id));
  for (const record of ordered.slice(0, 15)) {
    let branch = '메인';
    if (record.stem !== 'main') {
      const header = g.header(record.session, record.stem);
      branch = header
        ? branchTitle({ name: record.stem, ...header }) + (isOpen(header.status) ? '' : ` (${header.status})`)
        : record.stem;
    }
    const shown = record.session !== session ? `[${record.session}] ` : '';
    lines.push(
      cut(
        `- ${g.shortIds(record.session).get(record.id)} ${clock(g.timezone)(record.stamp)} ${shown}${branch} · ${cut(mapSummary(record).text, 120)}`,
        300,
      ),
    );
  }
  if (!ownAll.length) lines.push('(이 대화가 저장한 기록은 아직 없다)');
  if (records.length > 15) lines.push(`(그 앞 ${records.length - 15}개 — 흐름 지도에 있다)`);
  if (ownAll.length > records.length)
    lines.push(
      `(거쳐 온 다른 작업 브랜치의 기록 ${ownAll.length - records.length}개는 뺐다 — 「이 대화가 거쳐 온 작업 브랜치」)`,
    );
  return lines;
}

// What to do first after a compact or /clear: how to restore only. Whether to go on or wait is said by the input
// that follows (a person's words, or mobile chat's automatic input). records: what this conversation saved; on main,
// which conversations share, only its own last record says what it does next. wiki: a wiki is open here. manager: it
// manages an open TF (its instructions say the same; this list is what an automatic input tells it to follow).
export function recoveryBlock(g, place, source, { records = [], wiki = false, manager = false } = {}) {
  if (!place) return '';
  const main = place.stem === 'main',
    last = main
      ? records.findLast((r) => r.session === place.session && r.stem === 'main' && !isMerge(r))
      : lastOwn(g, place.session, place.stem),
    next = last?.next || '';
  return [
    ...(source === 'clear'
      ? ['## /clear 뒤 먼저 할 것', '이 대화는 /clear 전 대화의 자리(작업 세션·작업 브랜치)를 이어받았다.']
      : ['## 컴팩트 뒤 먼저 할 것']),
    '아래를 차례로 확인한다. 확인한 뒤 이어서 할지 기다릴지는 지금 받은 입력(사용자의 말이나 자동 입력)을 따른다. 턴 도중에 압축됐으면 하던 턴이 그 입력이다.',
    ...(manager
      ? ['0. 이 대화는 관리 TF의 관리자다. tf-manager 스킬을 먼저 읽는다. 일을 나누고 맡기는 법과 명령이 거기에만 있다. 복원만 할 때도 읽는다.']
      : []),
    `1. 지금 목표와 기준: 위에 들어온 ${wiki ? 'context.md와 위키 루트가' : 'context.md가'} 최신이다. 오래된 기록과 다르면 context.md를 따른다.`,
    main
      ? '2. 최근 경과: 「이 대화가 남긴 기록」과 최근 대화에서 무엇이 정해졌는지 본다. 메인의 다른 기록은 다른 대화 것일 수 있다.'
      : `2. 최근 경과: 이 작업 브랜치의 최근 기록과 최근 대화에서 무엇이 정해졌는지 본다. 본문이 줄어 있으면 \`read recent, branch: ${place.stem}\`로 읽는다.`,
    next
      ? `3. 지금 할 일: 마지막 기록의 다음 — ${next}. 사용자가 정한 일인지 최근 대화에서 확인한다.`
      : '3. 지금 할 일: 최근 대화에서 사용자가 마지막으로 정한 일을 찾는다.',
  ].join('\n');
}

export function recoveryText(g, { project, place, source, host, chain, calls, trail = [], manager = false }) {
  if (!place) return '';
  const records = conversationRecords(g, { host, chain, calls });
  const block = recoveryBlock(g, place, source, {
    records,
    wiki: Boolean(wikiRoot(project, place, { graph: g })),
    manager,
  });
  const map = renderConversationMap(g, records, { ...place, trail }).join('\n');
  return [block, map].filter(Boolean).join('\n\n');
}
