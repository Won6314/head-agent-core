import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sessions } from '../core/sessions.mjs';
import { withGraph, checkpointId, resolveRef } from '../core/graph.mjs';
import { branchBlocks } from '../core/history.mjs';
import { branchText, branchHeader, editBlock, withStatus, withRecap } from '../core/branch-format.mjs';
import { entry } from '../core/storage.mjs';
const root = process.env.HEAD_CONTEXT_TEST_ROOT;
const setup = (text = '') => {
  const dir = fs.mkdtempSync(path.join(root, 'single-')),
    folder = path.join(dir, '.head/sessions/S'),
    file = path.join(folder, 'history.md');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'context.md'), '# S\n\n방향');
  if (text) fs.writeFileSync(file, text);
  return { dir, folder, file };
};
const at = (minute) => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();
const rec = (minute, stem, extra = {}) =>
  entry({ summary: `${stem} ${minute}`, history: '본문', stem, timestamp: at(minute), ...extra });
const open = (name, minute, parent = 'main', anchor = null) =>
  `\n\n${branchText({ name, label: name, session: 'S', parent, anchor: anchor === null ? null : at(anchor), anchorId: anchor === null ? '' : checkpointId('S', parent, at(anchor)), started: at(minute) })}`;

test('one file, several lines: IDs, order and repeated times count within their own branch', () => {
  const text =
    rec(0, 'main') +
    open('A', 1, 'main', 0) +
    rec(1, 'A') +
    open('B', 1, 'A', 1) +
    rec(1, 'B') +
    rec(1, 'main') +
    rec(1, 'A');
  const { dir } = setup(text);
  withGraph(dir, (g) => {
    assert.deepEqual(g.errors, []);
    const ids = (stem) => g.own('S', stem).map((r) => [r.id, r.seq]);
    assert.deepEqual(ids('main'), [
      [checkpointId('S', 'main', at(0)), 0],
      [checkpointId('S', 'main', at(1)), 1],
    ]);
    assert.deepEqual(ids('A'), [
      [checkpointId('S', 'A', at(1)), 0],
      [checkpointId('S', 'A', at(1), 2), 1],
    ]);
    assert.deepEqual(
      g.lineage('S', 'B').map((r) => r.stem),
      ['main', 'A', 'B'],
    );
  });
});

test('an edited declaration changes only itself; every other byte of the file stays', () => {
  const text = `머리말\n${rec(0, 'main')}${open('A', 1, 'main', 0)}${rec(1, 'A', { history: '상태처럼 보이는 본문' })}${open('B', 2)}`;
  const closed = editBlock(text, 'A', (b) => withStatus(withRecap(b, '$& 정리\n\n## 2026년 정리'), '끝남'));
  const [a, b] = branchBlocks(closed).map((x) => branchHeader(x.body));
  assert.deepEqual([a.status, a.recap, b.status], ['끝남', '$& 정리\n\n## 2026년 정리', '열림']);
  assert.equal(closed.replace(branchBlocks(closed)[0].body, ''), text.replace(branchBlocks(text)[0].body, ''));
  const again = editBlock(closed, 'A', (b) => withStatus(withRecap(b, '새 정리'), '끝남'));
  assert.equal(branchHeader(branchBlocks(again)[0].body).recap, '새 정리');
  assert.throws(() => editBlock(text, 'none', (x) => x), /선언을 읽지 못했습니다/);
});

test('a branch declared twice is a read error of that session and is not written; the others go on', () => {
  const { dir, file } = setup(open('A', 0) + rec(0, 'A') + open('A', 1));
  sessions(dir).create({ name: 'fine', context: 'x', conversation_id: 'c' });
  withGraph(dir, (g) => {
    assert.deepEqual(
      g.errors.map((e) => [e.name, e.error]),
      [['S', '작업 브랜치 선언 중복: A']],
    );
    assert.deepEqual(g.names(), ['S', 'fine']);
  });
  const s = sessions(dir),
    before = fs.readFileSync(file, 'utf8');
  s.load({ name: 'S', conversation_id: 'd' });
  assert.throws(
    () => s.save({ branch: null, summary: 'x', history: 'y', files: [], conversation_id: 'd' }),
    /작업 브랜치 선언 중복: A/,
  );
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('merge edges: with or without the old 기록 line, on any branch; never for a name that is no branch', () => {
  const merged = (minute, stem, branch, extra) => rec(minute, stem, { status: '끝남', branch, ...extra });
  const { dir } = setup(
    open('A', 0) +
      rec(0, 'A') +
      open('B', 1, 'A', 0) +
      rec(1, 'B') +
      merged(2, 'A', 'B') +
      merged(3, 'main', 'A', { record: 'work/A/history.md' }) +
      merged(4, 'main', 'A', { record: 'work/other/history.md' }) +
      merged(5, 'main', 'gone'),
  );
  const edges = withGraph(dir, (g) => g.db.prepare("SELECT src,dst FROM edges WHERE kind='merge' ORDER BY src").all());
  assert.deepEqual(
    edges.map((e) => [e.src, e.dst]),
    [
      ['stem:S/A', checkpointId('S', 'main', at(3))],
      ['stem:S/B', checkpointId('S', 'A', at(2))],
    ],
  );
});

test('paths: a converted branch file leads to history.md only when declared there; a branch folder gives only what lies in it', () => {
  const { dir, folder, file } = setup(
    open('A', 0) +
      rec(0, 'A', {
        history: '`notes.md` `./sub/a.md` [x](../../work/2026-12/x.md) `./../B/n.md` [up](work/2026-12/x.md)',
      }) +
      rec(1, 'main', { history: '`notes.md` `work/A/history.md` `work/오타/history.md`' }),
  );
  for (const f of ['work/A/notes.md', 'work/A/sub/a.md', 'work/B/n.md', 'work/2026-12/x.md']) {
    fs.mkdirSync(path.dirname(path.join(folder, f)), { recursive: true });
    fs.writeFileSync(path.join(folder, f), 'x');
  }
  assert.equal(resolveRef('work/A/history.md', [folder]), file);
  assert.equal(resolveRef(path.join(folder, 'work/A/history.md'), ['/']), file);
  assert.equal(resolveRef('work/오타/history.md', [folder]), null);
  assert.equal(resolveRef('work/A/other.md', [folder]), null);
  const points = (id) =>
    withGraph(dir, (g) =>
      g.db
        .prepare("SELECT dst FROM edges WHERE src=? AND kind='points' ORDER BY dst")
        .all(id)
        .map((e) => path.relative(folder, e.dst.slice(5))),
    );
  assert.deepEqual(points(checkpointId('S', 'A', at(0))), ['work/2026-12/x.md', 'work/A/notes.md', 'work/A/sub/a.md']);
  assert.deepEqual(points(checkpointId('S', 'main', at(1))), ['history.md']);
});

test('random edits: the index after each edit equals one built again', () => {
  const capture = (dir, files) =>
    withGraph(
      dir,
      (g) => ({
        nodes: g.db.prepare("SELECT * FROM nodes WHERE kind<>'file' ORDER BY id").all(),
        edges: g.db.prepare('SELECT * FROM edges ORDER BY src,dst,kind').all(),
      }),
      files,
    );
  for (const first of [1, 2, 3, 4]) {
    const { dir, file } = setup();
    let seed = first,
      minute = 0;
    const pick = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), (seed >> 8) % n);
    const items = [];
    const make = () => {
      const names = items.filter((i) => i.name).map((i) => i.name);
      minute++;
      if (pick(4) === 0 && names.length < 4) {
        const name = ['A', 'B', 'C', 'D'].find((n) => !names.includes(n)),
          parent = names.length && pick(2) ? names[pick(names.length)] : 'main',
          last = items.filter((i) => i.stem === parent).at(-1);
        return { name, text: open(name, minute, parent, last ? last.minute : null) };
      }
      const stem = names.length && pick(3) ? names[pick(names.length)] : 'main',
        merged = names.length && pick(5) === 0 ? { status: '끝남', branch: names[pick(names.length)] } : {};
      return { stem, minute, text: rec(minute, stem, { history: '본문 `context.md`', ...merged }) };
    };
    for (let i = 0; i < 60; i++) {
      const kind = items.length < 3 ? 0 : pick(10);
      if (kind < 7) items.push(make());
      else if (kind === 7) items.splice(pick(items.length), 1);
      else if (kind === 8) items.splice(pick(items.length), 0, ...items.splice(pick(items.length), 1));
      else {
        const item = items[pick(items.length)];
        item.text = item.name
          ? item.text.replace(/상태: .*/, `상태: ${['열림', '끝남', '중단'][pick(3)]}`)
          : item.text.replace('본문', `본문${i}`);
      }
      fs.writeFileSync(file, items.map((x) => x.text).join(''));
      const updated = capture(dir, [file]);
      fs.unlinkSync(path.join(dir, '.head/index-v7.sqlite'));
      assert.deepEqual(updated, capture(dir, []), `seed ${first} step ${i}`);
    }
  }
});
