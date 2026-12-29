import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { sessions } from '../core/sessions.mjs';
import { callTool, FORK_WRITE_REFUSED } from '../core/mcp.mjs';
import { activeWiki, checkWiki, noticeOf, parseDoc, wikiDb } from '../core/wiki.mjs';
import { beginTurn, endWiki, startWiki, tailFile } from '../core/turn-tail.mjs';
import { hold } from '../core/lock.mjs';

// The optional wiki: which one is open, what counts as approved and what never does by itself, whom an approval
// reaches, a move that is cut off, and when a conversation is told.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const ME = { host: 'claude', id: 'c' };
function fixture(files = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(root, 'wiki-'))),
    base = path.join(dir, '.head/sessions/demo');
  const at = (node, wiki = '') => path.join(base, 'wiki', wiki, `${node}.md`);
  const put = (node, text, wiki) => {
    fs.mkdirSync(path.dirname(at(node, wiki)), { recursive: true });
    fs.writeFileSync(at(node, wiki), text);
  };
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, 'context.md'), '# demo\n\nDIRECTION\n');
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ timezone: 'Asia/Seoul', first_run: { setup: 'done' } }));
  const store = sessions(dir);
  store.load({ name: 'demo', conversation_id: 'c' });
  for (const [node, text] of Object.entries(files)) put(node, text);
  const call = (action, args = {}) => callTool(store, 'wiki', { action, ...args }, 'c', dir);
  const check = (branch = 'main') => noticeOf(checkWiki(dir, activeWiki(dir, 'demo', branch)));
  const sql = (query, ...args) => {
    const db = new DatabaseSync(wikiDb(dir));
    try {
      return db.prepare(query).all(...args).map((r) => ({ ...r }));
    } finally {
      db.close();
    }
  };
  const row = (node, wiki = '') => sql('SELECT * FROM wiki_nodes WHERE wiki=? AND node=?', wiki, node)[0];
  const state = (node, wiki) => {
    const r = row(node, wiki);
    return r && [r.confirmed_hash, r.unconfirmed, r.stale];
  };
  const links = (src) => sql('SELECT dst FROM wiki_links WHERE src=? ORDER BY dst', src).map((r) => r.dst);
  const stale = () => sql('SELECT node FROM wiki_nodes WHERE stale=1 ORDER BY node').map((r) => r.node);
  const lose = () => ['', '-wal', '-shm'].forEach((end) => fs.rmSync(wikiDb(dir) + end, { force: true }));
  const text = (node, wiki) => fs.readFileSync(at(node, wiki), 'utf8');
  return { dir, base, at, put, store, call, check, sql, row, state, links, stale, lose, text };
}
const hashOf = (body) => parseDoc(`## 사용자 확정\n${body}\n`).section.hash;
const section = (body, { basis = 'ok', date = '2026-01-02', hash = hashOf(body) } = {}) =>
  `## 사용자 확정\n${body}\n\n<!-- 확정 ${date} · 근거: ${basis} · sha256:${hash} -->\n`;

test('no wiki: no index file and no output from any start, turn end, load or tool', () => {
  const f = fixture();
  assert.equal(activeWiki(f.dir, 'demo', 'main'), null);
  fs.mkdirSync(path.join(f.base, 'wiki/notes'), { recursive: true }); // a folder without root.md is no wiki
  fs.writeFileSync(path.join(f.base, 'wiki/notes/a.md'), 'x');
  assert.equal(activeWiki(f.dir, 'demo', 'main'), null);
  endWiki(f.dir, ME, f.store.openWiki('c'));
  assert.equal(startWiki(f.dir, ME, f.store.openWiki('c')), '');
  f.store.load({ name: 'demo', conversation_id: 'c' });
  for (const source of ['startup', 'compact', 'clear', 'resume']) hosts.claude.start(f.dir, source);
  hosts.claude.end(f.dir);
  assert.equal(hosts.claude.begin(f.dir), '');
  assert.throws(() => f.call('read'), /열린 위키가 없습니다\. [\s\S]*demo\/wiki\/root\.md/);
  assert.equal(fs.existsSync(path.dirname(wikiDb(f.dir))), false);
  assert.equal(fs.existsSync(path.join(f.dir, '.head/state/wiki-indexed')), false);
});

test('which wiki is open: the task of the branch or the nearest above it, else the session’s; twice the same branch is told; links are not followed', () => {
  const f = fixture({ root: 'SESSION' });
  for (const branch of ['job', 'deep']) f.store.branch({ action: 'create', branch, goal: branch, problem: 'P', ...COURSE, conversation_id: 'c' });
  f.store.branch({ action: 'create', branch: 'side', goal: 'side', problem: 'P', ...COURSE, parent: 'main', conversation_id: 'c' });
  const key = (branch) => activeWiki(f.dir, 'demo', branch)?.wiki;
  assert.deepEqual(['main', 'job', 'deep', 'side'].map(key), ['', '', '', '']);
  f.put('root', '---\nbranch: job\n---\nTASK', 'b-task');
  assert.deepEqual(['main', 'job', 'deep', 'side'].map(key), ['', 'b-task', 'b-task', '']);
  assert.equal(f.check('deep').text, '');
  f.put('root', '---\nbranch: job\n---\nTASK', 'a-task');
  assert.equal(key('deep'), 'a-task');
  assert.match(f.check('deep').text, /같은 작업 브랜치를 단 위키 2: a-task, b-task\(a-task을 씀\)/);
  // The session's own wiki leaves out folders that are wikis, names that are no ID, and links.
  f.put('x/y', 'Y');
  f.put('bad name', 'B');
  fs.symlinkSync(f.at('x/y'), f.at('link'));
  f.check();
  assert.deepEqual(f.sql("SELECT node FROM wiki_nodes WHERE wiki='' ORDER BY node").map((r) => r.node), ['root', 'x/y']);
  fs.rmSync(f.at('root'));
  assert.equal(key('main'), undefined);
  assert.equal(fs.statSync(path.dirname(wikiDb(f.dir))).mode & 0o777, 0o700);
});

test('a document: links outside code and seals, one section, a hash that a seal does not change', () => {
  const doc = parseDoc('[[a]] `[[b]]` ``x ` [[c]]`` [[d/e]] [[a]] [[no way]] [[x|y]]\n```\n[[f]]\n## 사용자 확정\n```\n~~~js\n[[g]]\n~~~\n' + section('- [[h]]', { basis: '"[[i]]"' }) + '# next\n[[j]]');
  assert.deepEqual(doc.links, ['a', 'd/e', 'h', 'j']);
  assert.deepEqual([doc.sections, doc.section.text, doc.section.seal.basis], [1, '- [[h]]', '"[[i]]"']);
  assert.equal(parseDoc('## 사용자 확정 기준\nx\n').section.text, 'x');
  assert.equal(parseDoc('## 사용자 확정\na\n## 사용자 확정 기준\nb').sections, 2);
  assert.equal(parseDoc(section('- a')).hash, parseDoc('## 사용자 확정  \n- a \n').hash);
  assert.equal(parseDoc(section('- a', { hash: '0'.repeat(16) })).section.seal, null);
});

test('approval table: only the first index (or one made again) takes it from a seal; afterwards a seal never gives nor changes one', () => {
  const A = hashOf('- a');
  const two = section('- a') + '\n' + section('- a');
  const f = fixture({ root: 'R', none: 'x', good: section('- a'), bare: '## 사용자 확정\n- a\n', wrong: section('- a', { hash: '0'.repeat(16) }), two });
  const first = f.check();
  assert.match(first.text, /확정 기준 1개를 봉인에서 되살렸습니다: good\./);
  assert.deepEqual(['none', 'good', 'bare', 'wrong', 'two'].map((n) => f.state(n)), [['', 0, 0], [A, 0, 0], ['', 1, 0], ['', 1, 0], ['', 1, 0]]);
  assert.deepEqual([f.row('good').confirmed_basis, f.row('good').confirmed_at], ['ok', '2026-01-02']);
  assert.doesNotMatch(f.check().text, /되살렸/);
  // In use: a new file, and one that got a section, are not approved by their seal.
  f.put('fresh', 'x');
  f.put('forged', section('- a'));
  f.put('none', section('- a'));
  f.check();
  assert.deepEqual(['fresh', 'forged', 'none'].map((n) => f.state(n)), [['', 0, 0], ['', 1, 0], ['', 1, 0]]);
  // An approval stands while section and seal say what was approved; every other change shows and changes nothing.
  for (const text of [
    'gone',
    section('- b', { hash: A }),
    section('- b'), // section and seal forged together
    '## 사용자 확정\n- a\n',
    section('- a', { basis: 'other' }),
    two,
  ]) {
    f.put('good', text);
    assert.match(f.check().text, /미승인 확정 변경: [^·]*good/, text);
    assert.deepEqual(f.state('good'), [A, 1, 0]);
    f.put('good', `intro\n\n${section('- a')}`);
    f.check();
    assert.deepEqual(f.state('good'), [A, 0, 0]);
  }
  // Deleted, indexed, back again with its seal: told once, and not approved.
  fs.rmSync(f.at('good'));
  assert.match(f.check().text, /미승인 확정 변경: good\(파일 없음\)/);
  assert.doesNotMatch(f.check().text, /파일 없음/);
  f.put('good', section('- a'));
  f.check();
  assert.deepEqual(f.state('good'), ['', 1, 0]);
  assert.deepEqual(f.stale(), []);
});

test('confirm: whom it reaches one step on, by the links it leaves; the root’s own rule; an unchanged one only clears the mark', () => {
  const f = fixture({
    root: 'map [[n_1]] [[far]]',
    n_1: 'x [[out]]',
    'n_1/low': 'l', 'n_1/low/er': 'l', nx1: 'n', 'nx1/low': 'l',
    ref: 'see [[n_1]]', far: 'see [[ref]]', out: 'o', up: 'to [[root]]', a: 'a',
  });
  const said = f.call('confirm', { node: 'n_1', basis: '"가자"', items: ['one', 'two [[a]]'] });
  assert.match(said, /재검토로 표시한 문서 3: n_1\/low, n_1\/low\/er, ref\n\nhead-context 위키 점검: 색인을 다시 만들었습니다/);
  assert.deepEqual(f.stale(), ['n_1/low', 'n_1/low/er', 'ref']);
  assert.match(f.row('ref').stale_reason, /^n_1 확정 변경 \d{4}-\d\d-\d\d$/);
  assert.match(f.text('n_1'), /^x \[\[out\]\]\n\n## 사용자 확정\n- one\n- two \[\[a\]\]\n\n<!-- 확정 \d{4}-\d\d-\d\d · 근거: "가자" · sha256:[0-9a-f]{16} -->\n$/);
  assert.deepEqual(f.links('n_1'), ['a', 'out']);
  assert.equal(f.check().text.includes('미승인'), false);
  // Nothing to change after a second look: the file stays, the mark goes.
  f.call('confirm', { node: 'ref', basis: 'b', content: '- r' });
  f.call('confirm', { node: 'n_1', basis: '"가자"', content: '- three' });
  assert.deepEqual(f.state('ref').slice(1), [0, 1]);
  const before = [f.text('ref'), fs.statSync(f.at('ref')).mtimeMs];
  assert.match(f.call('confirm', { node: 'ref', basis: 'b' }), /파일은 그대로입니다/);
  assert.deepEqual([f.text('ref'), fs.statSync(f.at('ref')).mtimeMs], before);
  assert.deepEqual(f.state('ref').slice(1), [0, 0]);
  // Another basis: the seal only. An edit of the document clears its mark too.
  assert.match(f.call('confirm', { node: 'n_1', basis: 'later' }), /다른 문서는 표시하지 않았습니다/);
  assert.match(f.text('n_1'), /근거: later/);
  f.put('n_1/low', 'looked again');
  f.check();
  assert.deepEqual(f.stale(), ['far', 'n_1/low/er']); // far refers to ref, confirmed above
  // The root reaches what it links to now and what links to it, however the new link came in.
  assert.match(f.call('confirm', { node: 'root', basis: 'b', content: '- goal [[a]]' }), /표시한 문서 4: a, far, n_1, up$/);
  for (const n of ['a', 'far', 'n_1', 'up']) f.put(n, `seen\n${f.text(n)}`);
  f.put('root', f.text('root').replace('- goal [[a]]', '- goal [[a]] [[out]]'));
  assert.match(f.check().text, /미승인 확정 변경: root/);
  assert.match(f.call('confirm', { node: 'root', basis: 'b' }), /표시한 문서 5: a, far, n_1, out, up$/);
});

test('confirm refuses what it cannot seal, and writes nothing', () => {
  const f = fixture({ root: 'R', a: 'A', two: '## 사용자 확정\na\n## 사용자 확정\nb\n', open: 'x\n```\ncode' });
  for (const [args, why] of [
    [{ node: 'a', content: 'x' }, /사용자 승인 근거\(basis\)가 필요합니다\. 기록하지 않았습니다\./],
    [{ node: 'a', basis: 'b', content: 'x', items: ['y'] }, /함께/],
    [{ node: 'a', basis: 'b' }, /확정할 내용이 없습니다/],
    [{ node: 'a', basis: 'b', content: 'x\n## y' }, /제목이나 봉인/],
    [{ node: 'a', basis: 'b', content: section('q').split('\n').at(-2) }, /제목이나 봉인/],
    [{ node: 'two', basis: 'b', content: 'x' }, /둘 이상/],
    [{ node: 'open', basis: 'b', content: 'x' }, /코드 블록/],
    [{ node: 'aa', basis: 'b', content: 'x' }, /'aa'이 없습니다\. 비슷한 이름: a/],
    [{ node: '../a', basis: 'b', content: 'x' }, /잘못된 문서 ID/],
  ])
    assert.throws(() => f.call('confirm', args), why);
  assert.deepEqual([f.text('a'), f.text('open')], ['A', 'x\n```\ncode']);
  // A task inside the conversation reads, and does not write.
  assert.match(f.call('pack', { node: 'a', agent_id: 'task' }), /===== a =====/);
  for (const action of ['confirm', 'move'])
    assert.throws(() => f.call(action, { node: 'a', basis: 'b', from: 'a', to: 'b', agent_id: 'task' }), (e) => e.message === FORK_WRITE_REFUSED);
});

test('the index lost or broken: each wiki, whenever it is next opened, takes its approvals from its seals and says so once', () => {
  const f = fixture({ root: 'R', a: section('- a') });
  f.store.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'c' });
  f.put('root', '---\nbranch: job\n---\n' + section('- t'), 'task');
  f.check();
  f.check('job');
  for (const lose of [
    f.lose,
    () => fs.writeFileSync(wikiDb(f.dir), 'not a database, just text '.repeat(200)),
    () => { const db = new DatabaseSync(wikiDb(f.dir)); db.exec('PRAGMA user_version=9'); db.close(); },
    () => { const db = new DatabaseSync(wikiDb(f.dir)); db.exec('ALTER TABLE wiki_nodes ADD COLUMN more TEXT'); db.close(); },
  ]) {
    lose();
    assert.match(f.check().text, /되살렸습니다: a\. 재검토 표시는 사라졌으니/);
    assert.equal(f.check().text, '');
    assert.match(f.check('job').text, /되살렸습니다: root\./);
    assert.equal(f.check('job').text, '');
    assert.deepEqual([f.state('a')[1], f.state('root', 'task')[1]], [0, 0]);
  }
});

test('a lost index warns once even if the only approved section and seal are both gone', () => {
  const f = fixture({ root: 'map [[a]]', a: 'A' });
  f.call('confirm', { node: 'root', basis: 'ok', content: '- changed' });
  assert.match(f.check().text, /재검토 필요 1: a/);
  f.put('root', 'map [[a]]');
  f.lose();
  assert.match(f.check().text, /봉인에서 되살린 확정 기준은 없으며 이전 재검토 표시가 사라졌을 수 있으니/);
  assert.deepEqual(f.stale(), []);
  assert.equal(f.check().text, '');
});

test('a lone new root is quiet, but a damaged index with just a root warns once', () => {
  const f = fixture({ root: 'new' });
  assert.equal(f.check().text, '');
  fs.writeFileSync(wikiDb(f.dir), 'not a database'.repeat(200));
  assert.match(f.check().text, /봉인에서 되살린 확정 기준은 없으며/);
  assert.equal(f.check().text, '');
});

const noSeals = '색인을 다시 만들었습니다. 봉인에서 되살린 확정 기준은 없으며 이전 재검토 표시가 사라졌을 수 있으니 최근 바꾼 상위 기준의 하위 문서를 확인하세요.';
test('a lone root loses its approved section and seal, then the database: warn once', () => {
  const f = fixture({ root: 'R' });
  assert.equal(f.check().text, '');
  f.call('confirm', { node: 'root', basis: 'ok', content: '- approved' });
  f.put('root', 'R');
  assert.match(f.check().text, /미승인 확정 변경: root/);
  f.lose();
  assert.deepEqual(f.check().once, [noSeals]);
  assert.equal(f.check().text, '');
});

test('a lone task root warns once even after the session wiki rebuilt the damaged database', () => {
  const f = fixture({ root: 'A' });
  f.store.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'c' });
  f.put('root', '---\nbranch: job\n---\nB', 'task');
  assert.equal(f.check().text, '');
  assert.equal(f.check('job').text, '');
  fs.writeFileSync(wikiDb(f.dir), 'not a database'.repeat(200));
  assert.deepEqual(f.check().once, [noSeals]);
  assert.equal(f.check().text, '');
  assert.deepEqual(f.check('job').once, [noSeals]);
  assert.equal(f.check('job').text, '');
  const dir = path.join(f.dir, '.head/state/wiki-indexed');
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(dir).map((name) => fs.statSync(path.join(dir, name)).size), [0, 0]);
});

const MOVE = {
  root: 'map [[A]]',
  A: `self [[A]] and [[B]]\n\n${section('- me [[A]]')}`,
  'A/low': 'l',
  good: section('- by [[A]]'),
  bad: 'x',
  old: 'see [[B]] and [[A]] `[[A]]`',
};
function moving() {
  const f = fixture({ ...MOVE, up: section('- u') });
  f.check();
  f.put('bad', section('- forged [[A]]')); // never approved
  f.put('old', `${MOVE.old} [[up]]`);
  f.call('confirm', { node: 'up', basis: 'b', content: '- u2' }); // marks old
  return f;
}
const whole = (f) => ({
  files: ['root', 'A', 'B', 'good', 'bad', 'old'].map((n) => (fs.existsSync(f.at(n)) ? f.text(n) : null)),
  rows: f.sql('SELECT node,hash,chars,confirmed_hash,confirmed_basis,confirmed_at,unconfirmed,stale,stale_reason FROM wiki_nodes ORDER BY node'),
  links: f.sql('SELECT src,dst FROM wiki_links ORDER BY src,dst'),
});
const journals = (f) => fs.readdirSync(path.dirname(wikiDb(f.dir))).filter((n) => n.includes('journal'));
function moved(f) {
  assert.equal(fs.existsSync(f.at('A')), false);
  assert.match(f.text('B'), /^self \[\[B\]\] and \[\[B\]\]\n\n## 사용자 확정\n- me \[\[B\]\]\n\n<!-- 확정 2026-01-02 · 근거: ok · sha256:/);
  assert.equal(f.text('old'), 'see [[B]] and [[B]] `[[A]]` [[up]]');
  assert.equal(f.text('bad'), section('- forged [[B]]', { hash: hashOf('- forged [[A]]') })); // its seal is not made to fit
  const check = () => {
    assert.equal(f.row('A'), undefined);
    assert.deepEqual(f.state('B'), [hashOf('- me [[B]]'), 0, 0]);
    assert.deepEqual(f.state('good'), [hashOf('- by [[B]]'), 0, 0]);
    assert.deepEqual(f.state('bad'), ['', 1, 0]);
    assert.deepEqual(f.state('old'), ['', 0, 1]);
    assert.deepEqual([f.links('B'), f.links('old'), f.links('root')], [['B'], ['B', 'up'], ['B']]);
  };
  check();
  assert.doesNotMatch(f.check().text, /끊어진|파일 없음|A\b/);
  check();
  // As an index made from nothing but the files has it.
  for (const n of ['root', 'B', 'good', 'bad', 'old']) fs.utimesSync(f.at(n), 1e9, 1e9);
  f.check();
  check();
  assert.deepEqual(journals(f), []);
}

test('move: its own link, a link that was broken, approvals carried only where they stood, marks kept', () => {
  const f = moving();
  assert.match(f.call('move', { from: 'A', to: 'B' }), /^옮겼습니다: A → B\n참조를 고친 문서 4: bad, good, old, root\n함께 옮기지 않은 하위 문서 1: A\/low$/);
  moved(f);
  assert.throws(() => f.call('move', { from: 'A', to: 'B' }), /'A'이 없습니다/);
});

test('move refuses: a file already there, whatever it holds, the root, another wiki’s place', () => {
  const f = moving(), before = whole(f);
  fs.mkdirSync(f.at('x').slice(0, -3));
  f.put('root', '---\nbranch: zz\n---\n', 'task');
  for (const [args, why] of [
    [{ from: 'A', to: 'old' }, /이미 파일이 있습니다[\s\S]*A\.md[\s\S]*old\.md$/],
    [{ from: 'root', to: 'r2' }, /루트/],
    [{ from: 'A', to: 'root' }, /루트/],
    [{ from: 'A', to: 'task/n' }, /다른 위키/],
    [{ from: 'A', to: 'new/root' }, /다른 위키/],
    [{ from: 'A', to: '../B' }, /잘못된 문서 ID/],
    [{ from: 'A' }, /잘못된 문서 ID/],
  ])
    assert.throws(() => f.call('move', args), why);
  assert.deepEqual(whole(f), before);
});

// A process that moves A to B and dies at the removal of A: `when` before or after it.
const dying = (f, when) => {
  const code = `import fs from 'node:fs';
    import { callTool } from ${JSON.stringify(path.resolve('core/mcp.mjs'))};
    import { sessions } from ${JSON.stringify(path.resolve('core/sessions.mjs'))};
    const unlink = fs.unlinkSync;
    fs.unlinkSync = (file) => {
      if (!file.endsWith('wiki/A.md')) return unlink(file);
      if (${JSON.stringify(when)} === 'after') unlink(file);
      process.kill(process.pid, 'SIGKILL');
    };
    const dir = ${JSON.stringify(f.dir)};
    callTool(sessions(dir), 'wiki', { action: 'move', from: 'A', to: 'B' }, 'c', dir);`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(r.signal, 'SIGKILL', r.stderr);
};

test('move cut off before the old file is gone: put back whole, approvals and marks as they were, and it can be done again', () => {
  const f = moving(), before = whole(f);
  dying(f, 'before');
  assert.equal(f.text('old'), 'see [[B]] and [[B]] `[[A]]` [[up]]');
  assert.equal(journals(f).length, 1);
  f.check();
  assert.deepEqual(whole(f), before);
  assert.deepEqual(journals(f), []);
  f.call('move', { from: 'A', to: 'B' });
  moved(f);
});

test('move cut off after it: ended at the next index; a file someone changed in between is left alone', () => {
  const f = moving();
  dying(f, 'after');
  assert.equal(f.row('B'), undefined);
  assert.equal(f.check().text.includes('파일 없음'), false);
  moved(f);
  const g = moving();
  dying(g, 'before');
  g.put('old', 'rewritten');
  assert.match(g.check().text, /끊긴 이동\(A→B\)[^·]*그대로 두었습니다: old/);
  assert.deepEqual([g.text('old'), g.text('A'), fs.existsSync(g.at('B')), g.text('root')], ['rewritten', MOVE.A, false, MOVE.root]);
});

test('move that fails before the old file is gone is put back at once; an index that fails after it is told and ended later', () => {
  const f = moving(), before = whole(f), unlink = fs.unlinkSync;
  try {
    fs.unlinkSync = (file) => {
      if (file.endsWith('wiki/A.md')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return unlink(file);
    };
    assert.throws(() => f.call('move', { from: 'A', to: 'B' }), /되돌렸습니다: EACCES/);
    assert.deepEqual([whole(f), journals(f)], [before, []]);
    fs.unlinkSync = (file) => {
      unlink(file);
      if (!file.endsWith('wiki/A.md')) return;
      const db = new DatabaseSync(wikiDb(f.dir));
      db.exec("CREATE TRIGGER no BEFORE DELETE ON wiki_nodes BEGIN SELECT RAISE(ABORT, 'no'); END");
      db.close();
      throw Object.assign(new Error('gone all the same'), { code: 'ENOENT' });
    };
    assert.match(f.call('move', { from: 'A', to: 'B' }), /^옮겼습니다[\s\S]*경고: 파일은 옮겼지만 색인을/);
  } finally {
    fs.unlinkSync = unlink;
  }
  assert.equal(journals(f).length, 1);
  f.sql('DROP TRIGGER no');
  f.put('A', 'a new one under the old name'); // does not undo a move that was made
  f.check();
  assert.deepEqual([f.text('A'), fs.existsSync(f.at('B'))], ['a new one under the old name', true]);
  fs.rmSync(f.at('A'));
  f.check();
  moved(f);
});

test('read and pack: the documents above whole, the criteria referred to, with what is not approved or waits marked; the same each time', () => {
  const f = fixture({ root: 'ROOT [[z]]', c: 'C [[k2]] [[plain]]', 'c/d': 'D [[k1]] [[none]]', k1: section('- K1'), k2: section('- K2'), z: section('- Z'), plain: 'P', lost: '[[k1]]' });
  f.check();
  f.put('k1', section('- K1 changed'));
  f.call('confirm', { node: 'c', basis: 'b', content: '- CC' });
  const pack = f.call('pack', { node: 'c/d' });
  const order = ['===== root =====', '===== c =====', '===== c/d [재검토 필요: c 확정 변경', '===== k1 사용자 확정 [미승인 확정 변경]', '- K1 changed', '===== k2 사용자 확정 =====', '- K2', '(확정 2026-01-02 · 근거: ok)'].map((t) => pack.indexOf(t));
  assert.ok(order.every((at, i) => at >= 0 && (!i || at > order[i - 1])), `${order}\n${pack}`);
  assert.doesNotMatch(pack, /- Z|===== plain/);
  assert.equal(f.call('pack', { node: 'c/d' }), pack);
  assert.match(f.call('pack', { node: 'root' }), /ROOT \[\[z\]\]\n\n===== z 사용자 확정 =====\n- Z/);
  const read = f.call('read', { node: 'k1' });
  assert.match(read, /상태: [\d,]+자 · 마지막 확정 2026-01-02\(근거: ok\) · 미승인 확정 변경\n상위: root\n[\s\S]*이 문서를 참조한 문서 =====\n- c\/d\n- lost$/);
  assert.match(f.call('read'), /^# 위키 문서: root/);
  assert.throws(() => f.call('read', { node: 'c/dd' }), /비슷한 이름: c\/d/);
});

const tail = (f, host = 'claude') => JSON.parse(fs.readFileSync(tailFile(f.dir, host, 'c'), 'utf8'));
test('a notice: once for the same problems, only where its wiki is open, one dropped is not counted as given', () => {
  const f = fixture({ root: 'R [[gone]]' });
  f.store.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'c' });
  f.store.branch({ action: 'attach', branch: 'main', conversation_id: 'c' });
  f.put('root', '---\nbranch: job\n---\nT [[lost]]', 'task');
  const openWiki = () => f.store.openWiki('c'),
    end = () => endWiki(f.dir, ME, openWiki()),
    begin = (text = 'hi') => beginTurn(f.dir, { ...ME, text, openWiki }).notice;
  end();
  f.store.branch({ action: 'attach', branch: 'job', conversation_id: 'c' });
  assert.equal(begin(), '');
  assert.deepEqual([tail(f).notice, tail(f).told], [null, []]);
  end();
  assert.equal(begin('/compact'), ''); // waits for the next turn
  assert.match(begin(), /^head-context 위키 점검: 끊어진 링크 1: root→lost$/);
  end();
  assert.equal(begin(), '');
  f.store.branch({ action: 'attach', branch: 'main', conversation_id: 'c' });
  end();
  assert.match(begin(), /root→gone/);
  assert.deepEqual(tail(f).told.map((t) => t.wiki), ['task', '']);
  // Said at a start even when it was said before; nothing is left waiting.
  f.put('root', 'R [[gone]] [[gone2]]');
  end();
  assert.match(startWiki(f.dir, ME, openWiki()), /끊어진 링크 2/);
  assert.match(startWiki(f.dir, ME, openWiki()), /끊어진 링크 2/);
  assert.equal(tail(f).notice, null);
  end();
  assert.equal(begin(), '');
});

test('the lock held when a turn ends: put off, and done once when the next one starts; what is found once is not lost on the way', () => {
  const f = fixture({ root: 'R', a: section('- a') });
  const openWiki = () => f.store.openWiki('c');
  f.check();
  fs.rmSync(f.at('a'));
  const held = hold(wikiDb(f.dir)),
    from = Date.now();
  endWiki(f.dir, ME, openWiki());
  assert.ok(Date.now() - from < 2500);
  assert.equal(tail(f).wikiSyncPending, true);
  assert.equal(beginTurn(f.dir, { ...ME, openWiki }).notice, '');
  assert.equal(tail(f).wikiSyncPending, true);
  held.release();
  assert.match(beginTurn(f.dir, { ...ME, openWiki }).notice, /미승인 확정 변경: a\(파일 없음\)/);
  assert.equal(tail(f).wikiSyncPending, false);
  // Two ends, or an end and a start, before anyone was told.
  f.put('b', 'b');
  f.call('confirm', { node: 'b', basis: 'x', content: '- b' });
  fs.rmSync(f.at('b'));
  endWiki(f.dir, ME, openWiki());
  endWiki(f.dir, ME, openWiki());
  assert.match(startWiki(f.dir, ME, openWiki()), /b\(파일 없음\)/);
  assert.equal(startWiki(f.dir, ME, openWiki()), '');
});

// The hooks as the apps run them.
const run = (script, args, input, env) => {
  const r = spawnSync(process.execPath, [path.resolve('scripts', script), ...args], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env } });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  if (!r.stdout) return '';
  const out = JSON.parse(r.stdout);
  return out.hookSpecificOutput?.additionalContext ?? out.injectSteps.map((s) => s.systemMessage.systemMessage).join('\n\n');
};
const claude = (args, more) => (dir, source) => run('hook.mjs', args, { session_id: 'c', cwd: dir, source, ...more }, { CLAUDE_PROJECT_DIR: dir });
const codex = (args, more) => (dir, source) => run('codex-hook.mjs', args, { session_id: 'c', cwd: dir, source, ...more }, { HEAD_CONTEXT_CODEX_DATA: path.join(dir, 'data') });
const agy = (more) => (dir) => run('antigravity-hook.mjs', [], { conversationId: 'c', cwd: dir, lastUserInput: 'hi', ...more }, { PLUGIN_DATA: path.join(dir, 'data') });
const hosts = {
  claude: {
    start: (dir, source) => [['session'], ['pins', '1', '4'], ['recovery']].map((args) => claude(args, { hook_event_name: 'SessionStart' })(dir, source)).join('\n\n'),
    begin: claude(['radar'], { hook_event_name: 'UserPromptSubmit', prompt: 'hi' }),
    end: claude(['turn-end'], { hook_event_name: 'Stop', last_assistant_message: 'x' }),
    sources: ['startup', 'compact', 'clear', 'resume'],
  },
  codex: {
    start: codex(['start'], { hook_event_name: 'SessionStart' }),
    begin: codex(['inbox'], { hook_event_name: 'UserPromptSubmit', prompt: 'hi' }),
    end: codex(['stop'], { hook_event_name: 'Stop', last_assistant_message: 'x' }),
    sources: ['startup', 'compact', 'clear', 'resume'],
  },
  antigravity: {
    start: agy({ hookEventName: 'SessionStart' }),
    begin: agy({ hookEventName: 'PreInvocation', invocationNum: 0 }),
    end: agy({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }),
    sources: ['startup'],
  },
};
for (const [host, h] of Object.entries(hosts))
  test(`${host} hooks: every start puts the root in and says what is wrong; a turn's end keeps it for the next turn, once`, () => {
    const f = fixture({ root: 'ROOT-TEXT [[gone]]' });
    sessions(f.dir, { host }).load({ name: 'demo', conversation_id: 'c' });
    fs.rmSync(tailFile(f.dir, host, 'c'));
    for (const source of h.sources) {
      const text = h.start(f.dir, source);
      assert.match(text, /위키 점검: 끊어진 링크 1: root→gone/, source);
      // Seen since the start before: a resume does not repeat the root.
      assert.equal(text.split('ROOT-TEXT').length - 1, source === 'resume' ? 0 : 1, source);
      if (source === 'compact') assert.match(text, /위에 들어온 context\.md와 위키 루트가 최신이다/);
    }
    h.end(f.dir);
    assert.equal(h.begin(f.dir), '');
    f.put('root', 'ROOT-TEXT [[gone]] [[gone2]]');
    assert.equal(h.end(f.dir), '');
    assert.match(h.begin(f.dir), /^head-context 위키 점검: 끊어진 링크 2: root→gone, root→gone2$/);
    h.end(f.dir);
    assert.equal(h.begin(f.dir), '');
  });

test('load and the growth notice: the root as it is now; a long one to its first 1,800 characters with its path', () => {
  const f = fixture({ root: `ROOT-TEXT ${'가'.repeat(1700)}` });
  f.store.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'c' });
  f.put('root', `---\nbranch: job\n---\nTASK-TEXT [[gone]] ${'가'.repeat(2000)}END`, 'task');
  const loaded = f.store.load({ name: 'demo', conversation_id: 'c' });
  assert.match(loaded, /===== wiki\/task\/root\.md =====[\s\S]*TASK-TEXT[\s\S]*위키 점검: root 2,\d+자\(권장 1,800자\) · 끊어진 링크 1/);
  assert.doesNotMatch(loaded, /ROOT-TEXT/);
  const grown = f.store.growthNotice({ conversation_id: 'c', grown: 100000 });
  assert.match(grown, /## 열린 위키의 루트: wiki\/task\/root\.md\n---[\s\S]*TASK-TEXT[\s\S]*\n…\(뒷부분 생략 — 전문: [^\n]*wiki\/task\/root\.md\)$/);
  assert.doesNotMatch(grown, /END/);
  f.store.load({ name: 'demo', branch: 'main', conversation_id: 'c' });
  assert.match(f.store.growthNotice({ conversation_id: 'c', grown: 100000 }), /ROOT-TEXT 가+$/);
});
