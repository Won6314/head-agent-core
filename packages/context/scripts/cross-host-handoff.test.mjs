import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import { locations } from '../core/storage.mjs';
import { readStart } from '../core/start.mjs';
import { inboxName } from '../core/inbox.mjs';
import { sendTo } from '../core/app-turn.mjs';
import { startReport, endReport } from '../core/self-report.mjs';
import * as T from '../core/tf.mjs';
import { writePresence as codexPresence } from '../hosts/codex/threads.mjs';
import { writePresence as agyPresence } from '../hosts/antigravity/threads.mjs';
import { register as registerSend } from '../hooks/conversations.mjs';

// A conversation handed over from one app to another (a start file's previous and previous_host), run as the apps
// run it: the hooks, tool servers, relay and TF script as processes of their own on one project.
const ROOT = path.resolve('.');
const base = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = (name) => fs.mkdtempSync(path.join(base, `${name}-`));
const HOSTS = ['claude', 'codex', 'antigravity'];
const WAYS = HOSTS.flatMap((from) => HOSTS.filter((to) => to !== from).map((to) => [from, to]));
const PARTS = ['session', 'pins', 'memory', 'context', 'recent', 'recovery', 'tf', 'tf-radar'];
const MANAGER_TEXT = fs.readFileSync(path.join(ROOT, 'instructions/TF_MANAGER.md'), 'utf8').trim();

function run(args, { input = '', env = {}, bin = process.execPath, cwd = ROOT } = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd, env: { ...process.env, HEAD_CONTEXT_SESSION: '', ...env } });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
    child.stdin.on('error', () => {}); // a process that answers without reading its input
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}
const clean = (r) => {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  return r.stdout;
};
function project() {
  const dir = fresh('handoff');
  fs.mkdirSync(path.join(dir, '.head'));
  fs.writeFileSync(
    path.join(dir, '.head/config.json'),
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  const s = sessions(dir, { host: 'claude' });
  s.create({ name: 'demo', context: '# demo\n\nDEMO PURPOSE', conversation_id: 'seed' });
  s.branch({ action: 'create', branch: 'work', problem: 'P', ...COURSE, goal: 'WORK GOAL', conversation_id: 'seed' });
  s.save({
    branch: 'work',
    files: [],
    summary: 'seed record',
    history: 'SEED BODY',
    next: 'n',
    conversation_id: 'seed',
  });
  return dir;
}
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const state = (dir, ...rest) => path.join(locations(dir).state, ...rest);
const startFile = (dir, host, id) => state(dir, 'start', `${host}-${id}.json`);
const writeStart = (dir, host, id, value) => {
  fs.mkdirSync(state(dir, 'start'), { recursive: true });
  fs.writeFileSync(startFile(dir, host, id), typeof value === 'string' ? value : JSON.stringify(value));
};
const bound = (dir, host, id) => sessions(dir, { host }).connection(id);
const envOf = (dir) => ({
  CLAUDE_PROJECT_DIR: dir,
  HEAD_CONTEXT_CODEX_DATA: path.join(dir, 'codex-data'),
  PLUGIN_DATA: path.join(dir, 'agy-data'),
});

const textOf = (stdout) => (stdout ? JSON.parse(stdout).hookSpecificOutput.additionalContext : '');
const claudeHook = async (dir, id, part, input = {}, env = {}) =>
  textOf(
    clean(
      await run(['scripts/hook.mjs', part], {
        input: { hook_event_name: 'SessionStart', source: 'startup', session_id: id, cwd: dir, ...input },
        env: { ...envOf(dir), ...env },
      }),
    ),
  );
const codexHook = async (dir, id, part, input = {}, env = {}) =>
  textOf(
    clean(
      await run(['scripts/codex-hook.mjs', part], {
        input: { hook_event_name: 'SessionStart', source: 'startup', session_id: id, cwd: dir, ...input },
        env: { ...envOf(dir), ...env },
      }),
    ),
  );
const agyHook = async (dir, id, input = {}, env = {}) => {
  const out = clean(
    await run(['scripts/antigravity-hook.mjs'], {
      input: { conversationId: id, cwd: dir, hookEventName: 'PreInvocation', invocationNum: 0, ...input },
      env: { ...envOf(dir), ...env },
    }),
  );
  return out
    ? JSON.parse(out)
        .injectSteps.map((s) => s.systemMessage.systemMessage)
        .join('\n\n')
    : '';
};
// Everything a new conversation of an app is given at its start, joined. Claude's parts run side by side.
async function start(dir, host, id, { transcript, env } = {}) {
  if (host === 'claude')
    return (await Promise.all(PARTS.map((p) => claudeHook(dir, id, p, { transcript_path: transcript }, env)))).join(
      '\n\n',
    );
  if (host === 'codex') return codexHook(dir, id, 'start', { transcript_path: transcript }, env);
  return agyHook(dir, id, { hookEventName: 'SessionStart', transcriptPath: transcript }, env);
}
// What a prompt brings of other conversations' messages.
const prompt = (dir, host, id) => {
  const input = { hook_event_name: 'UserPromptSubmit', prompt: 'hi' };
  if (host === 'claude') return claudeHook(dir, id, 'inbox', input);
  if (host === 'codex') return codexHook(dir, id, 'inbox', input);
  return agyHook(dir, id, { lastUserInput: 'hi' });
};

// A conversation's record as its app writes it: exchanges 1..n, `tag` in each; Antigravity's was compacted after the
// second one, long before the handoff.
const minute = (n) => `2026-12-20T10:${String(n).padStart(2, '0')}:00.000Z`;
function transcriptOf(dir, host, id, tag, n = 7) {
  const rows = [];
  for (let i = 1; i <= n; i++) {
    const [ask, said] = [`${tag}-ASK-${i}`, `${tag}-ANSWER-${i}`];
    if (host === 'claude')
      rows.push(
        { type: 'user', sessionId: id, timestamp: minute(i), message: { role: 'user', content: ask } },
        { type: 'assistant', sessionId: id, message: { role: 'assistant', content: [{ type: 'text', text: said }] } },
      );
    else if (host === 'codex')
      for (const [type, text] of [
        ['UserMessage', ask],
        ['AgentMessage', said],
      ])
        rows.push({
          type: 'event_msg',
          timestamp: minute(i),
          payload: { type: 'item_completed', item: { type, content: [{ type: 'text', text }] } },
        });
    else {
      const row = (type, source, content) => ({ type, source, content, status: 'DONE', created_at: minute(i) });
      rows.push(
        row('USER_INPUT', 'USER_EXPLICIT', `<USER_REQUEST>\n${ask}\n</USER_REQUEST>`),
        row('PLANNER_RESPONSE', 'MODEL', said),
      );
      if (i === 2) rows.push(row('CHECKPOINT', 'SYSTEM', '# Resuming from a compaction'));
    }
  }
  const file = path.join(dir, 'transcripts', `${host}-${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r, i) => JSON.stringify({ step_index: i, ...r })).join('\n') + '\n');
  return file;
}
// A conversation working on the branch, started by its app's own hook, that left one record.
async function worked(dir, host, id, tag, request = { session: 'demo', branch: 'work' }) {
  writeStart(dir, host, id, request);
  const text = await start(dir, host, id, { transcript: transcriptOf(dir, host, id, tag) });
  sessions(dir, { host }).save({
    branch: 'work',
    files: [],
    summary: `${tag} record`,
    history: `${tag} BODY`,
    next: 'go on',
    conversation_id: id,
  });
  return text;
}

test('1a. a start file alone places a new conversation of each app, on main or on an open branch', async () => {
  const dir = project();
  await Promise.all(
    HOSTS.map(async (host) => {
      writeStart(dir, host, 'main-1', { session: 'demo' });
      writeStart(dir, host, 'branch-1', { session: 'demo', branch: 'work' });
      const main = await start(dir, host, 'main-1'),
        branch = await start(dir, host, 'branch-1');
      assert.match(main, /DEMO PURPOSE/, host);
      assert.match(branch, /DEMO PURPOSE[\s\S]*SEED BODY/, host);
      assert.deepEqual([bound(dir, host, 'main-1').session, bound(dir, host, 'main-1').branch], ['demo', null], host);
      assert.deepEqual(
        [bound(dir, host, 'branch-1').session, bound(dir, host, 'branch-1').branch],
        ['demo', 'work'],
        host,
      );
      // Antigravity's one start hook reads it once; Claude's and Codex's parts leave it.
      assert.equal(fs.existsSync(startFile(dir, host, 'branch-1')), host !== 'antigravity', host);
    }),
  );
});

test('1b. Claude start parts in any order give the same place and memory; a bad file is told once; the variable and the file together', async () => {
  const dir = project();
  sessions(dir, { host: 'claude' }).memory({
    action: 'add',
    text: 'SESSION MEMORY',
    evidence: 'e',
    conversation_id: 'seed',
  });
  fs.writeFileSync(
    path.join(dir, '.head/memory.md'),
    fs.readFileSync(path.join(dir, '.head/sessions/demo/memory.md'), 'utf8').replace('SESSION MEMORY', 'GLOBAL MEMORY'),
  );
  const parts = ['pins', 'memory', 'context', 'recovery', 'recent'];
  await worked(dir, 'antigravity', 'ag-0', 'AG');
  const request = { session: 'demo', previous: 'ag-0', previous_host: 'antigravity', memory: 'session' };
  const give = async (id, order) => {
    writeStart(dir, 'claude', id, request);
    const got = {};
    for (const part of order) got[part] = await claudeHook(dir, id, part);
    return got;
  };
  const [before, after] = await Promise.all([
    give('order-1', [...parts, 'session']),
    give('order-2', ['session', ...parts]),
  ]);
  assert.deepEqual(before, { ...after });
  assert.match(before.memory, /SESSION MEMORY/);
  assert.doesNotMatch(before.memory, /GLOBAL MEMORY/);
  assert.match(before.context, /AG BODY/);
  assert.match(before.recovery, /AG record/);
  for (const id of ['order-1', 'order-2']) {
    const c = bound(dir, 'claude', id);
    assert.deepEqual([c.session, c.branch, c.memory, c.previous], ['demo', 'work', 'session', ['antigravity:ag-0']]);
  }

  writeStart(dir, 'claude', 'bad-1', { session: 'demo', previous_host: 'codex' });
  const told = await Promise.all(PARTS.map((p) => claudeHook(dir, 'bad-1', p)));
  assert.equal(told.join('\n').split('시작 파일을 쓰지 못했습니다').length - 1, 1);
  assert.match(
    told[0],
    /^head-context: 시작 파일을 쓰지 못했습니다: 시작 파일의 previous_host는 previous와 함께 줍니다\./,
  );

  const env = { HEAD_CONTEXT_SESSION: 'demo' };
  writeStart(dir, 'claude', 'env-1', { session: 'demo', branch: 'work' });
  await claudeHook(dir, 'env-1', 'session', {}, env);
  assert.equal(bound(dir, 'claude', 'env-1').branch, 'work');
  writeStart(dir, 'claude', 'env-2', { session: 'other', branch: 'work' });
  await claudeHook(dir, 'env-2', 'session', {}, env);
  assert.deepEqual([bound(dir, 'claude', 'env-2').session, bound(dir, 'claude', 'env-2').branch], ['demo', null]);
  writeStart(dir, 'claude', 'env-3', 'broken');
  assert.doesNotMatch(await claudeHook(dir, 'env-3', 'session', {}, env), /시작 파일을/);
  assert.equal(bound(dir, 'claude', 'env-3').session, 'demo');

  process.env.HEAD_CONTEXT_SESSION = 'demo';
  try {
    const full = { branch: 'work', previous: 'x', previous_host: 'codex', tf_slot: 'tf/1', memory: 'none' };
    writeStart(dir, 'claude', 'env-4', full);
    assert.deepEqual(readStart(dir, 'env-4', 'claude'), full);
    writeStart(dir, 'claude', 'env-4', { ...full, session: 'other', previous_host: 'nowhere', tf_slot: 'bad' });
    assert.deepEqual(readStart(dir, 'env-4', 'claude'), { memory: 'none' });
  } finally {
    delete process.env.HEAD_CONTEXT_SESSION;
  }
});

// The start of a turn as the app's prompt hook records it, which needs the app's process above the hook: stand-ins
// named as Codex and Antigravity are, a registry row for Claude.
const engines = fresh('handoff-engines');
fs.writeFileSync(path.join(engines, 'package.json'), '{"type":"commonjs"}\n');
fs.writeFileSync(
  path.join(engines, 'codex.js'),
  "process.exitCode = require('node:child_process').spawnSync(process.execPath, process.argv.slice(2), { stdio: 'inherit' }).status;\n",
);
fs.writeFileSync(path.join(engines, 'agy'), `#!/bin/sh\n"${process.execPath}" "$@"\nstatus=$?\nexit $status\n`, {
  mode: 0o755,
});
async function firstTurn(dir, host, id, text) {
  const input = { hook_event_name: 'UserPromptSubmit', session_id: id, cwd: dir, prompt: text };
  if (host === 'codex')
    clean(await run([path.join(engines, 'codex.js'), 'scripts/codex-hook.mjs', 'inbox'], { input, env: envOf(dir) }));
  else if (host === 'antigravity')
    clean(
      await run(['scripts/antigravity-hook.mjs'], {
        bin: path.join(engines, 'agy'),
        input: { conversationId: id, cwd: dir, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: text },
        env: envOf(dir),
      }),
    );
  else {
    const registry = path.join(dir, 'claude-sessions');
    fs.mkdirSync(registry);
    fs.writeFileSync(path.join(registry, `${process.pid}.json`), JSON.stringify({ sessionId: id, cwd: dir }));
    await claudeHook(dir, id, 'radar', input, { HEAD_CONTEXT_CLAUDE_SESSIONS: registry });
  }
}

test('2a. each of the six ways between two apps: place, memory scope, recovery, exchanges and the self report', async () => {
  await Promise.all(
    WAYS.map(async ([from, to]) => {
      const way = `${from} -> ${to}`,
        dir = project();
      await worked(dir, from, 'old', 'OLD', { session: 'demo', branch: 'work', memory: 'session' });
      const owner = { pid: process.pid };
      startReport(dir, { host: from, id: 'old', text: 'hi', owner });
      endReport(dir, { host: from, id: 'old', outcome: 'ok', text: '답\n[[status: ask | OLD REPORT]]', tokens: 1234 });
      writeStart(dir, to, 'new', { previous: 'old', previous_host: from });
      const text = await start(dir, to, 'new');
      const c = bound(dir, to, 'new');
      assert.deepEqual([c.session, c.branch, c.memory], ['demo', 'work', 'session'], way);
      assert.deepEqual([c.previous, c.cleared], [[`${from}:old`], `${from}:old`], way);
      assert.match(text, /## \/clear 뒤 먼저 할 것/, way);
      assert.match(text.slice(text.indexOf('## 이 대화가 남긴 기록')), /OLD record/, way);
      assert.match(text, /직전 주고받기 5번/, way);
      assert.match(text, /OLD-ASK-3[\s\S]*OLD-ANSWER-7/, way);
      assert.doesNotMatch(text, /OLD-ASK-2/, way);
      // The first turn is a client's restore-only input: the old report stays the last one.
      await firstTurn(
        dir,
        to,
        'new',
        '(자동 입력 · 모델 넘기기 직후) 복원만 해라. 작업 맥락과 최근 대화를 읽고 멈춘다.',
      );
      let report = read(state(dir, 'report', `${to}-new.json`));
      assert.deepEqual([report.active.maintenance, report.last?.line], [true, 'OLD REPORT'], way);
      if (to === 'codex') assert.equal(report.tokens, undefined, way); // another app's count is not Codex's
      endReport(dir, { host: to, id: 'new', outcome: 'ok', text: '복원함' });
      report = read(state(dir, 'report', `${to}-new.json`));
      assert.equal(report.last.line, 'OLD REPORT', way);
    }),
  );
});

// Codex keeps a rollout at <home>/sessions/YYYY/MM/DD and moves it to <home>/archived_sessions when the conversation is
// closed; mobile chat closes the old one before the new one's first turn, so the start hook finds it moved.
test('2c. a Codex conversation archived before the new one starts: its exchanges reach all three apps', async () => {
  await Promise.all(
    HOSTS.map(async (to) => {
      const dir = project(),
        home = path.join(dir, 'cx'),
        name = 'rollout-2026-12-20T10-00-00-old.jsonl';
      const live = path.join(home, 'sessions/2026/12/20', name),
        archived = path.join(home, 'archived_sessions', name);
      for (const file of [live, archived]) fs.mkdirSync(path.dirname(file), { recursive: true });
      writeStart(dir, 'codex', 'old', { session: 'demo', branch: 'work' });
      fs.renameSync(transcriptOf(dir, 'codex', 'old', 'OLD'), live);
      await start(dir, 'codex', 'old', { transcript: live });
      fs.renameSync(live, archived);
      writeStart(dir, to, 'new', { previous: 'old', ...(to === 'codex' ? {} : { previous_host: 'codex' }) });
      const text = await start(dir, to, 'new');
      assert.match(text, /OLD-ASK-3[\s\S]*OLD-ANSWER-7/, to);
    }),
  );
});

test('2b. two handoffs in a row (Claude -> Antigravity -> Codex): the first records are still in the map', async () => {
  const dir = project();
  await worked(dir, 'claude', 'c-1', 'FIRST');
  await worked(dir, 'antigravity', 'a-1', 'SECOND', { previous: 'c-1', previous_host: 'claude' });
  writeStart(dir, 'codex', 'x-1', { previous: 'a-1', previous_host: 'antigravity' });
  const text = await start(dir, 'codex', 'x-1');
  const map = text.slice(text.indexOf('## 이 대화가 남긴 기록'));
  assert.match(map, /SECOND record[\s\S]*FIRST record/);
  assert.match(text, /SECOND-ANSWER-7/);
  const a = bound(dir, 'antigravity', 'a-1'),
    x = bound(dir, 'codex', 'x-1');
  assert.deepEqual([a.previous, a.cleared], [['claude:c-1'], 'claude:c-1']);
  assert.deepEqual([x.previous, x.cleared], [['antigravity:a-1'], 'antigravity:a-1']);
});

const ENV_ID = {
  claude: 'CLAUDE_CODE_SESSION_ID',
  codex: 'CODEX_THREAD_ID',
  antigravity: 'ANTIGRAVITY_CONVERSATION_ID',
};
// The TF script from an app's shell: a stand-in named as the app among its ancestors.
const apps = fresh('handoff-apps');
for (const name of ['claude', 'codex', 'agy'])
  fs.writeFileSync(
    path.join(apps, name),
    `#!/bin/sh\n"${process.execPath}" "${path.join(ROOT, 'scripts/tf.mjs')}" "$@"\nstatus=$?\nexit $status\n`,
    { mode: 0o755 },
  );
const tfScript = async (dir, host, id, args) => {
  const env = Object.fromEntries(Object.values(ENV_ID).map((k) => [k, '']));
  const r = await run(args, {
    bin: path.join(apps, host === 'antigravity' ? 'agy' : host),
    cwd: dir,
    env: { ...env, ...envOf(dir), [ENV_ID[host]]: id },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const tfOf = (dir) => read(path.join(dir, '.head/tf/tf1/tf.json'));
// An open TF with its records filled: a manager (host, id), a member 'worker' and a member 'other'.
function team(dir, manager, worker) {
  for (const [host, id] of [manager, worker, ['codex', 'other-1']])
    sessions(dir, { host }).load({ name: 'demo', conversation_id: id });
  T.withTf(dir, (ctx) => {
    const { tf } = T.promote(ctx, { name: 'tf1', title: 'TF', goal: 'GOAL', host: manager[0], id: manager[1] });
    const member = T.addMember(ctx, tf, {
      role: 'worker',
      host: worker[0],
      id: worker[1],
      session: 'demo',
      how: 'spawned',
    });
    Object.assign(member, { model: 'some-model', effort: 'high' });
    T.addMember(ctx, tf, { role: 'other', host: 'codex', id: 'other-1', session: 'demo', how: 'joined' });
    T.boardLine(ctx, tf, 'ask', { key: 'k1', title: 'ASK', recommend: 'yes', settles: 'S', unknown: '없음' });
    T.boardLine(ctx, tf, 'done', { text: 'DONE' });
    T.boardLine(ctx, tf, 'checkpoint', { member: ['worker'] });
  });
}
const handOver = (dir, [from, old], [to, id]) => writeStart(dir, to, id, { previous: old, previous_host: from });

test('3a. a TF manager handed over keeps the TF whole, whichever Claude part runs first', async () => {
  const cases = [
    [
      ['antigravity', 'm-old'],
      ['claude', 'm-new'],
      ['tf', 'tf-radar'],
    ],
    [
      ['antigravity', 'm-old'],
      ['claude', 'm-new'],
      ['tf-radar', 'tf'],
    ],
    [['antigravity', 'm-old'], ['claude', 'm-new'], null], // side by side
    [
      ['claude', 'm-old'],
      ['antigravity', 'm-new'],
    ],
    [
      ['claude', 'm-old'],
      ['codex', 'm-new'],
    ],
  ];
  await Promise.all(
    cases.map(async ([from, to, order]) => {
      const way = `${from} -> ${to} ${order}`,
        dir = project();
      team(dir, from, ['codex', 'w-1']);
      // The manager had already replaced one of its own app: that bare id gets its app's name when the app changes.
      T.withTf(dir, (ctx) => {
        const tf = ctx.get('tf1');
        tf.manager.previous = ['m-first'];
        ctx.save(tf);
      });
      const was = tfOf(dir),
        page = fs.readFileSync(path.join(dir, '.head/tf/tf1/board.html'), 'utf8'),
        board = path.join(dir, '.head/tf/tf1/board.js');
      fs.writeFileSync(board, 'STALE');
      handOver(dir, from, to);
      let text;
      if (order === undefined) text = await start(dir, to[0], to[1]);
      else if (order === null)
        text = (await Promise.all(['tf', 'tf-radar'].map((p) => claudeHook(dir, to[1], p)))).join('\n\n');
      else {
        text = '';
        for (const part of order) text += `${await claudeHook(dir, to[1], part)}\n\n`;
      }
      assert.ok(text.includes(MANAGER_TEXT), way);
      assert.match(text, /\[tf:tf1 cp:0\/1\]\nask: k1\nmem: worker=run other=run/, way); // whole and unmarked
      const now = tfOf(dir);
      assert.deepEqual([now.manager.host, now.manager.id], to, way);
      assert.deepEqual(now.manager.previous, [`${from[0]}:m-first`, `${from[0]}:m-old`], way);
      for (const key of ['asks', 'checkpoint', 'members', 'recent', 'goal', 'title'])
        assert.deepEqual(now[key], was[key], `${way} ${key}`);
      assert.equal(fs.readFileSync(path.join(dir, '.head/tf/tf1/board.html'), 'utf8'), page, way);
      assert.match(fs.readFileSync(board, 'utf8'), /^tfBoard\(/, way);
      assert.equal(read(state(dir, 'tf-seen', 'tf1.json')).manager, to.join(':'), way);
      assert.equal(await tfScript(dir, 'codex', 'w-1', ['address', '관리자']), to.join(':'), way);
    }),
  );
});

test("3b. a TF member handed over: its new address, the old one kept, the other app's model gone", async () => {
  await Promise.all(
    [
      [
        ['antigravity', 'w-old'],
        ['claude', 'w-new'],
      ],
      [
        ['claude', 'w-old'],
        ['codex', 'w-new'],
      ],
    ].map(async ([from, to]) => {
      const way = `${from} -> ${to}`,
        dir = project();
      team(dir, ['claude', 'm-1'], from);
      handOver(dir, from, to);
      const text = await start(dir, to[0], to[1]);
      assert.match(text, /# 관리 TF 구성원\n[^\n]*맡은 일은 'worker'이다/, way);
      assert.match(text, /지금 관리자 주소: claude:m-1/, way);
      const member = tfOf(dir).members.find((m) => m.role === 'worker');
      assert.deepEqual([member.host, member.id, member.previous], [...to, [from.join(':')]], way);
      assert.ok(!('model' in member) && !('effort' in member), way);
      assert.equal(await tfScript(dir, 'claude', 'm-1', ['address', 'worker']), to.join(':'), way);
    }),
  );
});

// Claude conversations' inbox sockets and registry rows; what each socket was sent.
function sockets(dir) {
  const registry = path.join(process.env.CLAUDE_CONFIG_DIR, 'sessions');
  fs.mkdirSync(registry, { recursive: true });
  const servers = [];
  const files = [];
  return {
    async open(id, pid) {
      const socket = path.join(fresh('s'), 's');
      const got = [];
      const server = net.createServer((c) => c.on('data', (d) => got.push(String(d))).on('error', () => {}));
      await new Promise((resolve) => server.listen(socket, resolve));
      servers.push(server);
      const file = path.join(registry, `${pid}.json`);
      files.push(file);
      fs.writeFileSync(file, JSON.stringify({ pid, sessionId: id, cwd: dir, messagingSocketPath: socket }));
      return { address: `uds:${socket}`, got: () => got.join('') };
    },
    close: () => {
      servers.forEach((s) => s.close());
      files.forEach((f) => fs.rmSync(f, { force: true }));
    },
  };
}
const inbox = (dir, host, id) => {
  try {
    return fs
      .readdirSync(state(dir, 'inbox', `${host}-${id}`))
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => read(state(dir, 'inbox', `${host}-${id}`, f)).text);
  } catch {
    return [];
  }
};
const note = (to) => `참고: 대상 대화가 ${to}로 이동하여 새 주소로 전달했습니다.`;

test('3c. a message to the old address of a TF manager or member goes to the new one, from every sender', async () => {
  const dir = project();
  const live = sockets(dir);
  try {
    // The manager: a Claude /clear, then a handoff to Codex. The member: Codex to Antigravity.
    team(dir, ['claude', 'm-1'], ['codex', 'w-1']);
    writeStart(dir, 'claude', 'm-2', { previous: 'm-1' });
    await claudeHook(dir, 'm-2', 'tf');
    handOver(dir, ['claude', 'm-2'], ['codex', 'm-3']);
    await codexHook(dir, 'm-3', 'start');
    handOver(dir, ['codex', 'w-1'], ['antigravity', 'w-2']);
    await agyHook(dir, 'w-2', { hookEventName: 'SessionStart' });
    assert.deepEqual(tfOf(dir).manager.previous, ['claude:m-1', 'claude:m-2']);
    // Reachable only through their inboxes.
    codexPresence(dir, { thread_id: 'm-3', cwd: dir, engine: { mode: 'app' } });
    agyPresence(dir, { conversation_id: 'w-2' });
    const manager = 'codex:m-3',
      worker = 'antigravity:w-2';

    await codexHook(dir, 'sender', 'session');
    await agyHook(dir, 'sender', { hookEventName: 'SessionStart' });
    const mcp = async (host, id, threadId, text) => {
      const _meta =
        host === 'codex'
          ? { threadId: id, sessionId: id }
          : { 'antigravity.google/conversation_id': id, 'antigravity.google/root_conversation_id': id };
      const r = await run([`scripts/${host}-mcp.mjs`], {
        input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { _meta, name: 'send', arguments: { threadId, prompt: text } } })}\n`,
        env: envOf(dir),
      });
      const { result } = JSON.parse(r.stdout);
      return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
    };
    const old = await live.open('m-2', process.pid),
      stays = await live.open('stays', process.ppid);

    // The tool servers: an address of the handoff, the first one of all, a bare Codex id, a socket.
    const moved = (to, from) => ({ threadId: to, delivery: 'queued', redirected_from: from, note: note(to) });
    assert.deepEqual(await mcp('codex', 'sender', 'claude:m-2', 'T1'), moved(manager, 'claude:m-2'));
    assert.deepEqual(await mcp('antigravity', 'sender', 'claude:m-1', 'T2'), moved(manager, 'claude:m-1'));
    assert.deepEqual(await mcp('codex', 'sender', 'w-1', 'W1'), moved(worker, 'w-1'));
    assert.deepEqual(await mcp('codex', 'sender', old.address, 'T3'), moved(manager, old.address));
    assert.deepEqual(await mcp('antigravity', 'sender', old.address, 'T4'), moved(manager, old.address));
    // Not moved: the answer as before; to itself after the move: refused.
    assert.deepEqual(await mcp('codex', 'sender', manager, 'T5'), { threadId: manager, delivery: 'queued' });
    assert.deepEqual(await mcp('antigravity', 'sender', stays.address, 'S1'), {
      threadId: stays.address,
      delivery: 'sent',
    });
    for (const [host, id, to] of [
      ['codex', 'm-3', 'claude:m-1'],
      ['antigravity', 'w-2', 'codex:w-1'],
    ])
      assert.match((await mcp(host, id, to, 'SELF')).error, /이 대화 자신에게는 보낼 수 없습니다\./, host);

    // Claude's side: the relay alone, then the SendMessage hook over it.
    const relay = async (to, from = 'claude:sender') =>
      JSON.parse(clean(await run(['scripts/relay.mjs', dir, to, from], { input: 'R', env: envOf(dir) })));
    const forwarded = (to, from) => ({ delivered: true, how: 'queued', to, redirected_from: from, note: note(to) });
    assert.deepEqual(await relay('codex:w-1'), forwarded(worker, 'codex:w-1'));
    assert.deepEqual(await relay(old.address), forwarded(manager, old.address));
    assert.deepEqual(await relay(manager), { delivered: true, how: 'queued' });
    for (const to of [stays.address, 'uds:/nowhere']) assert.deepEqual(await relay(to), { passthrough: true });
    assert.deepEqual(await relay(old.address, manager), {
      delivered: false,
      reason: '이 대화 자신에게는 보낼 수 없습니다.',
    });

    let handler;
    registerSend((_event, fn) => {
      handler = fn;
      return { catch() {} };
    });
    const host = (runner) => ({
      plugin: { root: ROOT },
      session: { root: async () => dir, id: async () => 'sender' },
      process: { run: runner || (([, ...args], o) => run(args, { input: o.stdin, env: envOf(dir) })) },
    });
    const send = async (to, { runner, text = 'H' } = {}) => {
      let native = 0;
      const answer = await handler(host(runner), { to, text }, () => (native++, { isDelivered: 'native' }));
      return [answer, native];
    };
    assert.deepEqual(await send('claude:m-1'), [{ isDelivered: true }, 0]);
    assert.deepEqual(await send(old.address), [{ isDelivered: true }, 0]);
    assert.deepEqual(await send(stays.address), [{ isDelivered: 'native' }, 1]);
    // The relay died: a socket goes on as the app sends it, any other address is told as failed.
    const died = async () => ({ stdout: '', stderr: 'crash' });
    assert.deepEqual(await send(stays.address, { runner: died }), [{ isDelivered: 'native' }, 1]);
    assert.equal((await send('claude:m-1', { runner: died }))[0].isDelivered, false);

    // app-turn's own send follows too.
    assert.equal(await sendTo(dir, 'claude:m-2', 'A1'), 'queued');
    assert.deepEqual(inbox(dir, 'codex', 'm-3'), ['T1', 'T2', 'T3', 'T4', 'T5', 'R', 'R', 'H', 'H', 'A1']);
    assert.deepEqual(inbox(dir, 'antigravity', 'w-2'), ['W1', 'R']);

    // A conversation that handed off its seat and later takes a live seat in an open TF is no longer redirected.
    T.withTf(dir, (ctx) => {
      T.addMember(ctx, ctx.get('tf1'), { role: 'rejoined', host: 'claude', id: 'm-1', session: 'S' });
    });
    assert.deepEqual(T.resolveMovedAddress(dir, 'claude:m-1'), { redirected: false, to: 'claude:m-1' });

    // Known to have moved, and the new address cannot be reached: a failure, never the old conversation.
    fs.rmSync(state(dir, 'presence', 'codex-m-3.json'));
    const [failed, native] = await send(old.address);
    assert.equal(failed.isDelivered, false);
    assert.match(failed.reason, /codex:m-3/);
    assert.equal(native, 0);
    assert.equal(old.got(), '');

    // A closed TF forwards nothing.
    T.withTf(dir, (ctx) => T.close(ctx, ctx.get('tf1')));
    assert.deepEqual(T.resolveMovedAddress(dir, 'claude:m-1'), { redirected: false, to: 'claude:m-1' });
    assert.deepEqual(await relay(old.address), { passthrough: true });
  } finally {
    live.close();
  }
});

let tick = 0;
function put(dir, host, id, text) {
  const folder = state(dir, 'inbox', `${host}-${id}`);
  fs.mkdirSync(folder, { recursive: true });
  const at = new Date(Date.parse('2026-12-20T00:00:00.000Z') + 1000 * tick++).toISOString();
  fs.writeFileSync(inboxName(folder, at), JSON.stringify({ from: 'codex:other', text, at }));
}

test('3d. messages still waiting for the replaced conversation reach the new one once, in order; over the Claude budget none is lost', async () => {
  await Promise.all(
    WAYS.map(async ([from, to]) => {
      const way = `${from} -> ${to}`,
        dir = project();
      sessions(dir, { host: from }).load({ name: 'demo', conversation_id: 'old' });
      handOver(dir, [from, 'old'], [to, 'new']);
      await start(dir, to, 'new');
      put(dir, from, 'old', 'WAIT-1');
      put(dir, to, 'new', 'OWN');
      put(dir, from, 'old', 'WAIT-2');
      const got = await prompt(dir, to, 'new');
      assert.match(got, to === 'claude' ? /WAIT-1[\s\S]*WAIT-2/ : /WAIT-1[\s\S]*OWN[\s\S]*WAIT-2/, way);
      assert.deepEqual(inbox(dir, from, 'old'), [], way);
      // A Claude conversation's own inbox is for the turns core/app-turn.mjs runs.
      assert.deepEqual(inbox(dir, to, 'new'), to === 'claude' ? ['OWN'] : [], way);
      assert.doesNotMatch(await prompt(dir, to, 'new'), /WAIT|OWN/, way);
    }),
  );

  const dir = project();
  team(dir, ['antigravity', 'old'], ['codex', 'w-1']);
  handOver(dir, ['antigravity', 'old'], ['claude', 'new']);
  await start(dir, 'claude', 'new');
  const messages = ['A', 'B', 'C'].map((c) => `${c}-FIRST ${c.repeat(3380)} ${c}-LAST`);
  messages.forEach((text) => put(dir, 'antigravity', 'old', text));
  T.withTf(dir, (ctx) => T.boardLine(ctx, ctx.get('tf1'), 'row', { role: 'worker', status: '끝남' }));
  const radar = () => claudeHook(dir, 'new', 'radar', { hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
  const [one, seen] = await Promise.all([prompt(dir, 'claude', 'new'), radar()]);
  assert.ok(one.length <= 9000, String(one.length));
  assert.ok(one.includes(messages[0]) && one.includes(messages[1]) && !one.includes('C-FIRST'));
  assert.ok(one.endsWith('…(이전 대화 인박스에 남은 메시지 1건은 다음 턴에 전달됩니다.)'));
  assert.match(seen, /worker=done/);
  assert.deepEqual(inbox(dir, 'antigravity', 'old'), [messages[2]]);
  const two = await prompt(dir, 'claude', 'new');
  assert.ok(two.includes(messages[2]) && !two.includes('A-FIRST') && !two.includes('다음 턴에'));
  assert.deepEqual(inbox(dir, 'antigravity', 'old'), []);
  assert.equal(await prompt(dir, 'claude', 'new'), '');

  // One message alone over the budget: its beginning in a whole envelope, all of it in a file.
  const long = `LONG-FIRST ${'가'.repeat(10978)} LONG-LAST`;
  put(dir, 'antigravity', 'old', long);
  const cut = await prompt(dir, 'claude', 'new');
  assert.ok(cut.length <= 9000, String(cut.length));
  assert.match(
    cut,
    /^<cross-session-message from="codex:other">\nLONG-FIRST 가+\n…\(전문: [^\n]+\)\n<\/cross-session-message>$/,
  );
  const file = /전문: ([^\n]+)\)\n/.exec(cut)[1];
  assert.equal(path.dirname(file), state(dir, 'inbox', '.overflow'));
  assert.equal(
    fs.readFileSync(file, 'utf8'),
    `<cross-session-message from="codex:other">\n${long}\n</cross-session-message>`,
  );
  assert.deepEqual(inbox(dir, 'antigravity', 'old'), []);
  assert.equal(await prompt(dir, 'claude', 'new'), '');

  // After a former TF holder rejoins a TF (or promotes a second TF) — even BEFORE the successor's first prompt or
  // BETWEEN deferred Claude budget batches — pre-handoff backlog reaches ONLY the successor (never the reactivated
  // predecessor), and new mail addressed to the active seat reaches ONLY the active seat in either prompt order.
  for (const [scenario, timing, order] of [
    ['rejoin', 'before-t1', 'successor-first'],
    ['rejoin', 'before-t1', 'active-first'],
    ['rejoin', 'between-batches', 'successor-first'],
    ['rejoin', 'between-batches', 'active-first'],
    ['promote-tf2', 'before-t1', 'successor-first'],
    ['promote-tf2', 'between-batches', 'active-first'],
  ]) {
    const label = `${scenario}/${timing}/${order}`;
    const d = project();
    team(d, ['codex', 'm-old'], ['antigravity', 'w-1']);
    const pre = ['PRE-1', 'PRE-2', 'PRE-3'].map((k) => `${k} ${'가'.repeat(3400)}`);
    for (const text of pre) put(d, 'codex', 'm-old', text);
    handOver(d, ['codex', 'm-old'], ['claude', 'm-new']);
    await start(d, 'claude', 'm-new');
    // Handoff migrated pre-handoff backlog out of codex-m-old immediately.
    assert.deepEqual(inbox(d, 'codex', 'm-old'), [], `${label} old inbox empty after handoff`);

    const reactivate = async () => {
      if (scenario === 'rejoin') {
        sessions(d, { host: 'codex' }).branch({ action: 'create', branch: 'rejoined', goal: 'rejoined', problem: 'P', ...COURSE, conversation_id: 'm-old' });
        await tfScript(d, 'codex', 'm-old', ['join', '--name', 'tf1', '--role', 'rejoined']);
        assert.equal(await tfScript(d, 'claude', 'm-new', ['address', 'rejoined']), 'codex:m-old', label);
      } else {
        await tfScript(d, 'codex', 'm-old', ['promote', '--name', 'tf2', '--title', 'TF2', '--goal', '두번째']);
      }
      assert.deepEqual(T.resolveMovedAddress(d, 'codex:m-old'), { redirected: false, to: 'codex:m-old' }, label);
    };

    const msg = `NEW-FOR-ACTIVE-${label}`;
    if (timing === 'before-t1') {
      await reactivate();
      put(d, 'codex', 'm-old', msg);
      if (order === 'successor-first') {
        const b1 = await prompt(d, 'claude', 'm-new');
        assert.ok(b1.includes('PRE-1') && b1.includes('PRE-2') && !b1.includes('PRE-3') && !b1.includes(msg), `${label} b1`);
        const b2 = await prompt(d, 'claude', 'm-new');
        assert.ok(b2.includes('PRE-3') && !b2.includes(msg), `${label} b2`);
        const a1 = await prompt(d, 'codex', 'm-old');
        assert.ok(a1.includes(msg) && !a1.includes('PRE-'), `${label} a1`);
      } else {
        const a1 = await prompt(d, 'codex', 'm-old');
        assert.ok(a1.includes(msg) && !a1.includes('PRE-'), `${label} a1`);
        const b1 = await prompt(d, 'claude', 'm-new');
        assert.ok(b1.includes('PRE-1') && b1.includes('PRE-2') && !b1.includes('PRE-3') && !b1.includes(msg), `${label} b1`);
        const b2 = await prompt(d, 'claude', 'm-new');
        assert.ok(b2.includes('PRE-3') && !b2.includes(msg), `${label} b2`);
      }
    } else {
      const b1 = await prompt(d, 'claude', 'm-new');
      assert.ok(b1.includes('PRE-1') && b1.includes('PRE-2') && !b1.includes('PRE-3'), `${label} b1`);
      await reactivate();
      put(d, 'codex', 'm-old', msg);
      if (order === 'successor-first') {
        const b2 = await prompt(d, 'claude', 'm-new');
        assert.ok(b2.includes('PRE-3') && !b2.includes(msg), `${label} b2`);
        const a1 = await prompt(d, 'codex', 'm-old');
        assert.ok(a1.includes(msg) && !a1.includes('PRE-'), `${label} a1`);
      } else {
        const a1 = await prompt(d, 'codex', 'm-old');
        assert.ok(a1.includes(msg) && !a1.includes('PRE-'), `${label} a1`);
        const b2 = await prompt(d, 'claude', 'm-new');
        assert.ok(b2.includes('PRE-3') && !b2.includes(msg), `${label} b2`);
      }
    }
    assert.equal(await prompt(d, 'claude', 'm-new'), '', `${label} b-empty`);
    assert.equal(await prompt(d, 'codex', 'm-old'), '', `${label} a-empty`);
    assert.deepEqual(inbox(d, 'codex', 'm-old'), [], `${label} final old inbox empty`);
  }

  // Second handoff (A -> B -> C) while A is reactivated: C's SessionStart migrates B's legitimate backlog (including
  // any remaining deferred batch in handoff-claude-B) and leaves active A's inbox untouched in all directions.
  for (const [scenario, thirdHost] of [
    ['rejoin', 'antigravity'],
    ['promote-tf2', 'codex'],
  ]) {
    const label = `second-handoff/${scenario}/${thirdHost}`;
    const d = project();
    team(d, ['codex', 'm-a'], ['antigravity', 'w-1']);
    const pre = ['PRE-1', 'PRE-2', 'PRE-3'].map((k) => `${k} ${'가'.repeat(3400)}`);
    for (const text of pre) put(d, 'codex', 'm-a', text);
    handOver(d, ['codex', 'm-a'], ['claude', 'm-b']);
    await start(d, 'claude', 'm-b');
    // B drains batch 1, leaving PRE-3 in handoff-claude-m-b.
    const b1 = await prompt(d, 'claude', 'm-b');
    assert.ok(b1.includes('PRE-1') && b1.includes('PRE-2') && !b1.includes('PRE-3'), `${label} b1`);
    // A reactivates and gets a new message while B hands over to C.
    if (scenario === 'rejoin') {
      sessions(d, { host: 'codex' }).branch({ action: 'create', branch: 'rejoined', goal: 'rejoined', problem: 'P', ...COURSE, conversation_id: 'm-a' });
      await tfScript(d, 'codex', 'm-a', ['join', '--name', 'tf1', '--role', 'rejoined']);
    } else await tfScript(d, 'codex', 'm-a', ['promote', '--name', 'tf2', '--title', 'TF2', '--goal', '두번째']);
    const forA = `FOR-ACTIVE-A-${label}`;
    put(d, 'codex', 'm-a', forA);
    handOver(d, ['claude', 'm-b'], [thirdHost, 'm-c']);
    await start(d, thirdHost, 'm-c');
    // Active A's mail must remain untouched in codex-m-a, while B's deferred PRE-3 migrated to C.
    assert.deepEqual(inbox(d, 'codex', 'm-a'), [forA], `${label} A inbox intact after B->C start`);
    const c1 = await prompt(d, thirdHost, 'm-c');
    assert.ok(c1.includes('PRE-3') && !c1.includes(forA), `${label} C receives only B backlog`);
    const a1 = await prompt(d, 'codex', 'm-a');
    assert.ok(a1.includes(forA) && !a1.includes('PRE-'), `${label} A receives only its own mail`);
    assert.equal(await prompt(d, thirdHost, 'm-c'), '', `${label} C empty`);
    assert.equal(await prompt(d, 'codex', 'm-a'), '', `${label} A empty`);
  }
});

test('4. records written before previous_host still work; a wrong previous_host is refused', async () => {
  const dir = project();
  await Promise.all(
    HOSTS.map(async (host) => {
      // An older connection file: a bare id of the same app, and one before it.
      await worked(dir, host, `${host}-1`, `${host.toUpperCase()}-ONE`);
      sessions(dir, { host }).load({ name: 'demo', branch: 'work', conversation_id: `${host}-2` });
      const file = state(dir, 'conversations', `${host}-${host}-2.json`);
      fs.writeFileSync(file, JSON.stringify({ ...read(file), previous: [`${host}-1`], cleared: `${host}-1` }));
      writeStart(dir, host, `${host}-3`, { previous: `${host}-2` });
      const text = await start(dir, host, `${host}-3`);
      assert.match(
        text.slice(text.indexOf('## 이 대화가 남긴 기록')),
        new RegExp(`${host.toUpperCase()}-ONE record`),
        host,
      );
      const c = bound(dir, host, `${host}-3`);
      assert.deepEqual([c.branch, c.previous, c.cleared], ['work', [`${host}-2`], `${host}-2`], host);
    }),
  );
  // An older tf.json: bare ids stay bare while the app stays the same.
  team(dir, ['claude', 'm-1'], ['codex', 'w-1']);
  for (const [id, previous] of [
    ['m-2', 'm-1'],
    ['m-3', 'm-2'],
  ]) {
    writeStart(dir, 'claude', id, { previous });
    await claudeHook(dir, id, 'tf');
  }
  assert.deepEqual(tfOf(dir).manager.previous, ['m-1', 'm-2']);
  assert.equal(T.resolveMovedAddress(dir, 'claude:m-1').to, 'claude:m-3');
  assert.equal(tfOf(dir).members[0].model, 'some-model');

  const given = (value) => {
    writeStart(dir, 'claude', 'same', value);
    return readStart(dir, 'same', 'claude');
  };
  assert.deepEqual(given({ session: 'demo', previous: 'x' }), { session: 'demo', previous: 'x' });
  assert.throws(() => given({ session: 'demo', previous_host: 'codex' }), {
    message: '시작 파일의 previous_host는 previous와 함께 줍니다.',
  });
  for (const previous_host of ['other', 1, ''])
    assert.throws(() => given({ previous: 'x', previous_host }), {
      message: '시작 파일의 previous_host는 claude·codex·antigravity 중 하나여야 합니다.',
    });
  for (const own of [{}, { previous_host: 'claude' }])
    assert.throws(() => given({ previous: 'same', ...own }), { message: '시작 파일의 previous가 이 대화 자신입니다.' });
  assert.deepEqual(given({ previous: 'same', previous_host: 'codex' }), { previous: 'same', previous_host: 'codex' });
  assert.throws(() => given([]), { message: '시작 파일은 JSON 객체여야 합니다.' });
});
