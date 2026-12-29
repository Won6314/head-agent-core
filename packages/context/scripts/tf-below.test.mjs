import { COURSE } from './test-env.mjs';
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
    // The conversation is on its branch with its work saved and its turn over.
    on: (id, branch) => {
      const transcript = path.join(dir, `${id}.jsonl`);
      fs.writeFileSync(transcript, '');
      s.note(id, { transcript_path: transcript });
      s.load({ name: 's1', conversation_id: id });
      if (s.view('s1').branches.some((b) => b.name === branch)) s.load({ name: 's1', branch, conversation_id: id });
      else s.branch({ action: 'create', branch, goal: branch, problem: 'P', ...COURSE, conversation_id: id });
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
  t.do('mgr', 'add', { conversation: 'claude:M' });
  if (lower) {
    t.do('M', 'promote', { name: 'lower' });
    t.do('M', 'add', { conversation: 'claude:W' });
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
