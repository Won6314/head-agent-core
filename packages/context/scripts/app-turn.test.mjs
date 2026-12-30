import { DRAFT } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import { takeFrom, inboxName } from '../core/inbox.mjs';
import { hold } from '../core/lock.mjs';
import * as T from '../core/tf.mjs';
import { runTurns, runNew, queueFor, takeFor, turnHeld, scopePrefix, resetScope } from '../core/app-turn.mjs';
import { claudePeer } from '../hosts/claude/peer.mjs';
import { deliverToCodex } from '../hosts/codex/deliver.mjs';
import { writePresence as codexPresence, drain } from '../hosts/codex/threads.mjs';
import { antigravityPeer } from '../hosts/antigravity/peer.mjs';
import { appData } from '../hosts/antigravity/wake-key.mjs';
import { transcriptsOf } from '../hosts/claude/process.mjs';
import { actions, deps } from './tf.mjs';
import { runHook } from './hook-run.mjs';

// The receive branch (상세변경계획 B ⑤ R1~R12) and a spawn's first turn, with stand-ins for the
// three command lines (HEAD_CONTEXT_BIN_*): each logs its arguments and the environment it was
// given, and answers as the app does, as the plan file says (ok, fail, denied, sleep, wait).
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = (name) => fs.mkdtempSync(path.join(root, `${name}-`));
const work = fresh('fakes');
const LOG = path.join(work, 'log.jsonl'),
  PLAN = path.join(work, 'plan.json');
const FAKE = `#!${process.execPath}
const fs = require('fs');
const app = process.argv[1].split('/').pop();
const argv = process.argv.slice(2);
let plan = {};
try { plan = JSON.parse(fs.readFileSync(process.env.FAKE_PLAN, 'utf8')); } catch {}
if (app === 'codex' && argv[0] === 'queue') process.exit(0);
const entry = { app, argv, person: process.env.HEAD_CONTEXT_PERSON || null, session: process.env.HEAD_CONTEXT_SESSION || null,
  slot: process.env.HEAD_CONTEXT_TF_SLOT || null, parent: process.env.HEAD_CONTEXT_PARENT || null, start: Date.now() };
if (plan.started) fs.writeFileSync(plan.started, '1');
if (plan.write) fs.writeFileSync(plan.write.file, JSON.stringify(plan.write.value));
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
if (plan.sleepMs) sleep(plan.sleepMs);
if (plan.waitFor) while (!fs.existsSync(plan.waitFor)) sleep(50);
entry.end = Date.now();
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(entry) + '\\n');
const at = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
// newResult: what a first turn (--session-id) answers; verbose: Claude's json answer as the message list
// a folder with verbose on gets (one line, its result element last).
const result = (at('--session-id') && plan.newResult) || plan.result || 'ok';
if (result === 'silent') process.exit(3);
if (app === 'claude') {
  const id = at('--resume') || at('--session-id');
  if (result === 'nosession') { console.log('앞 줄'); console.log(JSON.stringify({ type: 'result', is_error: false, result: 'done' })); console.error('경고 한 줄'); process.exit(0); }
  const answer = { type: 'result', is_error: result === 'fail', result: result === 'fail' ? '시험 오류' : 'done',
    session_id: id, permission_denials: result === 'denied' ? [{ tool_name: 'Bash' }] : [] };
  console.log(JSON.stringify(plan.verbose ? [{ type: 'system', subtype: 'init', session_id: id }, { type: 'assistant', message: { content: [] }, session_id: id },
    { type: 'user', message: { content: [] }, session_id: id }, answer] : answer));
  process.exit(result === 'fail' ? 1 : 0);
}
if (app === 'codex') {
  if (result === 'writer') { console.error('Error: thread/resume failed: thread x already has an active writer (code -32600)'); process.exit(1); }
  const id = argv[1] === 'resume' ? argv[argv.length - 2] : plan.newId || 'cx-new';
  console.log(JSON.stringify({ type: 'thread.started', thread_id: id }));
  if (result === 'fail') { console.log(JSON.stringify({ type: 'turn.failed', error: { message: '시험 오류' } })); process.exit(1); }
  console.log(JSON.stringify({ type: 'turn.completed' }));
  process.exit(0);
}
const id = at('--conversation') || plan.newId || 'agy-new';
console.log(JSON.stringify({ conversation_id: id, status: result === 'fail' ? 'ERROR' : 'SUCCESS',
  response: result === 'denied' ? '' : 'ok', denied_actions: result === 'denied' ? [{ action: 'command' }] : [] }));
`;
const bins = fresh('bins');
for (const name of ['claude', 'codex', 'agy']) {
  fs.writeFileSync(path.join(bins, name), FAKE);
  fs.chmodSync(path.join(bins, name), 0o755);
}
process.env.HEAD_CONTEXT_BIN_CLAUDE = path.join(bins, 'claude');
process.env.HEAD_CONTEXT_BIN_CODEX = path.join(bins, 'codex');
process.env.HEAD_CONTEXT_BIN_AGY = path.join(bins, 'agy');
process.env.FAKE_LOG = LOG;
process.env.FAKE_PLAN = PLAN;
const plan = (value = {}) => {
  fs.writeFileSync(PLAN, JSON.stringify(value));
  fs.rmSync(LOG, { force: true });
};
const log = () => {
  try {
    return fs
      .readFileSync(LOG, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
async function until(check, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`기다렸지만 오지 않음: ${what}`);
}
const results = (dir, host, id) => {
  try {
    return fs
      .readFileSync(path.join(dir, '.head/state/turn', `${host}-${id}.jsonl`), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const lockGone = (dir, host, id) => !fs.existsSync(path.join(dir, '.head/state/turn', `${host}-${id}.lock`));
// Stand-ins for living app processes: a Codex window (codex in its command line), anything else.
const living = [];
function alive(tag) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)', tag], { stdio: 'ignore' });
  living.push(child);
  return child.pid;
}
process.on('exit', () => living.forEach((c) => c.kill()));
const dead = () =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', '0']);
    child.on('exit', () => resolve(child.pid));
  });
function project() {
  const dir = fresh('turn');
  fs.mkdirSync(path.join(dir, '.head'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.head/config.json'),
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  sessions(dir, { host: 'claude' }).create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'boot' });
  return dir;
}
const note = (dir, host, id, info) => sessions(dir, { host }).note(id, info);
// A Claude terminal conversation: its connection and its records.
const terminal = (dir, id, info = { entrypoint: 'cli' }) => {
  note(dir, 'claude', id, info);
  transcript(dir, id, [{ type: 'user' }]);
};
const transcript = (dir, id, lines) => {
  const file = path.join(transcriptsOf(dir), `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
};
// A Codex conversation whose window is open: what reaches it waits in its inbox.
const codexWindow = (dir, id) =>
  codexPresence(dir, { thread_id: id, cwd: dir, engine: { mode: 'embedded', pid: alive('codex-window'), home: dir } });
const agyPresence = (dir, id, value) => {
  const file = path.join(dir, '.head/state/presence', `antigravity-${id}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ host: 'antigravity', conversation_id: id, cwd: dir, at: new Date().toISOString(), ...value }),
  );
  const db = path.join(appData(), 'conversations', `${id}.db`);
  fs.mkdirSync(path.dirname(db), { recursive: true });
  fs.writeFileSync(db, '');
};
// The records of a Codex conversation, for its presence.
const rolloutOf = (dir, id) => {
  const file = path.join(dir, `rollout-${id}.jsonl`);
  fs.writeFileSync(file, '{}\n');
  return file;
};

test('R1 R2 a Claude terminal conversation that ended: resumed by `claude -p --resume`, as a person, with its last permission mode', async () => {
  const dir = project();
  plan();
  note(dir, 'claude', 'c1', { entrypoint: 'cli' });
  transcript(dir, 'c1', [
    { type: 'user', permissionMode: 'default' },
    { type: 'user', permissionMode: 'acceptEdits' },
  ]);
  assert.equal(
    await claudePeer.send('claude:c1', '숫자 2라고만 답해', { project: dir, from: 'codex:cx', fromName: '보낸 창' }),
    'resumed',
  );
  const [turn] = await until(() => log().length && log(), 'claude turn');
  assert.deepEqual(turn.argv.slice(0, 7), [
    '-p',
    '--resume',
    'c1',
    '--output-format',
    'json',
    '--permission-mode',
    'acceptEdits',
  ]);
  assert.deepEqual(turn.argv.slice(7, 8), ['--']);
  assert.equal(
    turn.argv[8],
    '다른 대화에서 온 메시지:\n<cross-session-message from="codex:cx" from-name="보낸 창">\n숫자 2라고만 답해\n</cross-session-message>',
  );
  assert.equal(turn.person, '1');
  await until(() => results(dir, 'claude', 'c1').length, 'result line');
  assert.deepEqual(
    results(dir, 'claude', 'c1').map((r) => [r.result, r.notified]),
    [['ok', false]],
  );
  await until(() => lockGone(dir, 'claude', 'c1'), 'lock released');
  // R2: no connection file; the records say it ran at a terminal.
  plan();
  transcript(dir, 'c2', [{ type: 'user', entrypoint: 'cli', permissionMode: 'bypassPermissions' }]);
  assert.equal(await claudePeer.send('claude:c2', '안녕', { project: dir, from: 'codex:cx' }), 'resumed');
  const [second] = await until(() => log().length && log(), 'claude turn 2');
  assert.deepEqual(second.argv.slice(0, 7), [
    '-p',
    '--resume',
    'c2',
    '--output-format',
    'json',
    '--permission-mode',
    'bypassPermissions',
  ]);
  await until(() => lockGone(dir, 'claude', 'c2') && results(dir, 'claude', 'c2').length, 'turn 2 done');
});

test('R3 app conversations are left as they are: desktop entrypoint, desktop list, a client (connected or only noted)', async () => {
  const dir = project();
  plan();
  note(dir, 'claude', 'd1', { entrypoint: 'claude-desktop' });
  note(dir, 'claude', 'd2', { entrypoint: 'cli' });
  const desk = fresh('desk');
  fs.mkdirSync(path.join(desk, 'acct', 'org'), { recursive: true });
  fs.writeFileSync(path.join(desk, 'acct', 'org', 'local_x.json'), JSON.stringify({ cliSessionId: 'd2' }));
  process.env.HEAD_CONTEXT_DESKTOP_SESSIONS = desk;
  // The mobile chat names itself (HEAD_CONTEXT_CLIENT): the start hook keeps it, connected or not.
  const env = {
    CLAUDE_PROJECT_DIR: dir,
    HEAD_CONTEXT_CLIENT: 'mobile-chat',
    CLAUDE_CODE_ENTRYPOINT: 'sdk-cli',
    HEAD_CONTEXT_PERSON: '1',
  };
  runHook({ hook_event_name: 'SessionStart', session_id: 'm1', source: 'startup', cwd: dir }, { env, part: 'session' });
  runHook(
    { hook_event_name: 'SessionStart', session_id: 'm2', source: 'startup', cwd: dir },
    { env: { ...env, HEAD_CONTEXT_SESSION: 's1' }, part: 'session' },
  );
  const conn = (id) =>
    JSON.parse(fs.readFileSync(path.join(dir, '.head/state/conversations', `claude-${id}.json`), 'utf8'));
  assert.deepEqual([conn('m1').client, conn('m1').session, conn('m1').person], ['mobile-chat', undefined, true]);
  assert.deepEqual([conn('m2').client, conn('m2').session], ['mobile-chat', 's1']);
  try {
    for (const id of ['d1', 'd2', 'm1', 'm2'])
      await assert.rejects(
        claudePeer.send(`claude:${id}`, 'x', { project: dir, from: 'codex:cx' }),
        /^Error: 이 대화가 떠 있지 않고, 닫은 것인지 꺼진 것인지 알 수 없습니다\. 보내지 않았습니다\. 관리 TF의 이력에 없는 대화입니다\./,
        id,
      );
  } finally {
    delete process.env.HEAD_CONTEXT_DESKTOP_SESSIONS;
  }
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(log(), []);
  assert.equal(fs.existsSync(path.join(dir, '.head/state/turn')), false);
  assert.equal(fs.existsSync(path.join(dir, '.head/state/inbox/claude-d1')), false);
});

test('R4 a Claude copy (sdk-cli, not a person) is resumed without HEAD_CONTEXT_PERSON and stays a copy', async () => {
  const dir = project();
  plan();
  terminal(dir, 'w1', { entrypoint: 'sdk-cli' });
  assert.equal(await claudePeer.send('claude:w1', '확인', { project: dir, from: 'codex:cx' }), 'resumed');
  const [turn] = await until(() => log().length && log(), 'copy turn');
  assert.equal(turn.person, null);
  assert.equal(turn.parent, null);
  assert.deepEqual(turn.argv.slice(0, 5), ['-p', '--resume', 'w1', '--output-format', 'json']);
  assert.equal(turn.argv.includes('--permission-mode'), false);
  await until(() => lockGone(dir, 'claude', 'w1'), 'lock released');
  const c = JSON.parse(fs.readFileSync(path.join(dir, '.head/state/conversations/claude-w1.json'), 'utf8'));
  assert.equal('person' in c, false);
});

test('R5 R6 Codex: an ended window or a shared engine without its socket is resumed (no -s); an app conversation goes to its queue', async () => {
  const dir = project();
  plan();
  const rollout = path.join(dir, 'rollout.jsonl');
  fs.writeFileSync(
    rollout,
    JSON.stringify({ type: 'turn_context', payload: { sandbox_policy: { type: 'danger-full-access' } } }) + '\n',
  );
  codexPresence(dir, {
    thread_id: 'e1',
    cwd: dir,
    engine: { mode: 'embedded', pid: await dead(), home: dir },
    transcript_path: rollout,
  });
  assert.equal(await deliverToCodex(dir, 'e1', '숫자 2', { from: 'claude:c9' }), 'resumed');
  const [turn] = await until(() => log().length && log(), 'codex turn');
  assert.deepEqual(turn.argv.slice(0, 5), [
    'exec',
    'resume',
    '--skip-git-repo-check',
    '--json',
    '--dangerously-bypass-approvals-and-sandbox',
  ]);
  assert.equal(turn.argv[5], 'e1');
  assert.equal(
    turn.argv[6],
    '다른 대화에서 온 메시지:\n<cross-session-message from="claude:c9">\n숫자 2\n</cross-session-message>',
  );
  assert.equal(turn.argv.includes('-s'), false);
  await until(() => lockGone(dir, 'codex', 'e1') && results(dir, 'codex', 'e1').length, 'e1 done');
  assert.equal(results(dir, 'codex', 'e1')[0].result, 'ok');
  plan();
  codexPresence(dir, {
    thread_id: 's1x',
    cwd: dir,
    engine: { mode: 'shared', socket: path.join(dir, 'gone.sock'), home: dir },
    transcript_path: rolloutOf(dir, 's1x'),
  });
  assert.equal(await deliverToCodex(dir, 's1x', '공유', { from: 'claude:c9' }), 'resumed');
  const [shared] = await until(() => log().length && log(), 'shared turn');
  assert.deepEqual(shared.argv.slice(0, 4), ['exec', 'resume', '--skip-git-repo-check', '--json']);
  assert.equal(shared.argv[4], 's1x');
  await until(() => lockGone(dir, 'codex', 's1x'), 's1x done');
  // R6: the desktop app's conversation (its queue), and a window that is open (its inbox), as before.
  codexPresence(dir, {
    thread_id: 'app1',
    cwd: dir,
    engine: { mode: 'app', bin: process.env.HEAD_CONTEXT_BIN_CODEX, home: dir },
  });
  assert.equal(await deliverToCodex(dir, 'app1', 'x', { from: 'claude:c9' }), 'app-queued');
  codexWindow(dir, 'open1');
  assert.equal(await deliverToCodex(dir, 'open1', 'x', { from: 'claude:c9' }), 'queued');
  assert.equal(fs.existsSync(path.join(dir, '.head/state/turn/codex-app1.jsonl')), false);
  assert.equal(fs.existsSync(path.join(dir, '.head/state/turn/codex-open1.jsonl')), false);
});

test('R7 Antigravity: run print and ended — resumed; ACP or no run — queued as before', async () => {
  const dir = project();
  plan();
  const gone = await dead();
  agyPresence(dir, 'p1', { pid: gone, run: 'print' });
  agyPresence(dir, 'acp1', { pid: gone, run: 'acp' });
  agyPresence(dir, 'old1', { pid: gone });
  assert.equal(await antigravityPeer.send('antigravity:p1', '안녕', { project: dir, from: 'claude:c9' }), 'resumed');
  const [turn] = await until(() => log().length && log(), 'agy turn');
  assert.deepEqual(turn.argv.slice(0, 1), ['-p']);
  assert.equal(
    turn.argv[1],
    '다른 대화에서 온 메시지:\n<cross-session-message from="claude:c9">\n안녕\n</cross-session-message>',
  );
  assert.deepEqual(turn.argv.slice(2), ['--conversation', 'p1', '--output-format', 'json']);
  assert.equal(await antigravityPeer.send('antigravity:acp1', 'x', { project: dir, from: 'claude:c9' }), 'queued');
  assert.equal(await antigravityPeer.send('antigravity:old1', 'x', { project: dir, from: 'claude:c9' }), 'queued');
  await until(() => lockGone(dir, 'antigravity', 'p1') && results(dir, 'antigravity', 'p1').length, 'p1 done');
  assert.equal(log().length, 1);
});

test('C-1 the resumed input of a bypass conversation (a full-permission TF member): the head line, then the envelopes; two messages in one turn', async () => {
  const dir = project();
  plan();
  note(dir, 'claude', 'full1', { entrypoint: 'sdk-cli', person: true });
  sessions(dir, { host: 'claude' }).load({ name: 's1', conversation_id: 'full1' });
  T.withTf(dir, (ctx) => {
    const { tf } = T.promote(ctx, { name: 'tff', host: 'codex', id: 'mgr' });
    T.addMember(ctx, tf, { role: '작업', host: 'claude', id: 'full1', session: 's1', how: 'spawned' });
  });
  transcript(dir, 'full1', [{ type: 'user', entrypoint: 'sdk-cli', permissionMode: 'bypassPermissions' }]);
  // Two waiting before the runner takes them: one turn.
  queueFor('claude')(dir, 'full1', { from: 'codex:mgr', text: '첫째' });
  assert.equal(
    await claudePeer.send('claude:full1', '둘째', { project: dir, from: 'codex:mgr', fromName: '관리자' }),
    'resumed',
  );
  const [turn] = await until(() => log().length && log(), 'bypass turn');
  assert.deepEqual(turn.argv.slice(0, 7), [
    '-p',
    '--resume',
    'full1',
    '--output-format',
    'json',
    '--permission-mode',
    'bypassPermissions',
  ]);
  assert.equal(turn.argv.includes('--allowedTools'), false);
  assert.equal(turn.argv.at(-2), '--');
  assert.equal(
    turn.argv.at(-1),
    '다른 대화에서 온 메시지:\n<cross-session-message from="codex:mgr">\n첫째\n</cross-session-message>\n\n<cross-session-message from="codex:mgr" from-name="관리자">\n둘째\n</cross-session-message>',
  );
  assert.equal(turn.person, '1');
  await until(() => lockGone(dir, 'claude', 'full1') && results(dir, 'claude', 'full1').length, 'done');
  assert.equal(log().length, 1);
});

test('R8 a Claude conversation with a turn of ours running: messages wait in its inbox and the turns run one after another', async () => {
  const dir = project();
  plan({ sleepMs: 1200 });
  terminal(dir, 'c1');
  assert.equal(await claudePeer.send('claude:c1', '첫째', { project: dir, from: 'codex:cx' }), 'resumed');
  await until(() => turnHeld(dir, 'claude', 'c1'), 'turn running');
  assert.equal(await claudePeer.send('claude:c1', '둘째', { project: dir, from: 'codex:cx' }), 'queued');
  const turns = await until(() => log().length === 2 && log(), 'two turns');
  assert.match(turns[0].argv.at(-1), /첫째/);
  assert.match(turns[1].argv.at(-1), /둘째/);
  assert.ok(turns[1].start >= turns[0].end, 'no overlap');
  await until(() => lockGone(dir, 'claude', 'c1') && results(dir, 'claude', 'c1').length === 2, 'both recorded');
});

test('R9 the message leaves the inbox when the turn starts: a turn longer than 10 minutes never gets it again', async () => {
  const dir = project();
  const go = path.join(work, 'go-r9'),
    started = path.join(work, 'started-r9');
  plan({ waitFor: go, started });
  agyPresence(dir, 'long1', { pid: await dead(), run: 'print' });
  assert.equal(
    await antigravityPeer.send('antigravity:long1', '오래 걸리는 일', { project: dir, from: 'claude:c9' }),
    'resumed',
  );
  await until(() => fs.existsSync(started), 'agy started');
  const inbox = path.join(dir, '.head/state/inbox/antigravity-long1');
  await until(() => !fs.readdirSync(inbox).some((f) => f.startsWith('.taking-')), 'taken out');
  // What the app's own inbox hook would take 11 minutes on: nothing.
  const later = takeFrom(inbox, fs.readdirSync(inbox), { now: Date.now() + 11 * 60 * 1000 });
  assert.deepEqual(later.messages, []);
  later.done();
  fs.writeFileSync(go, '1');
  await until(() => lockGone(dir, 'antigravity', 'long1') && results(dir, 'antigravity', 'long1').length, 'long done');
  assert.equal(log().length, 1);
});

test('R10 a failed or refused turn: the sender is told with the words that did not go in; the result line says so', async () => {
  const dir = project();
  codexWindow(dir, 'sender');
  plan({ result: 'fail' });
  terminal(dir, 'c1');
  assert.equal(await claudePeer.send('claude:c1', '전할 말', { project: dir, from: 'codex:sender' }), 'resumed');
  await until(() => lockGone(dir, 'claude', 'c1') && results(dir, 'claude', 'c1').length, 'failed turn');
  assert.deepEqual(
    results(dir, 'claude', 'c1').map((r) => [r.result, r.notified, r.error]),
    [['failed', true, '시험 오류']],
  );
  const told = drain(dir, 'sender');
  assert.equal(told.length, 1);
  assert.equal(told[0].from, 'head-context');
  assert.equal(told[0].text, '`claude:c1` 대화에 메시지를 넣지 못했습니다: 시험 오류.\n전하지 못한 말:\n전할 말');
  // Antigravity: denied actions.
  plan({ result: 'denied' });
  agyPresence(dir, 'p1', { pid: await dead(), run: 'print' });
  assert.equal(
    await antigravityPeer.send('antigravity:p1', '막힐 말', { project: dir, from: 'codex:sender' }),
    'resumed',
  );
  await until(() => lockGone(dir, 'antigravity', 'p1') && results(dir, 'antigravity', 'p1').length, 'denied turn');
  assert.deepEqual(
    results(dir, 'antigravity', 'p1').map((r) => [r.result, r.notified]),
    [['denied', true]],
  );
  assert.match(
    drain(dir, 'sender')[0].text,
    /^`antigravity:p1` 대화에 메시지를 넣지 못했습니다: 권한 거절: .*\n전하지 못한 말:\n막힐 말$/,
  );
  // From head-context itself: no notice.
  plan({ result: 'fail' });
  assert.equal(await claudePeer.send('claude:c1', '알림', { project: dir, from: 'head-context' }), 'resumed');
  await until(() => results(dir, 'claude', 'c1').length === 2 && lockGone(dir, 'claude', 'c1'), 'second failed');
  assert.equal(results(dir, 'claude', 'c1')[1].notified, false);
  // Codex refuses another writer: the words go to its engine or inbox, no notice.
  plan({ result: 'writer' });
  codexPresence(dir, { thread_id: 'busy', cwd: dir, engine: { mode: 'embedded', pid: await dead(), home: dir }, transcript_path: rolloutOf(dir, 'busy') });
  assert.equal(await deliverToCodex(dir, 'busy', '바쁜 대화에', { from: 'codex:sender' }), 'resumed');
  await until(() => results(dir, 'codex', 'busy').length && lockGone(dir, 'codex', 'busy'), 'writer turn');
  assert.equal(results(dir, 'codex', 'busy')[0].notified, false);
  assert.deepEqual(drain(dir, 'sender'), []);
});

test('R11 a member of a project-permission TF (Claude): the turn allows the TF script only', async () => {
  const dir = project();
  plan();
  terminal(dir, 'mm');
  sessions(dir, { host: 'claude' }).load({ name: 's1', conversation_id: 'mm' });
  T.withTf(dir, (ctx) => {
    const { tf } = T.promote(ctx, { name: 'tfp', permission: 'project', host: 'codex', id: 'mgr' });
    T.addMember(ctx, tf, { role: '작업', host: 'claude', id: 'mm', session: 's1', how: 'bound' });
  });
  assert.equal(await claudePeer.send('claude:mm', '보고해', { project: dir, from: 'codex:mgr' }), 'resumed');
  const [turn] = await until(() => log().length && log(), 'project turn');
  const i = turn.argv.indexOf('--allowedTools');
  assert.ok(i > 0);
  assert.equal(turn.argv[i + 1], `Bash(node ${path.resolve('scripts/tf.mjs')}:*)`);
  assert.ok(turn.argv.indexOf('--') > i + 1);
  await until(() => lockGone(dir, 'claude', 'mm'), 'released');
  // The board was drawn while it ran and after (the last drawing follows the lock's release).
  await until(() => /"running":false/.test(fs.readFileSync(path.join(dir, '.head/tf/tfp/board.js'), 'utf8')), 'drawn after');
});

test('R12 someone else takes the conversation between turns: the rest is handed on and the runner stops; a message at release starts a new runner', async () => {
  const dir = project();
  const presenceFile = path.join(dir, '.head/state/presence/codex-h1.json');
  codexPresence(dir, { thread_id: 'h1', cwd: dir, engine: { mode: 'embedded', pid: await dead(), home: dir }, transcript_path: rolloutOf(dir, 'h1') });
  // While the first turn runs, a person opens the conversation in a window.
  const opened = {
    host: 'codex',
    conversation_id: 'h1',
    cwd: dir,
    mode: 'embedded',
    pid: alive('codex-window'),
    at: new Date().toISOString(),
  };
  plan({ sleepMs: 800, write: { file: presenceFile, value: opened } });
  assert.equal(await deliverToCodex(dir, 'h1', '첫째', { from: 'claude:c9' }), 'resumed');
  await until(() => turnHeld(dir, 'codex', 'h1'), 'running');
  queueFor('codex')(dir, 'h1', { from: 'claude:c9', text: '둘째' });
  await until(() => lockGone(dir, 'codex', 'h1') && results(dir, 'codex', 'h1').length, 'stopped');
  assert.equal(log().length, 1);
  assert.deepEqual(
    drain(dir, 'h1').map((m) => m.text),
    ['둘째'],
  );
  // A message that arrives as the lock is let go: a new runner picks it up.
  plan();
  terminal(dir, 'r1');
  queueFor('claude')(dir, 'r1', { from: 'codex:x', text: '먼저' });
  const h = hold(T.turnBase(dir, 'claude', 'r1'));
  await runTurns(dir, 'claude', 'r1', {
    held: {
      release() {
        h.release();
        queueFor('claude')(dir, 'r1', { from: 'codex:x', text: '늦게 온 말' });
      },
    },
  });
  const turns = await until(() => log().length === 2 && log(), 'second runner');
  assert.match(turns[1].argv.at(-1), /늦게 온 말/);
  await until(() => lockGone(dir, 'claude', 'r1') && results(dir, 'claude', 'r1').length === 2, 'done');
});

test('result lines are kept to the last 500', async () => {
  const dir = project();
  plan();
  terminal(dir, 'c1');
  const file = path.join(dir, '.head/state/turn/claude-c1.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    Array.from({ length: 500 }, (_, i) => JSON.stringify({ result: 'ok', n: i })).join('\n') + '\n',
  );
  assert.equal(await claudePeer.send('claude:c1', 'x', { project: dir, from: 'codex:cx' }), 'resumed');
  await until(() => lockGone(dir, 'claude', 'c1') && log().length, 'turn');
  await until(() => results(dir, 'claude', 'c1').at(-1).since, 'new line');
  const rows = results(dir, 'claude', 'c1');
  assert.equal(rows.length, 500);
  assert.equal(rows[0].n, 1);
});

test('spawn: the first turn runs in the work session with the TF slot; the place is filled (Claude by its given id, Codex by its answer); a failure leaves it 막힘 and tells the manager', async () => {
  const dir = project();
  sessions(dir, { host: 'codex' }).load({ name: 's1', conversation_id: 'mgr' });
  codexWindow(dir, 'mgr');
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tf1', host: 'codex', id: 'mgr' }));
  const who = { host: 'codex', id: 'mgr', project: dir };
  plan({ newId: 'cx-born' });
  actions.spawn(who, { role: '작업', session: 's1', branch: 'w1', goal: 'G', problem: 'P', ...DRAFT, prompt: 'OK라고만 답하고 관리자에게 보고해' });
  const [first] = await until(() => log().length && log(), 'codex first turn');
  assert.deepEqual(first.argv, [
    'exec',
    '--skip-git-repo-check',
    '--json',
    '--dangerously-bypass-approvals-and-sandbox',
    'OK라고만 답하고 관리자에게 보고해',
  ]);
  assert.equal(first.session, 's1');
  assert.match(first.slot, /^tf1\/[0-9a-f-]{36}$/);
  assert.equal(first.person, null);
  const filled = await until(() => {
    const m = JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf1/tf.json'), 'utf8')).members[0];
    return m.id && m;
  }, 'filled');
  assert.deepEqual([filled.id, 'slot' in filled, filled.session, filled.how], ['cx-born', false, 's1', 'spawned']);
  await until(() => results(dir, 'codex', 'cx-born').length, 'first result');
  // Claude: its id is given at the start; HEAD_CONTEXT_PERSON=1 (a member is an ordinary conversation).
  plan();
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tf2', host: 'claude', id: 'cm' }));
  sessions(dir, { host: 'claude' }).load({ name: 's1', conversation_id: 'cm' });
  actions.spawn({ host: 'claude', id: 'cm', project: dir }, { role: '둘', session: 's1', branch: 'w2', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘' });
  const [claudeFirst] = await until(() => log().length && log(), 'claude first turn');
  const member = JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf2/tf.json'), 'utf8')).members[0];
  assert.deepEqual(claudeFirst.argv, [
    '-p',
    '--session-id',
    member.id,
    '--output-format',
    'json',
    '--permission-mode',
    'bypassPermissions',
    '--',
    '해 줘',
  ]);
  assert.equal(claudeFirst.person, '1');
  await until(
    () => !('slot' in JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf2/tf.json'), 'utf8')).members[0]),
    'claude filled',
  );
  await until(() => lockGone(dir, 'claude', member.id), 'claude released');
  // A start that gives no conversation: the line stays 막힘 with why, the manager told with the first words.
  plan({ result: 'silent' });
  actions.spawn(who, { role: '셋', session: 's1', branch: 'w3', goal: 'G', problem: 'P', ...DRAFT, prompt: '못 뜰 일' });
  const gone = await until(() => {
    const m = JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf1/tf.json'), 'utf8')).members.find(
      (x) => x.role === '셋',
    );
    return m.failed && m;
  }, 'failed');
  assert.deepEqual([gone.status, gone.id, 'slot' in gone], ['막힘', null, false]);
  const told = await until(() => {
    const got = drain(dir, 'mgr');
    return got.length && got;
  }, 'manager told');
  assert.match(told[0].text, /대화에 메시지를 넣지 못했습니다: 띄우기 실패: .*\n전하지 못한 말:\n못 뜰 일$/);
  assert.equal(told[0].from, 'head-context');
});

test('spawn by the project\'s own starter (.head/config.json tf_spawn.<app>): it gets the request; with none for that app, the command line as before', async () => {
  const dir = project();
  sessions(dir, { host: 'claude' }).load({ name: 's1', conversation_id: 'cm' });
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tf3', host: 'claude', id: 'cm' }));
  const who = { host: 'claude', id: 'cm', project: dir };
  const config = path.join(dir, '.head/config.json');
  const base = JSON.parse(fs.readFileSync(config, 'utf8'));
  const setting = (tfSpawn) => fs.writeFileSync(config, JSON.stringify({ ...base, ...(tfSpawn ? { tf_spawn: tfSpawn } : {}) }));
  const members = () => JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf3/tf.json'), 'utf8')).members;
  const requests = () => fs.readdirSync(path.join(dir, '.head/state/turn')).filter((f) => /^new-.*\.json$/.test(f));
  // The starter a project names: it keeps what it was given (the request, its arguments, its environment).
  const starter = path.join(fresh('starter'), 'start.cjs');
  const kept = path.join(path.dirname(starter), 'kept.json');
  fs.writeFileSync(
    starter,
    `const fs = require('fs'); const [mode, file] = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify({ mode, file, request: JSON.parse(fs.readFileSync(file, 'utf8')), session: process.env.CLAUDE_CODE_SESSION_ID || null }));
if (mode === 'fail') { console.error('앞 줄'); console.error('모바일챗 띄우기: 서버에 닿지 못했습니다'); process.exit(1); }`,
  );
  // No starter for this app (none at all, then only another app's): the command line, as before.
  for (const tfSpawn of [null, { codex: [process.execPath, starter, 'ok'] }]) {
    setting(tfSpawn);
    plan();
    const out = actions.spawn(who, { role: tfSpawn ? '명령줄2' : '명령줄', session: 's1', branch: tfSpawn ? 'w4b' : 'w4', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘' });
    assert.match(out, /^띄우는 중: /);
    const [first] = await until(() => log().length && log(), 'command line first turn');
    assert.deepEqual(first.argv.slice(0, 2), ['-p', '--session-id']);
    assert.match(first.slot, /^tf3\/[0-9a-f-]{36}$/);
    await until(() => members().every((m) => !('slot' in m)), 'filled');
    await until(() => lockGone(dir, 'claude', first.argv[2]), 'released');
  }
  assert.equal(fs.existsSync(kept), false);
  // The project's starter for this app: run with the request last, the command line not at all.
  setting({ claude: [process.execPath, starter, 'ok'] });
  plan();
  const out = actions.spawn(who, { role: '환경', session: 's1', branch: 'w5', goal: 'G', problem: 'P', ...DRAFT, prompt: '환경에서 해 줘' });
  assert.equal(
    out,
    "띄웠습니다: '환경'(이 프로젝트의 띄우기 명령). 대화가 시작되면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.",
  );
  const got = JSON.parse(fs.readFileSync(kept, 'utf8'));
  const place = members().find((m) => m.role === '환경');
  assert.deepEqual(got.request, {
    tf: 'tf3',
    role: '환경',
    host: 'claude',
    id: place.id,
    session: 's1',
    prompt: '환경에서 해 줘',
    permission: 'full',
    project: dir,
    slot: place.slot,
    env: { HEAD_CONTEXT_SESSION: 's1', HEAD_CONTEXT_TF_SLOT: `tf3/${place.slot}` },
    start: { session: 's1', tf_slot: `tf3/${place.slot}` },
  });
  assert.equal(got.file, path.join(dir, '.head/state/turn', `new-${place.slot}.json`));
  assert.equal(got.session, null, 'the starter does not inherit who started it');
  assert.deepEqual(requests(), [], 'the request is gone once the starter returned');
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(log(), [], 'no command-line turn');
  // Its place is filled by the started conversation's first start hook, as a command-line one's is.
  // (the start hooks' tf part with the request's HEAD_CONTEXT_TF_SLOT; T7 runs a hook itself)
  assert.match(T.hookText(dir, { host: 'claude', id: place.id, slot: got.request.env.HEAD_CONTEXT_TF_SLOT }), /^# 관리 TF 구성원\n/);
  assert.deepEqual(
    (({ id, slot }) => ({ id, slot }))(members().find((m) => m.role === '환경')),
    { id: place.id, slot: undefined },
  );
  // A starter that fails: refused with its last line, its line left 막힘 on its branch, no request left.
  setting({ claude: [process.execPath, starter, 'fail'] });
  const before = members();
  assert.throws(
    () => actions.spawn(who, { role: '실패', session: 's1', branch: 'w6', goal: 'G', problem: 'P', ...DRAFT, prompt: 'x' }),
    (e) => e.code === 'E15' && e.message === '띄우지 못했습니다: 모바일챗 띄우기: 서버에 닿지 못했습니다. 줄은 막힘으로 남겼습니다. 고친 뒤 spawn --role로 다시 붙이세요.',
  );
  assert.deepEqual(members().slice(0, -1), before);
  const left = members().at(-1);
  assert.deepEqual([left.role, left.status, left.id, 'slot' in left, left.failed.why], ['실패', '막힘', null, false, '모바일챗 띄우기: 서버에 닿지 못했습니다']);
  assert.deepEqual(requests(), []);
});

test('verbose json (the message list, a folder with verbose on): a spawn is filled and its first turn ok, no false failure; resumed turns read ok, failed and denied from it', async () => {
  const dir = project();
  sessions(dir, { host: 'claude' }).load({ name: 's1', conversation_id: 'vm' });
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tfv', host: 'codex', id: 'vmgr' }));
  sessions(dir, { host: 'codex' }).load({ name: 's1', conversation_id: 'vmgr' });
  codexWindow(dir, 'vmgr');
  // runNew: a Claude member whose first turn answers with the list.
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tfv2', host: 'claude', id: 'vm' }));
  plan({ verbose: true });
  actions.spawn({ host: 'claude', id: 'vm', project: dir }, { role: '목록', session: 's1', branch: 'w7', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘' });
  const [first] = await until(() => log().length && log(), 'first turn');
  const id = first.argv[2];
  await until(() => lockGone(dir, 'claude', id), 'released');
  const member = JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tfv2/tf.json'), 'utf8')).members[0];
  assert.deepEqual([member.id, 'slot' in member, 'removed_at' in member], [id, false, false]);
  assert.deepEqual(results(dir, 'claude', id).map((r) => r.result), ['ok']);
  // runTurns: the list's result element decides ok / failed / denied.
  for (const [result, want] of [['ok', 'ok'], ['fail', 'failed'], ['denied', 'denied']]) {
    plan({ verbose: true, result });
    await queueFor('claude')(dir, id, { from: 'codex:vmgr', text: `말 ${result}` });
    await runTurns(dir, 'claude', id);
    assert.equal(results(dir, 'claude', id).at(-1).result, want);
    assert.equal(log()[0].argv[1], '--resume');
  }
  assert.equal(results(dir, 'claude', id).at(-2).error, '시험 오류');
  assert.equal(results(dir, 'claude', id).at(-1).error, '권한 거절: Bash');
});

test('a first turn that gives no id: the notice, the place and a state/turn line name the cause (exit code, output ends); messages sent meanwhile take the receive branch at once', async () => {
  const dir = project();
  sessions(dir, { host: 'codex' }).load({ name: 's1', conversation_id: 'nmgr' });
  codexWindow(dir, 'nmgr');
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tfn', host: 'codex', id: 'nmgr' }));
  // A Claude member placed by hand (the manager here is Codex, so the reservation is written directly).
  const slot = 'slot-n', id = '11111111-2222-4333-8444-555555555555';
  T.withTf(dir, (ctx) => T.reserve(ctx, ctx.get('tfn'), { role: '없음', host: 'claude', id, slot, session: 's1' }));
  T.writeRequest(dir, slot, { tf: 'tfn', role: '없음', host: 'claude', id, session: 's1', prompt: '첫 지시', permission: 'full' });
  // The first turn waits until a message for the member has been queued, then answers without a session id.
  const go = path.join(fresh('go'), 'go');
  plan({ newResult: 'nosession', waitFor: go });
  const running = runNew(dir, slot);
  await until(() => fs.existsSync(LOG) || turnHeld(dir, 'claude', id), 'first turn running');
  await queueFor('claude')(dir, id, { from: 'codex:nmgr', text: '첫 턴 동안 보낸 말' });
  fs.writeFileSync(go, '1');
  await running;
  const calls = log();
  assert.equal(calls.length, 2, JSON.stringify(calls.map((c) => c.argv.slice(0, 3))));
  assert.deepEqual(calls[1].argv.slice(0, 3), ['-p', '--resume', id], 'the waiting message went on at once');
  assert.match(calls[1].argv.at(-1), /첫 턴 동안 보낸 말/);
  const want = /^띄우기 실패: 결과에서 대화 ID를 읽지 못했습니다 \(종료 코드 0 · stdout 끝: 앞 줄 ⏎ \{"type":"result","is_error":false,"result":"done"\} · stderr 끝: 경고 한 줄\)$/;
  const place = JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tfn/tf.json'), 'utf8')).members[0];
  assert.deepEqual([place.status, place.id, 'slot' in place], ['막힘', null, false]);
  assert.match(`띄우기 실패: ${place.failed.why}`, want);
  const told = drain(dir, 'nmgr');
  assert.equal(told.length, 1);
  assert.match(told[0].text, /^`claude:11111111` 대화에 메시지를 넣지 못했습니다: 띄우기 실패: 결과에서 대화 ID를 읽지 못했습니다 \(종료 코드 0 · /);
  assert.doesNotMatch(told[0].text, /null/);
  const lines = results(dir, 'claude', id);
  assert.equal(lines.length, 2);
  assert.match(lines[0].error, want);
  assert.deepEqual([lines[0].result, lines[0].code, lines[0].stderr_tail, lines[0].slot, lines[0].notified], ['failed', 0, ['경고 한 줄'], slot, true]);
  assert.equal(lines[1].result, 'ok');
  assert.ok(lockGone(dir, 'claude', id));
});

// 0.10.3 (0.10.3-명세 2·6).
test('0.10.3 the inbox gives messages in the order they came in, in every app (within one millisecond too)', () => {
  const dir = project();
  for (const host of ['claude', 'codex', 'antigravity']) {
    const sent = Array.from({ length: 40 }, (_, i) => `말 ${i}`);
    for (const text of sent) queueFor(host)(dir, `o-${host}`, { from: 'codex:mgr', text });
    const t = takeFor(host)(dir, `o-${host}`);
    assert.deepEqual(
      t.messages.map((m) => m.text),
      sent,
      host,
    );
    t.done();
  }
  // A file another process left with the same millisecond: the new one comes after it.
  const box = fs.mkdtempSync(path.join(root, 'box-'));
  const at = '2026-12-10T00:00:00.000Z';
  fs.writeFileSync(path.join(box, '2026-12-10T00-00-00-000Z-000007-x.json'), '{}');
  assert.match(path.basename(inboxName(box, at)), /^2026-12-10T00-00-00-000Z-000008-[0-9a-f-]{36}\.json$/);
  assert.match(path.basename(inboxName(box, at)), /^2026-12-10T00-00-00-000Z-000009-/);
});

test('0.10.3 the runner in its own scope: with a user systemd that answers, systemd-run --user --scope; otherwise none (as before)', () => {
  const bin = fs.mkdtempSync(path.join(root, 'sdbin-'));
  const fake = (code) => {
    fs.writeFileSync(path.join(bin, 'systemd-run'), `#!/bin/sh\nexit ${code}\n`);
    fs.chmodSync(path.join(bin, 'systemd-run'), 0o755);
  };
  try {
    resetScope();
    assert.equal(scopePrefix({ platform: 'darwin', env: { PATH: bin } }), null);
    resetScope();
    assert.equal(scopePrefix({ platform: 'linux', env: { PATH: path.join(root, 'none') } }), null);
    fake(1);
    resetScope();
    assert.equal(scopePrefix({ platform: 'linux', env: { PATH: bin } }), null, 'no user manager to reach');
    fake(0);
    resetScope();
    assert.deepEqual(scopePrefix({ platform: 'linux', env: { PATH: bin } }), [
      path.join(bin, 'systemd-run'),
      '--user',
      '--scope',
      '--quiet',
      '--collect',
    ]);
    // Tried once per process.
    fake(1);
    assert.notEqual(scopePrefix({ platform: 'linux', env: { PATH: bin } }), null);
  } finally {
    resetScope();
  }
});

// 0.10.5: a member started on a chosen model and effort.
test('0.10.5 the project starter gets --model/--effort in the request and says what it started on; an older starter is told as ignored; a refusal is E15 with its words', () => {
  const dir = project();
  sessions(dir, { host: 'claude' }).load({ name: 's1', conversation_id: 'cm5' });
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tf5', host: 'claude', id: 'cm5' }));
  const who = { host: 'claude', id: 'cm5', project: dir };
  const config = path.join(dir, '.head/config.json');
  const base = JSON.parse(fs.readFileSync(config, 'utf8'));
  const members = () => JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf5/tf.json'), 'utf8')).members;
  const starter = path.join(fresh('starter5'), 'start.cjs');
  const kept = path.join(path.dirname(starter), 'kept.json');
  fs.writeFileSync(
    starter,
    `const fs = require('fs'); const [mode, file] = process.argv.slice(2);
const request = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify(request));
if (mode === 'refuse') { console.error('모바일챗 띄우기: 모르는 모델 \\'' + request.model + '\\'입니다(띄우지 않음). 이 앱에서 고를 수 있는 모델: haiku, sonnet'); process.exit(1); }
if (mode === 'old') { console.log(JSON.stringify({ ok: true, conversationId: request.id })); process.exit(0); }
console.log(JSON.stringify({ ok: true, conversationId: request.id, ...(request.model ? { model: 'claude-' + request.model + '-5-5' } : {}), ...(request.effort ? { effort: request.effort } : {}) }));`,
  );
  const setting = (mode) =>
    fs.writeFileSync(config, JSON.stringify({ ...base, tf_spawn: { claude: [process.execPath, starter, mode] } }));
  setting('new');
  assert.equal(
    actions.spawn(who, { role: '가벼운', session: 's1', branch: 'w8', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘', model: 'haiku', effort: 'low' }),
    "띄웠습니다: '가벼운'(이 프로젝트의 띄우기 명령, 모델 claude-haiku-5-5 · 추론 low). 대화가 시작되면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.",
  );
  const got = JSON.parse(fs.readFileSync(kept, 'utf8'));
  assert.deepEqual([got.model, got.effort], ['haiku', 'low']);
  let m = members().find((x) => x.role === '가벼운');
  assert.deepEqual([m.model, m.effort], ['claude-haiku-5-5', 'low'], 'what it started on, as the starter says');
  // Filled by its start hook before the starter answered: found by its id all the same.
  setting('new');
  const was = deps.startWith;
  deps.startWith = (project, command, file) => {
    const request = JSON.parse(fs.readFileSync(file, 'utf8'));
    T.withTf(project, (ctx) => T.fill(ctx, ctx.get('tf5'), { slot: request.slot, host: 'claude', id: request.id }));
    return { answer: { ok: true, conversationId: request.id, model: 'claude-sonnet-5-5' } };
  };
  try {
    actions.spawn(who, { role: '이미 참', session: 's1', branch: 'w9', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘', model: 'sonnet' });
  } finally {
    deps.startWith = was;
  }
  m = members().find((x) => x.role === '이미 참');
  assert.deepEqual([m.model, 'slot' in m], ['claude-sonnet-5-5', false]);
  // None given: nothing in the request, nothing on the line.
  actions.spawn(who, { role: '기본', session: 's1', branch: 'w10', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘' });
  assert.equal('model' in JSON.parse(fs.readFileSync(kept, 'utf8')), false);
  assert.equal('model' in members().find((x) => x.role === '기본'), false);
  // A starter from before 0.10.5 (it says no model): started on the app's default, told so, nothing on the line.
  setting('old');
  assert.match(
    actions.spawn(who, { role: '옛', session: 's1', branch: 'w11', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘', model: 'haiku', effort: 'low' }),
    /이 프로젝트의 띄우기 명령이 --model·--effort를 받지 않아\(0\.10\.5 전의 띄우기 명령\) 그 앱의 기본으로 떴습니다\.$/,
  );
  m = members().find((x) => x.role === '옛');
  assert.equal('model' in m || 'effort' in m, false);
  // A name the app does not know: refused with the starter's words, the others as they were.
  setting('refuse');
  const before = members();
  assert.throws(
    () => actions.spawn(who, { role: '모름', session: 's1', branch: 'w12', goal: 'G', problem: 'P', ...DRAFT, prompt: 'x', model: 'nope' }),
    (e) =>
      e.code === 'E15' &&
      e.message ===
        "띄우지 못했습니다: 모바일챗 띄우기: 모르는 모델 'nope'입니다(띄우지 않음). 이 앱에서 고를 수 있는 모델: haiku, sonnet. 줄은 막힘으로 남겼습니다. 고친 뒤 spawn --role로 다시 붙이세요.",
  );
  assert.deepEqual(members().slice(0, -1), before);
});

test('0.10.5 the command line (no starter): each app starts the member on the chosen model and effort and keeps them on its resumed turns; a refused first turn leaves the line 막힘 and tells the manager', async () => {
  const dir = project();
  sessions(dir, { host: 'codex' }).load({ name: 's1', conversation_id: 'mgr5' });
  codexWindow(dir, 'mgr5');
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tf6', host: 'codex', id: 'mgr5' }));
  const tfJson = () => JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf6/tf.json'), 'utf8'));
  const who = { host: 'codex', id: 'mgr5', project: dir };
  // Codex: -m and the model_reasoning_effort setting, first and resumed.
  plan({ newId: 'cx-5' });
  actions.spawn(who, { role: '코덱스', session: 's1', branch: 'w13', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘', model: 'gpt-x', effort: 'low' });
  const [first] = await until(() => log().length && log(), 'codex first turn');
  assert.deepEqual(first.argv.slice(-5), ['-m', 'gpt-x', '-c', 'model_reasoning_effort="low"', '해 줘']);
  await until(() => tfJson().members[0].id === 'cx-5', 'filled');
  await until(() => results(dir, 'codex', 'cx-5').length, 'first result');
  await until(() => lockGone(dir, 'codex', 'cx-5'), 'first turn released');
  plan();
  await queueFor('codex')(dir, 'cx-5', { from: 'codex:mgr5', text: '다음' });
  await runTurns(dir, 'codex', 'cx-5');
  // (the first turn's runner may take it itself on its way out)
  const resumed = (await until(() => log().length && log(), 'resumed turn'))[0].argv;
  assert.deepEqual(resumed.slice(0, 2), ['exec', 'resume']);
  assert.deepEqual(resumed.slice(-4, -2), ['-c', 'model_reasoning_effort="low"']);
  assert.ok(resumed.includes('-m') && resumed[resumed.indexOf('-m') + 1] === 'gpt-x');
  // Antigravity and Claude adapters: --model and --effort on both kinds of turn; none given, none passed.
  for (const [host, adapter] of [
    ['antigravity', await import('../hosts/antigravity/turn.mjs')],
    ['claude', await import('../hosts/claude/turn.mjs')],
  ]) {
    const a = adapter.newArgs({ id: 'i', prompt: 'p', permission: 'full', model: 'm1', effort: 'high' });
    const b = adapter.resumeArgs({ id: 'i', message: 'p', model: 'm1', effort: 'high' });
    for (const args of [a, b]) {
      assert.equal(args[args.indexOf('--model') + 1], 'm1', host);
      assert.equal(args[args.indexOf('--effort') + 1], 'high', host);
    }
    for (const args of [adapter.newArgs({ id: 'i', prompt: 'p' }), adapter.resumeArgs({ id: 'i', message: 'p' })])
      assert.equal(args.includes('--model') || args.includes('--effort'), false, host);
  }
  // Claude through runNew: the flags before the prompt; a first turn that fails on the chosen name leaves the line 막힘.
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tf7', host: 'codex', id: 'mgr7' }));
  sessions(dir, { host: 'codex' }).load({ name: 's1', conversation_id: 'mgr7' });
  codexWindow(dir, 'mgr7');
  const slot = 'slot-7',
    id = '77777777-2222-4333-8444-555555555555';
  T.withTf(dir, (ctx) =>
    T.reserve(ctx, ctx.get('tf7'), { role: '모름', host: 'claude', id, slot, session: 's1', model: 'nope' }),
  );
  T.writeRequest(dir, slot, { tf: 'tf7', role: '모름', host: 'claude', id, session: 's1', prompt: '첫 지시', permission: 'full', model: 'nope' });
  // Its start hook filled the place during the first turn (as a real one does).
  T.withTf(dir, (ctx) => T.fill(ctx, ctx.get('tf7'), { slot, host: 'claude', id }));
  plan({ newResult: 'fail' });
  await runNew(dir, slot);
  const call = log()[0].argv;
  assert.deepEqual(call.slice(-4), ['--model', 'nope', '--', '첫 지시']);
  const place = JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tf7/tf.json'), 'utf8')).members[0];
  assert.deepEqual([place.status, place.id, place.failed.why], ['막힘', id, '모델 nope로 첫 턴이 실패함: 시험 오류']);
  const told = await until(() => {
    const got = drain(dir, 'mgr7');
    return got.length && got;
  }, 'manager told');
  assert.match(told[0].text, /^`claude:77777777` 대화에 메시지를 넣지 못했습니다: 띄우기 실패: 모델 nope로 첫 턴이 실패함: 시험 오류\.\n전하지 못한 말:\n첫 지시$/);
  // The same failure with no model chosen keeps the place, as before (a failed first turn of a started conversation).
  const slot2 = 'slot-8',
    id2 = '88888888-2222-4333-8444-555555555555';
  T.withTf(dir, (ctx) => T.reserve(ctx, ctx.get('tf7'), { role: '기본', host: 'claude', id: id2, slot: slot2, session: 's1' }));
  T.writeRequest(dir, slot2, { tf: 'tf7', role: '기본', host: 'claude', id: id2, session: 's1', prompt: 'x', permission: 'full' });
  plan({ newResult: 'fail' });
  await runNew(dir, slot2);
  const kept = T.current(T.allTfs(dir).find((t) => t.name === 'tf7'));
  assert.deepEqual(kept.map((m) => [m.role, m.id, m.status]), [['모름', id, '막힘'], ['기본', id2, '진행']]);
});
