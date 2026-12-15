import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { locations, validName, noSymlink, readError } from './storage.mjs';
import { locked } from './lock.mjs';
import { parseHistory } from './history.mjs';
import { branchHeader } from './branch-format.mjs';
import { renderMap, shortIds, matchShort, branchIndexLines } from './map-view.mjs';
import { sqlite } from './platform.mjs';

// node:sqlite is loaded on first use (platform.mjs): an older Node gets the reason, not a crash at import.
const database = (file) => new (sqlite().DatabaseSync)(file, { timeout: 5000 });
const VERSION = 5; // Separate cache: older conversations retain their own indexes.
const NODE_FIELDS = 'id,kind,session,stem,stamp,file,hash,seq,branch,record,status';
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
const graphOnly = (line) => /^[|/\\ +-]*$/.test(line);
const decoded = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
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
  return null;
}
const linked = (body) => [
  ...[...body.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]),
  ...[...body.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]),
];
// What a record points at (the points edges): links and backtick paths only, resolved
// against the session folder. A file name merely mentioned in the text is not a pointer.
// A save's links: from the file it is in (a branch file's links climb back up), then
// from the work session folder (how saves were written before 0.7.1, and how main's are).
function references(body, dirs) {
  return [
    ...new Set(
      linked(body)
        .map((value) => resolveRef(value, dirs))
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
    CREATE TABLE nodes(id TEXT PRIMARY KEY,kind TEXT NOT NULL,session TEXT NOT NULL,stem TEXT NOT NULL,stamp TEXT NOT NULL,file TEXT NOT NULL,body TEXT NOT NULL,hash TEXT NOT NULL,seq INTEGER NOT NULL,branch TEXT NOT NULL DEFAULT '',record TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT '');
    CREATE INDEX nodes_stem ON nodes(session,stem,kind,seq);
    CREATE INDEX nodes_branch ON nodes(session,kind,branch);
    CREATE TABLE edges(src TEXT NOT NULL,dst TEXT NOT NULL,kind TEXT NOT NULL,PRIMARY KEY(src,dst,kind));
    CREATE INDEX edges_destination ON edges(dst,kind);
    CREATE TABLE linkfiles(path TEXT PRIMARY KEY,mtime REAL NOT NULL,size INTEGER NOT NULL);
    CREATE TABLE links(src TEXT NOT NULL,dst TEXT NOT NULL,PRIMARY KEY(src,dst)); PRAGMA user_version=${VERSION};`);
}
export function withGraph(project, fn, changedFiles = []) {
  const { root, topics, timezone } = locations(project);
  fs.mkdirSync(root, { recursive: true });
  const file = noSymlink(path.join(root, 'index-v5.sqlite'));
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
        nodes: 'id,kind,session,stem,stamp,file,body,hash,seq,branch,record,status',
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
      const g = new Graph(db, topics, timezone);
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
class Graph {
  constructor(db, topics, timezone) {
    this.db = db;
    this.topics = topics;
    this.timezone = timezone;
    this.errors = [];
    this.reindexed = [];
    this.short = new Map();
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
    };
    if (!old) this.db.prepare('INSERT INTO nodes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(next));
    else if (Object.keys(next).some((key) => key !== 'body' && next[key] !== old[key]))
      this.db
        .prepare(
          'UPDATE nodes SET kind=?,session=?,stem=?,stamp=?,file=?,body=?,hash=?,seq=?,branch=?,record=?,status=? WHERE id=?',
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
    return { name, context: this.read(row), file: row.file };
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
      .map((row) => ({ name: row.stem, ...this.header(session, row.stem) }));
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
  byConversation(key) {
    return this.db
      .prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE kind='checkpoint' AND instr(body, ?) > 0`)
      .all('\n대화: ' + key + '\n')
      .filter((row) => this.detail(row).conversation === key);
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
  map(session, stem, limit = 30) {
    this.session(session);
    const draw = (count) => {
      const view = renderMap(this, session, { stem, limit: count });
      view.title = `# 지도: ${session}${stem && stem !== 'main' ? ' / ' + view.name(stem) : ''}`;
      return view;
    };
    let view = draw(limit);
    const whole = [view.title, ...view.lines, ...(view.omitted ? [`그 앞 ${view.omitted}개`] : [])].join('\n');
    if (whole.length <= MAP_CHARS) return whole;
    const tail = (omitted) =>
      `그 앞 ${omitted.toLocaleString('en-US')}개 — 글자 한도 ${MAP_CHARS.toLocaleString('en-US')}자에서 잘랐습니다. 더 오래된 기록은 read find(query)로 찾아 entry로 읽으세요.`;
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
          const row = this.db
            .prepare("SELECT session,stem,kind FROM nodes WHERE file=? AND kind<>'file' LIMIT 1")
            .get(old.path);
          const diff = row ? this.applyFileDiff({ ...row, file: old.path }, []) : null;
          this.db.prepare('DELETE FROM files WHERE path=?').run(old.path);
          this.db.exec('RELEASE file_sync');
          if (diff) diffs.push(diff);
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
        const candidates = this.fileCandidates(source, text);
        const diff = this.applyFileDiff(source, candidates);
        this.db.prepare('INSERT OR REPLACE INTO files VALUES(?,?,?)').run(source.file, stable.mtimeMs, stable.size);
        this.db.exec('RELEASE file_sync');
        diffs.push(diff);
        this.reindexed.push(source.file);
      } catch (error) {
        this.db.exec('ROLLBACK TO file_sync; RELEASE file_sync');
        if (forced.has(source.file)) throw error;
        this.errors.push({ name: source.session, file: source.file, error: readError(error) });
      }
    }
    this.forks(diffs);
    this.merges(diffs);
  }
  fileCandidates(source, text) {
    const candidates = [];
    if (source.kind === 'session')
      candidates.push({ ...source, id: stemId(source.session, 'main'), kind: 'session', body: text });
    else {
      const header = source.kind === 'branch' ? branchHeader(text) : null;
      if (header)
        candidates.push({
          id: stemId(source.session, source.stem),
          ...source,
          kind: 'branch',
          body: text.slice(0, header.end),
        });
      const counts = new Map();
      for (const [seq, e] of (source.kind === 'branch' && !header ? [] : parseHistory(text)).entries()) {
        const occurrence = (counts.get(e.timestamp) || 0) + 1;
        counts.set(e.timestamp, occurrence);
        const id = checkpointId(source.session, source.stem, e.timestamp, occurrence);
        candidates.push({
          ...source,
          id,
          kind: 'checkpoint',
          stamp: e.timestamp,
          body: e.body,
          seq,
          branch: e.branch || '',
          record: e.record || '',
          status: e.status || '',
        });
      }
    }
    return candidates;
  }
  applyFileDiff(source, candidates) {
    const diff = this.diffNodes(source, candidates);
    this.nextPairs(diff.before, diff.after);
    this.points(source, diff.pointChanges);
    return diff;
  }
  diffNodes(source, candidates) {
    const prior = this.db.prepare(`SELECT ${NODE_FIELDS} FROM nodes WHERE file=? AND kind<>'file'`).all(source.file);
    const before = prior.filter((r) => r.kind === 'checkpoint').sort((a, b) => a.seq - b.seq);
    const after = candidates.filter((r) => r.kind === 'checkpoint');
    const ids = new Set(candidates.map((r) => r.id));
    for (const row of prior) {
      if (!ids.has(row.id)) this.removeNode(row.id);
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
        // A seq-only move updates ordering, not the record's references.
        if (!old || Object.keys(next).some((key) => key !== 'body' && key !== 'seq' && next[key] !== old[key]))
          pointChanges.push(next);
      }
    }
    return {
      source,
      before,
      after,
      moved,
      changed,
      pointChanges,
      oldHeader: prior.find((r) => r.kind === 'branch'),
      newHeader,
    };
  }
  points(source, changed) {
    for (const row of changed) {
      this.db.prepare("DELETE FROM edges WHERE src=? AND kind='points'").run(row.id);
      for (const file of references(row.body, [...new Set([path.dirname(source.file), source.dir])])) {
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
        if (d.source.stem === 'main') for (const row of d.changed) changed.set(row.id, row);
        if (!!d.oldHeader !== !!d.newHeader)
          for (const row of this.db
            .prepare(
              `SELECT ${NODE_FIELDS} FROM nodes WHERE session=? AND kind='checkpoint' AND stem='main' AND branch=?`,
            )
            .all(name, d.source.stem))
            changed.set(row.id, row);
      }
      for (const row of changed.values()) {
        this.db.prepare("DELETE FROM edges WHERE dst=? AND kind='merge'").run(row.id);
        if (
          row.branch &&
          row.record === `work/${row.branch}/history.md` &&
          ['끝남', '멈춤', '중단'].includes(row.status) &&
          branches.has(row.branch)
        )
          this.edge(stemId(name, row.branch), row.id, 'merge');
      }
    }
  }
}
