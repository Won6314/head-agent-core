import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { locations, validName, noSymlink, readError } from './storage.mjs';
import { locked } from './lock.mjs';
import { parseHistory, branchBlocks, mapSummary } from './history.mjs';
import { branchHeader } from './branch-format.mjs';
import { parseContext } from './context-file.mjs';
import { isMerge, isOpen, ABANDONED } from './lifecycle.mjs';
import { renderMap, shortIds, matchShort, branchIndexLines, clock } from './map-view.mjs';
import { outcomeOf } from './trail.mjs';
import { sqlite } from './platform.mjs';

// node:sqlite is loaded on first use (platform.mjs): an older Node gets the reason, not a crash at import.
const database = (file) => new (sqlite().DatabaseSync)(file, { timeout: 5000 });
const VERSION = 7; // Separate cache: older conversations retain their own indexes.
const NODE_FIELDS = 'id,kind,session,stem,stamp,file,hash,seq,branch,record,status,conversation';
const JOIN_NODE_FIELDS = NODE_FIELDS.split(',')
  .map((field) => 'n.' + field)
  .join(',');
export const stemId = (session, stem) => `stem:${encodeURIComponent(session)}/${encodeURIComponent(stem)}`;
export const checkpointId = (session, stem, time, occurrence = 1) =>
  `${encodeURIComponent(session)}/${encodeURIComponent(stem)}@${time}${occurrence > 1 ? '#' + occurrence : ''}`;
// The session a checkpoint ID belongs to.
export const idSession = (id) => decodeURIComponent(id.slice(0, id.indexOf('/')));
// The words of a find query: split on spaces, compared without case.
export const queryWords = (query) =>
  String(query || '')
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
// A map's characters at most. Claude Code moves a tool result over 25,000 tokens or 50,000
// characters into a file (code.claude.com/docs/en/mcp, "MCP output limits and warnings");
// a 42,327-character map passed and 53,714 did not (2026-12 read calls).
export const MAP_CHARS = 30000;
const MAP_REDRAWS = 5;
// The order of a conversation's records, whatever session and branch they are on.
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const timeOf = (row) => Date.parse(row.stamp) || 0;
const convOrder = (a, b) =>
  timeOf(a) - timeOf(b) || cmp(a.session, b.session) || cmp(a.stem, b.stem) || a.seq - b.seq || cmp(a.id, b.id);
// The conversation and branch views (read conversation, read branch): at most MAP_CHARS characters
// (JS length), each line at most VIEW_LINE (the moves VIEW_MOVES) and a summary in it at most
// VIEW_SUMMARY.
const VIEW_LINE = 300;
const VIEW_SUMMARY = 120;
const VIEW_MOVES = 440;
const VIEW_BRANCHES = 30;
const count = (n) => n.toLocaleString('en-US');
const CUT = `글자 한도 ${count(MAP_CHARS)}자에서 잘랐습니다`;
const WHOLE = 'limit=0으로 전체 조회';
// One line of at most n characters, never ending in half a surrogate pair.
const clip = (text, n) => {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > n ? flat.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' : flat;
};
// Names in a row, the ones past n characters only counted.
const names = (list, n = 120) => {
  const shown = [];
  let size = 0;
  for (const name of list) {
    const short = clip(name, 60);
    if (shown.length && size + short.length + 2 > n) break;
    shown.push(short);
    size += short.length + 2;
  }
  return shown.join(', ') + (shown.length < list.length ? ` 외 ${count(list.length - shown.length)}개` : '');
};
// How a record line names each conversation: its app and the first eight characters of its ID, one
// more at a time while another conversation of the project is that or begins with it, so that
// read conversation opens the very one it names.
const SHORT_TALK = 8;
export function shortConversations(allKeys) {
  // In sorted order the keys that begin with a text follow it in a row: the neighbors tell.
  const keys = [...new Set(allKeys)].sort();
  return new Map(
    keys.map((key, i) => {
      const near = [keys[i - 1], keys[i + 1]].filter((k) => k !== undefined);
      let length = key.indexOf(':') + 1 + SHORT_TALK;
      while (
        length < key.length &&
        (near.some((k) => k.startsWith(key.slice(0, length))) || /[\uD800-\uDBFF]/.test(key[length - 1]))
      )
        length++;
      return [key, key.slice(0, length)];
    }),
  );
}
const stemName = (stem) => (stem === 'main' ? '메인' : stem);
const checkLimit = (limit) => {
  if (!Number.isInteger(limit) || limit < 0) throw new Error('limit는 0 이상의 정수입니다.');
};
// Head lines and sections as one text of at most MAP_CHARS. A section is {lines, limit (0: all),
// title(shown), rest(omitted, why)}: what the limit or the characters leave out is counted on its
// last line, so shown + omitted is always all of it. The sections share the room there is; what a
// short one does not need goes to the others.
function sections(head, list) {
  const top = head.map((l) => clip(l, l.startsWith('이동: ') ? VIEW_MOVES : VIEW_LINE));
  const draw = ({ lines, title, rest }, n, why) =>
    ['', title(n), ...lines.slice(0, n), ...(n < lines.length ? [rest(lines.length - n, why)] : [])].join('\n');
  const parts = list.map((s) => {
    const n = s.limit ? Math.min(s.limit, s.lines.length) : s.lines.length;
    return { s, n, text: draw(s, n, WHOLE) };
  });
  let room = MAP_CHARS - top.join('\n').length,
    left = parts.length;
  for (const part of [...parts].sort((a, b) => a.text.length - b.text.length)) {
    const share = Math.floor(room / left--) - 1; // and the line break before it
    if (part.text.length > share) {
      let low = 0,
        high = part.n - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (draw(part.s, middle, CUT).length <= share) low = middle;
        else high = middle - 1;
      }
      part.text = draw(part.s, low, CUT);
    }
    room -= part.text.length + 1;
  }
  return [...top, ...parts.map((p) => p.text)].join('\n');
}
const graphOnly = (line) => /^[|/\\ +-]*$/.test(line);
const decoded = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
// The work branches declared in one history.md, read again only when its time or size changed.
let lastDeclared = { key: '', names: new Set() };
function declaredIn(file) {
  const { mtimeMs, size } = fs.statSync(file),
    key = `${file}\0${mtimeMs}\0${size}`;
  if (lastDeclared.key !== key)
    lastDeclared = { key, names: new Set(branchBlocks(fs.readFileSync(file, 'utf8')).map((b) => b.name)) };
  return lastDeclared.names;
}
// Where the record of a work branch that had its own file (work/<name>/history.md) is now: the
// session's history.md, when that file declares the branch. A name never declared is no file.
function movedBranch(file) {
  const work = path.dirname(path.dirname(file)),
    dir = path.dirname(work);
  if (path.basename(file) !== 'history.md' || path.basename(work) !== 'work') return null;
  const history = path.join(dir, 'history.md');
  try {
    if (!fs.statSync(path.join(dir, 'context.md')).isFile() || !fs.statSync(history).isFile()) return null;
    return declaredIn(history).has(path.basename(path.dirname(file))) ? history : null;
  } catch {
    return null; // no such session folder
  }
}
// One path as written in a record or a file, to an existing file: a link target or a
// backtick path, without its title, anchor or trailing punctuation; URLs are not files;
// `~/` is the home folder; a relative path is tried against each folder in turn.
export function resolveRef(value, dirs) {
  value = value
    .replace(/^<|>$/g, '')
    .replace(/\s+["'].*$/, '')
    .split('#')[0]
    .replace(/[,;。]+$/, '');
  if (!value || /^[a-z]+:\/\//i.test(value)) return null;
  try {
    value = decodeURIComponent(value);
  } catch {
    /* not %-encoded: the link as written */
  }
  if (value.startsWith('~/')) value = path.join(os.homedir(), value.slice(2));
  for (const dir of dirs) {
    try {
      const file = path.resolve(dir, value);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      /* not there: the next folder */
    }
  }
  for (const dir of dirs) {
    const moved = movedBranch(path.resolve(dir, value));
    if (moved) return moved;
  }
  return null;
}
const linked = (body) => [
  ...[...body.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]),
  ...[...body.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]),
];
// What a record points at (the points edges): links and backtick paths only, resolved
// against the session folder. A file name merely mentioned in the text is not a pointer.
// The folders they are tried against are given by points().
// inside: a folder tried last, only for what lies in it — a path that climbs out (`../…`) is not.
const CLIMBS = /^<?(?:\.\/)*\.\.\//;
function references(body, dirs, inside = null) {
  return [
    ...new Set(
      linked(body)
        .map((value) => resolveRef(value, inside && !CLIMBS.test(value) ? [...dirs, inside] : dirs))
        .filter(Boolean),
    ),
  ];
}
// What a file points at, for read files: only links and backtick paths, resolved
// against the file's own folder and then its session folder. Over 1MB or not text: none.
export const LINK_BYTES = 1024 * 1024;
function fileReferences(file, text, sessionDir) {
  const dirs = [path.dirname(file), ...(sessionDir ? [sessionDir] : [])];
  return [
    ...new Set(
      linked(text)
        .map((value) => resolveRef(value, dirs))
        .filter((f) => f && f !== file),
    ),
  ];
}
function schema(db) {
  db.exec(
    'DROP TABLE IF EXISTS edges; DROP TABLE IF EXISTS nodes; DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS links; DROP TABLE IF EXISTS linkfiles;',
  );
  db.exec(`CREATE TABLE files(path TEXT PRIMARY KEY,mtime REAL NOT NULL,size INTEGER NOT NULL);
    CREATE TABLE nodes(id TEXT PRIMARY KEY,kind TEXT NOT NULL,session TEXT NOT NULL,stem TEXT NOT NULL,stamp TEXT NOT NULL,file TEXT NOT NULL,body TEXT NOT NULL,hash TEXT NOT NULL,seq INTEGER NOT NULL,branch TEXT NOT NULL DEFAULT '',record TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT '',conversation TEXT NOT NULL DEFAULT '');
    CREATE INDEX nodes_stem ON nodes(session,stem,kind,seq);
    CREATE INDEX nodes_branch ON nodes(session,kind,branch);
    CREATE INDEX nodes_conversation ON nodes(conversation,kind,stamp);
    CREATE TABLE edges(src TEXT NOT NULL,dst TEXT NOT NULL,kind TEXT NOT NULL,PRIMARY KEY(src,dst,kind));
    CREATE INDEX edges_destination ON edges(dst,kind);
    CREATE INDEX edges_kind ON edges(kind,src);
    CREATE TABLE linkfiles(path TEXT PRIMARY KEY,mtime REAL NOT NULL,size INTEGER NOT NULL);
    CREATE TABLE links(src TEXT NOT NULL,dst TEXT NOT NULL,PRIMARY KEY(src,dst)); PRAGMA user_version=${VERSION};`);
}
export function withGraph(project, fn, changedFiles = []) {
  const { root, topics, timezone } = locations(project);
  fs.mkdirSync(root, { recursive: true });
  const file = noSymlink(path.join(root, 'index-v7.sqlite'));
  const forced = new Set([...changedFiles].map((f) => noSymlink(f)));
  // Gate schema rebuild and corrupted-file replacement as well as normal operations.
  // History locks are never held by a graph read; writers release them before indexing.
  return locked(file, () => {
    let db;
    try {
      db = database(file);
      db.exec('PRAGMA busy_timeout=5000;');
      db.prepare('PRAGMA user_version').get();
    } catch (e) {
      try {
        db?.close();
      } catch {
        /* already failing: the open error decides */
      }
      if (!/not a database|malformed/i.test(e.message)) throw e;
      fs.unlinkSync(file);
      db = database(file);
    }
    try {
      const shape = {
        files: 'path,mtime,size',
        nodes: 'id,kind,session,stem,stamp,file,body,hash,seq,branch,record,status,conversation',
        edges: 'src,dst,kind',
        linkfiles: 'path,mtime,size',
        links: 'src,dst',
      };
      if (
        db.prepare('PRAGMA user_version').get().user_version !== VERSION ||
        Object.entries(shape).some(
          ([table, columns]) =>
            db
              .prepare(`PRAGMA table_info(${table})`)
              .all()
              .map((c) => c.name)
              .join(',') !== columns,
        )
      ) {
        db.close();
        fs.unlinkSync(file);
        db = database(file);
        db.exec('BEGIN IMMEDIATE');
        schema(db);
        db.exec('COMMIT');
      }
      db.exec('BEGIN IMMEDIATE');
      const g = new Graph(db, topics, timezone, root);
      g.sync(forced);
      const result = fn(g);
      db.exec('COMMIT');
      return result;
    } catch (e) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* no transaction left to roll back */
      }
      throw e;
    } finally {
      db.close();
    }
  });
}
// All readers currently use the same mkdir lock and IMMEDIATE transaction as writers.
// Keep the call boundary explicit without introducing WAL or unlocked connections.
export function withGraphRead(project, fn) {
  return withGraph(project, fn);
}
// The same graph in memory, from texts instead of the files on disk
// ([{file, session, stem, kind, dir, text}], the sources sync finds): for checking a conversion.
// Close it with g.db.close().
export function memoryGraph(topics, sources) {
  const g = new Graph(database(':memory:'), topics);
  try {
    schema(g.db);
    g.db.exec('BEGIN');
    const diffs = sources.flatMap(({ text, ...source }) =>
      g.parts(source, text).map(([part, candidates]) => g.applyFileDiff(part, candidates)),
    );
    g.forks(diffs);
    g.merges(diffs);
    g.conversations(diffs);
    g.db.exec('COMMIT');
    return g;
  } catch (e) {
    g.db.close();
    throw e;
  }
}
class Graph {
  // root: the .head folder ('' for a graph in memory).
  constructor(db, topics, timezone, root = '') {
    this.db = db;
    this.topics = topics;
    this.timezone = timezone;
    this.root = root;
    this.errors = [];
    this.reindexed = [];
    this.short = new Map();
    this.stubs = new Map();
  }
  node(row, old = this.db.prepare('SELECT * FROM nodes WHERE id=?').get(row.id)) {
    const next = {
      id: row.id,
      kind: row.kind,
      session: row.session,
      stem: row.stem,
      stamp: row.stamp || '',
      file: row.file,
      body: row.body ?? '',
      hash: row.kind === 'file' ? '' : createHash('sha256').update(row.body).digest('hex'),
      seq: row.seq || 0,
      branch: row.kind === 'checkpoint' ? row.branch || '' : '',
      record: row.kind === 'checkpoint' ? row.record || '' : '',
      status: row.kind === 'checkpoint' ? row.status || '' : '',
      conversation: row.kind === 'checkpoint' ? row.conversation || '' : '',
    };
    if (!old) this.db.prepare('INSERT INTO nodes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(next));
    else if (Object.keys(next).some((key) => key !== 'body' && next[key] !== old[key]))
      this.db
        .prepare(
          'UPDATE nodes SET kind=?,session=?,stem=?,stamp=?,file=?,body=?,hash=?,seq=?,branch=?,record=?,status=?,conversation=? WHERE id=?',
        )
        .run(
          next.kind,
          next.session,
          next.stem,
          next.stamp,
          next.file,
          next.body,
          next.hash,
          next.seq,
          next.branch,
          next.record,
          next.status,
          next.conversation,
          next.id,
        );
    else return null;
    return next;
  }
  edge(src, dst, kind) {
    this.db.prepare('INSERT OR IGNORE INTO edges VALUES(?,?,?)').run(src, dst, kind);
  }
  read(row) {
    if (!row) return null;
    return Object.hasOwn(row, 'body')
      ? row.body
      : this.db.prepare('SELECT body FROM nodes WHERE id=?').get(row.id).body;
  }
  detail(row) {
    const e = parseHistory(this.read(row))[0];
    if (!e) throw new Error(`기록 위치를 읽지 못했습니다: ${row.id}`);
    return { ...e, id: row.id, stem: row.stem, file: row.file };
  }
  header(session, stem) {
    const row = this.db.prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE id=?`).get(stemId(session, stem));
    return row?.kind === 'branch' ? branchHeader(this.read(row)) : null;
  }
  session(name) {
    validName(name);
    const row = this.db
      .prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE id=? AND kind='session'`)
      .get(stemId(name, 'main'));
    if (!row) throw new Error(`세션 '${name}'이 없습니다.`);
    return { name, context: parseContext(this.read(row)).body, file: row.file };
  }
  names() {
    return this.db
      .prepare("SELECT session FROM nodes WHERE kind='session' ORDER BY session")
      .all()
      .map((r) => r.session);
  }
  branches(session) {
    return this.db
      .prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE kind='branch' AND session=? ORDER BY stem`)
      .all(session)
      .map((row) => ({ name: row.stem, file: row.file, ...this.header(session, row.stem) }));
  }
  own(session, stem, candidates) {
    const key = `${session}/${stem}`;
    if (candidates?.has(key)) return candidates.get(key);
    return this.db
      .prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE kind='checkpoint' AND session=? AND stem=? ORDER BY seq`)
      .all(session, stem);
  }
  lineage(session, stem = 'main', seen = new Set(), candidates) {
    if (stem === 'main') return this.own(session, stem, candidates);
    const key = stemId(session, stem);
    if (seen.has(key)) throw new Error('브랜치 갈래에 순환이 있습니다.');
    seen.add(key);
    const parent = this.db
      .prepare(
        `SELECT ${JOIN_NODE_FIELDS} FROM edges e JOIN nodes n ON n.id=e.src WHERE e.dst=? AND e.kind='fork' AND n.kind IN ('branch','session')`,
      )
      .get(key);
    if (!parent) throw new Error(`브랜치 부모를 찾지 못했습니다: ${stem}`);
    const prior = this.lineage(session, parent.stem, seen, candidates);
    const anchor = this.db
      .prepare(
        `SELECT ${JOIN_NODE_FIELDS} FROM edges e JOIN nodes n ON n.id=e.src WHERE e.dst=? AND e.kind='fork' AND n.kind='checkpoint'`,
      )
      .get(key);
    const inherited = anchor ? prior.slice(0, prior.findIndex((r) => r.id === anchor.id) + 1) : [];
    return [...inherited, ...this.own(session, stem, candidates)];
  }
  recent(session, stem = 'main', count = 5) {
    if (!Number.isInteger(count) || count < 0) throw new Error('count는 0 이상의 정수입니다.');
    const rows = this.lineage(session, stem);
    return (count === 0 ? rows : rows.slice(-count)).map((row) => this.detail(row));
  }
  item(id) {
    const row = this.db.prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE id=? AND kind='checkpoint'`).get(id);
    if (!row) throw new Error('체크포인트 식별자가 없습니다.');
    return this.detail(row);
  }
  // Every checkpoint of a session in time order, whichever line it is on.
  checkpoints(session) {
    return this.db
      .prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE kind='checkpoint' AND session=?`)
      .all(session)
      .sort(
        (a, b) =>
          (Date.parse(a.stamp) || 0) - (Date.parse(b.stamp) || 0) || a.stem.localeCompare(b.stem) || a.seq - b.seq,
      );
  }
  shortIds(session) {
    if (!this.short.has(session)) this.short.set(session, shortIds(this.checkpoints(session).map((r) => r.id)));
    return this.short.get(session);
  }
  // The records one conversation left, over every session and branch (or one session), in the
  // order the conv_next edges follow. An index line on main that a branch's own file stands for is
  // not one of them; one whose branch has no file is the only record left, and stays.
  byConversation(key, { session } = {}) {
    const rows = this.db
      .prepare(
        `SELECT ${NODE_FIELDS} FROM nodes WHERE kind='checkpoint' AND conversation=?${session ? ' AND session=?' : ''}`,
      )
      .all(...(session ? [key, session] : [key]));
    return rows.filter((r) => r.stem !== 'main' || !this.indexLines(r.session).has(r.id)).sort(convOrder);
  }
  // branchIndexLines over all of a session's main, kept until a file changes the index.
  indexLines(session) {
    if (!this.stubs.has(session))
      this.stubs.set(session, branchIndexLines(this, session, this.own(session, 'main')));
    return this.stubs.get(session);
  }
  conversationKeys() {
    return this.db
      .prepare(
        "SELECT DISTINCT conversation FROM nodes WHERE kind='checkpoint' AND conversation<>'' ORDER BY conversation",
      )
      .all()
      .map((r) => r.conversation);
  }
  // The key of the conversation an ID given by a reader names: that ID itself, with or without its
  // app, else the one it is the beginning of.
  resolveConversation(id) {
    if (
      id.includes(':') &&
      this.db.prepare("SELECT 1 FROM nodes WHERE kind='checkpoint' AND conversation=? LIMIT 1").get(id)
    )
      return id;
    const keys = this.conversationKeys();
    const part = id.includes(':') ? (key) => key : (key) => key.slice(key.indexOf(':') + 1);
    const exact = keys.filter((key) => part(key) === id),
      found = exact.length ? exact : keys.filter((key) => part(key).startsWith(id));
    if (!found.length) throw new Error(`대화 ID '${id}'의 기록이 없습니다.`);
    if (found.length > 1)
      throw new Error(
        `대화 ID '${id}'가 여러 대화와 겹칩니다(${count(found.length)}개): ${found.slice(0, 10).join(', ')}${found.length > 10 ? ` 외 ${count(found.length - 10)}개` : ''}. 더 길게 주세요.`,
      );
    return found[0];
  }
  // A record as one line of a view reads it: its summary, or what it closed.
  told(row) {
    if (!isMerge(row)) return clip(mapSummary(this.detail(row)).text, VIEW_SUMMARY);
    if (row.status !== ABANDONED) return clip(`Merge branch '${row.branch}'`, VIEW_SUMMARY);
    const { reason } = this.detail(row);
    return clip(`Abandon branch '${row.branch}'${reason ? `: ${reason}` : ''}`, VIEW_SUMMARY);
  }
  // The records of a session (or of one branch of it) that are records: without the index lines
  // earlier versions left on main for a branch save, oldest first.
  visible(session, stem) {
    const rows = stem ? this.own(session, stem) : this.checkpoints(session),
      hidden = branchIndexLines(this, session, rows);
    return rows.filter((r) => !hidden.has(r.id)).sort(convOrder);
  }
  // What one conversation left: where it went, the branches it worked on, its records.
  // exact: `key` is the conversation itself (the one asking), not an ID to look up.
  conversationView(key, { session, limit = 30, exact = false } = {}) {
    checkLimit(limit);
    if (session) this.session(session);
    if (!exact) key = this.resolveConversation(key);
    const rows = this.byConversation(key, { session });
    if (!rows.length) return `# 대화: ${key}\n(저장한 기록 없음)`;
    const places = new Map(),
      steps = [];
    for (const row of rows) {
      const place = `${row.session}\0${row.stem}`,
        last = steps.at(-1);
      if (last?.place === place) last.n++;
      else steps.push({ place, session: row.session, stem: row.stem, n: 1 });
      places.delete(place); // the place it was at last goes last
      places.set(place, row);
    }
    const within = [...new Set(rows.map((r) => r.session))];
    const at = (p) => `${within.length > 1 ? `${p.session}/` : ''}${stemName(p.stem)}`;
    // The moves, the oldest left out when the line would be too long: gathered from the last one
    // back, so only those that fit are read.
    const lead = (from) => `이동: ${from ? `(앞 ${from}번) … → ` : ''}`,
      moves = [];
    let from = steps.length - 1;
    for (let i = steps.length - 1, size = 0; i >= 0; i--) {
      const move = `${clip(at(steps[i]), 120)}(${steps[i].n})`;
      size += move.length + (moves.length ? ' → '.length : 0);
      if (moves.length && lead(0).length + size > VIEW_MOVES) break;
      moves.push(move);
      // The first moves can fit where the count of those left out does not.
      if (lead(i).length + size <= VIEW_MOVES) from = i;
    }
    const line = lead(from) + moves.slice(0, steps.length - from).reverse().join(' → ');
    const branches = [...places.values()]
      .reverse()
      .filter((p) => p.stem !== 'main')
      .map((p) => ({ ...p, header: this.header(p.session, p.stem) }))
      .filter((p) => p.header);
    const time = clock(this.timezone);
    return sections(
      [
        `# 대화: ${key}`,
        `기록 ${rows.length}건 · 거친 자리 ${places.size}곳 · 작업 세션: ${names(within)}`,
        line,
      ],
      [
        ...(branches.length
          ? [
              {
                lines: branches.map((p, i) => {
                  if (i >= VIEW_BRANCHES) return '';
                  const [kind, text] = outcomeOf(this, p.session, p.stem, p.header);
                  return clip(
                    `- ${clip(at(p), 80)} (${p.header.status}) · 목표: ${clip(p.header.label, 60)}${text ? ` · ${kind}: ${clip(text, VIEW_SUMMARY)}` : ''}`,
                    VIEW_LINE,
                  );
                }),
                limit: VIEW_BRANCHES,
                title: () => `## 거친 작업 브랜치 (${branches.length}개)`,
                rest: (n) => `(외 ${n}개)`,
              },
            ]
          : []),
        this.recordSection(
          rows,
          limit,
          (r) => `${r.session}/${this.shortIds(r.session).get(r.id)} ${time(r.stamp)} ${clip(r.stem, 80)} · `,
        ),
      ],
    );
  }
  // The records of a view, newest on top; lead(row): what stands before the summary.
  recordSection(rows, limit, lead) {
    const shown = limit || rows.length;
    return {
      // Only those the limit lets through are read.
      lines: rows.toReversed().map((r, i) => (i < shown ? clip(`- ${lead(r)}${this.told(r)}`, VIEW_LINE) : '')),
      limit,
      title: (n) => `## 기록 (최신이 위, 전체 ${rows.length}건 중 ${n}건)`,
      rest: (n, why) => `(그 앞 ${n}건 — ${why})`,
    };
  }
  // One work branch, or main: the conversations that left a record on it and its own records.
  branchView(session, stem, { limit = 30 } = {}) {
    checkLimit(limit);
    this.session(session);
    const header = stem === 'main' ? null : this.header(session, stem);
    if (stem !== 'main' && !header) throw new Error(`작업 브랜치가 없습니다: ${stem}`);
    const rows = this.visible(session, stem),
      time = clock(this.timezone),
      talks = new Map();
    for (const r of rows)
      if (r.conversation) {
        const talk = talks.get(r.conversation) || { first: r, n: 0 };
        talks.set(r.conversation, { ...talk, last: r, n: talk.n + 1 });
      }
    const unknown = rows.filter((r) => !r.conversation).length,
      recap = header?.recap.split('\n').find((l) => l.trim());
    const short = shortConversations(this.conversationKeys());
    return sections(
      [
        `# 작업 브랜치: ${session} / ${stemName(stem)}`,
        header
          ? `상태: ${header.status} · 상위: ${stemName(header.parent)} · 목표: ${clip(header.label, VIEW_SUMMARY)}`
          : '상태: 메인',
        ...(recap ? [`정리: ${clip(recap, VIEW_SUMMARY)}`] : []),
        `기록 ${rows.length}건 · 참여 대화 ${talks.size}개${unknown ? ` · 대화 미기록 ${unknown}건` : ''}`,
      ],
      [
        {
          lines: [...talks].map(([key, { first, last, n }]) => {
            const away = new Set(this.byConversation(key).map((r) => `${r.session}\0${r.stem}`)).size - 1;
            return clip(
              `- ${clip(key, 160)} · ${n}건 (${time(first.stamp)} ~ ${time(last.stamp)})${away ? ` · 다른 자리 ${away}곳` : ''}`,
              VIEW_LINE,
            );
          }),
          limit,
          title: () => `## 참여 대화 (최초 참여 순, ${talks.size}개)`,
          rest: (n, why) => `(외 ${n}개 — ${why})`,
        },
        this.recordSection(
          rows,
          limit,
          (r) =>
            `${this.shortIds(session).get(r.id)} ${time(r.stamp)} [${r.conversation ? short.get(r.conversation) : '미기록'}] · `,
        ),
      ],
    );
  }
  // Who worked where: the branches and conversations of one session, or (all) every session of the
  // project and its conversations, the last active first.
  activityOverview({ session, all = false, limit = 30 } = {}) {
    checkLimit(limit);
    if (!all) this.session(session);
    const time = clock(this.timezone),
      talks = new Map(),
      group = () => ({ n: 0, last: null, talks: new Set() });
    const put = (g, row) => {
      g.n++;
      if (!g.last || convOrder(g.last, row) < 0) g.last = row;
      if (row.conversation) g.talks.add(row.conversation);
    };
    const listed = (all ? this.names() : [session]).map((name) => {
      const branches = this.branches(name),
        whole = { ...group(), name, branches: branches.length, open: branches.filter((b) => isOpen(b.status)).length },
        stems = new Map([['main', { ...group(), name: 'main', status: '메인' }]]);
      for (const b of branches) stems.set(b.name, { ...group(), name: b.name, status: b.status });
      for (const row of this.visible(name)) {
        put(whole, row);
        if (stems.has(row.stem)) put(stems.get(row.stem), row);
        if (!row.conversation) continue;
        if (!talks.has(row.conversation))
          talks.set(row.conversation, { ...group(), name: row.conversation, places: new Map() });
        const talk = talks.get(row.conversation);
        put(talk, row);
        talk.places.set(`${name}\0${row.stem}`, all ? name : stemName(row.stem));
      }
      return { ...whole, stems: [...stems.values()] };
    });
    const recent = (list) =>
      list.sort((a, b) => (b.last ? timeOf(b.last) : -1) - (a.last ? timeOf(a.last) : -1) || cmp(a.name, b.name));
    const sum = (of) => listed.reduce((n, s) => n + of(s), 0),
      last = (g) => `마지막 ${g.last ? time(g.last.stamp) : '없음'}`,
      totals = `작업 브랜치 ${sum((s) => s.branches)}개(열림 ${sum((s) => s.open)}) · 기록 ${sum((s) => s.n)}건`;
    const section = (title, list, line) => ({
      lines: recent(list).map((x) => clip(line(x), VIEW_LINE)),
      limit,
      title: (n) => `## ${title.replace('#', n)}`,
      rest: (n, why) => `(외 ${n}개 — ${why})`,
    });
    const talkLine = (t) =>
      `- ${clip(t.name, 100)} · 기록 ${t.n}건 · 자리 ${t.places.size}곳 (${names([...new Set(t.places.values())])}) · ${last(t)}`;
    if (all)
      return sections(
        ['# 전체 세션 브랜치·대화 현황', `작업 세션 ${listed.length}개 · ${totals} · 고유 대화 ${talks.size}개`],
        [
          section(
            `작업 세션 (최근 활동 순, ${listed.length}개 중 #개)`,
            listed,
            (s) =>
              `- ${clip(s.name, 160)} · 브랜치 ${s.branches}(열림 ${s.open}) · 기록 ${s.n}건 · 대화 ${s.talks.size}개 · ${last(s)}`,
          ),
          section(`최근 활동 대화 (${talks.size}개 중 #개)`, [...talks.values()], talkLine),
        ],
      );
    const [{ stems }] = listed;
    return sections(
      [`# 브랜치·대화 현황: ${session}`, `${totals} · 참여 대화 ${talks.size}개`],
      [
        section(
          `작업 브랜치 (최근 활동 순, ${stems.length}개 중 #개)`,
          stems,
          (b) => `- ${clip(b.name, 160)} (${b.status}) · 기록 ${b.n}건 · 대화 ${b.talks.size}개 · ${last(b)}`,
        ),
        section(`참여 대화 (최근 활동 순, ${talks.size}개 중 #개)`, [...talks.values()], talkLine),
      ],
    );
  }
  stampedBetween(fromMs, toMs) {
    return this.db
      .prepare(
        `SELECT ${NODE_FIELDS} FROM nodes WHERE kind='checkpoint' AND substr(stamp,1,10)>=? AND substr(stamp,1,10)<=?`,
      )
      .all(new Date(fromMs - 86400000).toISOString().slice(0, 10), new Date(toMs + 86400000).toISOString().slice(0, 10))
      .filter((row) => fromMs <= Date.parse(row.stamp) && Date.parse(row.stamp) <= toMs);
  }
  // A record ID as find and the map show it: `[session/]shortID`, or `[session/][branch@]time[#n]`
  // (the full checkpoint ID is the last with both parts). Without a session part the record
  // is read inside `session`. A time alone is matched among the session's records apart
  // from the index lines branch saves leave on main, narrowed to `branch` when given.
  entry(id, session, branch) {
    const slash = id.indexOf('/');
    if (slash >= 0) session = decoded(id.slice(0, slash));
    const rest = slash >= 0 ? id.slice(slash + 1) : id,
      at = rest.indexOf('@'),
      short = /^[0-9a-f]{4,40}$/i.test(rest);
    if (at < 0 && !short && !/^\d{4}-\d{2}-\d{2}\S*$/.test(rest))
      throw new Error('지도 ID는 짧은 ID(16진수 4자 이상), 작업세션/짧은ID, 시각, 브랜치@시각 또는 전체 ID입니다.');
    if (!session) throw new Error('작업 세션 이름이 없는 ID는 작업 세션 안에서 읽습니다. name으로 작업 세션을 주세요.');
    if (at >= 0) return this.item(checkpointId(session, decoded(rest.slice(0, at)), rest.slice(at + 1)));
    this.session(session);
    const rows = this.checkpoints(session);
    if (short) {
      const found = matchShort(
        rows.map((r) => r.id),
        rest,
      );
      if (!found.length) throw new Error(`세션 '${session}'에 짧은 ID ${rest}가 없습니다.`);
      if (found.length > 1)
        throw new Error(
          `짧은 ID ${rest}가 여러 기록과 겹칩니다: ${found.map((f) => this.shortIds(session).get(f)).join(', ')}`,
        );
      return this.item(found[0]);
    }
    const timed = rows.filter((r) => r.id.slice(r.id.indexOf('@') + 1) === rest && (!branch || r.stem === branch)),
      index = branchIndexLines(this, session, timed),
      own = timed.filter((r) => !index.has(r.id)),
      found = own.length ? own : timed;
    if (!found.length)
      throw new Error(`세션 '${session}'에 시각 ${rest}의 기록이 없습니다${branch ? `(작업 브랜치 ${branch})` : ''}.`);
    if (found.length > 1)
      throw new Error(
        `시각 ${rest}의 기록이 여럿입니다: ${found.map((r) => `${this.shortIds(session).get(r.id)}(${r.stem})`).join(', ')}. 짧은 ID로 주거나 branch로 좁히세요.`,
      );
    return this.item(found[0].id);
  }
  // The read map, at most MAP_CHARS characters whatever the limit: a longer map is drawn again
  // with fewer saves, and its last line says where it was cut and how to read older records.
  // also: work branches kept beside the lineage of `stem` (those a conversation went through).
  map(session, stem, limit = 30, also = []) {
    this.session(session);
    const draw = (count) => {
      const view = renderMap(this, session, { stem, limit: count, also });
      view.title = `# 지도: ${session}${stem && stem !== 'main' ? ' / ' + view.name(stem) : ''}`;
      return view;
    };
    let view = draw(limit);
    const whole = [view.title, ...view.lines, ...(view.omitted ? [`그 앞 ${view.omitted}개`] : [])].join('\n');
    if (whole.length <= MAP_CHARS) return whole;
    const tail = (omitted) =>
      `그 앞 ${omitted.toLocaleString('en-US')}개 — 글자 한도 ${MAP_CHARS.toLocaleString('en-US')}자에서 잘랐습니다. 더 오래된 기록은 read find(query, branch: ${stem && stem !== 'main' ? stem : 'null'})로 찾아 entry로 읽으세요.`;
    const text = (v) => [v.title, ...v.lines, tail(v.omitted)].join('\n');
    for (let n = 0; n < MAP_REDRAWS && text(view).length > MAP_CHARS && view.shown > 1; n++)
      view = draw(
        Math.max(1, Math.min(view.shown - 1, Math.floor((view.shown * MAP_CHARS * 0.95) / text(view).length))),
      );
    if (text(view).length <= MAP_CHARS) return text(view);
    // Still too long after the redraws: keep the newest lines that fit.
    const kept = [];
    let size = view.title.length + tail(view.omitted + view.shown).length + 1;
    for (const line of view.lines) {
      if (size + line.length + 1 > MAP_CHARS) break;
      kept.push(line);
      size += line.length + 1;
    }
    const dropped = view.lines.slice(kept.length).filter((l) => !graphOnly(l)).length;
    return text({ ...view, lines: kept, omitted: view.omitted + dropped });
  }
  // The files one file points at, read again only when its time or size changed.
  fileLinks(file) {
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      return [];
    }
    if (!stat.isFile()) return [];
    const cached = this.db.prepare('SELECT * FROM linkfiles WHERE path=?').get(file);
    if (cached && cached.mtime === stat.mtimeMs && cached.size === stat.size)
      return this.db
        .prepare('SELECT dst FROM links WHERE src=? ORDER BY rowid')
        .all(file)
        .map((r) => r.dst);
    let found = [];
    if (stat.size <= LINK_BYTES) {
      const data = fs.readFileSync(file);
      if (!data.subarray(0, 8192).includes(0)) {
        const rel = path.relative(this.topics, file),
          top = rel.split(path.sep)[0];
        const sessionDir =
          rel && !rel.startsWith('..') && !path.isAbsolute(rel) && top ? path.join(this.topics, top) : null;
        found = fileReferences(file, data.toString('utf8'), sessionDir);
      }
    }
    this.db.prepare('DELETE FROM links WHERE src=?').run(file);
    for (const dst of found) this.db.prepare('INSERT OR IGNORE INTO links VALUES(?,?)').run(file, dst);
    this.db.prepare('INSERT OR REPLACE INTO linkfiles VALUES(?,?,?)').run(file, stat.mtimeMs, stat.size);
    this.linkReads = (this.linkReads || 0) + 1;
    return found;
  }
  // The files a record (or every record of a work branch) points at, followed file to
  // file as a tree: each file once, `depth` levels (1–3), at most `max` files.
  files(session, { id, branch, depth = 2, max = 50 } = {}) {
    if (!Number.isInteger(depth) || depth < 1 || depth > 3) throw new Error('depth는 1~3입니다.');
    const s = this.session(session),
      base = path.dirname(s.file);
    let rows, title;
    if (id) {
      const e = this.entry(id, session);
      rows = [{ id: e.id }];
      title = `기록 ${this.shortIds(session).get(e.id) || e.id} · ${e.summary}`;
    } else if (branch) {
      if (!this.header(session, branch)) throw new Error(`작업 브랜치가 없습니다: ${branch}`);
      rows = this.own(session, branch);
      title = `작업 브랜치 ${branch} (기록 ${rows.length}개)`;
    } else throw new Error('files에는 id(기록 지도 ID) 또는 branch가 필요합니다.');
    const roots = [];
    for (const r of rows)
      for (const e of this.db.prepare("SELECT dst FROM edges WHERE src=? AND kind='points' ORDER BY rowid").all(r.id)) {
        const f = e.dst.slice(5);
        if (!roots.includes(f)) roots.push(f);
      }
    const seen = new Set(),
      children = new Map(),
      later = new Set(),
      queue = [];
    for (const f of roots) {
      if (seen.size >= max) {
        later.add(f);
        continue;
      }
      seen.add(f);
      queue.push({ file: f, level: 1 });
    }
    while (queue.length) {
      const { file, level } = queue.shift();
      if (level >= depth) continue;
      const kids = [];
      for (const f of this.fileLinks(file)) {
        if (seen.has(f)) {
          kids.push({ file: f, again: true });
          continue;
        }
        if (seen.size >= max) {
          later.add(f);
          continue;
        }
        seen.add(f);
        kids.push({ file: f });
        queue.push({ file: f, level: level + 1 });
      }
      children.set(file, kids);
    }
    const home = os.homedir(),
      show = (f) => {
        const rel = path.relative(base, f);
        return !rel.startsWith('..') && !path.isAbsolute(rel)
          ? rel
          : f.startsWith(home + path.sep)
            ? '~' + f.slice(home.length)
            : f;
      };
    const lines = [`# 파일: ${title}`],
      drawn = new Set();
    const draw = (file, indent, again) => {
      if (again || drawn.has(file)) {
        lines.push(`${indent}- ${show(file)} (앞에 나옴)`);
        return;
      }
      drawn.add(file);
      lines.push(`${indent}- ${show(file)}`);
      for (const k of children.get(file) || []) draw(k.file, indent + '  ', k.again);
    };
    for (const f of roots) if (seen.has(f)) draw(f, '');
    if (!roots.length) lines.push('(가리킨 파일 없음)');
    if (later.size) lines.push(`(파일 ${max}개에서 잘랐습니다. 더 있음: ${later.size}개 이상)`);
    return lines.join('\n');
  }
  find({ file, query, session, limit = 30 }) {
    if (!Number.isInteger(limit) || limit < 0) throw new Error('limit는 0 이상의 정수입니다.');
    let rows;
    if (file) {
      // `~/` is the home folder here too: records write their files that way.
      if (file.startsWith('~/')) file = path.join(os.homedir(), file.slice(2));
      const target = path.resolve(session ? path.join(this.topics, session) : this.topics, file);
      if (!fs.existsSync(target)) return [];
      rows = this.db
        .prepare(
          `SELECT ${JOIN_NODE_FIELDS} FROM edges e JOIN nodes n ON n.id=e.src WHERE e.dst=? AND e.kind='points' ORDER BY n.stamp DESC,n.session,n.stem,n.seq DESC`,
        )
        .all('file:' + target);
    } else
      rows = this.db
        .prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE kind='checkpoint' ORDER BY stamp DESC,session,stem,seq DESC`)
        .all();
    if (session) rows = rows.filter((r) => r.session === session);
    const words = queryWords(query);
    const results = rows
      .map((r) => this.detail(r))
      .filter((e) => {
        if (!query) return true;
        const body = e.body.toLocaleLowerCase();
        return words.every((w) => body.includes(w));
      });
    return limit === 0 ? results : results.slice(0, limit);
  }
  // find in one session, told apart by a branch's line (lineageOf): {inside: at most limit of those on it, outside: how
  // many are off it}.
  findWithin(line, { limit = 30, ...what }) {
    checkLimit(limit);
    const all = this.find({ ...what, limit: 0 }),
      inside = all.filter((e) => line.has(e.stem));
    return { inside: limit === 0 ? inside : inside.slice(0, limit), outside: all.length - inside.length };
  }
  sync(forced = new Set()) {
    const sources = [];
    if (fs.existsSync(this.topics))
      for (const e of fs.readdirSync(this.topics, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith('_')) continue;
        try {
          validName(e.name);
          const dir = noSymlink(path.join(this.topics, e.name)),
            context = noSymlink(path.join(dir, 'context.md'));
          if (!fs.existsSync(context)) continue;
          sources.push({ file: context, session: e.name, stem: 'main', kind: 'session', dir });
          const main = noSymlink(path.join(dir, 'history.md'));
          if (fs.existsSync(main)) sources.push({ file: main, session: e.name, stem: 'main', kind: 'history', dir });
          const work = noSymlink(path.join(dir, 'work'));
          if (fs.existsSync(work))
            for (const b of fs.readdirSync(work, { withFileTypes: true }).filter((b) => b.isDirectory())) {
              validName(b.name);
              const file = noSymlink(path.join(work, b.name, 'history.md'));
              if (fs.existsSync(file)) sources.push({ file, session: e.name, stem: b.name, kind: 'branch', dir });
            }
        } catch (error) {
          const dir = path.join(this.topics, e.name);
          if (
            [...forced].some((file) => {
              const relative = path.relative(dir, file);
              return (
                relative && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)
              );
            })
          )
            throw error;
          this.errors.push({ name: e.name, error: readError(error) });
        }
      }
    const paths = new Set(sources.map((s) => s.file));
    const diffs = [];
    for (const old of this.db.prepare('SELECT path FROM files').all())
      if (!paths.has(old.path)) {
        this.db.exec('SAVEPOINT file_sync');
        try {
          const gone = this.db
            .prepare(
              "SELECT DISTINCT session,stem,CASE kind WHEN 'session' THEN 'session' ELSE 'history' END AS kind FROM nodes WHERE file=? AND kind<>'file'",
            )
            .all(old.path)
            .map((row) => this.applyFileDiff({ ...row, file: old.path }, []));
          this.db.prepare('DELETE FROM files WHERE path=?').run(old.path);
          // A branch file taken into its session's history.md: that file is read again, since
          // both held the same records and only the ones of the file now gone were indexed.
          if (path.basename(path.dirname(path.dirname(old.path))) === 'work')
            this.db
              .prepare('DELETE FROM files WHERE path=?')
              .run(path.join(path.dirname(path.dirname(path.dirname(old.path))), 'history.md'));
          this.db.exec('RELEASE file_sync');
          diffs.push(...gone);
        } catch (error) {
          this.db.exec('ROLLBACK TO file_sync; RELEASE file_sync');
          if (forced.has(old.path)) throw error;
          this.errors.push({ file: old.path, error: readError(error) });
        }
      }
    for (const source of sources) {
      this.db.exec('SAVEPOINT file_sync');
      try {
        const stat = fs.statSync(source.file),
          old = this.db.prepare('SELECT * FROM files WHERE path=?').get(source.file);
        if (!forced.has(source.file) && old && old.mtime === stat.mtimeMs && old.size === stat.size) {
          this.db.exec('RELEASE file_sync');
          continue;
        }
        let text, stable;
        for (let i = 0; i < 4; i++) {
          const before = fs.statSync(source.file);
          text = fs.readFileSync(source.file, 'utf8');
          const after = fs.statSync(source.file);
          if (before.mtimeMs === after.mtimeMs && before.size === after.size) {
            stable = after;
            break;
          }
        }
        if (!stable) throw new Error('기록이 계속 바뀌어 안정된 색인 위치를 얻지 못했습니다.');
        const changed = this.parts(source, text).map(([part, candidates]) => this.applyFileDiff(part, candidates));
        this.db.prepare('INSERT OR REPLACE INTO files VALUES(?,?,?)').run(source.file, stable.mtimeMs, stable.size);
        this.db.exec('RELEASE file_sync');
        diffs.push(...changed);
        this.reindexed.push(source.file);
      } catch (error) {
        this.db.exec('ROLLBACK TO file_sync; RELEASE file_sync');
        if (forced.has(source.file)) throw error;
        this.errors.push({ name: source.session, file: source.file, error: readError(error) });
      }
    }
    this.forks(diffs);
    this.merges(diffs);
    this.conversations(diffs);
  }
  // What one file holds, line by line ([[source of the line, its nodes]]): context.md is the
  // session, a branch file of earlier versions one work branch, and history.md main and every
  // work branch, each compared with the index on its own. A line that left the file is an empty one.
  parts(source, text) {
    if (source.kind === 'session')
      return [[source, [{ ...source, id: stemId(source.session, 'main'), kind: 'session', body: text }]]];
    if (source.kind === 'branch') {
      const header = branchHeader(text);
      return [
        [
          source,
          header
            ? [this.branchRow(source, text.slice(0, header.end)), ...this.entryRows(source, parseHistory(text))]
            : [],
        ],
      ];
    }
    const lines = new Map([['main', []]]),
      of = (stem) => {
        if (!lines.has(stem)) lines.set(stem, []);
        return lines.get(stem);
      };
    const declared = new Map();
    for (const b of branchBlocks(text)) {
      validName(b.name);
      if (declared.has(b.name)) throw new Error(`작업 브랜치 선언 중복: ${b.name}`);
      declared.set(b.name, b.body.trimEnd());
      branchHeader(b.body); // A broken declaration keeps the file's last good index.
      of(b.name);
    }
    for (const e of parseHistory(text)) of(e.stem).push(e);
    for (const { stem } of this.db
      .prepare("SELECT DISTINCT stem FROM nodes WHERE session=? AND file=? AND kind<>'file'")
      .all(source.session, source.file))
      of(stem);
    return [...lines].map(([stem, entries]) => {
      const part = { ...source, stem };
      return [
        part,
        [...(declared.has(stem) ? [this.branchRow(part, declared.get(stem))] : []), ...this.entryRows(part, entries)],
      ];
    });
  }
  branchRow(source, body) {
    return { ...source, id: stemId(source.session, source.stem), kind: 'branch', body };
  }
  // The checkpoints of one line: order and the count of a repeated time are the line's own.
  entryRows(source, entries) {
    const counts = new Map();
    return entries.map((e, seq) => {
      const occurrence = (counts.get(e.timestamp) || 0) + 1;
      counts.set(e.timestamp, occurrence);
      return {
        ...source,
        id: checkpointId(source.session, source.stem, e.timestamp, occurrence),
        kind: 'checkpoint',
        stamp: e.timestamp,
        body: e.body,
        seq,
        branch: e.branch || '',
        record: e.record || '',
        status: e.status || '',
        conversation: e.conversation || '',
      };
    });
  }
  applyFileDiff(source, candidates) {
    this.stubs.clear();
    const diff = this.diffNodes(source, candidates);
    this.nextPairs(diff.before, diff.after);
    this.points(source, diff.pointChanges);
    return diff;
  }
  diffNodes(source, candidates) {
    const kinds = source.kind === 'session' ? "kind='session'" : "kind IN ('checkpoint','branch')";
    const prior = this.db
      .prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE session=? AND stem=? AND ${kinds}`)
      .all(source.session, source.stem);
    const before = prior.filter((r) => r.kind === 'checkpoint').sort((a, b) => a.seq - b.seq);
    const after = candidates.filter((r) => r.kind === 'checkpoint');
    const ids = new Set(candidates.map((r) => r.id));
    const conversations = new Set(); // whose conv_next chain changes
    for (const row of prior) {
      if (ids.has(row.id)) continue;
      this.removeNode(row.id);
      if (row.conversation) conversations.add(row.conversation);
    }
    const byId = new Map(prior.map((row) => [row.id, row]));
    const afterById = new Map(after.map((row) => [row.id, row]));
    const moved = [
      ...before.filter((r) => !afterById.has(r.id) || afterById.get(r.id).seq !== r.seq),
      ...after.filter((r) => !byId.has(r.id) || byId.get(r.id).seq !== r.seq),
    ];
    const changed = [],
      pointChanges = [];
    let newHeader;
    for (const row of candidates) {
      const old = byId.get(row.id) || null;
      const next = this.node(row, old);
      if (row.kind === 'branch') newHeader = next || old;
      if (next?.kind === 'checkpoint') {
        changed.push(next);
        if (old?.conversation && old.conversation !== next.conversation) {
          // Two deletes, each on its own index: one with OR scans every conv_next edge.
          this.db.prepare("DELETE FROM edges WHERE kind='conv_next' AND src=?").run(next.id);
          this.db.prepare("DELETE FROM edges WHERE dst=? AND kind='conv_next'").run(next.id);
          conversations.add(old.conversation);
        }
        if (next.conversation) conversations.add(next.conversation);
        // A seq-only move updates ordering, not the record's references.
        if (!old || Object.keys(next).some((key) => key !== 'body' && key !== 'seq' && next[key] !== old[key]))
          pointChanges.push(next);
      }
    }
    // Whether the branch's own file of earlier versions holds its records, before and after.
    const own = path.join(this.topics, source.session, 'work', source.stem, 'history.md'),
      oldHeader = prior.find((r) => r.kind === 'branch'),
      stands = (header, rows) => header?.file === own && rows.length > 0;
    return {
      source,
      standIn: stands(oldHeader, before) !== stands(newHeader, after),
      before,
      after,
      moved,
      changed,
      pointChanges,
      conversations,
      oldHeader,
      newHeader,
    };
  }
  // A record's relative paths: from the session folder; on a work branch then the files still in
  // work/<name>/, where its own file stood. In a branch file of earlier versions, from that
  // file's folder first.
  points(source, changed) {
    const branchDir = source.stem === 'main' ? null : path.join(source.dir || '', 'work', source.stem),
      legacy = source.kind === 'branch',
      dirs = legacy ? [branchDir, source.dir] : [source.dir];
    for (const row of changed) {
      this.db.prepare("DELETE FROM edges WHERE src=? AND kind='points'").run(row.id);
      for (const file of references(row.body, dirs, legacy ? null : branchDir)) {
        this.node({ id: 'file:' + file, kind: 'file', session: '', stem: '', file, body: '' });
        this.edge(row.id, 'file:' + file, 'points');
      }
    }
  }
  nextPairs(before, after) {
    const pairs = (rows) =>
      new Map(rows.slice(1).map((r, i) => [JSON.stringify([rows[i].id, r.id]), [rows[i].id, r.id]]));
    const oldPairs = pairs(before),
      newPairs = pairs(after);
    for (const [key, pair] of oldPairs)
      if (!newPairs.has(key)) this.db.prepare("DELETE FROM edges WHERE src=? AND dst=? AND kind='next'").run(...pair);
    for (const [key, pair] of newPairs) if (!oldPairs.has(key)) this.edge(...pair, 'next');
  }
  removeNode(id) {
    this.db.prepare('DELETE FROM edges WHERE src=? OR dst=?').run(id, id);
    this.db.prepare('DELETE FROM nodes WHERE id=?').run(id);
  }
  // Only branches affected by headers, first records, or ancestor anchor positions.
  forks(diffs) {
    for (const name of new Set(diffs.map((d) => d.source.session))) {
      const files = diffs.filter((d) => d.source.session === name);
      const branches = this.branches(name),
        byName = new Map(branches.map((b) => [b.name, b]));
      const selected = new Set();
      for (const d of files) {
        // A declaration taken out while its records stay: their join from the fork point goes too.
        if (d.oldHeader && !d.newHeader && d.before[0])
          this.db
            .prepare(
              "DELETE FROM edges WHERE dst=? AND kind='next' AND src IN (SELECT id FROM nodes WHERE session=? AND stem<>?)",
            )
            .run(d.before[0].id, name, d.source.stem);
        if (d.oldHeader?.hash !== d.newHeader?.hash || (d.source.stem !== 'main' && d.before[0]?.id !== d.after[0]?.id))
          selected.add(d.source.stem);
        const ids = new Set(d.moved.map((r) => r.id)),
          stamps = new Set(d.moved.map((r) => r.stamp));
        for (const b of branches) {
          if (!(b.anchor_id ? ids.has(b.anchor_id) : stamps.has(b.anchor))) continue;
          const seen = new Set();
          for (let parent = b.parent; parent && !seen.has(parent); parent = byName.get(parent)?.parent) {
            if (parent === d.source.stem) {
              selected.add(b.name);
              break;
            }
            seen.add(parent);
          }
        }
      }
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (const b of branches)
          if (selected.has(b.parent) && !selected.has(b.name)) {
            selected.add(b.name);
            expanded = true;
          }
      }
      const pending = branches.filter((b) => selected.has(b.name));
      // Clean all selected branches before the pending loop, including cyclic ones.
      for (const b of pending) {
        const d = files.find((d) => d.source.stem === b.name);
        const first = d
          ? d.before[0]
          : this.db
              .prepare(
                `SELECT ${NODE_FIELDS} FROM nodes WHERE session=? AND stem=? AND kind='checkpoint' ORDER BY seq LIMIT 1`,
              )
              .get(name, b.name);
        const anchors = this.db
          .prepare(
            "SELECT e.src FROM edges e JOIN nodes n ON n.id=e.src WHERE e.dst=? AND e.kind='fork' AND n.kind='checkpoint'",
          )
          .all(stemId(name, b.name));
        if (first)
          for (const a of anchors)
            this.db.prepare("DELETE FROM edges WHERE src=? AND dst=? AND kind='next'").run(a.src, first.id);
        this.db.prepare("DELETE FROM edges WHERE dst=? AND kind='fork'").run(stemId(name, b.name));
      }
      // Reuse this call's candidates rather than re-reading the changed line's rows.
      const candidates = new Map(
        files.filter((d) => d.source.kind !== 'session').map((d) => [`${d.source.session}/${d.source.stem}`, d.after]),
      );
      let progress = true;
      while (pending.length && progress) {
        progress = false;
        for (let i = pending.length - 1; i >= 0; i--) {
          const b = pending[i];
          if (pending.some((x) => x.name === b.parent)) continue;
          try {
            const parentRows =
              b.parent === 'main'
                ? this.own(name, 'main', candidates)
                : this.lineage(name, b.parent, new Set(), candidates);
            const anchor = b.anchor
              ? parentRows.findLast((r) => (b.anchor_id ? r.id === b.anchor_id : r.stamp === b.anchor))
              : null;
            if (b.anchor && !anchor) throw new Error(`갈래 체크포인트 없음: ${b.name} ← ${b.parent}@${b.anchor}`);
            this.edge(stemId(name, b.parent), stemId(name, b.name), 'fork');
            if (anchor) this.edge(anchor.id, stemId(name, b.name), 'fork');
            const first = this.own(name, b.name, candidates)[0];
            if (anchor && first) this.edge(anchor.id, first.id, 'next');
          } catch (error) {
            this.errors.push({ name, error: readError(error) });
          }
          pending.splice(i, 1);
          progress = true;
        }
      }
      if (pending.length) this.errors.push({ name, error: '브랜치 부모 순환 또는 부모 누락' });
    }
  }
  merges(diffs) {
    for (const name of new Set(diffs.map((d) => d.source.session))) {
      const branches = new Set(this.branches(name).map((b) => b.name));
      const changed = new Map();
      for (const d of diffs.filter((d) => d.source.session === name)) {
        for (const row of d.changed) changed.set(row.id, row);
        if (!!d.oldHeader !== !!d.newHeader)
          for (const row of this.db
            .prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE session=? AND kind='checkpoint' AND branch=?`)
            .all(name, d.source.stem))
            changed.set(row.id, row);
      }
      for (const row of changed.values()) {
        this.db.prepare("DELETE FROM edges WHERE dst=? AND kind='merge'").run(row.id);
        if ((!row.record || row.record === `work/${row.branch}/history.md`) && isMerge(row) && branches.has(row.branch))
          this.edge(stemId(name, row.branch), row.id, 'merge');
      }
    }
  }
  // The conversation axis: each conversation of a changed record is joined again over all sessions,
  // from the index alone. So are those of a session's main when a branch file of earlier versions
  // comes or goes: its index lines there stop or start being records.
  conversations(diffs) {
    const keys = new Set(diffs.flatMap((d) => [...d.conversations]));
    for (const session of new Set(diffs.filter((d) => d.standIn).map((d) => d.source.session)))
      for (const row of this.own(session, 'main')) if (row.conversation) keys.add(row.conversation);
    for (const key of keys) {
      this.db
        .prepare(
          "DELETE FROM edges WHERE kind='conv_next' AND src IN (SELECT id FROM nodes WHERE kind='checkpoint' AND conversation=?)",
        )
        .run(key);
      const rows = this.byConversation(key);
      for (let i = 1; i < rows.length; i++) this.edge(rows[i - 1].id, rows[i].id, 'conv_next');
    }
  }
}
