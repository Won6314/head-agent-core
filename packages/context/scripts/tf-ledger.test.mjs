import { COURSE, DRAFT } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import * as T from '../core/tf.mjs';
import { historyOf } from '../core/tf-history.mjs';
import { closeLine, finishLeaving } from '../core/app-turn.mjs';
import { hold } from '../core/lock.mjs';
import { startReport, endReport } from '../core/self-report.mjs';
import { actions, deps } from './tf.mjs';
import { wakesByTurn } from '../core/conversation-state.mjs';
import { writePresence as codexPresence } from '../hosts/codex/threads.mjs';
import { appData } from '../hosts/antigravity/wake-key.mjs';

// What would lose a record, a line of the roster or its history when it broke.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
function project() {
  const dir = fs.mkdtempSync(path.join(root, 'ledger-'));
  put(
    path.join(dir, '.head/config.json'),
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  return dir;
}
// A TF `tf1` of `mgr` with one line `T` (s1/T), `A` on it.
function team() {
  const dir = project(),
    s = sessions(dir, { host: 'claude' }),
    file = (name) => path.join(dir, '.head/tf/tf1', name);
  s.create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'mgr' });
  const t = {
    dir,
    s,
    file,
    roster: () => JSON.parse(fs.readFileSync(file('tf.json'), 'utf8')),
    put: (change) => {
      const tf = t.roster();
      change(tf);
      fs.writeFileSync(file('tf.json'), JSON.stringify(tf));
    },
    lines: () => fs.readFileSync(file('history.jsonl'), 'utf8').trimEnd().split('\n'),
    events: () => historyOf(dir, 'tf1').map((e) => [e.event, e.conversation, e.how].filter(Boolean).join(' ')),
    change: (fn) => T.withTf(dir, (ctx) => fn(ctx, ctx.get('tf1'))),
  };
  s.load({ name: 's1', conversation_id: 'A' });
  s.branch({ action: 'create', branch: 'T', goal: 'G', problem: 'P', ...COURSE, conversation_id: 'A' });
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tf1', host: 'claude', id: 'mgr' }));
  t.change((ctx, tf) => T.addMember(ctx, tf, { role: 'T', host: 'claude', id: 'A', session: 's1', branch: 'T', how: 'bound' }));
  return t;
}
const listing = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .map((name) => [name, fs.statSync(path.join(dir, name)).mtimeMs])
    .sort();

test('wakesByTurn: in each app a terminal conversation that is off and has its file; not one whose file is gone or archived; nothing is written', () => {
  const dir = project(),
    gone = spawnSync(process.execPath, ['-e', '']).pid;
  const claude = put(path.join(dir, 'c.jsonl'), '{}\n');
  sessions(dir, { host: 'claude' }).note('c', { entrypoint: 'cli', transcript_path: claude });
  sessions(dir, { host: 'claude' }).note('held', { entrypoint: 'cli', client: 'chat', transcript_path: claude });
  const rollout = put(path.join(dir, 'codex/sessions/2026/12/30/rollout-x.jsonl'), '{}\n');
  codexPresence(dir, { thread_id: 'x', cwd: dir, engine: { mode: 'embedded', pid: gone, home: dir }, transcript_path: rollout });
  put(
    path.join(dir, '.head/state/presence/antigravity-a.json'),
    JSON.stringify({ host: 'antigravity', conversation_id: 'a', pid: gone, run: 'print' }),
  );
  const db = put(path.join(appData(), 'conversations/a.db'), '');
  const before = listing(dir),
    all = () => [['claude', 'c'], ['codex', 'x'], ['antigravity', 'a']].map(([host, id]) => wakesByTurn(dir, host, id));
  assert.deepEqual(all(), [true, true, true]);
  assert.equal(wakesByTurn(dir, 'claude', 'held'), false);
  assert.deepEqual(['nobody', '../x', undefined].map((id) => wakesByTurn(dir, 'codex', id)), [false, false, false]);
  assert.deepEqual(listing(dir), before);
  fs.rmSync(claude);
  fs.rmSync(db);
  fs.mkdirSync(path.join(dir, 'codex/archived_sessions'));
  fs.renameSync(rollout, path.join(dir, 'codex/archived_sessions/rollout-x.jsonl'));
  assert.deepEqual(all(), [false, false, false]);
});

// The project's commands (tf_state, tf_rest, tf_close) as a stand-in that says answers[op][conversation id], an {error} as a refusal.
// Returns what sets the answers, and what it was asked: 'op id'.
function environment(dir, ...keys) {
  const script = put(
      path.join(dir, 'env.cjs'),
      `const fs = require('fs'), at = (f) => require('path').join(__dirname, f), r = JSON.parse(fs.readFileSync(process.argv.at(-1), 'utf8')),
  all = JSON.parse(fs.readFileSync(at('answers.json'), 'utf8'))[r.op] || {};
const a = r.op === 'state' ? (all.error ? all : { ok: true, states: r.conversations.map((c) => ({ ...c, ...all[c.id] })) }) : all[r.id] || { ok: true };
fs.appendFileSync(at('asked.txt'), r.op + ' ' + (r.conversations || [r]).map((c) => c.id) + (r.by ? ' ' + r.by : '') + '\\n');
if (a.error) { console.error(a.error); process.exit(1); }
console.log(JSON.stringify(a));
`,
    ),
    config = path.join(dir, '.head/config.json'),
    was = JSON.parse(fs.readFileSync(config, 'utf8'));
  for (const key of keys) was[key] = { claude: [process.execPath, script] };
  put(config, JSON.stringify(was));
  return {
    says: (answers) => put(path.join(dir, 'answers.json'), JSON.stringify(answers)),
    asked: () => (fs.existsSync(path.join(dir, 'asked.txt')) ? fs.readFileSync(path.join(dir, 'asked.txt'), 'utf8').trim().split('\n') : []),
  };
}

test('what the state command says goes on the line and in the history once: a crash and a closing; not when it fails, nor for a line being started, nor a crash of a conversation a turn wakes', () => {
  const t = team(),
    env = environment(t.dir, 'tf_state'),
    turn = () => T.radarTurn(t.dir, { host: 'claude', id: 'mgr' }),
    gone = () => t.roster().members[0].gone?.state,
    since = () => t.events().slice(2);
  env.says({ state: { error: '모바일챗이 꺼져 있음' } });
  assert.doesNotMatch(turn(), /crashed|shut/);
  assert.match(actions.status({ host: 'claude', id: 'mgr', project: t.dir }, {}, []), /claude:A · 확인 안 됨 ·/);
  assert.deepEqual([gone(), since()], [undefined, []]);
  // Told without a time of it.
  env.says({ state: { A: { state: 'crashed', since: null, resumable: true } } });
  t.put((tf) => (tf.members[0].slot = 'x'));
  turn();
  t.put((tf) => delete tf.members[0].slot);
  assert.deepEqual([gone(), since()], [undefined, []]);
  t.s.note('A', { entrypoint: 'cli', transcript_path: put(path.join(t.dir, 'A.jsonl'), '{}\n') });
  assert.match(turn(), /T=run\/crashed!/);
  assert.deepEqual([gone(), since()], [undefined, []]);
  fs.rmSync(path.join(t.dir, 'A.jsonl'));
  turn();
  turn();
  assert.deepEqual([gone(), since()], ['crashed', ['이상 종료 claude:A']]);
  env.says({ state: { A: { state: 'on' } } });
  turn();
  assert.equal(gone(), undefined);
  const at = new Date().toISOString();
  env.says({ state: { A: { state: 'closed', since: at, closed: { at, by: 'user' }, resumable: true } } });
  turn();
  turn();
  // Closed already: taking it off its line is no second closing.
  t.change((ctx, tf) => T.discardTrack(ctx, tf, tf.members[0]));
  assert.deepEqual(since(), ['이상 종료 claude:A', '닫음 claude:A 밖에서 닫음']);
  const [crash, closing] = historyOf(t.dir, 'tf1').slice(2);
  assert.deepEqual([crash.reason, closing.by.who, closing.at], [undefined, 'user', at]);
});

test('history cut off after the roster was saved, a line half written: the next saving puts what is missing in once', () => {
  const t = team();
  const whole = t.lines();
  fs.writeFileSync(t.file('history.jsonl'), `${whole[0]}\n${whole[1].slice(0, 40)}`);
  assert.deepEqual(t.events(), ['맡김 claude:A', '대화가 붙음 claude:A']);
  t.change((ctx, tf) => ctx.save(tf));
  t.change((ctx, tf) => ctx.save(tf));
  const now = t.lines();
  assert.deepEqual([now[0], now[1], now.length], [whole[0], whole[1].slice(0, 40), 3]);
  assert.equal(now[2], whole[1]);
  assert.deepEqual(t.events(), ['맡김 claude:A', '대화가 붙음 claude:A']);
});

test('what an older core did to the roster (a conversation changed, a line gone) is in the history after the next saving, marked late', () => {
  const t = team();
  t.put((tf) => Object.assign(tf.members[0], { id: 'B', previous: ['A'] }));
  T.radarTurn(t.dir, { host: 'claude', id: 'mgr' });
  T.radarTurn(t.dir, { host: 'claude', id: 'mgr' });
  t.put((tf) => (tf.members = []));
  t.change((ctx, tf) => ctx.save(tf));
  const late = t.lines().map((l) => JSON.parse(l)).filter((e) => e.late);
  assert.deepEqual(
    late.map((e) => [e.event, e.conversation, e.previous, e.how, e.at, e.by.who]),
    [
      ['대화가 바뀜', 'claude:B', 'claude:A', undefined, null, 'tool'],
      ['내보냄', 'claude:B', null, '옛 판이 뺌', null, 'tool'],
    ],
  );
  assert.equal(new Set(late.map((e) => e.track_id)).size, 1);
});

// `team` with work on it: `mgr` on its own branch `M`, `A` on `T` under it, each with its work saved and its turn over.
deps.startNew = () => null;
deps.startClosers = () => {};
function working({ contract = false } = {}) {
  const dir = project();
  let clock = Date.now() - 60000;
  const s = sessions(dir, { host: 'claude', now: () => (clock += 1000) }),
    transcript = (id) => path.join(dir, `${id}.jsonl`),
    call = (id, name, at = clock) =>
      fs.appendFileSync(
        transcript(id),
        `${JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { content: [{ type: 'tool_use', name, input: {} }] } })}\n`,
      );
  const t = {
    dir,
    s,
    do: (id, action, o) => actions[action]({ host: 'claude', id, project: dir }, o, []),
    out: (o = {}) => t.do('mgr', 'remove', { close: 'T', end: '끝남', reason: '다 됨', ...o }),
    roster: () => JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf1/tf.json'), 'utf8')),
    text: (name) => fs.readFileSync(path.join(dir, '.head', name), 'utf8'),
    branch: () => T.trackNow(dir, { session: 's1', branch: 'T' }).closed,
    // What the history says since the track was given out, and how many records the manager left of its end.
    told: () => historyOf(dir, 'tf1').slice(2).map((e) => [e.event, e.conversation, e.how].filter(Boolean).join(' ')),
    records: () => t.text('sessions/s1/history.md').match(/^요약: 관리자가 내보냄/gm)?.length || 0,
    worked: (id) => call(id, 'Edit', (clock += 1000)),
    on: (id, branch, parent) => {
      fs.writeFileSync(transcript(id), '');
      s.note(id, { transcript_path: transcript(id) });
      s.load({ name: 's1', conversation_id: id });
      s.branch({ action: 'create', branch, parent, goal: branch, problem: 'P', ...COURSE, conversation_id: id });
      s.save({ branch, files: [], summary: '저장', history: 'x', next: 'n', conversation_id: id });
      call(id, 'Read');
      startReport(dir, { host: 'claude', id, text: '일', owner: { pid: process.pid } });
      endReport(dir, { host: 'claude', id, outcome: 'ok', text: '끝', background: [] });
    },
  };
  s.create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'mgr' });
  t.on('mgr', 'M');
  t.on('A', 'T', 'M');
  t.do('mgr', 'promote', { name: 'tf1' });
  t.do('mgr', 'add', { conversation: 'claude:A', ...DRAFT });
  if (!contract) fs.rmSync(path.join(dir, '.head/sessions/s1/contracts'), { recursive: true });
  deps.heldNow = () => false;
  return t;
}

test('a track being taken out, cut off after each step: gone on with, it ends once, with one record and one event of each', () => {
  for (const steps of [0, 1, 2]) {
    const t = working(),
      key = T.withTf(t.dir, (ctx) => T.takeOut(ctx, ctx.get('tf1'), t.roster().members[0], { end: '끝남', reason: '다 됨', by: 'claude:mgr' }));
    if (steps > 0) finishLeaving(t.dir, t.roster().members[0]);
    if (steps > 1) T.syncTracks(t.dir);
    assert.deepEqual(T.pendingClosers(t.dir, { host: 'claude', id: 'mgr' }), [{ tf: 'tf1', key }], String(steps));
    // Its conversation cannot be closed the first time.
    assert.equal(closeLine(t.dir, 'tf1', key, { by: { heldNow: () => true } }).done, false);
    assert.equal(closeLine(t.dir, 'tf1', key, { by: deps }).done, true);
    assert.equal(closeLine(t.dir, 'tf1', key, { by: deps }).done, true);
    assert.deepEqual([t.roster().members, t.branch(), t.records()], [[], '끝남', 2], String(steps));
    assert.deepEqual(t.told(), ['닫음 claude:A 내보냄', '내보냄 claude:A 끝남'], String(steps));
  }
});

test('a conversation that could not be closed, its branch subcontracted again meanwhile: the old one is closed and the new track stays open', () => {
  const t = working();
  deps.heldNow = () => true;
  assert.match(t.out(), /끝났으나 대화를 닫지 못했습니다/);
  t.do('mgr', 'spawn', { session: 's1', branch: 'T', ...DRAFT, prompt: '이어' });
  deps.heldNow = () => false;
  const [{ key }] = T.pendingClosers(t.dir, { host: 'claude', id: 'mgr' });
  assert.equal(closeLine(t.dir, 'tf1', key, { by: deps }).act, 'close');
  assert.deepEqual([t.roster().members.map((m) => Boolean(m.slot)), t.branch(), t.records()], [[true], '', 2]);
});

test('an older line whose branch was closed before its conversation saved elsewhere: taken out, its conversation is closed', () => {
  const t = working();
  const file = path.join(t.dir, '.head/tf/tf1/tf.json'),
    tf = t.roster();
  tf.members[0].legacy = true;
  fs.writeFileSync(file, JSON.stringify(tf));
  t.s.save({ branch: 'T', files: [], summary: '끝', history: 'x', recap: '끝', conversation_id: 'A' });
  t.on('A', 'U');
  assert.match(t.do('mgr', 'remove', { close: 'T' }), /^'T'을 내보냈습니다\(끝남\)\. .*대화를 닫았습니다/);
  assert.deepEqual([t.roster().members, t.told(), t.records()], [[], ['닫음 claude:A 내보냄', '내보냄 claude:A 끝남'], 0]);
});

test('work not saved keeps a track from being taken out and nothing is written; --discard takes it out, its contract not agreed on; the manager stays where it is, its own unsaved work still told', () => {
  const t = working({ contract: true });
  t.worked('A');
  t.worked('mgr');
  const all = () => ['tf/tf1/tf.json', 'tf/tf1/history.jsonl', 'sessions/s1/history.md', 'state/conversations/claude-mgr.json'].map(t.text),
    before = all();
  assert.throws(() => t.out(), (e) => (assert.equal(e.code, 'E82', e.message), true));
  assert.deepEqual(all(), before);
  t.out({ discard: true });
  assert.deepEqual([t.roster().members, t.branch(), t.records()], [[], '끝남', 2]);
  assert.equal(JSON.parse(t.text('sessions/s1/contracts/T/contract.json')).ended.by, 'claude:mgr');
  assert.equal(all().at(-1), before.at(-1));
  assert.equal(T.unsaved(t.dir, { host: 'claude', id: 'mgr', session: 's1', branch: 'M' }).worked, true);
});

test('a rest: refused, the conversation is left on and tried again; where its app has no sleep it is closed; asleep, it is a working one again only once it did something; one whose track ended meanwhile is closed; closed to make way for another, no waiting begins in the history', () => {
  const t = working(),
    env = environment(t.dir, 'tf_rest', 'tf_close'),
    line = () => t.roster().members[0],
    rest = (o) => t.do('mgr', 'wait', { role: 'T', ...o }),
    turned = (...tools) => {
      for (const name of tools)
        fs.appendFileSync(
          path.join(t.dir, 'A.jsonl'),
          `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', name, input: {} }] } })}\n`,
        );
      endReport(t.dir, { host: 'claude', id: 'A', outcome: 'ok', text: '답', background: [] });
      T.boardTurn(t.dir, { host: 'claude', id: 'A' });
    };
  env.says({ rest: { A: { error: '백그라운드 일이 있음' } } });
  assert.throws(() => rest({ for: '답' }), (e) => (assert.equal(e.code, 'E87', e.message), true));
  assert.deepEqual([line().id, line().rest, line().closing.why], ['A', undefined, '백그라운드 일이 있음']);
  assert.match(T.radarText(T.radarRows(t.dir, t.roster())), /^rest: s1\/T 휴면으로 두지 못함: 백그라운드 일이 있음$/m);
  env.says({ rest: { A: { rested: true, ok: true } } });
  const [{ key }] = T.pendingClosers(t.dir, { host: 'claude', id: 'mgr' });
  assert.equal(closeLine(t.dir, 'tf1', key, { by: deps }).act, 'rest');
  assert.deepEqual([line().id, line().rest.of, line().status, line().closing], ['A', 'claude:A', '기다림', undefined]);
  assert.deepEqual(env.asked(), ['rest A', 'rest A']);
  turned();
  assert.deepEqual([line().status, line().waiting.for, Boolean(line().rest)], ['기다림', '답', true]);
  turned('Edit');
  assert.deepEqual([line().status, line().waiting, line().rest], ['진행', undefined, undefined]);

  // Its track ends while it is put to sleep.
  const over = working(),
    chat = environment(over.dir, 'tf_rest', 'tf_close'),
    ending = T.withTf(over.dir, (ctx) => T.waitTrack(ctx, ctx.get('tf1'), over.roster().members[0], '답'));
  const restWith = () => {
    over.s.save({ branch: 'T', files: [], summary: '끝', history: 'x', recap: '끝', conversation_id: 'A' });
    return { answer: { rested: true } };
  };
  chat.says({ close: { A: { ok: true, closed: true } } });
  assert.equal(closeLine(over.dir, 'tf1', ending, { by: { ...deps, restWith } }).act, 'close');
  assert.deepEqual([over.roster().members, chat.asked()], [[], ['close A tool']]);

  const none = working(),
    app = environment(none.dir, 'tf_rest', 'tf_close');
  app.says({ rest: { A: { ok: true, supported: false } }, close: { A: { ok: true, closed: true } } });
  none.do('mgr', 'wait', { role: 'T' });
  assert.deepEqual([none.roster().members[0].id, none.roster().members[0].rest, app.asked()], [null, undefined, ['rest A', 'close A manager']]);
  assert.deepEqual(none.told(), ['기다리기 시작함 claude:A', '닫음 claude:A 기다림']);

  // vacate: of one that works, one at rest, and each again after it could not be closed.
  for (const discard of [false, true])
    for (const rests of [false, true]) {
      const t = working(),
        app = environment(t.dir, 'tf_rest', 'tf_close'),
        vacate = () => t.do('mgr', 'vacate', { role: 'T', discard });
      app.says({ rest: { A: { ok: true, rested: true } }, close: { A: { error: '닫지 못함' } } });
      if (rests) t.do('mgr', 'wait', { role: 'T', for: '답' });
      const at = t.roster().members[0].waiting?.at;
      while (Date.now() <= Date.parse(at));
      assert.throws(vacate, (e) => (assert.equal(e.code, 'E33', e.message), true));
      app.says({ close: { A: { ok: true, closed: true } } });
      vacate();
      assert.deepEqual(t.told(), [...(rests ? ['기다리기 시작함 claude:A'] : []), '닫음 claude:A 갈아 끼움'], `${rests} ${discard}`);
      if (rests) assert.equal(t.roster().members[0].waiting.at, at);
    }
});

test('an old conversation brought back: refused or failing at any step, the roster and its connection are as they were and nothing of it is in the history; on, it is told what was recorded since its last turn', async () => {
  const t = working(),
    env = environment(t.dir, 'tf_state', 'tf_resume', 'tf_close'),
    sent = [],
    line = () => t.roster().members[0],
    recall = (o) => t.do('mgr', 'recall', { conversation: 'claude:A', why: '다시 볼 일', ...o }),
    connection = () => t.text('state/conversations/claude-A.json'),
    was = () => [t.roster().members, connection(), t.told()],
    code = (want) => (e) => (assert.equal(e.code, want, e.message), true),
    given = { ...DRAFT };
  const { sendTo, resumeWith } = deps;
  deps.sendTo = async (_project, to, text) => void sent.push([to, text]);
  try {
    // In its place: it died on its line.
    env.says({ state: { A: { state: 'crashed', resumable: true } }, resume: { A: { error: '파일이 없음' } } });
    T.radarTurn(t.dir, { host: 'claude', id: 'mgr' });
    const crashed = was();
    await assert.rejects(recall(), code('E85'));
    assert.deepEqual(was(), crashed);
    // What brings rosters in line runs while it is turned on.
    env.says({ state: { A: { state: 'crashed', resumable: true } } });
    deps.resumeWith = () => {
      T.syncTracks(t.dir);
      T.radarTurn(t.dir, { host: 'claude', id: 'mgr' });
      assert.deepEqual([line().id, Boolean(line().slot)], ['A', true]);
      return { answer: { ok: true, resumed: true } };
    };
    await recall();
    assert.deepEqual([line().id, line().slot, line().gone, line().status], ['A', undefined, undefined, '진행']);
    assert.deepEqual(t.told(), ['이상 종료 claude:A', '불러옴 claude:A']);
    assert.match(sent[0][1], /마지막 턴 뒤 이 트랙의 기록: 없음\n- 하던 턴과/);

    // Taken out, its branch closed: a new line, subcontracted anew.
    env.says({ state: { A: { state: 'closed', resumable: true } }, close: { A: { ok: true, closed: true } } });
    t.out();
    const out = was();
    await assert.rejects(recall(), code('E79'));
    assert.deepEqual(was(), out);
    // The contract fails after it is on: closed again, by the manager.
    const contracts = path.join(t.dir, '.head/sessions/s1/contracts');
    deps.resumeWith = () => (fs.writeFileSync(contracts, ''), { answer: { ok: true, resumed: true } });
    await assert.rejects(recall(given), code('E85'));
    deps.resumeWith = () => ({ answer: { ok: true, already: true } });
    fs.rmSync(contracts);
    assert.deepEqual([t.roster().members, connection(), t.branch()], [[], out[1], '끝남']);
    assert.equal(env.asked().at(-1), 'close A manager');
    assert.deepEqual(t.told().slice(out[2].length), ['맡김', '내보냄 되돌림']);

    // Its track is another's now.
    t.do('mgr', 'spawn', { session: 's1', branch: 'T', ...given, prompt: '이어' });
    T.withTf(t.dir, (ctx) => T.fill(ctx, ctx.get('tf1'), { slot: line().slot, host: 'claude', id: 'B' }));
    const taken = was();
    await assert.rejects(recall(), code('E86'));
    assert.deepEqual(was(), taken);
    t.do('mgr', 'remove', { keep: 'T' });
    await recall();
    assert.deepEqual([line().id, line().slot, JSON.parse(connection()).branch, t.branch()], ['A', undefined, 'T', '']);
    const [to, text] = sent.at(-1);
    assert.equal(to, 'claude:A');
    assert.match(text, /마지막 턴 뒤 이 트랙의 기록: 1건\n  - .* claude:mgr: 관리자가 내보냄\(끝남\): 다 됨 \(read entry s1\/T@/);
    assert.doesNotMatch(text, /하던 일은 그대로 이어 간다/);
  } finally {
    Object.assign(deps, { sendTo, resumeWith });
  }
});

test('what was before there was a history, filled in: twice is once; after a first saving the right times are shown; the lines older cores let go are found', () => {
  for (const first of [false, true]) {
    const t = team(),
      at = (day) => `2026-12-${day}T00:00:00.000Z`,
      gone = { role: '옛 일', host: 'codex', id: 'X', previous: ['W'], session: 's1', added_at: at(10), removed_at: at(12), removed_reason: '끝남', left: 'closed' };
    t.s.save({ branch: 'T', files: [], summary: 'A의 일', history: 'x', next: 'n', conversation_id: 'A' });
    // As an older core left it.
    t.put((tf) => {
      Object.assign(tf.members[0], { previous: ['P'], added_at: at(11) });
      delete tf.members[0].track_id;
      delete tf.logged;
      delete tf.outbox;
      tf.recent = [{ kind: '끝남', text: 'U 끝', at: at(20), track: 's1/U', record: '' }];
    });
    fs.rmSync(t.file('history.jsonl'));
    put(path.join(t.dir, '.head/backup/tf-tf1-before-tracks.json'), JSON.stringify({ name: 'tf1', members: [gone] }));
    if (first) T.radarTurn(t.dir, { host: 'claude', id: 'mgr' });
    const fill = (o = {}) => T.fillText(t.dir, o),
      files = () => [fs.readFileSync(t.file('tf.json'), 'utf8'), fs.existsSync(t.file('history.jsonl')) && t.lines()],
      before = files();
    fill({ dry: true });
    assert.deepEqual(files(), before);
    fill();
    const once = files();
    assert.match(fill(), /더한 사건 0개/);
    assert.deepEqual(files(), once);
    T.radarTurn(t.dir, { host: 'claude', id: 'mgr' });
    t.change((ctx, tf) => ctx.save(tf));
    assert.deepEqual(files()[1], once[1]);
    const saved = historyOf(t.dir, 'tf1').find((e) => e.source === '기록').record.at,
      told = historyOf(t.dir, 'tf1').map((e) => [e.event, e.conversation, e.previous, e.at]);
    assert.deepEqual(told, [
      ['맡김', 'codex:W', null, at(10)],
      ['대화가 바뀜', 'codex:X', 'codex:W', null],
      // A saving before that tells of the line as it was then.
      ['맡김', first ? 'claude:A' : 'claude:P', null, at(11)],
      ['대화가 붙음', 'claude:P', null, at(11)],
      ['대화가 바뀜', 'claude:A', 'claude:P', null],
      ['내보냄', 'codex:X', null, at(12)],
      ['마감', null, null, at(20)],
      ['대화가 붙음', 'claude:A', null, saved],
    ], String(first));
  }
});

test('a track taken out while another runner has its line: its end is waited for; still not over, it is said to be closing, never that the branch was opened again', () => {
  const { sleep } = deps;
  try {
    for (const over of [true, false]) {
      const t = working(),
        key = T.withTf(t.dir, (ctx) => T.waitTrack(ctx, ctx.get('tf1'), t.roster().members[0], '답')),
        runner = hold(T.closeBase(t.dir, key));
      deps.sleep = () => {
        if (over) runner.release();
      };
      const said = t.out();
      if (over) assert.match(said, /^'T'을 내보냈습니다\(끝남\)\. .*대화를 닫았습니다/);
      else assert.match(said, /^'T'의 브랜치 's1\/T'는 끝났고 대화를 닫는 중입니다/);
      assert.deepEqual([t.roster().members.length, t.branch(), t.records()], [over ? 0 : 1, '끝남', 2]);
      if (!over) runner.release();
    }
  } finally {
    deps.sleep = sleep;
  }
});

test('filling in while a track is on its way out: its end is in the history once, whether the history knew the line before or not', () => {
  const ends = (t) => historyOf(t.dir, 'tf1').filter((e) => ['마감', '내보냄'].includes(e.event)).map((e) => [e.event, e.how].filter(Boolean).join(' '));
  for (const known of [true, false])
    for (const byManager of [true, false]) {
      const t = working(),
        tf = path.join(t.dir, '.head/tf/tf1/tf.json'),
        history = path.join(t.dir, '.head/tf/tf1/history.jsonl');
      deps.heldNow = () => true;
      if (byManager) t.out();
      else {
        t.s.save({ branch: 'T', files: [], summary: '끝', history: 'x', recap: '끝', conversation_id: 'A' });
        T.syncTracks(t.dir);
      }
      const [{ key }] = T.pendingClosers(t.dir, { host: 'claude', id: 'mgr' });
      if (!known) {
        const { logged: _logged, outbox: _outbox, ...rest } = t.roster();
        fs.writeFileSync(tf, JSON.stringify(rest));
        fs.rmSync(history);
      }
      T.fillText(t.dir);
      T.fillText(t.dir);
      deps.heldNow = () => false;
      assert.equal(closeLine(t.dir, 'tf1', key, { by: deps }).act, 'close');
      T.fillText(t.dir);
      assert.deepEqual([t.roster().members, ends(t)], [[], [byManager ? '내보냄 끝남' : '마감']], `${known} ${byManager}`);
    }
});

test('a recall cut off before its first message went: called again it is sent as it was to be, once, though the conversation is on and had a turn since', async () => {
  const t = working(),
    env = environment(t.dir, 'tf_state', 'tf_resume', 'tf_close'),
    sent = [],
    recall = (o) => t.do('mgr', 'recall', { conversation: 'claude:A', why: '다시 볼 일', ...o }),
    { sendTo, pause } = deps;
  env.says({ state: { A: { state: 'closed', resumable: true } }, close: { A: { ok: true, closed: true } }, resume: { A: { ok: true, resumed: true } } });
  t.out();
  try {
    deps.sendTo = async () => {
      throw new Error('닿지 않음');
    };
    deps.pause = () => {
      throw new Error('끊김');
    };
    await assert.rejects(recall({ ...DRAFT, prompt: '이어서 이것' }), /끊김/);
    endReport(t.dir, { host: 'claude', id: 'A', outcome: 'ok', text: '모르고 한 턴', background: [] });
    env.says({ state: { A: { state: 'on', resumable: true } } });
    deps.sendTo = async (_project, to, text) => void sent.push([to, text]);
    await recall();
    assert.deepEqual([sent.length, sent[0]?.[0]], [1, 'claude:A']);
    assert.match(sent[0][1], /까닭: 다시 볼 일\n[^]*계약을 새로[^]*기록: 1건\n[^]*이어서 할 일: 이어서 이것/);
    await recall();
    assert.equal(sent.length, 1);
    assert.deepEqual(t.told().filter((e) => /불러옴/.test(e)), ['불러옴 claude:A']);
  } finally {
    Object.assign(deps, { sendTo, pause });
  }
});

test('a member that saved on its track after it was to be taken out: its branch is not ended, or not ended again, and it stays on its line', () => {
  for (const ended of [false, true])
    for (const end of ['끝남', '그만둠']) {
      if (ended && end === '그만둠') continue; // one dropped takes no record
      const t = working(),
        key = T.withTf(t.dir, (ctx) => T.takeOut(ctx, ctx.get('tf1'), t.roster().members[0], { end, reason: '다 됨', by: 'claude:mgr' }));
      if (ended) finishLeaving(t.dir, t.roster().members[0]);
      sessions(t.dir, { host: 'claude' }).save({ branch: 'T', files: [], summary: '더 한 일', history: 'x', next: 'n', conversation_id: 'A' });
      closeLine(t.dir, 'tf1', key, { by: deps });
      const [line] = t.roster().members;
      assert.deepEqual([line?.id, line?.leaving, line?.closing, t.branch(), t.records()], ['A', undefined, undefined, '', ended ? 2 : 0], `${ended} ${end}`);
      assert.deepEqual(t.told(), []);
    }
});

test('a message to a Codex or Antigravity conversation that left no presence is refused by what became of it; one nobody knows as not found', async () => {
  const { sendTo } = await import('../core/app-turn.mjs');
  for (const host of ['antigravity', 'codex']) {
    const t = working(),
      env = environment(t.dir, 'tf_state'),
      config = path.join(t.dir, '.head/config.json'),
      was = JSON.parse(fs.readFileSync(config, 'utf8')),
      told = async (id) => sendTo(t.dir, `${host}:${id}`, '말', { from: 'claude:mgr' }).then(() => 'sent', (e) => e.message);
    was.tf_state[host] = was.tf_state.claude;
    put(config, JSON.stringify(was));
    env.says({
      state: {
        C: { state: 'closed', closed: { at: '2026-12-30T03:00:00Z', by: 'user' }, resumable: true },
        M: { state: 'moved', moved_to: { host, id: 'N', state: 'on' }, resumable: true },
        S: { state: 'asleep', resumable: true },
        X: { state: 'unknown', resumable: false, why: '대화 파일이 없음' },
      },
    });
    assert.match(await told('C'), /^이 대화는 닫았습니다/);
    assert.match(await told('M'), new RegExp(`^이 대화는 새 대화로 넘어갔습니다.*${host}:N`));
    assert.match(await told('S'), /^이 대화는 휴면인데 지금 닿지 않습니다/);
    assert.match(await told('X'), /찾을 수 없습니다|연 Codex 대화가 아닙니다/);
    assert.equal(fs.existsSync(path.join(t.dir, '.head/state/inbox')), false);
    // One the history knows, though its state is not known.
    t.do('mgr', 'remove', { keep: 'T' });
    const file = path.join(t.dir, '.head/tf/tf1/history.jsonl');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('claude:A', `${host}:X`));
    fs.writeFileSync(path.join(t.dir, '.head/tf/tf1/tf.json'), JSON.stringify({ ...t.roster(), outbox: [] }));
    assert.match(await told('X'), /^이 대화가 떠 있지 않고.*다시 켤 수 없습니다.*기록에서 이으세요/);
  }
});

test('a conversation being brought back starts: its start hook leaves it on the track, whose branch is not open yet, and says only that; back, it writes its side of the new contract there; not turned on, it is where it was; one being spawned is told as ever', async () => {
  const text = (t, id, part, env = {}) => {
      const r = spawnSync(process.execPath, [path.resolve('scripts/hook.mjs'), part], {
        cwd: t.dir,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: t.dir, CLAUDE_CODE_ENTRYPOINT: 'cli', ...env },
        input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume', session_id: id, cwd: t.dir, transcript_path: path.join(t.dir, `${id}.jsonl`) }),
      });
      assert.equal(r.stderr, '');
      return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
    },
    place = (t) => {
      const { session, branch } = sessions(t.dir, { host: 'claude' }).connection('A');
      return `${session}/${branch}`;
    },
    LINE = "이 대화는 관리 TF 'tf1'이 다시 부르는 중이다. 곧 오는 관리자의 첫 메시지가 지금 상황이고, 그 전에 기억하는 것과 다르면 그 메시지가 맞다.",
    { sendTo, resumeWith } = deps;
  deps.sendTo = async () => {};
  try {
    for (const [end, target, more] of [['끝남', 'T', {}], ['그만둠', 'T2', { branch: 'T2' }]]) {
      const t = working({ contract: true }),
        env = environment(t.dir, 'tf_state', 'tf_resume', 'tf_close'),
        recall = () => t.do('mgr', 'recall', { conversation: 'claude:A', why: '다시', ...DRAFT, ...more }),
        started = [];
      env.says({ state: { A: { state: 'closed', resumable: true } }, close: { A: { ok: true, closed: true } } });
      t.out({ end });
      text(t, 'A', 'session'); // its place once its track had ended
      const was = t.text('state/conversations/claude-A.json');
      deps.resumeWith = () => {
        started.push(text(t, 'A', 'session') + text(t, 'A', 'tf'), place(t));
        return started.length > 2 ? { answer: { ok: true, resumed: true } } : { error: new Error('켜지지 않음') };
      };
      await assert.rejects(recall(), /명단은 되돌렸습니다/);
      assert.equal(t.text('state/conversations/claude-A.json'), was);
      await recall();
      assert.deepEqual(started, [LINE, `s1/${target}`, LINE, `s1/${target}`], end);
      assert.equal(place(t), `s1/${target}`);
      sessions(t.dir, { host: 'claude' }).branch({ action: 'create', branch: target, ...DRAFT, course: 'C', conversation_id: 'A' });
      assert.ok(JSON.parse(t.text(`sessions/s1/contracts/${target}/contract.json`)).taken);
      assert.match(text(t, 'A', 'tf'), /이 대화의 트랙은/);
    }
    // One being spawned on a line there already.
    const t = working();
    t.do('mgr', 'vacate', { role: 'T' });
    t.do('mgr', 'spawn', { role: 'T', prompt: '이어' });
    const { id, slot } = t.roster().members[0];
    assert.match(text(t, id, 'tf', { HEAD_CONTEXT_TF_SLOT: `tf1/${slot}` }), /이 대화의 트랙은/);
  } finally {
    Object.assign(deps, { sendTo, resumeWith });
  }
});

test('a track an older core closed and took off its line is in the history as ended, by who closed it and when, once; one it took off open or dropped as taken out', () => {
  for (const [how, want] of [['끝남', ['마감 claude:A']], ['중단', ['내보냄 claude:A 옛 판이 뺌']], ['열림', ['내보냄 claude:A 옛 판이 뺌']], ['닫는 중', ['마감 claude:A']]]) {
    const t = working(),
      files = ['tf.json', 'history.jsonl'].map((name) => path.join(t.dir, '.head/tf/tf1', name)),
      was = files.map((file) => fs.readFileSync(file, 'utf8')),
      left = (members) => {
        // The older core keeps what it does not know, and writes no history.
        fs.writeFileSync(files[1], was[1]);
        fs.writeFileSync(files[0], JSON.stringify({ ...JSON.parse(was[0]), members, recent: t.roster().recent }));
      };
    if (how === '중단') t.s.branch({ action: 'abandon', branch: 'T', reason: '그만', conversation_id: 'A' });
    else if (how !== '열림') t.s.save({ branch: 'T', files: [], summary: '끝', history: 'x', recap: '다 했음', conversation_id: 'A' });
    T.syncTracks(t.dir);
    if (how === '닫는 중') {
      left(t.roster().members);
      T.radarTurn(t.dir, { host: 'claude', id: 'mgr' });
      fs.writeFileSync(files[0], JSON.stringify({ ...t.roster(), members: [] }));
    } else left([]);
    for (const again of [1, 2]) T.radarTurn(t.dir, { host: 'claude', id: 'mgr' }) + T.fillText(t.dir);
    // Its records are of a clock behind the roster's.
    const ends = historyOf(t.dir, 'tf1').filter((e) => !['맡김', '대화가 붙음'].includes(e.event));
    assert.deepEqual(ends.map((e) => [e.event, e.conversation, e.how].filter(Boolean).join(' ')), want, how);
    if (want[0].startsWith('마감')) {
      const [e] = ends;
      assert.deepEqual([e.by, e.reason, e.late, e.record.at === e.at], [{ who: 'member', address: 'claude:A' }, '다 했음', true, true], how);
    }
  }
});

test('a conversation that died before its first message went: called again, that message has all it was to say, the new prompt after the one before', async () => {
  const { sendTo, pause } = deps;
  try {
    for (const [end, more] of [['끝남', {}], ['그만둠', { branch: 'T2' }]]) {
      const t = working({ contract: true }),
        env = environment(t.dir, 'tf_state', 'tf_resume', 'tf_close'),
        sent = [],
        recall = (o) => t.do('mgr', 'recall', { conversation: 'claude:A', why: '다시', ...DRAFT, ...more, ...o }),
        ok = { close: { A: { ok: true, closed: true } }, resume: { A: { ok: true, resumed: true } } };
      env.says({ ...ok, state: { A: { state: 'closed', resumable: true } } });
      t.out({ end });
      deps.pause = async () => {};
      deps.sendTo = async () => {
        throw new Error('닿지 않음');
      };
      await recall({ prompt: '꼭 할 일 X' });
      env.says({ ...ok, state: { A: { state: 'crashed', resumable: true } } });
      deps.sendTo = async (_project, _to, text) => void sent.push(text);
      const said = await recall({ prompt: '더할 일 Y' });
      assert.match(said, /합친 글에 옛 값이 섞이기 쉬우니/, end);
      assert.match(sent[0], /계약을 새로 맺습니다\. [^\n]*옛것입니다/, end);
      assert.match(sent[0], /이 트랙의 기록: [1-9]/, end);
      assert.match(sent[0], /이어서 할 일: 꼭 할 일 X\n더할 일 Y/, end);
      assert.equal(/전의 브랜치 'T'은 중단되었습니다/.test(sent[0]), end === '그만둠');
    }
  } finally {
    Object.assign(deps, { sendTo, pause });
  }
});
