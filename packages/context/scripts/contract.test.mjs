import { COURSE, DRAFT, beforeContracts } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessions } from '../core/sessions.mjs';
import { readCourse } from '../core/branch-doc.mjs';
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
    merge: (id, branch, o = {}) => t.branch(id, 'merge', branch, { ...MERGED, differences: '없음', ...o }),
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
  t.do('mgr', 'vacate', { role: 'A', discard: true });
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

test('the first merge keeps the material and the course of a branch there before; the output edited reopens the agreement, the course and the material do not', () => {
  const t = team();
  t.open('A', 'A', { output: '옛 아웃풋', input: '옛 인풋\n**과정 같은 줄**', course: '옛 과정' });
  t.do('mgr', 'add', { conversation: 'claude:A', ...THREE });
  t.branch('A', 'create', 'A', TAKEN);
  t.merge('A', 'A');
  const now = readCourse(t.doc('A'));
  assert.deepEqual([now.output, now.material, now.course], [MERGED.output, '옛 인풋\n**과정 같은 줄**', '옛 과정']);
  t.do('mgr', 'contract', { role: 'A', agree: '1' });
  const stage = () => t.s.contractOf({ session: 's1', branch: 'A' }).state.stage;
  t.edit('A', '옛 과정', '새 과정\n둘째');
  t.edit('A', '옛 인풋', '더 볼 것');
  assert.equal(stage(), 'agreed');
  for (const key of ['output', 'words', 'exclusions']) {
    t.edit('A', MERGED[key], '손으로 고침');
    assert.equal(stage(), 'merge', key);
    t.edit('A', '손으로 고침', MERGED[key]);
    assert.equal(stage(), 'agreed', key);
  }
  t.edit('A', '**하지 않을 것**\n', '');
  assert.equal(stage(), 'merge');
});

test('only the last merged contract is agreed on, by its number; reopened, the same text is merged and agreed on again', () => {
  const t = team(),
    { id } = t.spawn('T', NEW);
  t.refuse(() => t.do('mgr', 'contract', { role: 'T', agree: '1' }), code('E78'));
  t.branch(id, 'create', 'T', { ...TAKEN, course: '과정' });
  t.refuse(() => t.do('mgr', 'contract', { role: 'T', output: '늦음' }), code('E76'));
  t.merge(id, 'T');
  t.merge(id, 'T', { output: '고친 합친 아웃풋' });
  t.refuse(() => t.do('mgr', 'contract', { role: 'T', agree: '1' }), code('E77'));
  t.edit('T', '고친 합친 아웃풋', '손으로 고침');
  t.refuse(() => t.do('mgr', 'contract', { role: 'T', agree: '2' }), code('E77'));
  t.edit('T', '손으로 고침', '고친 합친 아웃풋');
  t.do('mgr', 'contract', { role: 'T', agree: '2' });
  assert.match(t.doc('T'), /^계약: 합의됨 \(\d{4}-\d\d-\d\d, 합친 글 2\)$/m);
  t.do('mgr', 'contract', { role: 'T', reopen: '바뀜' });
  assert.match(t.doc('T'), /^계약: 합의 전 · 합의가 풀림: 바뀜$/m);
  t.merge(id, 'T', { output: '고친 합친 아웃풋' });
  t.do('mgr', 'contract', { role: 'T', agree: '3' });
  assert.deepEqual([t.contract('T').reopened, t.contract('T').merged.length], [null, 3]);
});

test('at each stage: what a save, the closing save and a new subcontract come to, and a refusal writes nothing', () => {
  const t = team();
  t.open('other', 'other');
  const { id } = t.spawn('T', NEW);
  t.do(id, 'promote', { name: 'low' });
  const below = () => {
    t.refuse(() => t.do(id, 'spawn', { session: 's1', branch: 'S', prompt: 'x', ...NEW }), code('E74'));
    t.refuse(() => t.do(id, 'add', { conversation: 'claude:other', ...THREE }), code('E74'));
    t.refuse(() => t.do('other', 'join', { name: 'low' }), code('E74'));
  };
  const stage = (re) => {
    t.refuse(() => t.save(id, 'T', { recap: '끝' }), re);
    below();
  };
  t.refuse(() => t.save(id, 'T'), /글도 물음도 없어 기록하지 않았습니다/);
  stage(/합의 전\(각자 적는 중\)이라 마감하지/);
  t.branch(id, 'ask', 'T', { question: '무엇?', holds: '그것' });
  t.save(id, 'T');
  t.branch(id, 'create', 'T', { ...TAKEN, course: '과정' });
  t.save(id, 'T');
  stage(/맡은 쪽이 합칠 차례[^]*merge를 부르세요/);
  t.merge(id, 'T');
  t.save(id, 'T');
  stage(/맡긴 쪽이 답할 차례[^]*관리자\(claude:mgr\)의 답을 기다립니다/);
  t.do('mgr', 'contract', { role: 'T', disagree: '아니다' });
  stage(/맡은 쪽이 합칠 차례/);
  t.merge(id, 'T');
  t.do('mgr', 'contract', { role: 'T', agree: '2' });
  t.refuse(() => t.save(id, 'T', { recap: '끝' }), /물음이 1개 있어 마감하지 않았습니다: 1\. 무엇\?/);
  // Reopened, a new subcontract goes on and the closing save waits.
  t.do('mgr', 'contract', { role: 'T', reopen: '바뀐 것' });
  assert.match(t.do(id, 'add', { conversation: 'claude:other', ...THREE }), /풀려 있습니다: 바뀐 것\. 바뀐 부분에 걸린 하청이면 주지 마세요/);
  t.refuse(() => t.save(id, 'T', { recap: '끝' }), /합의 전/);
  t.do(id, 'close', { all: 'keep' });
  t.merge(id, 'T');
  t.do('mgr', 'contract', { role: 'T', agree: '3' });
  t.do('mgr', 'contract', { role: 'T', answer: '1', text: '이것' });
  t.save(id, 'T', { recap: '끝' });
  assert.equal(t.contract('T').ended.by, `claude:${id}`);
});

test('another manager and another conversation on the track go on with the contract as it stands', () => {
  const t = team(),
    { id } = t.spawn('T', NEW);
  t.branch(id, 'create', 'T', { ...TAKEN, course: '과정' });
  T.hookText(t.dir, { host: 'claude', id: 'mgr2', previous: ['mgr'] });
  t.do('mgr2', 'vacate', { role: 'T', discard: true });
  const next = t.start('T', { role: 'T', prompt: '이어' }, 'mgr2').id;
  t.refuse(() => t.merge(id, 'T'), new RegExp(`다른 대화\\(claude:${next}\\)가 맡고`));
  t.merge(next, 'T');
  t.do('mgr2', 'contract', { role: 'T', agree: '1' });
  t.save(next, 'T', { recap: '끝' });
  assert.deepEqual([t.contract('T').taken.by, t.contract('T').merged[0].answer.by], [`claude:${id}`, 'claude:mgr2']);
});

test('a conversation that left the track neither closes nor abandons it under the one on its line; its record is taken', () => {
  const t = team(),
    { id: old } = t.spawn('T', NEW);
  t.do('mgr', 'vacate', { role: 'T', discard: true });
  const { id } = t.again('T');
  t.branch(id, 'create', 'T', { ...TAKEN, course: '과정' });
  t.merge(id, 'T');
  t.do('mgr', 'contract', { role: 'T', agree: '1' });
  t.refuse(
    () => t.save(old, 'T', { recap: '끝' }),
    new RegExp(`다른 대화\\(claude:${id}\\)가 맡고 있어 마감하지 않았습니다\\. 남길 기록이면 next를 주어`),
  );
  t.refuse(
    () => t.branch(old, 'abandon', 'T', { reason: '그만' }),
    new RegExp(`다른 대화\\(claude:${id}\\)가 맡고 있어 중단하지 않았습니다`),
  );
  t.save(old, 'T');
  t.save(id, 'T', { recap: '끝' });
  assert.equal(t.contract('T').ended.by, `claude:${id}`);
});

test('a conversation let go before the agreement saves and ends; a resting line is still held to its contract', () => {
  const t = team();
  for (const id of ['A', 'B']) {
    t.open(id, id);
    t.do('mgr', 'add', { conversation: `claude:${id}`, ...THREE });
  }
  t.do('mgr', 'remove', { keep: 'A' });
  t.save('A', 'A');
  t.save('A', 'A', { recap: '끝' });
  t.do('mgr', 'vacate', { role: 'B', discard: true });
  t.refuse(() => t.save('B', 'B'), /글도 물음도 없어/);
  // One from before contracts, still on its line.
  t.open('C', 'C');
  t.do('mgr', 'add', { conversation: 'claude:C', ...THREE });
  fs.rmSync(t.file('contracts', 'C'), { recursive: true });
  t.save('C', 'C');
  t.save('C', 'C', { recap: '끝' });
  assert.equal(t.has('C'), false);
});

test('nothing shows what the one who subcontracted wrote before the other side is in, nor the member\'s side to a manager that has not written its own', () => {
  const t = team();
  t.open('J', 'J', { output: '보이는 아웃풋' });
  t.open('A', 'A', { output: '보이는 아웃풋' });
  const { id, said } = t.spawn('T', NEW),
    old = t.spawn('A', { ...THREE });
  t.do('J', 'join', { name: 'up' });
  t.branch('J', 'create', 'J', TAKEN);
  const files = fs
    .readdirSync(path.join(t.dir, '.head'), { recursive: true })
    .filter((f) => !f.includes('contracts') && fs.statSync(path.join(t.dir, '.head', f)).isFile())
    .map((f) => [f, fs.readFileSync(path.join(t.dir, '.head', f), 'latin1')]);
  assert.ok(files.some(([f]) => /state[/\\]turn[/\\]new-/.test(f)) && files.some(([f]) => f.endsWith('board.js')));
  const shown = [
    said,
    old.said,
    ...[id, old.id].flatMap((who) => [
      T.hookText(t.dir, { host: 'claude', id: who }),
      t.s.load({ name: 's1', conversation_id: who }),
      t.branch(who, 'attach', who === id ? 'T' : 'A'),
      t.branch(who, 'contract', who === id ? 'T' : 'A'),
      t.do(who, 'status'),
      t.s.inspect({ action: 'find', query: '비밀', branch: null, conversation_id: who }),
    ]),
    T.radarText(T.radarRows(t.dir, T.allTfs(t.dir)[0])),
    t.do('mgr', 'status'),
  ];
  const secret = Buffer.from('비밀').toString('latin1');
  for (const [f, text] of files) assert.ok(!text.includes(secret), f);
  for (const text of shown) assert.doesNotMatch(text, /비밀/);
  // The member's side, before the manager wrote its own: kept from the manager, also one that goes on the branch.
  t.s.load({ name: 's1', branch: 'J', conversation_id: 'mgr' });
  for (const text of [t.do('mgr', 'contract', { role: 'J' }), t.branch('mgr', 'contract', 'J'), t.do('mgr', 'status'), t.doc('J')])
    assert.doesNotMatch(text, /맡은 쪽의 (아웃풋|말씀)|맡은 쪽이 (모르는|뺀) 것/);
  assert.match(t.do('mgr', 'contract', { role: 'J', ...THREE }), /이제 두 글이 모두 보입니다/);
  assert.match(t.do('mgr', 'contract', { role: 'J' }), /맡은 쪽의 아웃풋/);
  assert.match(t.branch('J', 'contract', 'J'), /비밀 말씀/);
});

test('a track that ended, subcontracted again: the description of now comes first and the old ones and the old output are marked so; what the other side wrote is not shown before this one hands in its own', () => {
  const t = team(),
    old = () => `--- 끝난 일의 설명 (${new Date().getFullYear()}-..-..에 끝남. 지금 일의 설명이 아님) ---`,
    briefing = () => t.read('contracts', 'T', 'briefing.md').replace(/\d{4}-\d\d-\d\d/g, (day) => `${day.slice(0, 4)}-..-..`),
    finish = (id, output) => {
      t.branch(id, 'create', 'T', { ...TAKEN, course: '과정' });
      t.merge(id, 'T', { output });
      t.do('mgr', 'contract', { role: 'T', agree: String(t.contract('T').merged.at(-1).n) });
      t.save(id, 'T', { recap: '끝' });
      t.do('mgr', 'remove', { close: 'T', discard: true });
    };
  finish(t.spawn('T', NEW).id, '옛 아웃풋');
  const { id } = t.spawn('T', { ...GIVEN, output: '비밀 새 아웃풋', prompt: '새 설명' });
  assert.equal(briefing(), `새 설명\n\n${old()}\n\nT 설명\n`);
  assert.match(t.doc('T'), /^\*\*끝난 일의 아웃풋\(지금 것이 아님\)\*\*\n옛 아웃풋$/m);
  for (const row of ['끝난 일의 사용자 말씀(지금 것이 아님):', '끝난 일의 아직 모르는 것(지금 것이 아님):', '**끝난 일의 하지 않을 것(지금 것이 아님)**', '**끝난 일의 과정(지금 것이 아님)**'])
    assert.ok(t.doc('T').includes(`\n${row}\n`), row);
  assert.doesNotMatch(t.doc('T'), /^(\*\*(아웃풋|하지 않을 것|과정)\*\*|사용자 말씀:|아직 모르는 것:|처음 받은 설명: .*)$/m);
  assert.match(t.doc('T'), /^이번에 받은 설명\(맨 앞\): /m);
  t.refuse(() => t.branch(id, 'create', 'T', TAKEN), /course로 새로/);
  const told = [T.hookText(t.dir, { host: 'claude', id }), t.branch(id, 'contract', 'T'), t.s.load({ name: 's1', branch: 'T', conversation_id: id })].join('\n');
  assert.doesNotMatch(told + t.doc('T') + briefing(), /비밀/);
  assert.match(told, /이번에 받은 설명은/);
  assert.doesNotMatch(told, /맡긴 쪽이 이번에 적은 것이 지금 것입니다/);
  assert.match(t.branch(id, 'create', 'T', { ...TAKEN, course: '새 과정' }), /맡긴 쪽이 이번에 적은 것이 지금 것입니다[^]*비밀 새 아웃풋/);
  t.merge(id, 'T', { output: '새 아웃풋' });
  const { output, course } = readCourse(t.doc('T'));
  assert.deepEqual([output, course], ['새 아웃풋', '새 과정']);
  assert.doesNotMatch(t.doc('T'), /옛 아웃풋|끝난 일의|^과정$/m);
  // What the document said before is in the contract.
  const before = t.contract('T').again['끝난 일의 문서(지금 것이 아님)'];
  assert.deepEqual([before.output, before.course], ['옛 아웃풋', '과정']);
  // One more said of the same work stays with it, and a third time puts another in front.
  t.do('mgr', 'vacate', { role: 'T', discard: true });
  t.again('T', '더할 말');
  assert.equal(briefing(), `새 설명\n\n--- ${new Date().getFullYear()}-..-..에 더한 설명 ---\n\n더할 말\n\n${old()}\n\nT 설명\n`);
  t.do('mgr', 'remove', { close: 'T', end: '끝남', reason: '다 됨', discard: true });
  t.spawn('T', { ...GIVEN, prompt: '셋째' });
  assert.match(briefing(), /^셋째\n\n--- 끝난 일의 설명 [^\n]*\n\n새 설명\n[^]*더할 말\n\n--- 끝난 일의 설명 [^\n]*\n\nT 설명\n$/);
});
