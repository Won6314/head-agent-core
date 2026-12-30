import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import * as T from '../core/tf.mjs';
import { historyOf } from '../core/tf-history.mjs';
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
