// Turns a work session whose work branches are in files of their own (work/<name>/history.md)
// into the one history.md: the text (convert) and the proof that nothing changed (compare).
// Nothing here writes a file; scripts/migrate-single-history.mjs does.
import fs from 'node:fs';
import path from 'node:path';
import { parseHistory, branchBlocks, contentBody, isIndexStub, stemSuffix, BRANCH_MARKER } from './history.mjs';
import { branchHeader } from './branch-format.mjs';
import { branchIndexLines, hex } from './map-view.mjs';
import { checkpointId, memoryGraph, resolveRef } from './graph.mjs';

const INDEX_SOURCE = /^work\/([^/]+)\/history\.md$/;
const HEADER_FIELDS = ['label', 'started', 'status', 'parent', 'recap'];
const RECORD_FIELDS = ['timestamp', 'next', 'status', 'branch', 'record', 'reason', 'conversation', 'label', 'source'];
// Links of a branch file back to the session folder it now is in, link targets only (what
// follows `](`), inside backticks or not. `../../x`, which every branch save wrote for `x`,
// loses that one step; `../x`, written by hand before 0.7.1, is work/x when there is such a file.
export function sessionLinks(text, isFile) {
  let count = 0;
  const out = text.replace(/(\]\(\s*)(\.\.\/(?:\.\.\/)?)([^)\s]+)/g, (whole, open, up, rest) => {
    const target = up === '../../' ? rest : isFile(`work/${rest}`) ? `work/${rest}` : null;
    if (target === null) return whole;
    count++;
    return open + target;
  });
  return { text: out, count };
}
// One record of a branch file as history.md holds it. The summary and next lines were never
// rewritten by a save, so their links stay.
function branchRecord(entry, name, isFile) {
  const lines = entry.body.split('\n'),
    last = lines.findLastIndex((l) => l.trim());
  let count = 0;
  const out = lines.map((line, i) => {
    if (i === 0) return line.trimEnd() + stemSuffix(name);
    if (line.startsWith('요약:') || (i === last && line.trim().startsWith('다음:'))) return line;
    const back = sessionLinks(line, isFile);
    count += back.count;
    return back.text;
  });
  return { text: out.join('\n'), count };
}
const withIds = (session, stem, entries) => {
  const seen = new Map();
  return entries.map((entry) => {
    const n = (seen.get(entry.timestamp) || 0) + 1;
    seen.set(entry.timestamp, n);
    return { entry, stem, id: checkpointId(session, stem, entry.timestamp, n), stamp: entry.timestamp };
  });
};
const differs = (name) =>
  new Error(
    `작업 브랜치 '${name}'이 history.md와 work/${name}/history.md에 서로 다르게 있습니다. 둘을 비교해 하나로 맞춘 뒤 다시 실행하세요.`,
  );
// The branch files a conversion stopped halfway left behind: history.md declares the branch and
// holds the exact same header and every record body of the file. Declared but not the same: an error.
function alreadyIn(session, main, branches, isFile) {
  const declared = new Map(branchBlocks(main).map((b) => [b.name, branchHeader(b.body)]));
  if (!branches.some((b) => declared.has(b.name))) return new Set();
  const entries = parseHistory(main);
  return new Set(
    branches
      .filter(({ name, text }) => {
        if (!declared.has(name)) return false;
        if (branchBlocks(text).length > 1) throw differs(name);
        const here = declared.get(name),
          file = branchHeader(text),
          have = new Map(
            withIds(
              session,
              name,
              entries.filter((e) => e.stem === name),
            ).map((r) => [r.id, r.entry.body]),
          ),
          fileRows = withIds(session, name, parseHistory(text));
        if (
          here.started !== file.started ||
          here.parent !== file.parent ||
          here.status !== file.status ||
          here.label !== file.label ||
          (here.recap || '') !== (file.recap || '')
        )
          throw differs(name);
        if (
          have.size !== fileRows.length ||
          !fileRows.every((r) => have.get(r.id) === branchRecord(r.entry, name, isFile).text)
        )
          throw differs(name);
        return true;
      })
      .map((b) => b.name),
  );
}
// main: the text of history.md; branches: [{name, text}] of the branch files.
// → {text, stats, branches: those converted, done: names already in history.md, moved: fork
//    points given anew for a line an older plugin wrote after a conversion}
export function convert({ session, dir, main, branches: files }) {
  const isFile = (file) => resolveRef(file, [dir]) !== null;
  const done = alreadyIn(session, main, files, isFile),
    branches = files.filter((b) => !done.has(b.name)),
    converting = new Set(branches.map((b) => b.name));
  const stats = { branches: branches.length, records: 0, index: 0, orphans: 0, anchors: 0, links: 0, repaired: 0 };
  const all = parseHistory(main),
    blocks = branchBlocks(main),
    order = new Map(all.map((e, i) => [e, i]));
  // Each line's records in their order; an index line of a branch being taken in is dropped.
  const lines = new Map(),
    heads = new Map();
  const lineOf = (stem, entries, text = (e) => e.body) =>
    lines.set(
      stem,
      withIds(session, stem, entries).map((r) => ({ ...r, text: text(r.entry), dropped: false })),
    );
  lineOf(
    'main',
    all.filter((e) => e.stem === 'main'),
  );
  const branchEntries = new Map();
  for (const { name, text } of branches) {
    if (branchBlocks(text).length > 1)
      throw new Error(
        `work/${name}/history.md 본문에 작업 브랜치 표지 줄(${BRANCH_MARKER})이 들어 있어 변환할 수 없습니다. 해당 줄을 정리한 뒤 다시 실행하세요.`,
      );
    branchEntries.set(name, parseHistory(text));
  }
  for (const r of lines.get('main')) {
    const source = INDEX_SOURCE.exec(r.entry.source)?.[1];
    if (!source || !isIndexStub(r.entry)) continue;
    const target = converting.has(source) && (branchEntries.get(source)?.length || 0) > 0;
    r.dropped = target;
    stats[r.dropped ? 'index' : 'orphans']++;
  }
  for (const b of blocks) {
    heads.set(b.name, { ...branchHeader(b.body), block: b.body.trimEnd() });
    lineOf(
      b.name,
      all.filter((e) => e.stem === b.name),
    );
  }
  for (const stem of new Set(all.map((e) => e.stem)))
    if (!lines.has(stem))
      lineOf(
        stem,
        all.filter((e) => e.stem === stem),
      );
  for (const { name, text } of branches) {
    const entries = branchEntries.get(name),
      head = entries.length ? Buffer.from(text).subarray(0, entries[0].start).toString() : text;
    heads.set(name, { ...branchHeader(text), block: named(head.trimEnd(), name) });
    lineOf(name, entries, (e) => {
      const record = branchRecord(e, name, isFile);
      stats.links += record.count;
      return record.text;
    });
  }
  const isAnchor = (h) => (r) => (h.anchor_id ? r.id === h.anchor_id : r.stamp === h.anchor);
  const lineage = (stem, seen = new Set()) => {
    if (stem === 'main' || !heads.has(stem)) return lines.get(stem) || [];
    if (seen.has(stem)) throw new Error('브랜치 갈래에 순환이 있습니다.');
    seen.add(stem);
    const h = heads.get(stem),
      above = lineage(h.parent, seen);
    return [...above.slice(0, h.anchor ? above.findLastIndex(isAnchor(h)) + 1 : 0), ...lines.get(stem)];
  };
  // Fork points. One at a dropped line moves to the record kept before it on the parent's line.
  // An older plugin that ran after a conversion took every record of history.md for main's, so
  // its new branch may name a main record that is really another branch's: it moves to the last
  // main record before that one.
  const moved = new Map(),
    forks = new Map();
  for (const name of converting) {
    const h = heads.get(name);
    if (!h.anchor) continue;
    const above = lineage(h.parent),
      at = above.findLastIndex(isAnchor(h));
    if (at >= 0 && above[at].dropped) {
      forks.set(name, above.slice(0, at).findLast((r) => !r.dropped) || null);
      stats.anchors++;
    } else if (at < 0 && h.parent === 'main' && !lines.get('main').some((r) => r.stamp === h.anchor)) {
      const taken = all.find((e) => e.stem !== 'main' && e.timestamp === h.anchor);
      if (!taken) continue;
      const to = lines.get('main').findLast((r) => !r.dropped && order.get(r.entry) < order.get(taken)) || null;
      forks.set(name, to);
      moved.set(name, { anchor: h.anchor, to: to?.id || null });
      stats.repaired++;
    }
  }
  for (const [name, to] of forks) {
    const h = heads.get(name);
    h.block = h.block
      .replace(/^(갈래: [^\n]*@)[^\n@]*$/m, (whole, start) => start + (to ? to.stamp : '없음'))
      .replace(/^갈래-ID:.*$/m, () => `갈래-ID: ${to ? to.id : ''}`);
  }
  // All lines merged by time (a declaration by its start); inside one line the order stays.
  const queues = [...lines].map(([stem, records]) => {
    const items = [
      ...(heads.has(stem) ? [{ stamp: heads.get(stem).started, text: heads.get(stem).block }] : []),
      ...records.filter((r) => !r.dropped),
    ];
    let time = 0;
    return { next: 0, items: items.map(({ stamp, text }) => ({ at: (time = Date.parse(stamp) || time), text })) };
  });
  const out = [];
  for (;;) {
    let first = null;
    for (const q of queues)
      if (q.next < q.items.length && (!first || q.items[q.next].at < first.items[first.next].at)) first = q;
    if (!first) break;
    out.push(first.items[first.next++].text);
  }
  stats.records = out.length - heads.size;
  const start = Math.min(
      main.length,
      blocks[0]?.start ?? main.length,
      all.length ? Buffer.from(main).subarray(0, all[0].start).toString().length : main.length,
    ),
    preface = main.slice(0, start).trimEnd();
  return {
    text: `${preface ? preface + '\n' : ''}${out.map((t) => `\n\n${t}\n`).join('')}\n`,
    stats,
    branches,
    done,
    moved,
  };
}
// A declaration under the name its folder had: the name the records and forks use.
const named = (block, name) => {
  const [marker, ...rest] = block.split('\n');
  return [marker, `# ${name}`, ...(rest[0]?.startsWith('# ') ? rest.slice(1) : rest)].join('\n');
};
// The graph of a session before the conversion (branch files read as such) against the graph of
// the converted text. → {records, repaired: [errors before that the conversion repairs],
// failures: [{item, count, example}]}; no failures is the only pass.
export function compare({ topics, session, main, converted }) {
  const dir = path.join(topics, session),
    { branches, moved, text } = converted,
    failed = new Map(),
    fail = (item, example) => failed.set(item, [...(failed.get(item) || []), String(example)]),
    isFile = (file) => resolveRef(file, [dir]) !== null;
  const history = { file: path.join(dir, 'history.md'), session, stem: 'main', kind: 'history', dir },
    context = { file: path.join(dir, 'context.md'), session, stem: 'main', kind: 'session', dir, text: '' };
  const graphs = [];
  const open = (label, sources) => {
    try {
      graphs.push(memoryGraph(topics, [context, ...sources]));
      return graphs.at(-1);
    } catch (e) {
      fail('오류', `${label}: ${e.message}`);
      return null;
    }
  };
  const repaired = [],
    regrown = new Set();
  let records = 0;
  try {
    const before = open('변환 전', [
      { ...history, text: main },
      ...branches.map((b) => ({
        file: path.join(dir, 'work', b.name, 'history.md'),
        session,
        stem: b.name,
        kind: 'branch',
        dir,
        text: b.text,
      })),
    ]);
    const after = open('변환 후', [{ ...history, text }]);
    if (before && after) {
      // A branch whose fork point is given anew had none to be found, and neither did the
      // branches under it.
      const allowed = new Set([...moved].map(([name, m]) => `갈래 체크포인트 없음: ${name} ← main@${m.anchor}`)),
        list = before.branches(session);
      for (const name of moved.keys()) regrown.add(name);
      for (let size = -1; size !== regrown.size;) {
        size = regrown.size;
        for (const b of list)
          if (regrown.has(b.parent)) {
            regrown.add(b.name);
            allowed.add(`브랜치 부모를 찾지 못했습니다: ${b.parent}`);
          }
      }
      for (const { error } of before.errors)
        if (allowed.has(error)) repaired.push(error);
        else fail('오류', `변환 전: ${error}`);
      for (const { error } of after.errors) fail('오류', `변환 후: ${error}`);
      if (!failed.size) records = same(before, after);
    }
  } finally {
    for (const g of graphs) g.db.close();
  }
  return {
    records,
    repaired,
    failures: [...failed].map(([item, all]) => ({ item, count: all.length, example: all[0] })),
  };

  function same(before, after) {
    const rows = before.checkpoints(session),
      dropped = branchIndexLines(before, session, rows),
      kept = rows.filter((r) => !dropped.has(r.id)),
      now = after.checkpoints(session),
      nowById = new Map(now.map((r) => [r.id, r]));
    if (kept.length !== now.length) fail('기록 수', `${kept.length} → ${now.length}`);
    kept.forEach((r, i) => {
      if (now[i]?.id !== r.id) fail('기록 ID와 순서', r.id);
    });
    // What matchShort finds for each short ID shown before, over one table of hash prefixes.
    const short = before.shortIds(session),
      lengths = new Set([...short.values()].map((v) => v.length)),
      byPrefix = new Map();
    for (const { id } of now)
      for (const n of lengths) {
        const prefix = hex(id).slice(0, n);
        byPrefix.set(prefix, [...(byPrefix.get(prefix) || []), id]);
      }
    const edges = (g, id, kind, way) =>
      g.db
        .prepare(
          `SELECT ${way === 'to' ? 'dst' : 'src'} AS end FROM edges WHERE ${way === 'to' ? 'src' : 'dst'}=? AND kind=?`,
        )
        .all(id, kind)
        .map((e) => e.end)
        .sort();
    const pointed = (g, id) =>
      [...new Set(edges(g, id, 'points', 'to').map((d) => moveOut(d.slice(5))))].sort().join('\n');
    for (const r of kept) {
      const found = byPrefix.get(short.get(r.id)) || [];
      if (found.length !== 1 || found[0] !== r.id) fail('짧은 ID', `${short.get(r.id)} ${r.id}`);
      const row = nowById.get(r.id);
      if (!row) continue;
      const a = before.detail(r),
        b = after.detail(row);
      for (const key of RECORD_FIELDS) if (a[key] !== b[key]) fail(`내용(${key})`, r.id);
      if (a.explicit_summary !== b.explicit_summary) fail('내용(요약)', r.id);
      const body = contentBody(a),
        own = branches.some((x) => x.name === r.stem);
      if ((own ? sessionLinks(body, isFile).text : body) !== contentBody(b)) fail('내용(본문)', r.id);
      if (pointed(before, r.id) !== pointed(after, r.id)) fail('points 간선', r.id);
      if (edges(before, r.id, 'merge').join() !== edges(after, r.id, 'merge').join()) fail('merge 간선', r.id);
    }
    const names = (g) => g.branches(session).map((b) => b.name);
    if (names(before).join('\n') !== names(after).join('\n')) fail('작업 브랜치 목록', session);
    for (const b of before.branches(session)) {
      const header = after.header(session, b.name);
      if (!header) continue;
      for (const key of HEADER_FIELDS) if (b[key] !== header[key]) fail(`작업 브랜치(${key})`, b.name);
      const visible = (list) => list.filter((r) => !dropped.has(r.id)).map((r) => r.id);
      const line = regrown.has(b.name) ? visible(regrownLine(b.name)) : visible(before.lineage(session, b.name));
      if (line.join('\n') !== visible(after.lineage(session, b.name)).join('\n')) fail('계보', b.name);
    }
    return kept.length;

    // The line of a branch the index could not follow before, over the fork point it is given.
    function regrownLine(name) {
      if (!regrown.has(name)) return before.lineage(session, name);
      const header = before.header(session, name),
        above = moved.has(name) ? before.own(session, 'main') : regrownLine(header.parent),
        anchor = moved.has(name)
          ? (r) => r.id === moved.get(name).to
          : (r) => (header.anchor_id ? r.id === header.anchor_id : r.stamp === header.anchor);
      return [...above.slice(0, above.findLastIndex(anchor) + 1), ...before.own(session, name)];
    }
  }
  // A path to a branch file is a path to the history.md that takes its records.
  function moveOut(file) {
    const m = path.relative(topics, file).split(path.sep);
    if (m.length !== 4 || m[1] !== 'work' || m[3] !== 'history.md') return file;
    return isBranchFile(file) ? path.join(topics, m[0], 'history.md') : file;
  }
}
const branchFiles = new Map();
function isBranchFile(file) {
  if (!branchFiles.has(file)) {
    let is = false;
    try {
      is = fs.readFileSync(file, 'utf8').startsWith(BRANCH_MARKER + '\n');
    } catch {
      /* gone: it is no branch file any more */
    }
    branchFiles.set(file, is);
  }
  return branchFiles.get(file);
}
