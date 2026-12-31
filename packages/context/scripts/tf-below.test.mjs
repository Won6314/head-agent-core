import { COURSE, DRAFT, beforeContracts } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessions } from '../core/sessions.mjs';
import * as T from '../core/tf.mjs';
import { startReport, endReport } from '../core/self-report.mjs';
import { actions, deps } from './tf.mjs';

// A TF below a track of another: `mgr` manages `upper`, whose line `T` (s1/T) has `M` on it; M opens `lower`, whose line
// `S` (s1/S) has `W` on it. Each conversation has saved on its branch and ended its turn with nothing running.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
deps.startNew = () => null;
deps.startClosers = () => {};
function team({ lower = true } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'below-'));
  fs.mkdirSync(path.join(dir, '.head'));
  fs.writeFileSync(
    path.join(dir, '.head/config.json'),
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  let clock = Date.now() - 60000;
  const s = sessions(dir, { host: 'claude', now: () => (clock += 1000) });
  s.create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'mgr' });
  const file = (name) => path.join(dir, '.head/tf', name, 'tf.json');
  const t = {
    dir,
    s,
    who: (id) => ({ host: 'claude', id, project: dir }),
    read: (name) => JSON.parse(fs.readFileSync(file(name), 'utf8')),
    put: (name, change) => {
      const tf = t.read(name);
      change(tf);
      fs.writeFileSync(file(name), JSON.stringify(tf));
    },
    row: (name = 'upper') => t.read(name).members[0],
    manager: () => T.managerOf(T.allTfs(dir), t.read('lower'))?.id ?? null,
    // The conversation is on its branch with its work saved and its turn over. aim: { ongoing } for a standing branch.
    on: (id, branch, aim = { goal: branch }) => {
      const transcript = path.join(dir, `${id}.jsonl`);
      fs.writeFileSync(transcript, '');
      s.note(id, { transcript_path: transcript });
      s.load({ name: 's1', conversation_id: id });
      if (s.view('s1').branches.some((b) => b.name === branch)) s.load({ name: 's1', branch, conversation_id: id });
      else s.branch({ action: 'create', branch, ...aim, problem: 'P', ...COURSE, conversation_id: id });
      s.save({ branch, files: [], summary: `저장 ${clock}`, history: 'x', next: 'n', conversation_id: id });
      const read = { type: 'assistant', timestamp: new Date(clock).toISOString(), message: { content: [{ type: 'tool_use', name: 'Read', input: {} }] } };
      fs.appendFileSync(transcript, `${JSON.stringify(read)}\n`);
      startReport(dir, { host: 'claude', id, text: '일', owner: { pid: process.pid } });
      endReport(dir, { host: 'claude', id, outcome: 'ok', text: '끝', background: [] });
    },
    do: (id, action, o = {}, words = []) => actions[action](t.who(id), o, words),
    rest: (role = 'T', id = 'mgr') => t.do(id, 'wait', { role }),
    // A new conversation put on a track: started, and (land) its start hook run.
    spawn: (o = { role: 'T' }, id = 'mgr') => {
      t.do(id, 'spawn', { prompt: '이어', ...o });
      const line = t.read(id === 'mgr' ? 'upper' : 'lower').members.find((m) => m.slot);
      return { id: line.id, slot: line.slot, land: () => T.hookText(dir, { host: 'claude', id: line.id, slot: `${id === 'mgr' ? 'upper' : 'lower'}/${line.slot}` }) };
    },
    files: () => ['upper', 'lower'].map((n) => fs.readFileSync(file(n), 'utf8')).join('') + fs.readFileSync(path.join(dir, '.head/sessions/s1/history.md'), 'utf8'),
    refused: (fn, code) => {
      const before = t.files();
      assert.throws(fn, (e) => (assert.equal(e.code, code, e.message), true));
      assert.equal(t.files(), before);
    },
  };
  t.on('M', 'T');
  t.on('W', 'S');
  t.do('mgr', 'promote', { name: 'upper' });
  t.do('mgr', 'add', { conversation: 'claude:M', ...DRAFT });
  beforeContracts(dir);
  if (lower) {
    t.do('M', 'promote', { name: 'lower' });
    t.do('M', 'add', { conversation: 'claude:W', ...DRAFT });
    beforeContracts(dir);
  }
  return t;
}

test('a TF below a track is managed by whoever is on its line: cut off after the line was written, the next writing puts manager right', () => {
  const t = team();
  assert.deepEqual(t.read('lower').under, { tf: 'upper', session: 's1', branch: 'T' });
  t.put('upper', (tf) => Object.assign(tf.members[0], { id: 'M2', previous: ['M'] }));
  assert.equal(t.manager(), 'M2');
  assert.equal(t.read('lower').manager.id, 'M');
  T.withTf(t.dir, () => {});
  assert.deepEqual([t.read('lower').manager.id, t.read('lower').manager.previous], ['M2', ['M']]);
});

test('a TF opened by a conversation that had left its line is its own: whoever sits there later does not take it', () => {
  const t = team({ lower: false });
  t.rest();
  // It was the last on another line too.
  t.on('M', 'T2');
  t.do('M', 'join', { name: 'upper' });
  t.rest('T2');
  t.do('M', 'promote', { name: 'lower' });
  assert.equal(t.read('lower').under, undefined);
  for (const role of ['T', 'T2']) t.spawn({ role }).land();
  assert.equal(t.read('upper').members.filter((m) => m.id && !m.slot).length, 2);
  assert.deepEqual([t.manager(), t.read('lower').manager.id], ['M', 'M']);
});

test('/clear of a conversation with both places: its line and the TF below go to the new one together; a gone line leaves the TF to it', () => {
  const t = team();
  const text = T.hookText(t.dir, { host: 'claude', id: 'M2', previous: ['M'] });
  assert.match(text, /^# 관리 TF 구성원\n[^]*\n\n# 관리 TF 관리자\n[^]*\n\n\[tf:lower\]/);
  assert.deepEqual([t.row().id, t.read('lower').manager.id], ['M2', 'M2']);
  t.put('upper', (tf) => (tf.members = []));
  T.hookText(t.dir, { host: 'claude', id: 'M3', previous: ['M2'] });
  assert.deepEqual([t.read('lower').manager.id, t.read('lower').under], ['M3', undefined]);
});

test('a rested track is taken over with the TF below it; a start that fails before it sits leaves that TF waiting', () => {
  const t = team();
  t.rest('S', 'M');
  t.rest();
  assert.deepEqual([t.row().id, t.row().status, t.manager()], [null, '기다림', null]);
  const failed = t.spawn();
  T.withTf(t.dir, (ctx) => T.spawnFailed(ctx, ctx.get('upper'), { slot: failed.slot, role: 'T', why: '까닭' }));
  assert.deepEqual([t.row().status, t.manager()], ['막힘', null]);
  T.withTf(t.dir, (ctx) => (ctx.get('upper').members[0].slot_at = '2020-01-01T00:00:00Z'));
  const next = t.spawn();
  assert.equal(t.manager(), null);
  assert.match(next.land(), /# 관리 TF 관리자/);
  assert.deepEqual([t.row().id, t.manager(), t.read('lower').manager.id], [next.id, next.id, next.id]);
  assert.match(t.do(next.id, 'spawn', { role: 'S', prompt: '이어' }), /띄우는 중/);
});

test('a line taken off by an older core: the same branch opened again takes the TF below; its manager, still working, keeps it', () => {
  const t = team();
  t.put('upper', (tf) => (tf.members = []));
  assert.equal(t.manager(), null);
  const next = t.spawn({ session: 's1', branch: 'T', ...DRAFT });
  next.land();
  assert.equal(t.read('lower').manager.id, next.id);
  const k = team();
  k.put('upper', (tf) => (tf.members = []));
  T.radarTurn(k.dir, { host: 'claude', id: 'M' });
  assert.deepEqual([k.manager(), k.read('lower').under], ['M', undefined]);
});

test('vacate --discard: a conversation whose first instruction failed is taken off; the line and the TF below stay for the next, a track of it running or not', () => {
  const t = team();
  t.rest('S', 'M');
  t.rest();
  const bad = t.spawn();
  t.s.load({ name: 's1', branch: 'T', conversation_id: bad.id });
  bad.land();
  T.withTf(t.dir, (ctx) => T.spawnFailed(ctx, ctx.get('upper'), { slot: bad.slot, role: 'T', why: '모델 없음' }));
  assert.equal(t.row().id, bad.id);
  t.refused(() => t.do('mgr', 'spawn', { role: 'T', prompt: 'x' }), 'E50');
  t.refused(() => t.rest(), 'E57');
  t.do('mgr', 'vacate', { role: 'T', discard: true });
  assert.deepEqual([t.row().id, t.row().failed, t.manager()], [null, undefined, null]);
  t.spawn().land();
  assert.equal(t.manager(), t.row().id);
  const r = team();
  r.do('mgr', 'vacate', { role: 'T', discard: true });
  assert.deepEqual([r.row('upper').id, r.row('lower').id, r.manager()], [null, 'W', null]);
});

test('an open TF below refuses what would leave it with no manager, and nothing is written', () => {
  const t = team();
  const { s } = t;
  t.refused(() => s.save({ branch: 'T', files: [], summary: '끝', history: 'x', recap: '끝', conversation_id: 'M' }), 'E67');
  t.refused(() => s.branch({ action: 'abandon', branch: 'T', reason: '그만', conversation_id: 'M' }), 'E67');
  t.refused(() => t.do('mgr', 'remove', { close: 'T' }), 'E67');
  t.refused(() => t.do('mgr', 'close', { all: 'close' }), 'E67');
  t.refused(() => t.rest(), 'E68');
  t.refused(() => t.do('M', 'wait', { for: '답' }), 'E68');
  t.rest('S', 'M');
  t.rest();
  t.refused(() => t.do('mgr', 'remove', { role: 'T' }), 'E67');
  t.refused(() => t.do('mgr', 'close'), 'E67');
  // Kept, the conversation goes on managing it.
  const k = team();
  k.do('mgr', 'remove', { keep: 'T' });
  assert.deepEqual([k.manager(), k.read('lower').under], ['M', undefined]);
});

test('a message to one that rests, or to the one before it, goes to the manager above, past a TF that waits too', () => {
  const t = team();
  T.hookText(t.dir, { host: 'claude', id: 'M2', previous: ['M'] });
  t.on('M2', 'T');
  const to = (id) => T.resolveMovedAddress(t.dir, `claude:${id}`, { from: 'claude:other' });
  assert.equal(to('M').to, 'claude:M2');
  t.rest('S', 'M2');
  assert.equal(to('W').to, 'claude:M2');
  t.rest();
  for (const id of ['M', 'M2', 'W']) {
    assert.deepEqual([to(id).to, to(id).tf, to(id).track], ['claude:mgr', 'upper', 's1/T'], id);
    assert.match(to(id).lead, /spawn --role T의/);
  }
  t.put('upper', (tf) => (tf.members = []));
  assert.match(to('M2').lead, /spawn --session s1 --branch T의/);
});

test('a manager does not become a member of its own TF: on the branch of an empty track of it, managing or waiting', () => {
  const t = team();
  t.rest('S', 'M');
  t.s.load({ name: 's1', branch: 'S', conversation_id: 'M' });
  t.refused(() => t.do('M', 'join', { name: 'lower' }), 'E2');
  t.s.load({ name: 's1', branch: 'T', conversation_id: 'M' });
  t.on('M', 'T');
  t.rest();
  t.s.load({ name: 's1', branch: 'T', conversation_id: 'mgr' });
  t.refused(() => t.do('mgr', 'join', { name: 'upper' }), 'E2');
  t.s.load({ name: 's1', branch: 'S', conversation_id: 'M' });
  t.refused(() => t.do('M', 'join', { name: 'lower' }), 'E69');
});

test('a TF a member opens again keeps the narrower of its own permission and the one above', () => {
  for (const [above, own] of [['full', 'project'], ['project', 'full']]) {
    const t = team();
    t.do('M', 'close', { all: 'keep' });
    t.put('lower', (tf) => (tf.permission = own));
    t.put('upper', (tf) => (tf.permission = above));
    t.do('M', 'promote', { name: 'lower' });
    assert.equal(t.read('lower').permission, 'project');
  }
  const t = team();
  t.do('M', 'close', { all: 'keep' });
  t.put('lower', (tf) => (tf.permission = 'project'));
  t.do('M', 'promote', { name: 'lower', permission: 'full' });
  assert.equal(t.read('lower').permission, 'full');
});

// Taking in an open TF. `apart`: `mgr` manages `upper`, with no line; `L`, on the standing branch `L`, manages `lower`, its own,
// whose line `S` has `W` on it, with a decision item and a checkpoint.
const STANDING = { ongoing: '맡은 일' };
const SECRET = '눈에띄는말';
function apart() {
  const t = team({ lower: false });
  t.do('mgr', 'remove', { keep: 'T' });
  t.on('L', 'L', STANDING);
  t.do('L', 'promote', { name: 'lower' });
  t.do('L', 'add', { conversation: 'claude:W', ...DRAFT });
  const item = (key) => t.do('L', 'board', { part: 'ask', key, title: '안건', recommend: '예', text: '내용', settles: '정함', unknown: '없음', waiting: '일' });
  item('a1');
  t.do('L', 'board', { part: 'checkpoint', member: 'S' });
  const bytes = (name, file) => fs.readFileSync(path.join(t.dir, '.head/tf', name, file), 'utf8');
  return Object.assign(t, {
    item,
    bytes,
    ask: (o = {}, id = 'mgr', to = 'L') => t.do(id, 'add', { conversation: `claude:${to}`, 'with-tf': true, ...(o.withdraw ? {} : { expects: SECRET }), ...o }),
    accept: (o = {}, id = 'L', name = 'upper') => t.do(id, 'accept', { name, doing: '하는일', ...o }),
    adopt: (id, to, into) => (t.ask({}, id, to), t.accept({}, to, into)),
    under: () => t.read('lower').under,
    line: () => t.read('upper').members.find((m) => m.id === 'L'),
    all: () => ['upper', 'lower'].flatMap((name) => ['tf.json', 'history.jsonl'].map((file) => bytes(name, file))),
    start: (id) => T.hookText(t.dir, { host: 'claude', id }),
  });
}
const still = ({ under: _under, updated_at: _at, outbox: _outbox, ...tf }) => tf;

test('a TF is asked for and taken in as it is, each side keeping its line; declined, taken back or taken off, it is its own', () => {
  const t = apart(),
    before = t.read('lower'),
    raw = t.bytes('lower', 'tf.json'),
    hidden = (said) => assert.ok(!said.includes(SECRET), said);
  hidden(t.ask());
  assert.equal(t.read('upper').requests.length, 1);
  hidden(t.do('L', 'decline', { name: 'upper', reason: '까닭' }));
  assert.equal(t.read('upper').requests, undefined);
  t.ask();
  t.ask({ withdraw: true });
  assert.equal(t.read('upper').requests, undefined);
  t.ask();
  assert.equal(t.bytes('lower', 'tf.json'), raw);
  hidden(t.do('L', 'status'));
  hidden(t.start('L'));

  assert.ok(t.accept().includes(SECRET));
  assert.deepEqual(still(t.read('lower')), still(before));
  assert.deepEqual(t.under(), { tf: 'upper', session: 's1', branch: 'L' });
  assert.equal(t.read('upper').requests, undefined);
  assert.ok(!fs.existsSync(path.join(t.dir, '.head/sessions/s1/contracts/L')));
  const given = t.bytes('upper', 'history.jsonl').trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.event === '맡김' && e.branch === 'L');
  assert.deepEqual([given.by.address, given.conversation], ['claude:mgr', 'claude:L']);
  assert.ok(t.start('L').includes(SECRET));
  assert.ok(t.start('mgr').includes(SECRET));

  t.s.save({ branch: 'L', files: [], summary: '이어', history: 'x', next: 'n', conversation_id: 'L' });
  t.on('X', 'X');
  t.do('L', 'add', { conversation: 'claude:X', ...DRAFT });
  T.radarTurn(t.dir, t.who('mgr'));
  t.item('a2');
  const radar = T.radarTurn(t.dir, t.who('mgr'));
  assert.match(radar, / \*L=\S*\/below2/);
  hidden(radar);

  const lines = () => (({ expects, doing }) => [expects, doing])(t.line().adopted);
  t.ask({ expects: '새\n기대' });
  assert.deepEqual(lines(), ['새 기대', '하는일']);
  t.accept({ doing: '새 일' });
  assert.deepEqual(lines(), ['새 기대', '새 일']);
  t.do('mgr', 'remove', { keep: 'L' });
  const own = t.read('lower');
  assert.deepEqual([own.under, t.manager(), own.asks.length, own.members.map((m) => m.id)], [undefined, 'L', 2, ['W', 'X']]);
});

test('cut off with only the line written, or while it is taken off, both TFs run and the next writing fills under in', () => {
  const t = apart(),
    cut = () => t.put('lower', (tf) => delete tf.under);
  t.adopt('mgr', 'L', 'upper');
  cut();
  assert.equal(t.manager(), 'L');
  T.withTf(t.dir, () => {});
  assert.deepEqual([t.under()?.tf, t.manager()], ['upper', 'L']);
  cut();
  t.accept();
  assert.deepEqual([t.under()?.tf, t.read('upper').members.length], ['upper', 1]);
  t.do('mgr', 'remove', { keep: 'L' });
  assert.deepEqual([t.under(), t.line()], [undefined, undefined]);
});

test('one TF that cannot be written leaves the others and the history as they were; the same call goes through afterwards', () => {
  const t = apart(),
    shut = (name, code, fn) => {
      const dir = path.join(t.dir, '.head/tf', name),
        before = t.all();
      fs.chmodSync(dir, 0o555);
      try {
        assert.throws(fn, { code });
      } finally {
        fs.chmodSync(dir, 0o755);
      }
      assert.deepEqual(t.all(), before);
    };
  t.ask();
  shut('lower', 'E0', () => t.accept());
  t.accept();
  assert.equal(t.under().tf, 'upper');
  shut('upper', 'EACCES', () => t.do('mgr', 'remove', { keep: 'L' }));
});

test('what cannot be asked for or accepted is refused and nothing is written', () => {
  const t = apart(),
    noAsk = (code, id, to) => t.refused(() => t.ask({}, id, to), code),
    noAccept = (code, o, id, name) => t.refused(() => t.accept(o, id, name), code),
    promote = (id, name) => t.do(id, 'promote', { name }),
    at = (branch) => t.s.load({ name: 's1', branch, conversation_id: 'L' }),
    contract = path.join(t.dir, '.head/sessions/s1/contracts/L');
  noAsk('E4', 'W');
  noAsk('E16', 'M');
  t.put('upper', (tf) => (tf.permission = 'project'));
  noAsk('E91');
  t.put('upper', (tf) => (tf.permission = 'full'));
  t.put('upper', (tf) => tf.members.push({ role: 'L', host: 'claude', id: 'L', slot: 'x', slot_at: new Date().toISOString(), session: 's1', branch: 'L' }));
  noAsk('E94');
  t.put('upper', (tf) => (tf.members = []));

  noAccept('E97');
  t.ask();
  at('main');
  noAccept('E92');
  at('L');
  fs.cpSync(path.join(t.dir, '.head/sessions/s1/contracts/S'), contract, { recursive: true });
  noAccept('E99');
  noAccept('E99', { 'whole-tf': true });
  fs.rmSync(contract, { recursive: true });
  // Opened again since it was asked for.
  t.do('L', 'close', { all: 'keep' });
  promote('L', 'lower');
  noAccept('E97');
  // A branch with an end, and one that says neither, only when it is said to cover the whole TF.
  t.on('L', 'task');
  t.ask();
  noAccept('E93');
  t.accept({ 'whole-tf': true });
  t.do('mgr', 'remove', { keep: 'task' });
  const history = path.join(t.dir, '.head/sessions/s1/history.md'),
    kept = fs.readFileSync(history, 'utf8'),
    bare = kept.replace(/(\n# task\n\n이름표: .*\n)종류: .*\n/, '$1');
  assert.notEqual(bare, kept);
  fs.writeFileSync(history, bare);
  t.ask();
  noAccept('E93');
  t.accept({ 'whole-tf': true });
  t.do('mgr', 'remove', { keep: 'task' });
  fs.writeFileSync(history, kept);
  at('L');

  // upper < lower < third; W opens third.
  t.on('mgr', 'top', STANDING);
  t.do('L', 'add', { conversation: 'claude:W' });
  t.adopt('mgr', 'L', 'upper');
  promote('W', 'third');
  noAsk('E90', 'L', 'mgr');
  noAsk('E90', 'W', 'mgr');
  noAsk('E90', 'W', 'L');
  t.on('Z', 'Z', STANDING);
  promote('Z', 'other');
  noAsk('E89', 'Z', 'L');
  // upper itself below another: said as a circle, not as a place to be left first.
  t.adopt('Z', 'mgr', 'other');
  noAsk('E90', 'L', 'mgr');
  noAsk('E90', 'W', 'mgr');
  // A manager in the middle takes in a TF that has nothing to do with these.
  t.on('Y', 'Y', STANDING);
  promote('Y', 'free');
  // Asked for, and by the time it is accepted the TF that asked is below it.
  t.ask({}, 'Y', 'Z');
  t.adopt('L', 'Y', 'lower');
  noAccept('E90', {}, 'Z', 'free');
  assert.equal(t.read('free').under.tf, 'lower');
});
