import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { locations, validName, noSymlink } from './storage.mjs';
import { HOOK_BUDGET } from './recovery.mjs';
import { activeWiki } from './wiki.mjs';

// A work session's context.md may begin with a front matter that names documents to put in beside it:
//   ---
//   pins:
//     - work/board.md
//     - work/log.md | tail: 20
//   ---
// This module is the only one that knows it: what a conversation receives as context.md is `body`, and the pinned
// documents go in as the fixed documents, after the open wiki's root.
const TAIL_MAX = 500;
const PIN = /^\s*-\s+(.+?)(?:\s*\|\s*tail:\s*(.*?))?\s*$/;
export const contextHash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

// {pins: [{path, tail: null | what was written}], body}. Without a first line of exactly `---`, a closing one and
// a `pins:` between them, the whole text is the body.
export function parseContext(text) {
  const whole = { pins: [], body: text };
  const lines = text.split('\n');
  const bare = (line) => line.replace(/\r$/, '');
  if (bare(lines[0]) !== '---') return whole;
  const end = lines.findIndex((l, i) => i > 0 && bare(l) === '---');
  const meta = lines.slice(1, Math.max(end, 1)).map(bare);
  const at = meta.findIndex((l) => /^pins:\s*$/.test(l));
  if (end < 0 || at < 0) return whole;
  const pins = [];
  for (const line of meta.slice(at + 1)) {
    if (!line.trim()) continue;
    const m = PIN.exec(line);
    if (!m) break;
    pins.push({ path: m[1], tail: m[2] ?? null });
  }
  return { pins, body: lines.slice(end + 1).join('\n') };
}

// The root document of the wiki open at a place, as {path (from the work session folder), text}; null when none is.
// graph: the record index when the caller holds it (core/wiki.mjs activeWiki).
export function wikiRoot(project, { session, stem }, options) {
  const wiki = activeWiki(project, session, stem, options);
  return (
    wiki && {
      path: path.relative(wiki.folder, wiki.root).split(path.sep).join('/'),
      text: fs.readFileSync(wiki.root, 'utf8').replace(/\s+$/, ''),
    }
  );
}

// One pinned document: {path, text, hash}, or {path, note} when it cannot go in.
function pinned(dir, { path: name, tail }) {
  const refuse = (why) => ({ path: name, note: `(넣지 못함: ${why} — ${name})`, hash: null });
  if (path.isAbsolute(name)) return refuse('절대 경로');
  if (name.split(/[\\/]/).includes('..')) return refuse('상위 폴더(..) 경로');
  if (tail !== null && !(/^\d+$/.test(tail) && Number(tail) >= 1 && Number(tail) <= TAIL_MAX))
    return refuse(`tail은 1~${TAIL_MAX}`);
  const file = path.join(dir, name);
  let text;
  try {
    noSymlink(file);
  } catch {
    return refuse('심볼릭 링크');
  }
  try {
    text = fs.readFileSync(file, 'utf8').replace(/\s+$/, '');
  } catch (error) {
    if (error.code === 'ENOENT') return { path: name, note: `(파일 없음 — ${name})`, hash: '' };
    return refuse(error.code === 'EISDIR' ? '파일이 아님' : error.code || error.message);
  }
  if (tail !== null) text = text.split('\n').slice(-Number(tail)).join('\n');
  return { path: name, text, hash: contextHash(text) };
}
// The fixed documents of a place, in the order they go in: the wiki root, then the pins as listed.
export function fixedDocs(project, { session, stem }) {
  const dir = path.join(locations(project).topics, validName(session));
  const { pins } = parseContext(fs.readFileSync(noSymlink(path.join(dir, 'context.md')), 'utf8'));
  const root = wikiRoot(project, { session, stem });
  return {
    root: root && { ...root, hash: contextHash(root.text) },
    pins: pins.map((pin) => pinned(dir, pin)),
  };
}

const PART_HEAD = (i, n) => `(고정 문서 ${i}/${n})`;
const HEAD_ROOM = PART_HEAD(10, 10).length + 1;
const title = (doc) => `===== ${doc.path} =====`;
const again = (doc) => `===== ${doc.path} (이어서) =====`;
const noRoom = (doc) => `(자리가 모자라 넣지 못함 — ${doc.path})`;
// The documents cut at line ends into at most `parts` texts of at most `budget` characters each, and which went in
// whole. One that does not fit is not cut short: a line with its path stands for it.
function pack(docs, { parts, budget }) {
  const cap = budget - HEAD_ROOM;
  let pages = [[]];
  const included = [];
  const size = (page) => page.reduce((n, l) => n + l.length + 1, 0);
  // Lines put on the pages, `keep` characters left free on the last one; null when they do not fit.
  const place = (units, keep, continued) => {
    const next = pages.map((p) => [...p]);
    let used = size(next.at(-1));
    for (const [i, unit] of units.entries()) {
      const limit = () => cap - (next.length === parts ? keep : 0);
      if (used + unit.length + 1 > limit()) {
        if (next.length === parts) return null;
        next.push(i && continued ? [continued] : []);
        used = size(next.at(-1));
        if (used + unit.length + 1 > limit()) return null;
      }
      next.at(-1).push(unit);
      used += unit.length + 1;
    }
    return next;
  };
  docs.forEach((doc, i) => {
    const keep = docs.slice(i + 1).reduce((n, d) => n + (d.note || noRoom(d)).length + 1, 0);
    if (doc.note) {
      pages = place([doc.note], 0) ?? pages;
      return;
    }
    const [first, ...rest] = doc.text.split('\n');
    const placed = place([`${title(doc)}\n${first}`, ...rest], keep, again(doc));
    if (placed) included.push(doc);
    pages = placed ?? place([noRoom(doc)], 0) ?? pages;
  });
  const filled = pages.filter((p) => p.length);
  return {
    parts: filled.map((p, i) => `${PART_HEAD(i + 1, filled.length)}\n${p.join('\n')}`),
    included,
  };
}
// The fixed documents of a place as the texts that go in, and their hashes for the conversation's `seen`
// (core/turn-tail.mjs): {parts, seen: {root, pins: {path: hash}}}. A document that found no room is not seen.
export function fixedBundle(project, place, { parts = 4, budget = HOOK_BUDGET } = {}) {
  const { root, pins } = fixedDocs(project, place);
  const packed = pack([...(root ? [root] : []), ...pins], { parts, budget });
  const went = new Set(packed.included);
  return {
    parts: packed.parts,
    seen: {
      root: root && went.has(root) ? root.hash : null,
      pins: Object.fromEntries(pins.filter((d) => d.note || went.has(d)).map((d) => [d.path, d.hash])),
    },
  };
}
export const fixedParts = (project, place, options) => fixedBundle(project, place, options).parts;
