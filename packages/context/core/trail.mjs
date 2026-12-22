// The work branches one conversation went through: the places it moved between, in order
// (`moves` on its connection, and before those were kept the 대화: line of its records), drawn
// over the parent-child lineage of the branches. Nothing here is written to the index.
import { isOpen, isMerge, ABANDONED } from './lifecycle.mjs';
import { lastOwn, branchTitle } from './recovery.mjs';
export const TRAIL_COUNT = 20;
const LINE_CHARS = 220;
const NAME_CHARS = 40;
const GOAL_CHARS = 60;
const DEPTH = 6;
const clip = (text, n) => {
  const chars = Array.from(String(text));
  return chars.length > n ? chars.slice(0, n).join('') + '…' : String(text);
};
const flat = (text) => String(text).replace(/\s+/g, ' ').trim();
const keyOf = (session, stem) => `${session}\0${stem}`;
// Places oldest first ([{session, stem}]), through every conversation of `chain` (newest first).
// connection(id): its connection record; conversation(id): its key in a record's 대화: line.
export function trailOf(g, connection, chain, conversation) {
  const out = [];
  const add = (session, stem) => {
    const last = out.at(-1);
    if (!last || last.session !== session || last.stem !== stem) out.push({ session, stem });
  };
  for (const { id } of [...chain].reverse()) {
    const bound = connection(id),
      moves = bound?.moves || [];
    if (!moves.length || moves[0].seeded) {
      const since = moves.length ? Date.parse(moves[0].at) : Infinity;
      const told = g
        .byConversation(conversation(id))
        .map((row) => ({ session: row.session, stem: row.stem, at: Date.parse(row.stamp) }))
        .filter((r) => r.at < since)
        .sort((a, b) => a.at - b.at);
      for (const r of told) add(r.session, r.stem);
    }
    for (const m of moves) add(m.session, m.branch || 'main');
    if (!moves.length && bound?.session) add(bound.session, bound.branch || 'main');
  }
  return out;
}
// Why a branch was dropped: the reason of the newest entry it left above it.
function reasonOf(g, session, stem) {
  const row = g.checkpoints(session).findLast((r) => r.branch === stem && isMerge(r));
  return row ? g.detail(row).reason : '';
}
// The trail as the work context shows it: the order of moves on one line, then one line per
// work branch, indented under its parent. [] when it went through no branch but the one it is on.
export function trailLines(g, trail, { session, stem, count = TRAIL_COUNT, lineChars = null }) {
  const nodes = new Map();
  trail.forEach((place, i) => {
    if (place.stem === 'main') return;
    const key = keyOf(place.session, place.stem),
      known = nodes.get(key);
    if (known) known.last = i;
    else {
      const header = g.header(place.session, place.stem);
      if (header) nodes.set(key, { ...place, key, header, first: i, last: i });
    }
  });
  const here = keyOf(session, stem);
  if (![...nodes.keys()].some((key) => key !== here)) return [];
  const width = Math.min(LINE_CHARS, lineChars ?? LINE_CHARS);
  const nameOf = (p) => {
    const header = nodes.get(keyOf(p.session, p.stem))?.header;
    const name = p.stem === 'main' ? '메인' : clip(branchTitle({ name: p.stem, ...header }), NAME_CHARS);
    return `${p.session === session ? '' : `[${p.session}] `}${name}`;
  };
  // Which ones stay: this branch and the branches above it, then the ones visited last.
  const keep = new Set(),
    want = (key) => {
      if (nodes.has(key) && keep.size < count) keep.add(key);
    };
  for (let s = stem, seen = new Set(); s && s !== 'main' && !seen.has(s); s = g.header(session, s)?.parent) {
    seen.add(s);
    want(keyOf(session, s));
  }
  for (const node of [...nodes.values()].sort((a, b) => b.last - a.last)) want(node.key);
  const shown = [...nodes.values()].filter((n) => keep.has(n.key));
  // The moves, the oldest left out when the line would be too long.
  const steps = [];
  let from = trail.length;
  for (let size = 0; from > 0; from--) {
    const name = nameOf(trail[from - 1]);
    size += name.length + 3;
    if (size > width * 2 && steps.length >= 2) break;
    steps.unshift(name);
  }
  const lines = [
    `## 이 대화가 거쳐 온 작업 브랜치 (${nodes.size}개)`,
    `이동: ${from ? `(앞 ${from}번) … → ` : ''}${steps.join(' → ')}`,
  ];
  const parentOf = (n) => shown.find((x) => x.session === n.session && x.stem === n.header.parent);
  const outcome = (n) => {
    const { status, recap } = n.header;
    if (status === ABANDONED) return ['이유', reasonOf(g, n.session, n.stem)];
    const own = lastOwn(g, n.session, n.stem);
    if (isOpen(status)) return ['다음', own?.next || ''];
    return ['결론', recap.split('\n').find((l) => l.trim()) || own?.summary || ''];
  };
  const drawn = new Set();
  const draw = (n, depth) => {
    if (drawn.has(n.key)) return;
    drawn.add(n.key);
    const { label, parent, status } = n.header,
      title = branchTitle({ name: n.stem, ...n.header }),
      [kind, text] = outcome(n);
    const line = [
      `${nameOf(n)}${label && !title.includes(label) ? ` — ${clip(flat(label), GOAL_CHARS)}` : ''}${parent !== 'main' && !parentOf(n) ? ` (상위 ${clip(parent, NAME_CHARS)})` : ''}`,
      n.key === here ? '지금 여기' : isOpen(status) ? '열림' : status,
      ...(text ? [`${kind}: ${flat(text)}`] : []),
    ].join(' · ');
    lines.push(clip(`${'  '.repeat(Math.min(depth, DEPTH))}- ${line}`, width));
    for (const child of shown) if (parentOf(child) === n) draw(child, depth + 1);
  };
  for (const n of shown) if (!parentOf(n)) draw(n, 0);
  if (shown.length < nodes.size) lines.push(`(외 ${nodes.size - shown.length}개 — read map branch=<이름>)`);
  return lines;
}
