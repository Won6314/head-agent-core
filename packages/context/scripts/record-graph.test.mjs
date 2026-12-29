import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sessions } from '../core/sessions.mjs';
import { withGraph } from '../core/graph.mjs';
import { parseHistory, branchBlocks } from '../core/history.mjs';
import { entry } from '../core/storage.mjs';
import { callTool } from '../core/mcp.mjs';
import { runStart } from './hook-run.mjs';
const root = process.env.HEAD_CONTEXT_TEST_ROOT;
if (!root) throw new Error('HEAD_CONTEXT_TEST_ROOT must point at the evidence test directory');
// These tests are about the record files and the index; the conversation works on main.
const fixture = ({ main = true } = {}) => {
  const dir = fs.mkdtempSync(path.join(root, 'record-'));
  const s = sessions(dir, { host: 'claude' });
  s.create({ name: 'demo', context: 'DIRECTION_SECRET_19', conversation_id: 'c' });
  if (main) s.load({ branch: 'main', conversation_id: 'c' });
  return { dir, s, base: path.join(dir, '.head/sessions/demo') };
};
const save = (s, text, id = 'c') =>
  s.save({
    branch: s.connection(id).branch,
    summary: text,
    history: 'BODY_SECRET_37 ' + text,
    next: 'CURSOR_SECRET_58 ' + text,
    files: [],
    conversation_id: id,
  });
const declaration = (base, name) =>
  branchBlocks(fs.readFileSync(path.join(base, 'history.md'), 'utf8')).find((b) => b.name === name).body;

test('a branch keeps only its own records, the graph keeps the ancestry and the fork point stays frozen', () => {
  const { dir, s, base } = fixture();
  save(s, 'main-one');
  s.branch({ action: 'create', branch: 'A', goal: 'A', problem: 'P', ...COURSE, conversation_id: 'c' });
  assert.doesNotMatch(declaration(base, 'A'), /main-one|여기까지/);
  save(s, 'A-one');
  s.branch({ action: 'create', branch: 'B', goal: 'B', problem: 'P', ...COURSE, conversation_id: 'c' });
  save(s, 'B-one');
  assert.match(s.inspect({ action: 'recent', conversation_id: 'c', count: 10 }), /main-one[\s\S]+A-one[\s\S]+B-one/);
  s.load({ branch: 'main', conversation_id: 'c' });
  save(s, 'later-main');
  s.branch({ action: 'attach', branch: 'B', conversation_id: 'c' });
  const body = s.inspect({ action: 'recent', conversation_id: 'c', count: 10 });
  assert.doesNotMatch(body, /later-main/);
  // Leaving A closed nothing. The B map: main in the first column (with the save made
  // after B forked), A, then B forking off A; each name at its own tip.
  const map = s.inspect({ action: 'map', branch: 'B', conversation_id: 'c' });
  assert.match(map, /^# 지도: demo \/ B\n/);
  assert.match(map, / A-one \(A\)\n/);
  assert.match(map, / B-one \(B\)\n/);
  assert.match(map, /\n?\* [0-9a-f]{5} [^\n]+ later-main \(main\)\n/);
  assert.match(map, /\|   \* [0-9a-f]{5} [^\n]+ B-one \(B\)\n\|  \/\n\| \* [0-9a-f]{5} [^\n]+ A-one/);
  assert.match(map, /\n\|\/\n\* [0-9a-f]{5} [^\n]+ main-one\n?$/);
  assert.doesNotMatch(map, /demo\/|@20/);
  const rows = withGraph(dir, (g) => g.recent('demo', 'B', 0));
  assert.equal(rows.length, 3);
  assert.equal(s.inspect({ action: 'entry', id: rows[1].id, conversation_id: 'c' }), rows[1].body);
  // A short ID from the map opens the same record; another session's short ID needs its name.
  const short = /([0-9a-f]{5}) \d\d-\d\d \d\d:\d\d A-one/.exec(map)[1];
  assert.equal(s.inspect({ action: 'entry', id: short, conversation_id: 'c' }), rows[1].body);
  assert.equal(s.inspect({ action: 'entry', id: short, name: 'demo' }), rows[1].body);
  assert.throws(() => s.inspect({ action: 'entry', id: 'zz-not', conversation_id: 'c' }), /짧은 ID/);
  assert.doesNotMatch(fs.readFileSync(path.join(base, 'history.md'), 'utf8'), /work:/);
});
test('closing squashes one entry with its merge, is idempotent, and abandonment keeps the reason', () => {
  const { s, base } = fixture();
  save(s, 'parent');
  s.branch({ action: 'create', branch: 'done', goal: 'done', problem: 'P', ...COURSE, conversation_id: 'c' });
  s.save({
    branch: 'done',
    files: [],
    summary: 'branch-result',
    history: 'BODY_SECRET_37',
    recap: 'RECAP_SECRET_61',
    conversation_id: 'c',
  });
  assert.equal(s.connection('c').branch, null);
  assert.throws(
    () => s.branch({ action: 'abandon', branch: 'done', reason: 'late', conversation_id: 'c' }),
    /이미 닫혀/,
  ); // already closed: no second entry
  const main = fs.readFileSync(path.join(base, 'history.md'), 'utf8');
  assert.equal(parseHistory(main).filter((e) => e.branch === 'done').length, 1);
  assert.match(main, /상태: 끝남\n브랜치: done\n대화: claude:c\n\nRECAP_SECRET_61/);
  assert.equal(fs.existsSync(path.join(base, 'work')), false);
  assert.doesNotMatch(main, /work:/);
  assert.match(
    s.inspect({ action: 'map', conversation_id: 'c' }),
    /^\* [0-9a-f]{5} [^\n]+ Merge branch 'done' \(main\)\n\|\\\n\| \* [0-9a-f]{5} [^\n]+ branch-result \(done\)\n/m,
  );
  assert.doesNotMatch(s.inspect({ action: 'map', conversation_id: 'c' }), /합침|끝남|지금:/);
  s.branch({ action: 'create', branch: 'later', goal: 'later', problem: 'P', ...COURSE, conversation_id: 'c' });
  save(s, 'to abandon');
  s.branch({ action: 'abandon', reason: 'User stopped this direction.', conversation_id: 'c' });
  assert.match(fs.readFileSync(path.join(base, 'history.md'), 'utf8'), /상태: 중단[\s\S]+이유: User stopped/);
  assert.equal(s.connection('c').branch, null);
  assert.match(declaration(base, 'later'), /상태: 중단/);
  assert.match(
    s.inspect({ action: 'map', conversation_id: 'c' }),
    / Abandon branch 'later': User stopped this direction\. \(main\)\n/,
  );
});
test('no parent checkpoints, branch-of-empty-branch, branch name safety', () => {
  const { s, base } = fixture();
  s.branch({ action: 'create', branch: 'empty', goal: 'empty', problem: 'P', ...COURSE, conversation_id: 'c' });
  assert.match(declaration(base, 'empty'), /갈래: demo\/메인@없음/);
  s.branch({ action: 'create', branch: 'child', goal: 'child', problem: 'P', ...COURSE, conversation_id: 'c' });
  assert.match(declaration(base, 'child'), /갈래: demo\/empty@없음/); // the real parent, though it has no record
  save(s, 'child-first');
  const orphan = s.inspect({ action: 'map', conversation_id: 'c' });
  assert.match(orphan, /child-first \(child\)/);
  assert.doesNotMatch(orphan, /\|\//); // no fork point: the column just ends
  assert.throws(() => s.branch({ action: 'create', branch: '../escape', goal: '../escape', problem: 'P', ...COURSE, conversation_id: 'c' }));
  assert.throws(() => s.branch({ action: 'create', branch: 'main', goal: 'main', problem: 'P', ...COURSE, conversation_id: 'c' }));
});
test('graph caches record text with identifiers and relationships; md stays the source', () => {
  const { dir, s, base } = fixture();
  fs.writeFileSync(path.join(base, 'doc.md'), 'referenced file');
  fs.writeFileSync(path.join(base, 'other.txt'), 'other');
  fs.writeFileSync(path.join(base, 'plain.md'), 'named only');
  s.save({
    branch: null,
    files: [],
    summary: 'SUMMARY_SECRET_93',
    history: 'BODY_SECRET_37 [reference](doc.md) and `other.txt` and missing.md, and plain.md only named.',
    next: 'CURSOR_SECRET_58',
    conversation_id: 'c',
  });
  const result = s.inspect({ action: 'find', file: 'doc.md', conversation_id: 'c' });
  assert.match(result, /SUMMARY_SECRET_93/);
  assert.match(s.inspect({ action: 'find', file: 'other.txt', conversation_id: 'c' }), /SUMMARY_SECRET_93/);
  assert.equal(s.inspect({ action: 'find', file: 'missing.md', conversation_id: 'c' }), '(없음)');
  assert.equal(s.inspect({ action: 'find', file: 'plain.md', conversation_id: 'c' }), '(없음)'); // a name in the text is not a pointer
  const data = withGraph(dir, (g) => ({
    nodes: g.db.prepare('SELECT * FROM nodes').all(),
    edges: g.db.prepare('SELECT * FROM edges').all(),
    columns: g.db
      .prepare('PRAGMA table_info(nodes)')
      .all()
      .map((c) => c.name),
  }));
  const context = data.nodes.find((r) => r.kind === 'session');
  assert.equal(context.body, fs.readFileSync(path.join(base, 'context.md'), 'utf8'));
  const checkpoint = data.nodes.find((r) => r.kind === 'checkpoint');
  assert.equal(checkpoint.body, parseHistory(fs.readFileSync(path.join(base, 'history.md'), 'utf8'))[0].body);
  for (const row of data.nodes)
    assert.equal(row.hash, row.kind === 'file' ? '' : createHash('sha256').update(row.body).digest('hex'));
  const bytes = fs.readFileSync(path.join(dir, '.head/index-v7.sqlite')).toString();
  assert.ok(bytes.includes('BODY_SECRET_37'));
  assert.ok(bytes.includes('DIRECTION_SECRET_19'));
  assert.ok(data.edges.some((e) => e.kind === 'points'));
  assert.deepEqual(data.columns, [
    'id',
    'kind',
    'session',
    'stem',
    'stamp',
    'file',
    'body',
    'hash',
    'seq',
    'branch',
    'record',
    'status',
    'conversation',
  ]);
});
test('delete/version/corrupt index rebuild, external append, unchanged files not reindexed, map limit', () => {
  const { dir, s, base } = fixture();
  save(s, 'one');
  save(s, 'two');
  const map = s.inspect({ action: 'map', conversation_id: 'c' });
  fs.unlinkSync(path.join(dir, '.head/index-v7.sqlite'));
  assert.equal(s.inspect({ action: 'map', conversation_id: 'c' }), map);
  withGraph(dir, (g) => g.db.exec('PRAGMA user_version=99'));
  assert.equal(s.inspect({ action: 'map', conversation_id: 'c' }), map);
  fs.writeFileSync(path.join(dir, '.head/index-v7.sqlite'), 'not a database');
  assert.equal(s.inspect({ action: 'map', conversation_id: 'c' }), map);
  const file = path.join(base, 'history.md');
  fs.appendFileSync(
    file,
    '\n## 2026-10-14T00:00:00.000Z work:old-topic\n\n요약: outside\n상태: 열림\n\nexternal body\n\n다음: external cursor\n',
  );
  const indexed = withGraph(dir, (g) => ({ changed: g.reindexed, entries: g.recent('demo', 'main', 0) }));
  assert.deepEqual(indexed.changed, [file]);
  assert.equal(indexed.entries.length, 3);
  assert.deepEqual(
    withGraph(dir, (g) => g.reindexed),
    [],
  );
  assert.match(s.inspect({ action: 'map', conversation_id: 'c', limit: 1 }), /그 앞 2개/);
});
test('legacy labels/fallback/connection and actual old 0.3 store append read as main', async () => {
  const { dir, s, base } = fixture();
  fs.writeFileSync(path.join(base, 'history.md'), '## 2020-01-01 work:old\n\n**context_run** old summary\n다음: old\n');
  fs.writeFileSync(
    path.join(dir, '.head/state/conversations/claude-c.json'),
    JSON.stringify({ host: 'claude', conversation_id: 'c', session: 'demo', work: 'old' }),
  );
  const { sessions: oldSessions } = await import(new URL('../core/sessions.mjs', import.meta.url).href);
  oldSessions(dir, { host: 'claude' }).save({
    branch: null,
    files: [],
    summary: 'old MCP append',
    history: 'old resident code',
    next: 'cursor',
    conversation_id: 'c',
  });
  const oldMcp = spawnSync(process.execPath, [fileURLToPath(new URL('./mcp.mjs', import.meta.url))], {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_ENTRYPOINT: 'cli' },
    input:
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'save',
          arguments: {
            conversation_id: 'c',
            branch: null,
            files: [],
            summary: 'real old MCP',
            history: 'stdio old process body',
            next: 'old cursor',
          },
        },
      }) + '\n',
    encoding: 'utf8',
  });
  assert.equal(oldMcp.status, 0);
  assert.equal(JSON.parse(oldMcp.stdout).result.isError, undefined);
  const data = withGraph(dir, (g) => g.recent('demo', 'main', 0));
  assert.equal(data.length, 3);
  assert.equal(data[0].summary, 'context_run old summary');
  assert.equal(data[1].summary, 'old MCP append');
  assert.equal(data[2].summary, 'real old MCP');
  assert.equal(
    withGraph(dir, (g) => g.branches('demo').length),
    0,
  );
  assert.throws(
    () => callTool(s, 'save', { branch: null, summary: 'x', history: 'y', files: [], work: 'old' }, 'c'),
    /유효하지 않은 인자: work/,
  );
  // A record from before branches existed keeps its session and works on main.
  const started = s.start({ conversation_id: 'c' });
  assert.equal(started.session, 'demo');
  assert.equal(started.stem, 'main');
  assert.match(s.identity({ conversation_id: 'c' }), /## 흐름 \(최신이 위\)[\s\S]*real old MCP/);
});
test('other-session map does not rebind, load returns direction/map/body, MCP surface and old hook still run', () => {
  const { dir, s } = fixture();
  save(s, 'main');
  s.create({ name: 'other', context: 'OTHER', conversation_id: 'other' });
  save(s, 'other', 'other');
  assert.match(
    s.inspect({ action: 'map', name: 'other', conversation_id: 'c' }),
    /^# 지도: other\n\* [0-9a-f]{5} [^\n]+ other/,
  );
  assert.equal(s.connection('c').session, 'demo');
  const loaded = s.load({ conversation_id: 'c' });
  assert.match(loaded, /DIRECTION_SECRET_19/);
  assert.match(loaded, /## 흐름/);
  assert.doesNotMatch(loaded, /# 지도:|BODY_SECRET/);
  assert.match(callTool(s, 'read', { action: 'recent', branch: null, count: 1 }, 'c'), /BODY_SECRET/);
  assert.throws(() => callTool(s, 'read', { action: 'oops' }, 'c'));
  const hook = runStart({ session_id: 'c', source: 'compact', cwd: dir }, { env: { CLAUDE_PROJECT_DIR: dir } });
  assert.match(hook.parts.session, /DIRECTION_SECRET_19/);
  assert.match(hook.parts.context, /## 흐름/);
  assert.ok(hook.parts.session.length < 10000 && hook.parts.context.length < 10000);
});
test('concurrent processes write the same file and index without losing or duplicating records', async () => {
  const { dir, s } = fixture();
  const module = path.resolve('core/sessions.mjs');
  const code = `import {sessions} from ${JSON.stringify('file://' + module)};const s=sessions(process.argv[1],{host:'claude'});s.load({name:'demo',conversation_id:process.argv[2]});for(let i=0;i<8;i++)s.save({branch:null,files:[],summary:process.argv[2]+'-'+i,history:'concurrent',next:'next',conversation_id:process.argv[2]});`;
  await Promise.all(
    Array.from(
      { length: 4 },
      (_, i) =>
        new Promise((resolve, reject) => {
          const child = spawn(process.execPath, ['--input-type=module', '-e', code, dir, 'child' + i], {
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          let error = '';
          child.stderr.on('data', (d) => (error += d));
          child.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(error))));
          child.on('error', reject);
        }),
    ),
  );
  assert.equal(
    withGraph(dir, (g) => g.recent('demo', 'main', 0).length),
    32,
  );
  assert.equal(new Set(withGraph(dir, (g) => g.recent('demo', 'main', 0).map((e) => e.id))).size, 32);
  assert.match(s.inspect({ action: 'map', conversation_id: 'c', limit: 4 }), /그 앞 28개/);
});
test('files: a record’s files and the files they link, as a tree — each once, depth 1–3, cached by time and size, 50 at most', () => {
  const { dir, s, base } = fixture();
  const w = path.join(base, 'work/2026-10');
  fs.mkdirSync(w, { recursive: true });
  const put = (name, text) => {
    const f = path.join(w, name);
    fs.writeFileSync(f, text);
    return f;
  };
  put(
    'a.md',
    '[b](b.md) and `work/2026-10/c.md` and [web](https://example.com/x.md) and [gone](missing.md) and bare d.md',
  );
  put('b.md', 'back to [a](a.md#top) and [d](./d.md "title")');
  put('c.md', 'nothing');
  put('d.md', '[e](e.md)');
  put('e.md', 'end');
  put('big.md', '[e](e.md) ' + 'x'.repeat(1024 * 1024));
  fs.writeFileSync(path.join(w, 'bin.dat'), Buffer.from([0, 1, 2, ...Buffer.from('[e](e.md)')]));
  put('f.md', '[big](big.md) [bin](bin.dat)');
  s.save({
    branch: null,
    files: [],
    summary: 'with files',
    history: 'See [a](work/2026-10/a.md) and [f](work/2026-10/f.md).',
    conversation_id: 'c',
  });
  const short = /([0-9a-f]{5}) [^\n]+ with files/.exec(s.inspect({ action: 'map', conversation_id: 'c' }))[1];
  assert.equal(
    s.inspect({ action: 'files', id: short, conversation_id: 'c' }),
    [
      `# 파일: 기록 ${short} · with files`,
      '- work/2026-10/a.md',
      '  - work/2026-10/b.md',
      '  - work/2026-10/c.md',
      '- work/2026-10/f.md',
      '  - work/2026-10/big.md',
      '  - work/2026-10/bin.dat',
    ].join('\n'),
  );
  assert.equal(
    s.inspect({ action: 'files', id: short, depth: 1, conversation_id: 'c' }),
    [`# 파일: 기록 ${short} · with files`, '- work/2026-10/a.md', '- work/2026-10/f.md'].join('\n'),
  );
  const three = s.inspect({ action: 'files', id: short, depth: 3, conversation_id: 'c' });
  assert.match(
    three,
    /\n- work\/2026-10\/a\.md\n  - work\/2026-10\/b\.md\n    - work\/2026-10\/a\.md \(앞에 나옴\)\n    - work\/2026-10\/d\.md\n  - work\/2026-10\/c\.md\n/,
  );
  assert.doesNotMatch(three, /e\.md|missing|example/); // e is depth 4; big and binary files are not read
  // Links are kept in the index with time and size: an unchanged file is not read again.
  assert.equal(
    withGraph(dir, (g) => {
      g.files('demo', { id: short, depth: 3 });
      return g.linkReads || 0;
    }),
    0,
  );
  fs.writeFileSync(path.join(w, 'c.md'), 'now [e](e.md)');
  assert.equal(
    withGraph(dir, (g) => {
      const out = g.files('demo', { id: short, depth: 3 });
      assert.match(out, /  - work\/2026-10\/c\.md\n    - work\/2026-10\/e\.md/);
      return g.linkReads;
    }),
    1,
  );
  // A work branch: every record of it.
  s.branch({ action: 'create', branch: 'docs', goal: 'docs', problem: 'P', ...COURSE, conversation_id: 'c' });
  s.save({
    branch: 'docs',
    files: [],
    summary: 'one',
    history: '[c](work/2026-10/c.md)',
    next: 'n',
    conversation_id: 'c',
  });
  s.save({
    branch: 'docs',
    files: [],
    summary: 'two',
    history: '[d](work/2026-10/d.md) [c](work/2026-10/c.md)',
    next: 'n',
    conversation_id: 'c',
  });
  assert.equal(
    s.inspect({ action: 'files', branch: 'docs', depth: 1, conversation_id: 'c' }),
    '# 파일: 작업 브랜치 docs (기록 2개)\n- work/2026-10/c.md\n- work/2026-10/d.md',
  );
  // At most 50 files, the rest counted.
  for (let i = 0; i < 60; i++) put(`m${i}.md`, 'x');
  s.save({
    branch: 'docs',
    files: [],
    summary: 'many',
    history: Array.from({ length: 60 }, (_, i) => `[m${i}](work/2026-10/m${i}.md)`).join(' '),
    next: 'n',
    conversation_id: 'c',
  });
  const many = /([0-9a-f]{5}) [^\n]+ many/.exec(s.inspect({ action: 'map', conversation_id: 'c' }))[1];
  const cut = s.inspect({ action: 'files', id: many, conversation_id: 'c' });
  assert.equal(cut.split('\n').filter((l) => l.startsWith('- ')).length, 50);
  assert.match(cut, /\(파일 50개에서 잘랐습니다\. 더 있음: 10개 이상\)$/);
  assert.match(s.inspect({ action: 'files', id: many, name: 'demo' }), /^# 파일: /);
  assert.throws(() => s.inspect({ action: 'files', id: short, depth: 4, conversation_id: 'c' }), /depth는 1~3/);
  assert.throws(() => s.inspect({ action: 'files', conversation_id: 'c' }), /id\(기록 지도 ID\) 또는 branch/);
  assert.throws(() => callTool(s, 'read', { action: 'files', id: short, branch: null, depth: 0 }, 'c'), /유효하지 않은 인자: depth/);
  assert.match(callTool(s, 'read', { action: 'files', id: short, branch: null, agent_id: 'fork' }, 'c'), /a\.md/); // a read: allowed in a fork
});
// read find and entry (2026-12 read tool): words, short IDs and excerpts, other sessions, and every
// ID form find and the map show.
test('find matches every query word in any case, leads each line with the ID entry opens and an excerpt under it', () => {
  const dir = fs.mkdtempSync(path.join(root, 'find-'));
  let time = Date.parse('2026-12-01T00:00:00.000Z');
  const s = sessions(dir, { host: 'claude', now: () => time });
  s.create({ name: 'demo', context: 'demo', conversation_id: 'c' });
  s.load({ branch: 'main', conversation_id: 'c' });
  s.save({
    branch: null,
    files: [],
    summary: 'first',
    history: 'Alpha line here\nbeta elsewhere',
    next: 'n',
    conversation_id: 'c',
  });
  time += 60000;
  s.save({ branch: null, files: [], summary: 'second', history: 'only alpha', next: 'n', conversation_id: 'c' });
  const rows = withGraph(dir, (g) => g.recent('demo', 'main', 0));
  // Words apart in the body still match; one word finds what it found before; case is ignored.
  const lines = s.inspect({ action: 'find', query: 'BETA alpha', conversation_id: 'c' }).split('\n');
  assert.equal(lines.length, 2);
  const [, short] = /^([0-9a-f]{5}) \d\d-\d\d \d\d:\d\d main · first$/.exec(lines[0]) || [];
  assert.ok(short, lines[0]);
  assert.equal(lines[1], '    Alpha line here');
  assert.equal(s.inspect({ action: 'entry', id: short, conversation_id: 'c' }), rows[0].body);
  assert.equal(s.inspect({ action: 'find', query: 'alpha', conversation_id: 'c' }).match(/^[0-9a-f]{5} /gm).length, 2);
  assert.equal(s.inspect({ action: 'find', query: 'alpha here', conversation_id: 'c' }).split('\n').length, 2);
  assert.equal(s.inspect({ action: 'find', query: 'alpha gamma', conversation_id: 'c' }), '(없음)');
  // Words only in the summary line give no excerpt line.
  assert.match(s.inspect({ action: 'find', query: 'second', conversation_id: 'c' }), /^[0-9a-f]{5} [^\n]+ · second$/);
  // Another session: nothing here names where the words are; nowhere is (없음).
  s.create({ name: 'other', context: 'other', conversation_id: 'd' });
  s.load({ branch: 'main', conversation_id: 'd' });
  s.save({ branch: null, files: [], summary: 'third', history: 'gamma words', next: 'n', conversation_id: 'd' });
  assert.equal(
    s.inspect({ action: 'find', query: 'gamma', conversation_id: 'c' }),
    '(없음: 작업 세션 demo) 다른 작업 세션에 있음: other 1건 — read find에 name=<작업 세션>과 branch: null을 주어 다시 찾으세요.',
  );
  assert.equal(s.inspect({ action: 'find', query: 'zzz-nowhere', conversation_id: 'c' }), '(없음)');
  assert.match(s.inspect({ action: 'find', query: 'gamma', name: 'other', conversation_id: 'c' }), /^[0-9a-f]{5} /);
  // A search over every session shows session/shortID; entry opens it with no name, from anywhere.
  const all = s.inspect({ action: 'find', query: 'alpha' });
  const [, cross] = /^(demo\/[0-9a-f]{5}) [^\n]+ · first$/m.exec(all) || [];
  assert.ok(cross, all);
  assert.equal(s.inspect({ action: 'entry', id: cross }), rows[0].body);
  assert.equal(s.inspect({ action: 'entry', id: cross, conversation_id: 'd' }), rows[0].body);
  assert.match(s.inspect({ action: 'find', query: 'gamma' }), /^other\/[0-9a-f]{5} /);
});
test('entry opens a time alone, branch@time, an encoded or plain full ID', () => {
  const dir = fs.mkdtempSync(path.join(root, 'entry-'));
  let time = Date.parse('2026-12-01T00:00:00.000Z');
  const s = sessions(dir, { host: 'claude', now: () => time });
  s.create({ name: 'demo', context: 'demo', conversation_id: 'c' });
  s.load({ branch: 'main', conversation_id: 'c' });
  s.save({ branch: null, files: [], summary: 'on main', history: 'MAIN_BODY', next: 'n', conversation_id: 'c' });
  const mainAt = new Date(time).toISOString();
  time += 60000;
  s.branch({ action: 'create', branch: '무료답', goal: '무료답', problem: 'P', ...COURSE, conversation_id: 'c' });
  s.save({
    branch: '무료답',
    files: [],
    summary: 'on branch',
    history: 'BRANCH_BODY',
    next: 'n',
    conversation_id: 'c',
  });
  const at = new Date(time).toISOString();
  const open = (args) => s.inspect({ action: 'entry', ...args });
  assert.match(open({ id: mainAt, name: 'demo' }), /MAIN_BODY/);
  assert.match(open({ id: `main@${mainAt}`, name: 'demo' }), /MAIN_BODY/);
  assert.match(open({ id: at, conversation_id: 'c' }), /BRANCH_BODY/);
  assert.match(open({ id: `${encodeURIComponent('무료답')}@${at}`, name: 'demo' }), /BRANCH_BODY/);
  assert.match(open({ id: `demo/무료답@${at}` }), /BRANCH_BODY/);
  assert.match(open({ id: `demo/${encodeURIComponent('무료답')}@${at}` }), /BRANCH_BODY/);
  // The same time on two branches: the candidates, unless branch narrows it.
  s.load({ branch: 'main', conversation_id: 'c' });
  s.branch({ action: 'create', branch: 'second', goal: 'second', problem: 'P', ...COURSE, conversation_id: 'c' });
  fs.appendFileSync(
    path.join(dir, '.head/sessions/demo/history.md'),
    entry({ summary: 'also then', history: 'SECOND_BODY', next: 'n', stem: 'second', timestamp: at }),
  );
  assert.throws(() => open({ id: at, name: 'demo' }), /여럿입니다: [0-9a-f]{5}\((무료답|second)\), [0-9a-f]{5}\(/);
  assert.match(open({ id: at, name: 'demo', branch: 'second' }), /SECOND_BODY/);
  assert.match(open({ id: at, name: 'demo', branch: '무료답' }), /BRANCH_BODY/);
  assert.throws(() => open({ id: '2020-01-01T00:00:00.000Z', name: 'demo' }), /기록이 없습니다/);
  assert.throws(() => open({ id: at }), /name으로 작업 세션을 주세요/);
  assert.throws(() => open({ id: `main@${at}` }), /name으로 작업 세션을 주세요/);
});
test('the read map stays within MAP_CHARS for any limit and says where it cut; a map that fits is unchanged', async () => {
  const { MAP_CHARS } = await import('../core/graph.mjs');
  const { renderMap } = await import('../core/map-view.mjs');
  const dir = fs.mkdtempSync(path.join(root, 'map-'));
  const base = path.join(dir, '.head/sessions/big');
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, 'context.md'), '# big\n');
  const start = Date.parse('2026-11-01T00:00:00.000Z'),
    total = 200;
  fs.writeFileSync(
    path.join(base, 'history.md'),
    Array.from(
      { length: total },
      (_, i) =>
        `## ${new Date(start + i * 60000).toISOString()}\n요약: ${i} ${'긴 요약 문장 '.repeat(40)}\n\n본문 ${i}\n`,
    ).join('\n'),
  );
  const s = sessions(dir, { host: 'claude' });
  const fits = withGraph(dir, (g) => {
    const { lines, omitted } = renderMap(g, 'big', { limit: 30 });
    return ['# 지도: big', ...lines, `그 앞 ${omitted}개`].join('\n');
  });
  assert.equal(s.inspect({ action: 'map', name: 'big' }), fits);
  for (const limit of [0, 150]) {
    const map = s.inspect({ action: 'map', name: 'big', limit });
    assert.ok(map.length <= MAP_CHARS, `${limit}: ${map.length}`);
    const last = map.split('\n').at(-1);
    const [, omitted] =
      /^그 앞 ([\d,]+)개 — 글자 한도 30,000자에서 잘랐습니다\. 더 오래된 기록은 read find\(query, branch: null\)로 찾아 entry로 읽으세요\.$/.exec(
        last,
      ) || [];
    assert.ok(omitted, last);
    const shown = map.match(/^\* [0-9a-f]{5} /gm).length;
    assert.equal(shown + Number(omitted.replace(/,/g, '')), total);
    assert.ok(shown > 50, `${limit}: ${shown} shown`); // cut near the limit, not far below it
    assert.match(map, new RegExp(`^\\* [0-9a-f]{5} [^\\n]+ ${total - 1} 긴 요약`, 'm')); // the newest stays
  }
});
