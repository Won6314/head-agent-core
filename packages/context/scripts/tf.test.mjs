import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import { HOOK_BUDGET } from '../core/recovery.mjs';
import * as T from '../core/tf.mjs';
import { caller, appOf, actions, deps } from './tf.mjs';
import { runHook } from './hook-run.mjs';
import { SOURCE, codexHook } from './codex-tree.mjs';

// The managed TF (상세변경계획 A ⑤ T1~T13, 결정 C9 join). The script runs as each app runs it: from
// the app's shell, the app among its ancestors (a stand-in named claude/codex/agy here) and the
// conversation id the app gives that shell.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = (name) => fs.mkdtempSync(path.join(root, `${name}-`));
const TF = path.resolve('scripts/tf.mjs');
const ENV_ID = {
  claude: 'CLAUDE_CODE_SESSION_ID',
  codex: 'CODEX_THREAD_ID',
  antigravity: 'ANTIGRAVITY_CONVERSATION_ID',
};
const apps = fresh('apps');
for (const name of ['claude', 'codex', 'agy']) {
  const file = path.join(apps, name);
  fs.writeFileSync(file, `#!/bin/sh\n"${process.execPath}" "${TF}" "$@"\nstatus=$?\nexit $status\n`);
  fs.chmodSync(file, 0o755);
}
function tf(dir, host, id, args, env = {}) {
  const clean = { ...process.env };
  for (const k of Object.values(ENV_ID)) delete clean[k];
  const r = spawnSync(path.join(apps, host === 'antigravity' ? 'agy' : host), args, {
    cwd: dir,
    env: { ...clean, ...(id ? { [ENV_ID[host]]: id } : {}), ...env },
    encoding: 'utf8',
  });
  return { status: r.status, out: r.stdout, err: r.stderr.trim() };
}
const ok = (r) => {
  assert.equal(r.status, 0, r.err);
  return r.out;
};
const refused = (r, code) => {
  assert.equal(r.status, 1, r.out);
  assert.equal(r.err.split('\n').length, 1);
  return r.err;
};
function project() {
  const dir = fresh('tf');
  fs.mkdirSync(path.join(dir, '.head'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.head/config.json'),
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  sessions(dir, { host: 'claude' }).create({ name: 's1', context: '# s1\n\n시험 작업 세션', conversation_id: 'm1' });
  sessions(dir, { host: 'claude' }).create({ name: 's2', context: '# s2\n\n둘째', conversation_id: 'm0' });
  return dir;
}
const connect = (dir, host, id, name = 's1') => sessions(dir, { host }).load({ name, conversation_id: id });
const read = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, '.head/tf', name, 'tf.json'), 'utf8'));
const MANAGER_BODY = fs.readFileSync(path.resolve('instructions/TF_MANAGER.md'), 'utf8').trim();

test('T1 promote: one tf.json, the second promote changes nothing, the manager text and the board', () => {
  const dir = project();
  const first = ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '첫 TF', '--goal', '목표 한 줄']));
  assert.match(
    first,
    /^# 관리 TF 관리자\n이 대화는 관리 TF '첫 TF'\(tf1\)의 관리자다\. 현황판: `[^`]+board\.html` 관리 스크립트: `node [^`]+scripts\/tf\.mjs`/,
  );
  assert.ok(first.includes(MANAGER_BODY));
  assert.match(first, /# 관리 TF '첫 TF' \(tf1\) — 열림\n목표: 목표 한 줄\n관리자: claude:m1/);
  assert.match(first, /현황판: .*\.head\/tf\/tf1\/board\.html/);
  const once = read(dir, 'tf1');
  assert.deepEqual(
    {
      name: once.name,
      status: once.status,
      permission: once.permission,
      manager: once.manager.id,
      members: once.members,
    },
    { name: 'tf1', status: 'open', permission: 'full', manager: 'm1', members: [] },
  );
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  assert.deepEqual(read(dir, 'tf1'), once);
  assert.deepEqual(
    fs.readdirSync(path.join(dir, '.head/tf')).filter((f) => !f.startsWith('.')),
    ['tf1'],
  );
  assert.ok(fs.existsSync(path.join(dir, '.head/tf/tf1/board.html')));
  assert.match(fs.readFileSync(path.join(dir, '.head/tf/tf1/board.js'), 'utf8'), /^tfBoard\(\{"name":"tf1"/);
});

test('T2 only conversations working in a work session: promote E24, add of an unconnected target E25; nothing written', () => {
  const dir = project();
  assert.match(
    refused(tf(dir, 'claude', 'loose', ['promote', '--name', 'tfx'])),
    /작업 세션에 연결돼 있지 않습니다\. 작업 세션을 먼저 불러오세요/,
  );
  assert.equal(fs.existsSync(path.join(dir, '.head/tf')), false);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  sessions(dir, { host: 'codex' }).note('cx', { title: '연결 없음' });
  const before = read(dir, 'tf1');
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'codex:cx'])),
    /그 대화는 작업 세션에 연결돼 있지 않습니다/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'codex:nobody'])),
    /이 프로젝트의 대화가 아닙니다: codex:nobody/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'x:1'])),
    /대화 목록\(conversations\)의 보낼 곳/,
  );
  assert.deepEqual(read(dir, 'tf1'), before);
});

test('T3 the calling conversation: the nearest app among the ancestors and its shell variable', () => {
  const tree = (rows) => (pid) => rows[pid] || null;
  const dir = project();
  const env = { CLAUDE_CODE_SESSION_ID: 'c1', CODEX_THREAD_ID: 'x1', ANTIGRAVITY_CONVERSATION_ID: 'a1' };
  // node tf.mjs ← sh ← <app>; the first app going up decides, its variable gives the id.
  const at = (argv) =>
    caller({
      env,
      cwd: path.join(dir, '.head'),
      pid: 10,
      read: tree({
        10: { argv: ['sh', '-c', 'x'], ppid: 11 },
        11: { argv, ppid: 12 },
        12: { argv: ['/usr/bin/claude'], ppid: 1 },
      }),
    });
  assert.deepEqual(at(['/opt/x/agy', 'acp']), { host: 'antigravity', id: 'a1', project: dir });
  assert.deepEqual(at(['/usr/local/bin/codex', 'app-server']), { host: 'codex', id: 'x1', project: dir });
  assert.deepEqual(at(['node', '/lib/node_modules/@openai/codex/bin/codex.js']), {
    host: 'codex',
    id: 'x1',
    project: dir,
  });
  assert.deepEqual(at(['bash']), { host: 'claude', id: 'c1', project: dir });
  assert.equal(appOf(['/home-like/.local/share/claude/versions/2.1.340']), 'claude');
  assert.equal(appOf(['node', '/x/scripts/tf.mjs']), null);
  // No app up the tree, or the app's variable missing: not this conversation.
  assert.throws(
    () => caller({ env, cwd: dir, pid: 10, read: tree({ 10: { argv: ['bash'], ppid: 1 } }) }),
    /이 대화를 알아내지 못했습니다\(앱의 셸에서 실행하세요\)/,
  );
  assert.throws(
    () => caller({ env: {}, cwd: dir, pid: 10, read: tree({ 10: { argv: ['claude'], ppid: 1 } }) }),
    /이 대화를 알아내지 못했습니다/,
  );
  assert.throws(
    () => caller({ env, cwd: root, pid: 10, read: tree({ 10: { argv: ['claude'], ppid: 1 } }) }),
    /head-context 프로젝트 폴더에서 실행하세요/,
  );
  // Run for real from each app's stand-in.
  connect(dir, 'codex', 'x1');
  connect(dir, 'antigravity', 'a1');
  for (const [host, id] of [
    ['codex', 'x1'],
    ['antigravity', 'a1'],
    ['claude', 'm1'],
  ]) {
    const out = ok(tf(dir, host, id, ['promote', '--name', `p-${host}`]));
    assert.match(out, new RegExp(`관리자: ${host}:${id}`));
  }
  assert.match(refused(tf(dir, 'claude', null, ['status'])), /이 대화를 알아내지 못했습니다/);
});

test('T4 one TF per conversation: E2, E3, E4', () => {
  const dir = project();
  connect(dir, 'claude', 'b1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf2'])),
    /^이 대화는 이미 관리 TF '하나'의 관리자입니다\. 한 대화는 관리 TF 하나에만 속합니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'b1', ['promote', '--name', 'tf1'])),
    /^관리 TF 'tf1'에는 이미 관리자\(claude:m1\)가 있습니다\.$/,
  );
  ok(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'claude:b1']));
  assert.match(refused(tf(dir, 'claude', 'b1', ['promote', '--name', 'tf3'])), /관리 TF '하나'의 구성원 '작업'입니다/);
  connect(dir, 'claude', 'c1');
  assert.match(
    refused(tf(dir, 'claude', 'b1', ['add', '--role', '둘', '--conversation', 'claude:c1'])),
    /^관리 TF의 관리자만 할 수 있습니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', '--role', '관리자', '--conversation', 'claude:c1'])),
    /맡은 일 이름은/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'claude:c1'])),
    /맡은 일 이름은/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', '--role', 'x'.repeat(41), '--conversation', 'claude:c1'])),
    /맡은 일 이름은/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', '--role', '나', '--conversation', 'claude:m1'])),
    /^이 대화 자신은 대상이 될 수 없습니다\.$/,
  );
  // add again: same TF, same role, same conversation — nothing changes.
  const before = read(dir, 'tf1');
  ok(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'claude:b1']));
  assert.deepEqual(read(dir, 'tf1'), before);
});

test('T5 a closed TF: every management action is E5 alone; status shows it closed', () => {
  const dir = project();
  connect(dir, 'claude', 'b1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  ok(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'claude:b1']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'q1', '--text', '물음']));
  assert.match(ok(tf(dir, 'claude', 'm1', ['close', '--reason', '다 함'])), /닫았습니다/);
  const closed = read(dir, 'tf1');
  assert.equal(closed.status, 'closed');
  assert.deepEqual(closed.asks, []);
  assert.equal(closed.members[0].removed_reason, '다 함');
  assert.ok(closed.members[0].removed_at);
  assert.deepEqual(closed.recent[0].kind, '끝남');
  for (const args of [
    ['add', '--role', '둘', '--conversation', 'claude:b1'],
    ['spawn', '--role', '둘', '--session', 's1', '--prompt', 'x'],
    ['board', '--part', 'goal', '--text', 'g'],
    ['close'],
    ['remove', '--role', '작업'],
    ['address', '관리자'],
  ])
    assert.equal(refused(tf(dir, 'claude', 'm1', args)), "관리 TF 'tf1'은 닫혀 있습니다.", args.join(' '));
  assert.match(ok(tf(dir, 'claude', 'm1', ['status'])), /— 닫힘/);
  // The member that was let go is in no TF now.
  assert.match(refused(tf(dir, 'claude', 'b1', ['status'])), /^이 대화는 관리 TF에 속하지 않습니다\.$/);
  assert.match(fs.readFileSync(path.join(dir, '.head/tf/tf1/board.js'), 'utf8'), /"status":"closed"/);
  // Promote again: open again under this manager; the old member line stays let go.
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  assert.equal(read(dir, 'tf1').status, 'open');
  assert.ok(read(dir, 'tf1').members[0].removed_at);
});

test('T6 a member of another TF: E10; let go, then bound to the other — the old line keeps removed_at', () => {
  const dir = project();
  for (const id of ['x1', 'm2']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  ok(tf(dir, 'claude', 'm2', ['promote', '--name', 'tf2']));
  ok(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'claude:x1']));
  assert.match(
    refused(tf(dir, 'claude', 'm2', ['add', '--role', '작업', '--conversation', 'claude:x1'])),
    /^그 대화는 관리 TF '하나'에 속해 있습니다/,
  );
  const released = ok(tf(dir, 'claude', 'm1', ['remove', '--role', '작업', '--reason', '옮김']));
  assert.match(released, /관리 TF '하나'에서 풀렸습니다\. 이제 관리자에게 보고하지 않아도 됩니다\.\n\n주소: claude:x1/);
  const added = ok(tf(dir, 'claude', 'm2', ['add', '--role', '작업', '--conversation', 'claude:x1']));
  assert.match(added, /^# 관리 TF 구성원\n.*맡은 일은 '작업'이다\.\n- .*지금 관리자 주소: claude:m2 /);
  assert.match(added, /주소: claude:x1\n이 주소로 위 안내를 보내세요\./);
  assert.equal(read(dir, 'tf1').members[0].removed_reason, '옮김');
  assert.equal(read(dir, 'tf2').members[0].how, 'bound');
  assert.match(refused(tf(dir, 'claude', 'm1', ['remove', '--role', '작업'])), /^이 TF에 '작업' 구성원이 없습니다\.$/);
});

test('T7 a spawned place is filled by the first start hook (HEAD_CONTEXT_TF_SLOT) once; the member notice', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  T.withTf(dir, (ctx) =>
    T.reserve(ctx, ctx.get('tf1'), { role: '작업', host: 'codex', id: null, slot: 'S1', session: 's1' }),
  );
  assert.match(ok(tf(dir, 'claude', 'm1', ['status'])), /- 작업 · 진행 · codex: 띄우는 중/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['address', '작업'])), /^'작업'은 아직 띄우는 중입니다\./);
  const start = { hook_event_name: 'SessionStart', session_id: 'new-x', source: 'startup', cwd: dir };
  const first = codexHook(SOURCE, 'tf', start, {
    HEAD_CONTEXT_TF_SLOT: 'tf1/S1',
    HEAD_CONTEXT_CODEX_DATA: fresh('data'),
  });
  assert.equal(first.stderr, '');
  assert.match(
    first.text,
    /^# 관리 TF 구성원\n이 대화는 관리 TF '하나'의 구성원이고 맡은 일은 '작업'이다\.\n- 결과·막힘·질문은 관리자에게 보고한다\. 지금 관리자 주소: claude:m1 \(바뀌었을 수 있으면 `node [^`]+\/scripts\/tf\.mjs address 관리자`로 다시 받는다\)/,
  );
  const filled = read(dir, 'tf1');
  assert.equal(filled.members[0].id, 'new-x');
  assert.equal('slot' in filled.members[0], false);
  const again = codexHook(SOURCE, 'tf', start, {
    HEAD_CONTEXT_TF_SLOT: 'tf1/S1',
    HEAD_CONTEXT_CODEX_DATA: fresh('data'),
  });
  assert.equal(again.text, first.text);
  assert.deepEqual(read(dir, 'tf1'), filled);
  assert.equal(ok(tf(dir, 'claude', 'm1', ['address', '작업'])).trim(), 'codex:new-x');
  assert.equal(ok(tf(dir, 'codex', 'new-x', ['address', '관리자'])).trim(), 'claude:m1');
  assert.match(refused(tf(dir, 'codex', 'new-x', ['address', '작업'])), /^구성원은 "관리자" 주소만 받습니다\.$/);
});

test('T8 the start hook follows /clear and continuation, gives the manager its instructions and status (resume too), cut to the cap', () => {
  const dir = project();
  connect(dir, 'codex', 'X');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  ok(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'codex:X']));
  // The manager continues as M2 (Claude: the replaced conversation is in its ancestry).
  const m2 = T.hookText(dir, { host: 'claude', id: 'M2', previous: () => ['m1'] });
  assert.ok(m2.startsWith("# 관리 TF 관리자\n이 대화는 관리 TF '하나'(tf1)의 관리자다."));
  assert.ok(m2.includes(MANAGER_BODY));
  assert.match(m2, /관리자: claude:M2/);
  assert.deepEqual(read(dir, 'tf1').manager.previous, ['m1']);
  assert.equal(read(dir, 'tf1').manager.id, 'M2');
  // A Codex member's /clear through a start file's previous.
  fs.mkdirSync(path.join(dir, '.head/state/start'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.head/state/start/codex-X2.json'), JSON.stringify({ previous: 'X' }));
  const data = fresh('data');
  const x2 = codexHook(
    SOURCE,
    'tf',
    { hook_event_name: 'SessionStart', session_id: 'X2', source: 'clear', cwd: dir },
    { HEAD_CONTEXT_CODEX_DATA: data },
  );
  assert.match(x2.text, /^# 관리 TF 구성원/);
  assert.match(x2.text, /지금 관리자 주소: claude:M2/);
  const member = read(dir, 'tf1').members[0];
  assert.deepEqual([member.id, member.previous], ['X2', ['X']]);
  // Following again changes nothing; previous never holds an id twice.
  T.hookText(dir, { host: 'codex', id: 'X2', previous: ['X'] });
  assert.deepEqual(read(dir, 'tf1').members[0].previous, ['X']);
  // Claude's own hook process (the tf part) on resume and compact; a fork or an in-conversation task gets nothing.
  for (const source of ['resume', 'compact', 'startup', 'clear']) {
    const out = runHook(
      { hook_event_name: 'SessionStart', session_id: 'M2', source, cwd: dir },
      { env: { CLAUDE_PROJECT_DIR: dir }, part: 'tf' },
    );
    assert.match(JSON.parse(out).hookSpecificOutput.additionalContext, /^# 관리 TF 관리자/, source);
  }
  assert.equal(
    runHook(
      { hook_event_name: 'SessionStart', session_id: 'M2', source: 'fork', cwd: dir },
      { env: { CLAUDE_PROJECT_DIR: dir }, part: 'tf' },
    ),
    '',
  );
  assert.equal(
    runHook(
      { hook_event_name: 'SessionStart', session_id: 'M2', agent_id: 'a', source: 'startup', cwd: dir },
      { env: { CLAUDE_PROJECT_DIR: dir }, part: 'tf' },
    ),
    '',
  );
  assert.equal(
    codexHook(
      SOURCE,
      'tf',
      { hook_event_name: 'SessionStart', session_id: 'X2', source: 'resume', cwd: dir },
      { HEAD_CONTEXT_CODEX_DATA: data },
    ).text.startsWith('# 관리 TF 구성원'),
    true,
  );
  assert.equal(
    codexHook(
      SOURCE,
      'tf',
      { hook_event_name: 'SessionStart', session_id: 'X2', source: 'fork', cwd: dir },
      { HEAD_CONTEXT_CODEX_DATA: data },
    ).text,
    '',
  );
  // Not in a TF: nothing.
  assert.equal(T.hookText(dir, { host: 'claude', id: 'other' }), '');
  // A status longer than the cap: cut, with where the whole is.
  T.withTf(dir, (ctx) => {
    const t = ctx.get('tf1');
    for (let i = 0; i < 300; i++)
      T.reserve(ctx, t, { role: `일${i}`, host: 'claude', id: `id${i}`, slot: `s${i}`, session: 's1' });
    for (let i = 0; i < 10; i++) T.boardLine(ctx, t, 'done', { text: '끝난 일 '.repeat(30) });
  });
  const cut = runHook(
    { hook_event_name: 'SessionStart', session_id: 'M2', source: 'compact', cwd: dir },
    { env: { CLAUDE_PROJECT_DIR: dir }, part: 'tf' },
  );
  const text = JSON.parse(cut).hookSpecificOutput.additionalContext;
  assert.ok(text.length <= HOOK_BUDGET, String(text.length));
  assert.ok(text.includes(MANAGER_BODY));
  assert.match(text, /전체: `node [^`]+\/scripts\/tf\.mjs status`$/);
  assert.ok(T.statusText(dir, read(dir, 'tf1')).length > HOOK_BUDGET);
});

test('T8b Antigravity start hook puts the tf part in; the conversation /clear left hands its place over', () => {
  const dir = project();
  connect(dir, 'antigravity', 'a1');
  ok(tf(dir, 'antigravity', 'a1', ['promote', '--name', 'tfa', '--title', '에이']));
  fs.mkdirSync(path.join(dir, '.head/state/start'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.head/state/start/antigravity-a2.json'), JSON.stringify({ previous: 'a1' }));
  const data = fresh('agydata');
  const r = spawnSync(process.execPath, [path.resolve('scripts/antigravity-hook.mjs')], {
    input: JSON.stringify({ conversationId: 'a2', cwd: dir, hookEventName: 'SessionStart', invocationNum: 0 }),
    env: { ...process.env, PLUGIN_DATA: data, PLUGIN_ROOT: SOURCE },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const steps = JSON.parse(r.stdout).injectSteps.map((s) => s.systemMessage.systemMessage);
  assert.ok(
    steps.some((s) => s.startsWith("# 관리 TF 관리자\n이 대화는 관리 TF '에이'(tfa)의 관리자다.")),
    steps.join('\n---\n').slice(0, 400),
  );
  assert.deepEqual([read(dir, 'tfa').manager.id, read(dir, 'tfa').manager.previous], ['a2', ['a1']]);
});

test('T9 board: ask, answer, row ended twice — the asks empty, one decision and one ended in recent', () => {
  const dir = project();
  connect(dir, 'claude', 'b1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  ok(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'claude:b1']));
  ok(
    tf(dir, 'claude', 'm1', [
      'board',
      '--part',
      'ask',
      '--key',
      'q1',
      '--text',
      '어느 쪽?',
      '--recommend',
      'A',
      '--waiting',
      '작업',
    ]),
  );
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'q1', '--text', '어느 쪽으로?']));
  assert.equal(read(dir, 'tf1').asks.length, 1);
  assert.match(fs.readFileSync(path.join(dir, '.head/tf/tf1/board.js'), 'utf8'), /어느 쪽으로\?/);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'answer', '--key', 'q1', '--text', 'A로']));
  assert.match(
    ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '작업', '--status', '끝남', '--next', '없음'])),
    /고쳤습니다/,
  );
  assert.match(
    ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '작업', '--status', '끝남', '--next', '없음'])),
    /바뀐 것이 없습니다/,
  );
  const t = read(dir, 'tf1');
  assert.deepEqual(t.asks, []);
  assert.deepEqual(
    t.recent.map((r) => [r.kind, r.text]),
    [
      ['끝남', '작업: 없음'],
      ['결정', '어느 쪽으로? → A로'],
    ],
  );
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'goal', '--text', '새 목표']));
  assert.equal(read(dir, 'tf1').goal, '새 목표');
  for (let i = 0; i < 12; i++) ok(tf(dir, 'claude', 'm1', ['board', '--part', 'done', '--text', `일 ${i}`]));
  assert.equal(read(dir, 'tf1').recent.length, 10);
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'answer', '--key', 'q9', '--text', 'x'])),
    /^현황판에 'q9' 정할 것이 없습니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'a b', '--text', 'x'])),
    /^key는 영문·숫자·한글·\._- 20자 이하입니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '작업', '--status', '쉼'])),
    /^status는 진행·막힘·기다림·끝남 중 하나입니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '없음', '--status', '진행'])),
    /^이 TF에 '없음' 구성원이 없습니다\.$/,
  );
});

test('T10 spawn refused: first-run questions left (E12), session and prompt (E13, E14); a starter that throws (E15) puts the roster back', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  const config = path.join(dir, '.head/config.json');
  fs.writeFileSync(config, JSON.stringify({ first_run: { setup: 'done' } }));
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 's1', '--prompt', 'x'])),
    /^이 프로젝트에 첫 실행 질문이 남아 있어/,
  );
  fs.writeFileSync(
    config,
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 'none', '--prompt', 'x'])),
    /^작업 세션 'none'이 없습니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 's1', '--prompt', ' '])),
    /^첫 지시는 비어 있지 않고 100,000바이트 이하여야 합니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 's1', '--prompt', '가'.repeat(40000)])),
    /100,000바이트/,
  );
  const before = read(dir, 'tf1');
  const was = deps.startNew;
  deps.startNew = () => new Error('시험 실패');
  try {
    assert.throws(
      () => actions.spawn({ host: 'claude', id: 'm1', project: dir }, { role: '작업', session: 's1', prompt: '해 줘' }),
      (e) => e.code === 'E15' && e.message === '띄우지 못했습니다: 시험 실패. 명단은 되돌렸습니다.',
    );
  } finally {
    deps.startNew = was;
  }
  assert.deepEqual(read(dir, 'tf1').members, before.members);
  assert.deepEqual(
    fs.readdirSync(path.join(dir, '.head/state/turn')).filter((f) => f.startsWith('new-') && f.endsWith('.json')),
    [],
  );
  // A starter that starts: the place and the owner-only request it reads.
  deps.startNew = () => null;
  try {
    const out = actions.spawn(
      { host: 'claude', id: 'm1', project: dir },
      { role: '작업', session: 's1', prompt: '해 줘' },
    );
    assert.equal(out, "띄우는 중: '작업'. 첫 턴이 끝나면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.");
  } finally {
    deps.startNew = was;
  }
  const m = read(dir, 'tf1').members[0];
  assert.deepEqual(
    [m.role, m.host, m.how, m.session, typeof m.id, typeof m.slot],
    ['작업', 'claude', 'spawned', 's1', 'string', 'string'],
  );
  const request = path.join(dir, '.head/state/turn', `new-${m.slot}.json`);
  assert.equal(fs.statSync(request).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(request, 'utf8')), {
    tf: 'tf1',
    role: '작업',
    host: 'claude',
    id: m.id,
    session: 's1',
    prompt: '해 줘',
    permission: 'full',
  });
});

test('T11 Codex promote --permission project: registered, with W1 when codex sandbox fails', () => {
  const dir = project();
  connect(dir, 'codex', 'x1');
  connect(dir, 'codex', 'x2');
  const fake = (code) => {
    const file = path.join(fresh('codexbin'), 'codex');
    fs.writeFileSync(file, `#!/bin/sh\n[ "$1" = sandbox ] && exit ${code}\nexit 0\n`);
    fs.chmodSync(file, 0o755);
    return file;
  };
  const out = ok(
    tf(dir, 'codex', 'x1', ['promote', '--name', 'tfc', '--permission', 'project'], {
      HEAD_CONTEXT_BIN_CODEX: fake(1),
    }),
  );
  assert.equal(read(dir, 'tfc').permission, 'project');
  assert.ok(out.trimEnd().endsWith(T.W1));
  const fine = ok(
    tf(dir, 'codex', 'x2', ['promote', '--name', 'tfd', '--permission', 'project'], {
      HEAD_CONTEXT_BIN_CODEX: fake(0),
    }),
  );
  assert.ok(!fine.includes(T.W1));
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfe', '--permission', 'all'])),
    /permission은 full 또는 project/,
  );
});

test('T12 the skill, the manager instructions and the board page carry no absolute path or product name', () => {
  for (const file of ['skills/tf-manager/SKILL.md', 'instructions/TF_MANAGER.md', 'assets/tf-board.html']) {
    const text = fs.readFileSync(path.resolve(file), 'utf8');
    assert.doesNotMatch(text, new RegExp('/' + 'ho' + 'me/|/' + 'Us' + 'ers/|' + 'noah' + 'chat|him' + 'itsu'), file);
  }
  const skill = fs.readFileSync(path.resolve('skills/tf-manager/SKILL.md'), 'utf8');
  assert.match(
    skill,
    /^---\nname: tf-manager\ndescription: 관리 TF\(관리자 대화 하나가 구성원 대화들을 맡아 굴리는 TF\)를 만들거나/,
  );
  assert.match(
    skill,
    /\n- 구성원은 관리자가 묶거나\(add\) 띄워서\(spawn\) 되고, 스스로 `join --name <TF> --role <맡은 일>`로 들어갈 수도 있다\. 스스로 들어가면 출력된 주소로 관리자에게 알린다\.\n/,
  );
  const html = fs.readFileSync(path.resolve('assets/tf-board.html'), 'utf8');
  for (const needed of [
    "'./board.js?t='",
    'setInterval(load, 2000)',
    "type: 'head-tf-open'",
    '현황판 파일을 읽지 못합니다 — 다시 열어 주세요',
    '지금 명령줄 턴이 돌고 있어 열면 기록이 겹칠 수 있습니다',
    'ID 복사',
  ])
    assert.ok(html.includes(needed), needed);
});

test('T-join: a connected conversation joins itself (how joined, the manager address); E26, E2, E5', () => {
  const dir = project();
  for (const id of ['j1', 'm2', 'j2']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  const out = ok(tf(dir, 'claude', 'j1', ['join', '--name', 'tf1', '--role', '조사']));
  assert.match(out, /^# 관리 TF 구성원\n이 대화는 관리 TF '하나'의 구성원이고 맡은 일은 '조사'이다\./);
  assert.match(out, /관리자 주소: claude:m1\n이 주소로 관리자에게 '조사'로 들어왔다고 알리세요\.\n$/);
  const member = read(dir, 'tf1').members[0];
  assert.deepEqual([member.id, member.how, member.session, member.role], ['j1', 'joined', 's1', '조사']);
  const before = read(dir, 'tf1');
  ok(tf(dir, 'claude', 'j1', ['join', '--name', 'tf1', '--role', '조사']));
  assert.deepEqual(read(dir, 'tf1'), before);
  assert.match(
    refused(tf(dir, 'claude', 'j2', ['join', '--name', 'none', '--role', '조사'])),
    /^관리 TF 'none'이 없습니다\.$/,
  );
  ok(tf(dir, 'claude', 'm2', ['promote', '--name', 'tf2']));
  assert.match(
    refused(tf(dir, 'claude', 'j1', ['join', '--name', 'tf2', '--role', '조사'])),
    /^이 대화는 이미 관리 TF '하나'의 구성원 '조사'입니다\./,
  );
  assert.match(
    refused(tf(dir, 'claude', 'loose', ['join', '--name', 'tf1', '--role', '둘'])),
    /작업 세션을 먼저 불러오세요/,
  );
  assert.match(refused(tf(dir, 'claude', 'j2', ['join', '--name', 'tf1', '--role', '관리자'])), /맡은 일 이름은/);
  assert.match(refused(tf(dir, 'claude', 'j2', ['join', '--name', 'tf1', '--role', '조사'])), /맡은 일 이름은/);
  ok(tf(dir, 'claude', 'm1', ['close']));
  assert.match(
    refused(tf(dir, 'claude', 'j2', ['join', '--name', 'tf1', '--role', '둘'])),
    /^관리 TF 'tf1'은 닫혀 있습니다\.$/,
  );
});

test('status and address: a member reads the status; the manager reaches a member by role', () => {
  const dir = project();
  connect(dir, 'codex', 'b1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나', '--goal', '목표']));
  ok(tf(dir, 'claude', 'm1', ['add', '--role', '작업', '--conversation', 'codex:b1']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'k', '--text', '물음', '--recommend', '예']));
  // A result line of a command-line turn shows in the status.
  fs.mkdirSync(path.join(dir, '.head/state/turn'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.head/state/turn/codex-b1.jsonl'),
    JSON.stringify({ since: 'a', ended: '2026-12-10T00:00:00Z', result: 'ok', notified: false }) + '\n',
  );
  const s = ok(tf(dir, 'codex', 'b1', ['status']));
  assert.match(
    s,
    /## 정할 것 \(1\)\n- \[k\] 물음 \(추천: 예\)\n## 구성원 \(1\)\n- 작업 · 진행 · codex:b1 · 마지막 턴: ok 2026-12-10T00:00:00Z\n## 최근\n풀린 구성원: 0/,
  );
  assert.equal(ok(tf(dir, 'claude', 'm1', ['address', '작업'])).trim(), 'codex:b1');
  assert.equal(ok(tf(dir, 'claude', 'm1', ['address', '관리자'])).trim(), 'claude:m1');
  assert.match(refused(tf(dir, 'claude', 'm1', ['address', '없음'])), /^이 TF에 '없음' 구성원이 없습니다\.$/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['nope'])), /^동작은 /);
});
