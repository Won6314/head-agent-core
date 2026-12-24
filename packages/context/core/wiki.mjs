import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { locations, projectRoot, validName, noSymlink, atomicText, atomicJSON, readState } from './storage.mjs';
import { locked, hold } from './lock.mjs';
import { sqlite } from './platform.mjs';
import { withGraphRead } from './graph.mjs';

// The optional wiki of a work session: a folder with a root.md, in the session's wiki/ (key '') or in one task's
// folder below it (key = the folder's name), tied to a work branch by `branch: <name>` in the front matter of its
// root.md. A document is a node, its ID the path below that folder without .md; [[ID]] links one to another.
// The files are the wiki. What is kept beside them, in one SQLite file per project under the user's home, is an
// index of them and what the files cannot be trusted to say of themselves: which `## 사용자 확정` section the user
// approved (confirmed_hash) and which documents wait for a second look (stale). Only confirm and move change an
// approval; the index never does. A place without an open wiki opens and makes nothing here.
//
// withWiki is the one place that takes the wiki lock and the only way in: everything that gets a `ctx` runs inside it
// and takes no lock again. Before anything else it ends a move that was cut off (its journal is still there).
export const ROOT_CHARS = 1800;
const NAMES = 3;
const SIMILAR = 5;
const TRIES = 5;
const WAIT_MS = 100;
const DB_VERSION = 1;
const JOURNAL = /^\.move-journal-[0-9a-f]+\.json$/;

const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const chars = (text) => Array.from(text).length;
const num = (n) => n.toLocaleString('en-US');
const isFile = (file) => Boolean(fs.lstatSync(file, { throwIfNoEntry: false })?.isFile());
const isDir = (file) => Boolean(fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory());
const exists = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
const readText = (file) => {
  try {
    return fs.readFileSync(noSymlink(file), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};
const valid = (name) => {
  try {
    return Boolean(validName(name));
  } catch {
    return false;
  }
};
const isNode = (id) => typeof id === 'string' && id.split('/').every(valid);

// ---- Which wiki is open ----

// The work branch a task's root.md names; null when it names none.
function branchOf(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end < 0) return null;
  for (const line of lines.slice(1, end)) {
    const m = /^branch:\s*(.+?)\s*$/.exec(line);
    if (m) return m[1];
  }
  return null;
}
export const hasWiki = (project, session) => isDir(path.join(locations(project).topics, validName(session), 'wiki'));
// The wiki open on a work branch of a session: the task wiki of that branch or the nearest one above it, else the
// session's own, else null. {session, wiki: its key, dir, root: its root.md, folder: the work session's,
// same: the task wikis that name the same branch, when more than one does}.
// graph: the record index when the caller already holds it (its lock is not taken twice).
export function activeWiki(project, session, branch, { graph = null } = {}) {
  const folder = path.join(locations(project).topics, validName(session)),
    base = path.join(folder, 'wiki');
  if (!isDir(base)) return null;
  const open = (wiki, same = []) => {
    const dir = path.join(base, wiki);
    return { session, wiki, dir, root: path.join(dir, 'root.md'), folder, same };
  };
  if (branch && branch !== 'main') {
    const tasks = new Map();
    for (const name of fs.readdirSync(base).sort()) {
      const root = path.join(base, name, 'root.md');
      if (!valid(name) || !isDir(path.join(base, name)) || !isFile(root)) continue;
      const to = branchOf(root);
      if (to) tasks.set(to, [...(tasks.get(to) || []), name]);
    }
    const at = (stem) => {
      const names = tasks.get(stem);
      return names ? open(names[0], names.length > 1 ? names : []) : null;
    };
    let found = at(branch);
    if (!found && tasks.size) {
      const climb = (g) => {
        const seen = new Set([branch]);
        for (let stem = g.header(session, branch)?.parent; stem && stem !== 'main' && !seen.has(stem); ) {
          if (at(stem)) return at(stem);
          seen.add(stem);
          stem = g.header(session, stem)?.parent;
        }
        return null;
      };
      found = graph ? climb(graph) : withGraphRead(project, climb);
    }
    if (found) return found;
  }
  return isFile(path.join(base, 'root.md')) ? open('') : null;
}

// ---- One document ----

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const TITLE = /^ {0,3}##[ \t]+사용자 확정(?: 기준)?[ \t]*$/;
const UPPER = /^ {0,3}#{1,2}(?:[ \t]|$)/;
const SEAL_LINE = /^\s*<!--\s*확정\s.*-->\s*$/;
const SEAL = /^<!-- 확정 (\d{4}-\d{2}-\d{2}) · 근거: (.*) · sha256:([0-9a-f]{16}) -->$/;
const LINK = /\[\[([^[\]\n]+)\]\]/g;
const SPAN = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;
const seal = ({ date, basis, hash }) => `<!-- 확정 ${date} · 근거: ${basis} · sha256:${hash} -->`;
const blank = (text) => text.replace(/[^\n]/g, ' ');
// A text to compare by: without the ends of its lines and the blank lines around it.
const plain = (lines) =>
  lines
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');

// The lines of a text: {start, end (without its line end), text, code: inside a code block, seal: a seal line}.
function linesOf(text) {
  const out = [];
  let start = 0,
    fence = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, ''),
      m = FENCE.exec(line);
    let code = fence !== null;
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
    } else if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
      fence = m[1];
      code = true;
    }
    out.push({ start, end: start + line.length, text: line, code, seal: !code && SEAL_LINE.test(line) });
    start += raw.length + 1;
  }
  return out;
}
// What the text links to outside code and seals: [{id, start, end}].
function linkPlaces(text, lines) {
  let open = '',
    at = 0;
  for (const l of lines) {
    open += text.slice(at, l.start) + (l.code || l.seal ? blank(text.slice(l.start, l.end)) : text.slice(l.start, l.end));
    at = l.end;
  }
  open = (open + text.slice(at)).replace(SPAN, blank);
  return [...open.matchAll(LINK)]
    .filter((m) => isNode(m[1]))
    .map((m) => ({ id: m[1], start: m.index, end: m.index + m[0].length }));
}
// A document as it is read: {hash and chars, links: IDs, sections: how many 사용자 확정 sections, section: the one
// there is, or null: {text, hash, bodyStart, end, seals: its seal lines, seal: {date, basis, hash} when it holds
// one whole seal of what it says now}}.
export function parseDoc(text) {
  const lines = linesOf(text),
    heads = lines.flatMap((l, i) => (!l.code && TITLE.test(l.text) ? [i] : []));
  let section = null;
  if (heads.length === 1) {
    const from = heads[0] + 1,
      next = lines.findIndex((l, i) => i >= from && !l.code && UPPER.test(l.text)),
      body = lines.slice(from, next < 0 ? lines.length : next),
      seals = body.filter((l) => l.seal),
      own = plain(body.filter((l) => !l.seal).map((l) => l.text)),
      hash = digest(own),
      m = seals.length === 1 ? SEAL.exec(seals[0].text) : null;
    section = {
      text: own,
      hash,
      bodyStart: body.length ? body[0].start : text.length,
      end: next < 0 ? text.length : lines[next].start,
      seals,
      seal: m && m[3] === hash ? { date: m[1], basis: m[2], hash } : null,
    };
  }
  return {
    hash: digest(plain(lines.filter((l) => !l.seal).map((l) => l.text))),
    chars: chars(text),
    links: [...new Set(linkPlaces(text, lines).map((l) => l.id))].sort(),
    sections: heads.length,
    section,
  };
}

// ---- The index ----

const TABLES = {
  wiki_meta: 'session,wiki,initialized_at',
  wiki_nodes:
    'session,wiki,node,mtime,size,hash,chars,confirmed_hash,confirmed_basis,confirmed_at,unconfirmed,stale,stale_reason',
  wiki_links: 'session,wiki,src,dst',
};
const SCHEMA = `CREATE TABLE wiki_meta(
    session TEXT NOT NULL, wiki TEXT NOT NULL,
    initialized_at TEXT NOT NULL,
    PRIMARY KEY(session,wiki));
  CREATE TABLE wiki_nodes(
    session TEXT NOT NULL, wiki TEXT NOT NULL, node TEXT NOT NULL,
    mtime REAL NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL, chars INTEGER NOT NULL,
    confirmed_hash TEXT NOT NULL DEFAULT '', confirmed_basis TEXT NOT NULL DEFAULT '', confirmed_at TEXT NOT NULL DEFAULT '',
    unconfirmed INTEGER NOT NULL DEFAULT 0,
    stale INTEGER NOT NULL DEFAULT 0, stale_reason TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(session,wiki,node));
  CREATE TABLE wiki_links(
    session TEXT NOT NULL, wiki TEXT NOT NULL, src TEXT NOT NULL, dst TEXT NOT NULL,
    PRIMARY KEY(session,wiki,src,dst));
  CREATE INDEX wiki_links_dst ON wiki_links(session,wiki,dst);
  PRAGMA user_version=${DB_VERSION};`;

export const wikiDb = (project) =>
  path.join(fs.realpathSync(os.homedir()), '.local', 'share', 'head', digest(projectRoot(project)), 'head.sqlite');
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* no transaction left to roll back */
    }
    throw error;
  }
}
// The index file, made when it is not there and made again when it is broken or of another shape.
function openDb(file) {
  const existed = fs.existsSync(file);
  const connect = () => {
    const db = new (sqlite().DatabaseSync)(file, { timeout: 5000 });
    try {
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;');
      const { quick_check: state } = db.prepare('PRAGMA quick_check(1)').get();
      if (state !== 'ok') throw new Error(`malformed: ${state}`);
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  };
  const fits = (db) =>
    db.prepare('PRAGMA user_version').get().user_version === DB_VERSION &&
    Object.entries(TABLES).every(
      ([table, columns]) =>
        db
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .map((c) => c.name)
          .join(',') === columns,
    );
  let db = null;
  try {
    db = connect();
  } catch (error) {
    if (!/not a database|malformed/i.test(error.message)) throw error;
  }
  if (db && fits(db)) return { db, dbRecreated: false };
  db?.close();
  for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
  db = connect();
  try {
    transaction(db, () => db.exec(SCHEMA));
    return { db, dbRecreated: existed };
  } catch (error) {
    db.close();
    throw error;
  }
}

// fn({project, db, dbRecreated, dir: the index's folder, recovered: what ending a cut-off move left to say}) under the wiki lock. A tool
// waits for the lock as every tool does; a hook at most 0.5 seconds, and gets undefined on a miss.
export function withWiki(project, { hook = false } = {}, fn) {
  const file = wikiDb(project),
    dir = path.dirname(file);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const run = () => {
    const { db, dbRecreated } = openDb(file);
    try {
      return fn({ project, db, dbRecreated, dir, recovered: recoverMoves(project, db, dir) });
    } finally {
      db.close();
    }
  };
  if (!hook) return locked(file, run);
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAIT_MS);
    const held = hold(file);
    if (!held) continue;
    try {
      return run();
    } finally {
      held.release();
    }
  }
  return undefined;
}

const nodeFile = (w, node) => path.join(w.dir, ...node.split('/')) + '.md';
// The time and size to index a file under that was just written as `text`. One changed since gets none, so the next
// index reads it again.
const seen = (file, text) => {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  return stat && readText(file) === text ? [stat.mtimeMs, stat.size] : [-1, -1];
};
const nodeRow = (db, w, node) =>
  db.prepare('SELECT * FROM wiki_nodes WHERE session=? AND wiki=? AND node=?').get(w.session, w.wiki, node);
const allRows = (db, w) =>
  db.prepare('SELECT * FROM wiki_nodes WHERE session=? AND wiki=? ORDER BY node').all(w.session, w.wiki);
const linksFrom = (db, w, node) =>
  db
    .prepare('SELECT dst FROM wiki_links WHERE session=? AND wiki=? AND src=? ORDER BY dst')
    .all(w.session, w.wiki, node)
    .map((r) => r.dst);
const linksTo = (db, w, node) =>
  db
    .prepare('SELECT src FROM wiki_links WHERE session=? AND wiki=? AND dst=? ORDER BY src')
    .all(w.session, w.wiki, node)
    .map((r) => r.src);
function setLinks(db, w, node, links) {
  db.prepare('DELETE FROM wiki_links WHERE session=? AND wiki=? AND src=?').run(w.session, w.wiki, node);
  const add = db.prepare('INSERT INTO wiki_links VALUES(?,?,?,?)');
  for (const dst of links) add.run(w.session, w.wiki, node, dst);
}
const dropRow = (db, w, node) => {
  setLinks(db, w, node, []);
  db.prepare('DELETE FROM wiki_nodes WHERE session=? AND wiki=? AND node=?').run(w.session, w.wiki, node);
};
const putRow = (db, w, r) =>
  db
    .prepare(`INSERT OR REPLACE INTO wiki_nodes(${TABLES.wiki_nodes}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(
      w.session,
      w.wiki,
      r.node,
      r.mtime,
      r.size,
      r.hash,
      r.chars,
      r.confirmed_hash,
      r.confirmed_basis,
      r.confirmed_at,
      r.unconfirmed,
      r.stale,
      r.stale_reason,
    );

// The documents of a wiki on disk: Map(ID → file). Links are not followed; a session's own wiki leaves out a folder
// that is a wiki itself.
function documents(w) {
  const found = new Map();
  const walk = (dir, above) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (valid(e.name) && !(w.wiki === '' && isFile(path.join(full, 'root.md')))) walk(full, `${above}${e.name}/`);
      } else if (e.isFile() && e.name.endsWith('.md') && valid(e.name.slice(0, -3)))
        found.set(above + e.name.slice(0, -3), full);
    }
  };
  walk(w.dir, '');
  return found;
}
// What the index holds of a document's approval once its file is read again. An approval there is stays as it is and
// only tells whether the file still agrees with it. A seal gives one by itself only when this wiki is indexed for the
// first time (or again, after the index was lost): anyone can write a seal.
function judged(row, doc, initialized) {
  const s = doc.section?.seal;
  if (row?.confirmed_hash) {
    const same = s && s.hash === row.confirmed_hash && s.basis === row.confirmed_basis && s.date === row.confirmed_at;
    return { ...row, unconfirmed: same ? 0 : 1 };
  }
  if (!row && !initialized && s)
    return { confirmed_hash: s.hash, confirmed_basis: s.basis, confirmed_at: s.date, unconfirmed: 0, restored: true };
  return { confirmed_hash: '', confirmed_basis: '', confirmed_at: '', unconfirmed: doc.sections ? 1 : 0 };
}
const named = (list) => list.slice(0, NAMES).join(', ') + (list.length > NAMES ? ` 외 ${list.length - NAMES}` : '');
// The index brought up to the files, in one transaction. → what is said once, of what this pass found.
function syncWiki({ project, db, dbRecreated, recovered }, w) {
  const once = [...recovered.splice(0)];
  // The project remembers each wiki separately, even if another one already rebuilt the shared database.
  const dir = path.join(locations(project).state, 'wiki-indexed'),
    marker = noSymlink(path.join(dir, digest(`${w.session}\0${w.wiki}`))),
    indexed = isFile(marker);
  transaction(db, () => {
    const initialized = Boolean(
      db.prepare('SELECT 1 FROM wiki_meta WHERE session=? AND wiki=?').get(w.session, w.wiki),
    );
    const rows = new Map(allRows(db, w).map((r) => [r.node, r])),
      files = documents(w),
      restored = [];
    for (const [node, file] of files) {
      const row = rows.get(node),
        stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (stat && row && row.mtime === stat.mtimeMs && row.size === stat.size) continue;
      const text = stat ? readText(file) : null;
      if (text === null) {
        files.delete(node); // gone since the folder was read
        continue;
      }
      const doc = parseDoc(text),
        changed = !row || row.hash !== doc.hash,
        now = judged(row, doc, initialized);
      if (now.restored) restored.push(node);
      putRow(db, w, {
        ...now,
        node,
        mtime: stat.mtimeMs,
        size: stat.size,
        hash: doc.hash,
        chars: doc.chars,
        stale: changed ? 0 : row.stale,
        stale_reason: changed ? '' : row.stale_reason,
      });
      if (changed) setLinks(db, w, node, doc.links);
    }
    for (const [node, row] of rows) {
      if (files.has(node)) continue;
      dropRow(db, w, node);
      if (row.confirmed_hash) once.push(`미승인 확정 변경: ${node}(파일 없음)`);
    }
    if (!initialized) {
      db.prepare('INSERT INTO wiki_meta VALUES(?,?,?)').run(w.session, w.wiki, new Date().toISOString());
      if (restored.length)
        once.push(
          `색인을 다시 만들었습니다. 확정 기준 ${restored.length}개를 봉인에서 되살렸습니다: ${named(restored)}. 재검토 표시는 사라졌으니 최근 바꾼 상위 기준의 하위 문서를 확인하세요.`,
        );
      else if (files.size >= 2 || dbRecreated || indexed)
        once.push(
          '색인을 다시 만들었습니다. 봉인에서 되살린 확정 기준은 없으며 이전 재검토 표시가 사라졌을 수 있으니 최근 바꾼 상위 기준의 하위 문서를 확인하세요.',
        );
    }
  });
  if (!indexed) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(marker, '', { flag: 'wx', mode: 0o600 });
  }
  return once;
}

// ---- What is wrong with a wiki ----

// The open wiki indexed and looked over: {session, wiki, found: [what is wrong now], set: that as a set to compare
// by, once: [what is said once]}; undefined when a hook did not get the lock.
export function checkWiki(project, w, { hook = false } = {}) {
  return withWiki(project, { hook }, (ctx) => {
    const once = syncWiki(ctx, w),
      rows = allRows(ctx.db, w),
      root = rows.find((r) => r.node === 'root'),
      long = root && root.chars > ROOT_CHARS,
      stale = rows.filter((r) => r.stale),
      open = rows.filter((r) => r.unconfirmed).map((r) => r.node);
    const broken = ctx.db
      .prepare(
        `SELECT l.src, l.dst FROM wiki_links l LEFT JOIN wiki_nodes n ON n.session=l.session AND n.wiki=l.wiki AND n.node=l.dst
         WHERE l.session=? AND l.wiki=? AND n.node IS NULL ORDER BY l.src, l.dst`,
      )
      .all(w.session, w.wiki)
      .map((l) => `${l.src}→${l.dst}`);
    return {
      session: w.session,
      wiki: w.wiki,
      found: [
        long && `root ${num(root.chars)}자(권장 ${num(ROOT_CHARS)}자)`,
        broken.length && `끊어진 링크 ${broken.length}: ${named(broken)}`,
        stale.length && `재검토 필요 ${stale.length}: ${named(stale.map((r) => r.node))}`,
        open.length && `미승인 확정 변경: ${named(open)}(사용자 승인을 받아 wiki confirm)`,
        w.same.length && `같은 작업 브랜치를 단 위키 ${w.same.length}: ${named(w.same)}(${w.wiki}을 씀)`,
      ].filter(Boolean),
      set: [Boolean(long), broken, stale.map((r) => [r.node, r.stale_reason]), open, w.same],
      once,
    };
  });
}
// What a check says, as the notice a conversation gets: {session, wiki, print, text ('' for nothing), once}.
// kept: what an earlier check said once and no one has been told yet.
export function noticeOf({ session, wiki, found, set, once }, kept = []) {
  const all = [...kept, ...once.filter((l) => !kept.includes(l))],
    items = [...found, ...all];
  return {
    session,
    wiki,
    print: digest(JSON.stringify([set, all])),
    text: items.length ? `head-context 위키 점검: ${items.join(' · ')}` : '',
    once: all,
  };
}

// ---- Tool ----

export const noWiki = (folder) =>
  `이 작업에는 열린 위키가 없습니다. 큰 다중 문서 과제면 \`${path.join(folder, 'wiki', 'root.md')}\`를 만들어 엽니다.`;
function nodeId(id, label) {
  if (!isNode(id))
    throw new Error(
      `잘못된 문서 ID(${label}): ${JSON.stringify(id)}. 위키 폴더 아래 경로에서 .md를 뺀 것이고, 조각마다 영문·숫자·한글·._-만 씁니다.`,
    );
  return id;
}
// The IDs most like one that is not there.
function similar(rows, id) {
  const pairs = (s) => new Set(Array.from(s.toLowerCase()).map((c, i, a) => c + (a[i + 1] ?? '')));
  const mine = pairs(id);
  return rows
    .map(({ node }) => {
      const other = pairs(node);
      return { node, score: [...mine].filter((p) => other.has(p)).length / Math.max(mine.size, other.size) };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || (a.node < b.node ? -1 : 1))
    .slice(0, SIMILAR)
    .map((r) => r.node);
}
function need(db, w, node) {
  const row = nodeRow(db, w, node);
  if (row) return row;
  const like = similar(allRows(db, w), node);
  throw new Error(`위키에 문서 '${node}'이 없습니다.${like.length ? ` 비슷한 이름: ${like.join(', ')}` : ''}`);
}
const marks = (row) =>
  [
    row.unconfirmed && '미승인 확정 변경',
    row.stale && `재검토 필요${row.stale_reason ? `: ${row.stale_reason}` : ''}`,
  ].filter(Boolean);
const titled = (row, more = '') => `===== ${row.node}${more}${marks(row).length ? ` [${marks(row).join(' · ')}]` : ''} =====`;
// The documents above one: the root, then each folder's own document.
function above(db, w, node) {
  if (node === 'root') return [];
  const parts = node.split('/');
  return ['root', ...parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'))]
    .map((id) => nodeRow(db, w, id))
    .filter(Boolean);
}
const textOf = (w, node) => readText(nodeFile(w, node)) ?? '';
// The 사용자 확정 sections of some documents, by ID; one without any is left out.
function criteria(db, w, ids) {
  return ids.flatMap((id) => {
    const row = nodeRow(db, w, id);
    if (!row) return [];
    const doc = parseDoc(textOf(w, id));
    if (!doc.sections && !row.confirmed_hash) return [];
    const said = doc.section?.text || (doc.sections > 1 ? '(사용자 확정 구획이 둘 이상)' : '(사용자 확정 구획 없음)');
    return [
      [
        titled(row, ' 사용자 확정'),
        said,
        ...(row.unconfirmed ? [] : [`(확정 ${row.confirmed_at} · 근거: ${row.confirmed_basis})`]),
      ].join('\n'),
    ];
  });
}
function read({ db }, w, { node }) {
  const row = need(db, w, node),
    up = above(db, w, node),
    refs = criteria(db, w, linksFrom(db, w, node).filter((id) => id !== node)),
    from = linksTo(db, w, node).filter((id) => id !== node);
  const state = [
    `${num(row.chars)}자`,
    ...(row.confirmed_hash
      ? [`${row.unconfirmed ? '마지막 ' : ''}확정 ${row.confirmed_at}(근거: ${row.confirmed_basis})`]
      : []),
    ...marks(row),
  ];
  return [
    `# 위키 문서: ${node}\n파일: ${nodeFile(w, node)}\n상태: ${state.join(' · ')}\n상위: ${up.map((r) => r.node).join(' > ') || '(없음)'}`,
    `===== 본문 =====\n${textOf(w, node).trimEnd()}`,
    `===== 참조한 확정 기준 =====\n${refs.join('\n\n') || '(없음)'}`,
    `===== 이 문서를 참조한 문서 =====\n${from.map((id) => `- ${id}`).join('\n') || '(없음)'}`,
  ].join('\n\n');
}
function pack({ db }, w, { node }) {
  const row = need(db, w, node),
    whole = [...above(db, w, node), row],
    shown = new Set(whole.map((r) => r.node)),
    // The root is the map of the wiki: what it links to counts only when it is what was asked for.
    lines = whole.filter((r) => r.node !== 'root' || node === 'root'),
    ids = [...new Set(lines.flatMap((r) => linksFrom(db, w, r.node)))].filter((id) => !shown.has(id)).sort();
  return [...whole.map((r) => `${titled(r)}\n${textOf(w, r.node).trimEnd()}`), ...criteria(db, w, ids)].join('\n\n');
}

// The section a confirm writes, from content or items; null when neither was given.
function given({ content, items }) {
  if (content !== undefined && items !== undefined)
    throw new Error('content와 items는 함께 줄 수 없습니다. 기록하지 않았습니다.');
  if (content === undefined && items === undefined) return null;
  if (items?.some((i) => !i.trim() || /[\r\n]/.test(i)))
    throw new Error('items의 항목은 비어 있지 않은 한 줄이어야 합니다. 기록하지 않았습니다.');
  const lines = linesOf(items ? items.map((i) => `- ${i.trim()}`).join('\n') : content);
  if (lines.some((l) => l.seal || SEAL_LINE.test(l.text) || (!l.code && UPPER.test(l.text))))
    throw new Error('확정 내용에는 1·2단계 제목이나 봉인 줄을 넣을 수 없습니다. 기록하지 않았습니다.');
  const text = plain(lines.map((l) => l.text));
  if (!text) throw new Error('확정 내용이 비어 있습니다. 기록하지 않았습니다.');
  return text;
}
// The text of a document with its section holding `body` (null: what it holds) under a seal, and how it reads.
function sealed(text, { body, basis, date }) {
  const doc = parseDoc(text);
  if (doc.sections > 1)
    throw new Error('`## 사용자 확정` 구획이 둘 이상입니다. 한 문서에 하나만 두세요. 기록하지 않았습니다.');
  if (body === null && !doc.section?.text)
    throw new Error('확정할 내용이 없습니다. content나 items를 주거나 `## 사용자 확정` 구획을 먼저 쓰세요.');
  const s = doc.section,
    eol = text.includes('\r\n') ? '\r\n' : '\n',
    same = s && (body === null || digest(body) === s.hash);
  if (same && s.seal?.basis === basis) return { text, doc };
  const own = same ? s.text : body,
    block = [...own.split('\n'), '', seal({ date, basis, hash: digest(own) })].join(eol) + eol;
  let next;
  if (s) {
    const head = text.slice(0, s.bodyStart),
      rest = text.slice(s.end);
    next = `${head}${head.endsWith('\n') ? '' : eol}${block}${rest ? eol + rest : ''}`;
  } else {
    const before = text.trimEnd();
    next = `${before}${before ? eol + eol : ''}## 사용자 확정${eol}${block}`;
  }
  const after = parseDoc(next);
  if (after.section?.seal?.hash !== digest(own) || after.section.seal.basis !== basis)
    throw new Error('확정 구획을 봉인할 수 없습니다(닫히지 않은 코드 블록이 있는지 보세요). 기록하지 않았습니다.');
  return { text: next, doc: after };
}
function confirm(ctx, w, { node, basis, content, items }, { day }) {
  const { db } = ctx;
  basis = String(basis ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!basis) throw new Error('사용자 승인 근거(basis)가 필요합니다. 기록하지 않았습니다.');
  if (basis.includes('-->')) throw new Error('basis에는 `-->`를 넣을 수 없습니다. 기록하지 않았습니다.');
  const body = given({ content, items }),
    was = need(db, w, node),
    file = nodeFile(w, node),
    text = readText(file);
  if (text === null) throw new Error(`쓰는 사이 파일이 바뀌었습니다: ${file}. 기록하지 않았습니다.`);
  const next = sealed(text, { body, basis, date: day });
  if (next.text !== text) {
    if (readText(file) !== text)
      throw new Error(`쓰는 사이 파일이 바뀌었습니다: ${file}. 다시 읽고 부르세요. 기록하지 않았습니다.`);
    atomicText(file, next.text);
  }
  const [mtime, size] = seen(file, next.text),
    s = next.doc.section.seal,
    changed = s.hash !== was.confirmed_hash;
  const marked = transaction(db, () => {
    putRow(db, w, {
      node,
      mtime,
      size,
      hash: next.doc.hash,
      chars: next.doc.chars,
      confirmed_hash: s.hash,
      confirmed_basis: s.basis,
      confirmed_at: s.date,
      unconfirmed: 0,
      stale: 0,
      stale_reason: '',
    });
    setLinks(db, w, node, next.doc.links); // the new links say who is reached
    return changed ? spread(db, w, node, day) : [];
  });
  return [
    `확정했습니다: ${node}(근거: ${basis})${next.text === text ? '. 파일은 그대로입니다.' : ''}`,
    changed
      ? marked.length
        ? `재검토로 표시한 문서 ${marked.length}: ${marked.join(', ')}`
        : '재검토로 표시할 문서가 없습니다.'
      : '확정 내용이 앞 승인과 같아 다른 문서는 표시하지 않았습니다.',
  ].join('\n');
}
// An approval changed: the documents one step from it are marked for a second look. → their IDs.
function spread(db, w, node, day) {
  const ids =
    node === 'root'
      ? [...linksFrom(db, w, 'root'), ...linksTo(db, w, 'root')]
      : [
          ...linksTo(db, w, node).filter((id) => id !== 'root'),
          ...db
            .prepare("SELECT node FROM wiki_nodes WHERE session=? AND wiki=? AND substr(node,1,length(?)+1)=?||'/'")
            .all(w.session, w.wiki, node, node)
            .map((r) => r.node),
        ];
  const mark = db.prepare('UPDATE wiki_nodes SET stale=1, stale_reason=? WHERE session=? AND wiki=? AND node=?');
  return [...new Set(ids)]
    .filter((id) => id !== node)
    .sort()
    .filter((id) => mark.run(`${node} 확정 변경 ${day}`, w.session, w.wiki, id).changes);
}

// ---- Move ----

// A document's text with its links to `from` pointing to `to`, how it reads then, and whether its approval goes with
// it (approved: the approved hash after the change; null when nothing was approved anew). Only an approval that stands
// as it was given is carried over; anything else is left for the user to see.
function relinked(text, row, from, to) {
  const lines = linesOf(text);
  let next = '',
    at = 0;
  for (const l of linkPlaces(text, lines)) {
    if (l.id !== from) continue;
    next += `${text.slice(at, l.start)}[[${to}]]`;
    at = l.end;
  }
  next += text.slice(at);
  const s = parseDoc(text).section?.seal,
    after = parseDoc(next);
  const stands =
    !row.unconfirmed && s && s.hash === row.confirmed_hash && s.basis === row.confirmed_basis && s.date === row.confirmed_at;
  if (!stands || after.section.hash === s.hash) return { text: next, doc: after, approved: null };
  const [line] = after.section.seals,
    hash = after.section.hash;
  next = next.slice(0, line.start) + seal({ date: s.date, basis: s.basis, hash }) + next.slice(line.end);
  return { text: next, doc: parseDoc(next), approved: hash };
}
const journalFile = (dir, w) => path.join(dir, `.move-journal-${digest(`${w.session}\0${w.wiki}`)}.json`);
const wikiOfJournal = (project, { session, wiki }) => ({
  session,
  wiki,
  dir: path.join(locations(project).topics, validName(session), 'wiki', wiki && validName(wiki)),
});
// The files of a move that was not committed put back as they were. made: whether its new file may be there.
// → the documents someone else changed meanwhile, left as they are.
function undoMove(w, journal, { made = true } = {}) {
  const left = [];
  for (const ref of journal.refs) {
    const now = readText(ref.path);
    if (now === ref.newText) atomicText(ref.path, ref.oldText);
    else if (now !== ref.oldText) left.push(ref.node);
  }
  const to = nodeFile(w, journal.to);
  if (made && exists(to)) {
    // A write cut off leaves the beginning of the new file.
    const whole = Buffer.from(journal.newSelf.text),
      now = fs.readFileSync(noSymlink(to));
    if (whole.subarray(0, now.length).equals(now)) fs.unlinkSync(to);
    else left.push(journal.to);
  }
  return left;
}
// The index after a committed move, from what the journal worked out.
function finishMove(db, w, journal) {
  transaction(db, () => {
    const self = journal.newSelf,
      [mtime, size] = seen(nodeFile(w, journal.to), self.text);
    dropRow(db, w, journal.from);
    putRow(db, w, {
      node: journal.to,
      mtime,
      size,
      hash: self.hash,
      chars: self.chars,
      confirmed_hash: self.confirmedHash,
      confirmed_basis: self.confirmedBasis,
      confirmed_at: self.confirmedAt,
      unconfirmed: self.unconfirmed,
      stale: self.stale,
      stale_reason: self.staleReason,
    });
    setLinks(db, w, journal.to, self.links);
    for (const ref of journal.refs) {
      const row = nodeRow(db, w, ref.node);
      if (!row) continue; // an index made again reads the file itself
      const [mtime, size] = seen(ref.path, ref.newText);
      putRow(db, w, {
        ...row,
        mtime,
        size,
        hash: ref.newHash,
        chars: ref.newChars,
        confirmed_hash: ref.linkOnlyConfirmed ? ref.newConfirmedHash : row.confirmed_hash,
      });
      setLinks(db, w, ref.node, ref.newLinks);
    }
  });
}
// Moves a process did not live to end: one that had not removed the old file is put back, the index untouched; one
// that had is ended. → lines to say.
function recoverMoves(project, db, dir) {
  const said = [];
  for (const name of fs.readdirSync(dir).filter((f) => JOURNAL.test(f))) {
    const file = path.join(dir, name),
      journal = readState(file, null);
    if (!journal) continue;
    const w = wikiOfJournal(project, journal);
    if (!journal.committed && exists(nodeFile(w, journal.from))) {
      const left = undoMove(w, journal);
      if (left.length)
        said.push(
          `끊긴 이동(${journal.from}→${journal.to})을 되돌리다 그사이 바뀐 문서는 그대로 두었습니다: ${left.join(', ')}`,
        );
    } else finishMove(db, w, journal);
    fs.rmSync(file, { force: true });
  }
  return said;
}
function move(ctx, w, { from, to }) {
  const { db, dir } = ctx,
    fromPath = nodeFile(w, from),
    toPath = nodeFile(w, to);
  if (from === 'root' || to === 'root') throw new Error('루트(root)는 옮기거나 덮을 수 없습니다. 옮기지 않았습니다.');
  const row = need(db, w, from);
  if (exists(toPath))
    throw new Error(`옮길 자리에 이미 파일이 있습니다. 옮기지 않았습니다.\n- from: ${fromPath}\n- to: ${toPath}`);
  // A session's own wiki does not hold what lies in a folder with a root.md of its own.
  const folders = to.split('/').slice(0, -1);
  if (
    w.wiki === '' &&
    (to.endsWith('/root') ||
      folders.some((_, i) => isFile(path.join(w.dir, ...folders.slice(0, i + 1), 'root.md'))))
  )
    throw new Error(`'${to}'은 다른 위키의 자리입니다. 옮기지 않았습니다.`);
  const text = readText(fromPath);
  if (text === null) throw new Error(`위키에 문서 '${from}'이 없습니다. 옮기지 않았습니다.`);
  noSymlink(toPath);
  const self = relinked(text, row, from, to);
  const refs = linksTo(db, w, from)
    .filter((id) => id !== from)
    .map((id) => {
      const r = nodeRow(db, w, id),
        file = nodeFile(w, id),
        old = readText(file);
      if (old === null) throw new Error(`쓰는 사이 파일이 바뀌었습니다: ${file}. 옮기지 않았습니다.`);
      const next = relinked(old, r, from, to);
      return {
        node: id,
        path: file,
        oldText: old,
        newText: next.text,
        newHash: next.doc.hash,
        newChars: next.doc.chars,
        newLinks: next.doc.links,
        linkOnlyConfirmed: next.approved !== null,
        newConfirmedHash: next.approved ?? r.confirmed_hash,
        oldUnconfirmed: r.unconfirmed,
        oldStale: r.stale,
        oldStaleReason: r.stale_reason,
      };
    });
  const journal = {
    session: w.session,
    wiki: w.wiki,
    from,
    to,
    fromOldRow: row,
    newSelf: {
      text: self.text,
      hash: self.doc.hash,
      chars: self.doc.chars,
      links: self.doc.links,
      confirmedHash: self.approved ?? row.confirmed_hash,
      confirmedBasis: row.confirmed_basis,
      confirmedAt: row.confirmed_at,
      unconfirmed: row.unconfirmed,
      stale: row.stale,
      staleReason: row.stale_reason,
    },
    refs,
  };
  const note = journalFile(dir, w);
  atomicJSON(note, journal);
  let made = false;
  try {
    fs.mkdirSync(path.dirname(toPath), { recursive: true });
    try {
      fs.writeFileSync(toPath, self.text, { flag: 'wx' });
      made = true;
    } catch (error) {
      made = error.code !== 'EEXIST';
      throw error;
    }
    for (const ref of refs) {
      if (readText(ref.path) !== ref.oldText) throw new Error(`쓰는 사이 파일이 바뀌었습니다: ${ref.path}`);
      atomicText(ref.path, ref.newText);
    }
    if (readText(fromPath) !== text) throw new Error(`쓰는 사이 파일이 바뀌었습니다: ${fromPath}`);
    try {
      fs.unlinkSync(fromPath); // the move is made here: nothing is put back after it
    } catch (error) {
      if (exists(fromPath)) throw error;
    }
  } catch (error) {
    const left = undoMove(w, journal, { made });
    fs.rmSync(note, { force: true });
    throw new Error(
      `옮기지 못해 되돌렸습니다: ${error.message}${left.length ? `\n그사이 바뀌어 그대로 둔 문서: ${left.join(', ')}` : ''}`,
      { cause: error },
    );
  }
  let warning = '';
  try {
    finishMove(db, w, journal);
    fs.rmSync(note, { force: true });
  } catch (error) {
    // Said outright from here on: a new file under the old name must not make this look like a move not made.
    atomicJSON(note, { ...journal, committed: true });
    warning = `경고: 파일은 옮겼지만 색인을 고치지 못했습니다(${error.message}). 다음에 위키를 열 때 이어서 고칩니다.`;
  }
  const below = allRows(db, w)
    .map((r) => r.node)
    .filter((id) => id.startsWith(`${from}/`));
  return [
    `옮겼습니다: ${from} → ${to}`,
    refs.length ? `참조를 고친 문서 ${refs.length}: ${refs.map((r) => r.node).join(', ')}` : '참조를 고친 문서가 없습니다.',
    ...(below.length ? [`함께 옮기지 않은 하위 문서 ${below.length}: ${below.join(', ')}`] : []),
    ...(warning ? [warning] : []),
  ].join('\n');
}

const ACTIONS = { read, pack, confirm, move };
// One call of the wiki tool on the wiki open for the conversation. day: today in the project's time zone. What the
// index found on the way and says only once goes after the answer.
export function wikiAction(project, w, { action, node, from, to, ...args }, { day }) {
  if (!Object.hasOwn(ACTIONS, action ?? '')) throw new Error('action은 read/pack/confirm/move입니다.');
  if (action === 'move') args = { from: nodeId(from, 'from'), to: nodeId(to, 'to') };
  else if (action === 'read') args = { node: nodeId(node ?? 'root', 'node') };
  else args = { ...args, node: nodeId(node, 'node') };
  let once = [];
  const after = () => (once.length ? `head-context 위키 점검: ${once.join(' · ')}` : '');
  return withWiki(project, {}, (ctx) => {
    once = syncWiki(ctx, w);
    let answer;
    try {
      answer = ACTIONS[action](ctx, w, args, { day });
    } catch (error) {
      if (once.length) error.message += `\n\n${after()}`;
      throw error;
    }
    return [answer, after()].filter(Boolean).join('\n\n');
  });
}
