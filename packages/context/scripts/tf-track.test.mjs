import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessions } from '../core/sessions.mjs';
import * as T from '../core/tf.mjs';

const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();

test('a roster from before tracks keeps every current member: marked, on its branch only when that is its own; let-go lines leave after one backup; a closed TF is not touched', () => {
  const dir = fs.mkdtempSync(path.join(root, 'track-'));
  fs.mkdirSync(path.join(dir, '.head'));
  const s = sessions(dir, { host: 'claude' });
  s.create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'mgr' });
  const on = (id, branch) => {
    s.load({ name: 's1', conversation_id: id });
    if (branch) s.save({ branch, next: 'n', files: [], summary: '일', history: 'x', conversation_id: id });
  };
  on('mgr', 'managed');
  on('own', 'own-work');
  on('main');
  on('twin1', 'shared');
  on('twin2', 'shared');
  on('beside', 'managed');
  on('elsewhere', 'other-tf');
  const line = (role, id, more = {}) => ({ role, host: 'claude', id, previous: [], session: 's1', how: 'bound', status: '진행', next: '', ...more });
  const file = (name) => path.join(dir, '.head/tf', name, 'tf.json');
  const put = (name, tf) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), JSON.stringify({ version: 1, name, title: name, goal: '', permission: 'full', asks: [], recent: [], ...tf }));
    return fs.readFileSync(file(name), 'utf8');
  };
  const manager = (id) => ({ host: 'claude', id, previous: [] });
  const gone = line('떠남', 'gone', { removed_at: '2026-12-01T00:00:00Z', detail: '여기만 있는 상세' });
  const before = put('tf1', {
    status: 'open',
    manager: manager('mgr'),
    members: [gone, line('제 일', 'own'), line('메인', 'main'), line('둘1', 'twin1'), line('둘2', 'twin2'), line('겹침', 'beside'), line('뜨는 중', null, { slot: 'S' })],
  });
  put('tf2', { status: 'open', manager: manager('m2'), members: [line('저쪽', 'elsewhere')] });
  const closed = put('old', { status: 'closed', manager: manager('m3'), members: [gone] });
  const read = (name) => JSON.parse(fs.readFileSync(file(name), 'utf8'));
  const write = () => T.withTf(dir, (ctx) => ctx.save(ctx.get('tf1')));
  write();
  assert.deepEqual(
    read('tf1').members.map((m) => [m.role, m.id, m.legacy, m.branch]),
    [
      ['제 일', 'own', true, 'own-work'],
      ['메인', 'main', true, undefined],
      ['둘1', 'twin1', true, undefined],
      ['둘2', 'twin2', true, undefined],
      ['겹침', 'beside', true, undefined],
      ['뜨는 중', null, true, undefined],
    ],
  );
  const backup = path.join(dir, '.head/backup/tf-tf1-before-tracks.json');
  assert.equal(fs.readFileSync(backup, 'utf8'), before);
  assert.equal(fs.readFileSync(file('old'), 'utf8'), closed);
  // It opens its own branch, and an older core lets another one go: the line gets the branch, the first backup stays.
  on('main', 'opened-later');
  const now = read('tf1');
  now.members.push({ ...gone, role: '또 떠남' });
  fs.writeFileSync(file('tf1'), JSON.stringify(now));
  write();
  assert.equal(read('tf1').members.find((m) => m.role === '메인').branch, 'opened-later');
  assert.equal(read('tf1').members.length, 6);
  assert.equal(fs.readFileSync(backup, 'utf8'), before);
  // No backup can be made: nothing is taken out.
  fs.rmSync(path.join(dir, '.head/backup'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.head/backup'), 'not a folder');
  now.members = [gone, line('제 일', 'own')];
  fs.writeFileSync(file('tf1'), JSON.stringify(now));
  write();
  assert.deepEqual(read('tf1').members.map((m) => m.role), ['떠남', '제 일']);
});
