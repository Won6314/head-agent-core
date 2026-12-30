import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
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
