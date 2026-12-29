import { COURSE, DRAFT, beforeContracts } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessions } from '../core/sessions.mjs';
import { contractDoc, readCourse } from '../core/branch-doc.mjs';
import * as T from '../core/tf.mjs';
import { actions, deps } from './tf.mjs';

// The contract of a subcontracted track, from the calls both sides make: `mgr` manages `up`; `W` (and whoever a test
// names) takes a track of the work session s1.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
deps.startNew = () => null;
deps.startClosers = () => {};
const TAKEN = { output: '맡은 쪽의 아웃풋', words: '맡은 쪽의 말씀', unknown: '맡은 쪽이 모르는 것', exclusions: '맡은 쪽이 뺀 것' };
const GIVEN = { output: '비밀 아웃풋', words: '비밀 말씀', unknown: '비밀 모름', exclusions: '비밀 제외' };
const MERGED = { output: '합친 아웃풋', words: '합친 말씀', unknown: '합친 모름', exclusions: '합친 제외' };
function team() {
  const dir = fs.mkdtempSync(path.join(root, 'contract-'));
  fs.mkdirSync(path.join(dir, '.head'));
  fs.writeFileSync(
    path.join(dir, '.head/config.json'),
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  let clock = Date.now() - 600000;
  const s = sessions(dir, { host: 'claude', now: () => (clock += 1000) }),
    folder = path.join(dir, '.head/sessions/s1');
  s.create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'mgr' });
  const file = (...parts) => path.join(folder, ...parts),
    read = (...parts) => fs.readFileSync(file(...parts), 'utf8');
  const t = {
    dir,
    s,
    do: (id, action, o = {}) => actions[action]({ host: 'claude', id, project: dir }, o, []),
    branch: (id, action, branch, o = {}) => s.branch({ action, branch, ...o, conversation_id: id }),
    save: (id, branch, o = { next: 'n' }) =>
      s.save({ branch, files: [], summary: `일 ${clock}`, history: '본문', ...o, conversation_id: id }),
    // A branch the conversation declared itself.
    open: (id, branch, o = {}) => {
      s.load({ name: 's1', conversation_id: id });
      t.branch(id, 'create', branch, { goal: branch, problem: 'P', ...COURSE, ...o });
    },
    // A new track, and the conversation started there.
    spawn: (branch, o = {}, by = 'mgr') => t.start(branch, { session: 's1', branch, prompt: `${branch} 설명`, ...o }, by),
    again: (branch, prompt = '이어') => t.start(branch, { role: branch, prompt }),
    start: (branch, o, by = 'mgr') => {
      const said = t.do(by, 'spawn', o),
        line = t.lines().find((m) => m.branch === branch && m.slot);
      T.hookText(dir, { host: 'claude', id: line.id, slot: `${line.tf}/${line.slot}` });
      s.load({ name: 's1', branch, conversation_id: line.id });
      return { id: line.id, said };
    },
    lines: () => T.allTfs(dir).flatMap((tf) => tf.members.map((m) => ({ ...m, tf: tf.name }))),
    contract: (branch) => JSON.parse(read('contracts', branch, 'contract.json')),
    has: (branch) => fs.existsSync(file('contracts', branch, 'contract.json')),
    doc: (branch) => read('branches', `${branch}.md`),
    edit: (branch, from, to) => {
      assert.ok(t.doc(branch).includes(from), from);
      fs.writeFileSync(file('branches', `${branch}.md`), t.doc(branch).replace(from, () => to));
    },
    file,
    read,
    // Every byte of the work session and the rosters.
    all: () =>
      ['.head/sessions', '.head/tf']
        .flatMap((d) => fs.readdirSync(path.join(dir, d), { recursive: true }).map((f) => path.join(dir, d, f)))
        .filter((f) => fs.statSync(f).isFile() && !/board\.(js|html)$/.test(f))
        .sort()
        .map((f) => [f, fs.readFileSync(f, 'utf8')]),
    refuse: (run, re) => {
      const before = t.all();
      assert.throws(run, re);
      assert.deepEqual(t.all(), before);
    },
  };
  t.do('mgr', 'promote', { name: 'up' });
  return t;
}
const NEW = { goal: 'G', problem: 'P', ...GIVEN };
const { output: _output, ...THREE } = GIVEN;
const code = (value) => (e) => (assert.equal(e.code, value, e.message), true);

test('a branch there already begins a contract however it is subcontracted, and its document stays; a line from before contracts gets none', () => {
  const t = team();
  for (const id of ['A', 'B', 'C']) t.open(id, id, { output: `${id}의 아웃풋`, input: '옛 인풋', course: '옛 과정' });
  t.refuse(() => t.do('mgr', 'add', { conversation: 'claude:A' }), code('E79'));
  t.do('mgr', 'add', { conversation: 'claude:A', ...THREE });
  t.do('B', 'join', { name: 'up' });
  t.save('C', 'C');
  t.spawn('C', THREE);
  for (const id of ['A', 'B', 'C']) {
    const { given, existing, taken } = t.contract(id);
    assert.deepEqual([given.output, given.from, existing, taken], [`${id}의 아웃풋`, 'document', true, null], id);
    assert.equal(given.words, id === 'B' ? '' : GIVEN.words);
    const { output, material, course } = readCourse(t.doc(id));
    assert.deepEqual([output, material, course], [`${id}의 아웃풋`, '옛 인풋', '옛 과정'], id);
    assert.match(t.doc(id), /^계약: 합의 전 · 각자 적는 중/m);
  }
  assert.equal(t.read('contracts', 'C', 'briefing.md'), 'C 설명\n');
  beforeContracts(t.dir);
  t.do('mgr', 'wait', { role: 'A', discard: true });
  const { id } = t.again('A');
  assert.equal(t.has('A'), false);
  t.save(id, 'A');
  t.save(id, 'A', { recap: '끝' });
  assert.equal(t.lines().find((m) => m.branch === 'A').closing.kind, 'end');
});

test('a track that ended begins a new contract when it is subcontracted again, the one before kept', () => {
  const t = team();
  t.spawn('T', NEW);
  const file = t.file('contracts', 'T', 'contract.json');
  fs.writeFileSync(file, JSON.stringify({ ...t.contract('T'), ended: { by: 'claude:x', at: '2026-12-01T00:00:00Z' } }));
  const was = t.read('contracts', 'T', 'contract.json');
  t.do('mgr', 'remove', { keep: 'T' });
  t.spawn('T', { ...GIVEN, output: '새 아웃풋', prompt: '새 설명' });
  assert.equal(t.read('contracts', 'T', 'contract-1.json'), was);
  assert.deepEqual([t.contract('T').ended, t.contract('T').given.output], [null, '새 아웃풋']);
  assert.match(t.read('contracts', 'T', 'briefing.md'), /^T 설명\n\n--- \d{4}-\d\d-\d\d에 더한 설명 ---\n\n새 설명\n$/);
});
