import { COURSE, DRAFT, DRAFTED, beforeContracts } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import { HOOK_BUDGET } from '../core/recovery.mjs';
import * as T from '../core/tf.mjs';
import { caller, appOf, actions, deps } from './tf.mjs';
import { startReport, endReport } from '../core/self-report.mjs';
import { runHook } from './hook-run.mjs';
import { hold } from '../core/lock.mjs';
import { queue as queueCodex } from '../hosts/codex/threads.mjs';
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
// What every ask says beside its recommendation.
const SAID = ['--settles', '정해지는 것', '--unknown', '없음'];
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
// A conversation of a work session, on a work branch of its own.
const connect = (dir, host, id, name = 's1') => {
  const s = sessions(dir, { host });
  s.load({ name, conversation_id: id });
  s.branch({ action: 'create', branch: `${host}-${id}`, goal: 'G', problem: 'P', ...COURSE, conversation_id: id });
};
// A member's line from before tracks: no work branch, its conversation on main. It may be 끝남 and is told by its role.
const oldLine = (dir, role, address) => {
  const [host, id] = address.split(':');
  const session = sessions(dir, { host }).connection(id).session;
  sessions(dir, { host }).load({ name: session, branch: 'main', conversation_id: id });
  T.withTf(dir, (ctx) => {
    const t = ctx.tfs.find((x) => x.status === 'open');
    T.addMember(ctx, t, { role, host, id, session, how: 'bound' });
  });
};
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
  assert.ok(first.includes(`${MANAGER_BODY}\n\n[tf:tf1]\nask:\nmem:\n\n현황판: `));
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
    refused(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'codex:cx'])),
    /그 대화는 작업 세션에 연결돼 있지 않습니다/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'codex:nobody'])),
    /이 프로젝트의 대화가 아닙니다: codex:nobody/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'x:1'])),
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
  const pick = ({ host, id, project }) => ({ host, id, project });
  assert.deepEqual(pick(at(['/opt/x/agy', 'acp'])), { host: 'antigravity', id: 'a1', project: dir });
  assert.deepEqual(pick(at(['/usr/local/bin/codex', 'app-server'])), { host: 'codex', id: 'x1', project: dir });
  assert.deepEqual(pick(at(['node', '/lib/node_modules/@openai/codex/bin/codex.js'])), {
    host: 'codex',
    id: 'x1',
    project: dir,
  });
  assert.deepEqual(pick(at(['bash'])), { host: 'claude', id: 'c1', project: dir });
  assert.match(at(['bash']).found, /^프로젝트 .*: 실행 폴더 .*\.head에서 위로 찾음, 앱 기록에 claude:c1 대화의 작업 폴더 없음$/);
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
    /head-context 프로젝트를 찾지 못했습니다: 앱 기록에 claude:c1 대화의 작업 폴더가 없고, 실행 폴더 .+에서 위로 \.head\/config\.json이 없습니다\. 그 대화의 작업 폴더에서 실행하세요\.$/,
  );
  // Run for real from each app's stand-in.
  connect(dir, 'codex', 'x1');
  connect(dir, 'antigravity', 'a1');
  for (const [host, id] of [
    ['codex', 'x1'],
    ['antigravity', 'a1'],
    ['claude', 'm1'],
  ]) {
    ok(tf(dir, host, id, ['promote', '--name', `p-${host}`]));
    const { manager } = read(dir, `p-${host}`);
    assert.deepEqual([manager.host, manager.id], [host, id]);
  }
  assert.match(refused(tf(dir, 'claude', null, ['status'])), /이 대화를 알아내지 못했습니다/);
});

test('T4 one TF managed per conversation: E2, E3, E4', () => {
  const dir = project();
  connect(dir, 'claude', 'b1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf2'])),
    /^이 대화는 이미 관리 TF '하나'의 관리자입니다\. 한 대화가 관리하는 TF는 하나입니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'b1', ['promote', '--name', 'tf1'])),
    /^관리 TF 'tf1'에는 이미 관리자\(claude:m1\)가 있습니다\.$/,
  );
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'claude:b1']));
  connect(dir, 'claude', 'c1');
  assert.match(
    refused(tf(dir, 'claude', 'b1', ['add', ...DRAFTED, '--role', '둘', '--conversation', 'claude:c1'])),
    /^관리 TF의 관리자만 할 수 있습니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '관리자', '--conversation', 'claude:c1'])),
    /맡은 일 이름은/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'claude:c1'])),
    /맡은 일 이름은/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', 'x'.repeat(41), '--conversation', 'claude:c1'])),
    /맡은 일 이름은/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '나', '--conversation', 'claude:m1'])),
    /^이 대화 자신은 대상이 될 수 없습니다\.$/,
  );
  // add again: same TF, same role, same conversation — nothing changes.
  const before = read(dir, 'tf1');
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'claude:b1']));
  assert.deepEqual(read(dir, 'tf1'), before);
});

test('T5 a closed TF: every management action is E5 alone; status shows it closed', () => {
  const dir = project();
  connect(dir, 'claude', 'b1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'claude:b1']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'q1', '--title', '물음', '--recommend', '예', ...SAID]));
  assert.match(ok(tf(dir, 'claude', 'm1', ['close', '--keep', '작업', '--reason', '다 함'])), /닫았습니다/);
  const closed = read(dir, 'tf1');
  assert.equal(closed.status, 'closed');
  assert.deepEqual(closed.asks, []);
  assert.deepEqual(closed.members, []);
  assert.deepEqual([closed.recent[0].kind, closed.recent[0].text], ['끝남', 'TF 닫음: 다 함']);
  for (const args of [
    ['add', ...DRAFTED, '--role', '둘', '--conversation', 'claude:b1'],
    ['spawn', '--role', '둘', '--session', 's1', '--branch', 'w14', '--prompt', 'x'],
    ['board', '--part', 'goal', '--text', 'g'],
    ['close'],
    ['close', '--all', 'keep'],
    ['remove', '--role', '작업'],
    ['remove', '--close', '작업'],
    ['address', '관리자'],
  ])
    assert.equal(refused(tf(dir, 'claude', 'm1', args)), "관리 TF 'tf1'은 닫혀 있습니다.", args.join(' '));
  assert.match(ok(tf(dir, 'claude', 'm1', ['status'])), /— 닫힘/);
  // The member that was let go is in no TF now.
  assert.match(refused(tf(dir, 'claude', 'b1', ['status'])), /^이 대화는 관리 TF에 속하지 않습니다\.$/);
  assert.match(fs.readFileSync(path.join(dir, '.head/tf/tf1/board.js'), 'utf8'), /"status":"closed"/);
  // Promote again: open again under this manager.
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  assert.equal(read(dir, 'tf1').status, 'open');
});

test('T6 a member of another TF: E10; let go, then bound to the other — the old line is gone, one line of it in recent', () => {
  const dir = project();
  for (const id of ['x1', 'm2']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  ok(tf(dir, 'claude', 'm2', ['promote', '--name', 'tf2']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'claude:x1']));
  beforeContracts(dir);
  assert.match(
    refused(tf(dir, 'claude', 'm2', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'claude:x1'])),
    /^그 대화는 관리 TF '하나'에 속해 있습니다/,
  );
  const released = ok(tf(dir, 'claude', 'm1', ['remove', '--keep', '작업', '--reason', '옮김']));
  assert.match(released, /^'작업'을 명단에서만 풀었습니다\. 대화는 그대로 두었고/);
  assert.match(released, /관리 TF '하나'에서 풀렸습니다\. 이제 관리자에게 보고하지 않아도 됩니다\.\n\n주소: claude:x1/);
  const added = ok(tf(dir, 'claude', 'm2', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'claude:x1']));
  assert.match(added, /^# 관리 TF 구성원\n.*맡은 일은 '작업'이다\.\n- 이 대화의 트랙은 작업 브랜치 's1\/claude-x1'다\.[^]*\n- .*지금 관리자 주소: claude:m2 /);
  assert.match(added, /주소: claude:x1\n이 주소로 위 안내를 보내세요\./);
  assert.match(added, /\n- 이 트랙은 이 대화가 전담한다\.[^\n]+\n- 트랙 안에서 단계가 이어지며 [^\n]+하청을 준다\./);
  assert.match(added, /\n- 관리자는 여러 일을 함께 본다\. 과정은 스스로 정하고 결과를 바꾸는 것만 올린다\./);
  // Of a track without a contract: its own work goes on, and the line on writing the course is there only while the
  // document still waits for it.
  beforeContracts(dir);
  const doc = path.join(dir, '.head/sessions/s1/branches/claude-x1.md'),
    notice = () => T.memberText(dir, read(dir, 'tf2'), read(dir, 'tf2').members[0]),
    unwritten = /'과정'이 비어 있다\./;
  assert.doesNotMatch(added, unwritten);
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, '# claude-x1\n\n## 일하는 예상 과정\n**아웃풋**\n가\n**인풋**\n나\n**과정**\n(아직 쓰지 않음)\n');
  assert.match(notice(), unwritten);
  assert.match(notice(), /맡은 일은 '작업'이다\. 하던 일은 그대로 이어 간다\.\n/);
  fs.writeFileSync(doc, '# claude-x1\n\n## 일하는 예상 과정\n**아웃풋**\n가\n**인풋**\n나\n**과정**\n조사하고 만든다\n');
  assert.doesNotMatch(notice(), unwritten);
  assert.deepEqual(read(dir, 'tf1').members, []);
  assert.match(read(dir, 'tf1').recent[0].text, /^작업.* · 대화 남김 · 옮김$/);
  assert.equal(read(dir, 'tf2').members[0].how, 'bound');
  assert.match(refused(tf(dir, 'claude', 'm1', ['remove', '--keep', '작업'])), /^이 TF에 '작업' 구성원이 없습니다\.$/);
});

test('T7 a spawned place is filled by the first start hook (HEAD_CONTEXT_TF_SLOT) once; the member notice', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  T.withTf(dir, (ctx) =>
    T.reserve(ctx, ctx.get('tf1'), { role: '작업', host: 'codex', id: null, slot: 'S1', session: 's1' }),
  );
  assert.match(ok(tf(dir, 'claude', 'm1', ['status'])), /- 작업 · 진행 · 띄우는 중/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['address', '작업'])), /^'작업'은 아직 띄우는 중입니다\./);
  const start = { hook_event_name: 'SessionStart', session_id: 'new-x', source: 'startup', cwd: dir };
  const first = codexHook(SOURCE, 'tf', start, {
    HEAD_CONTEXT_TF_SLOT: 'tf1/S1',
    HEAD_CONTEXT_CODEX_DATA: fresh('data'),
  });
  assert.equal(first.stderr, '');
  assert.match(
    first.text,
    /^# 관리 TF 구성원\n이 대화는 관리 TF '하나'의 구성원이고 맡은 일은 '작업'이다\. 하던 일은 그대로 이어 간다\.\n- 이 대화는 아직 자기 작업 브랜치가 없다\. 맡은 일의 목표로 새 브랜치를 선언한다\(branch create\)\. 그러면 관리자의 명단에 적힌다\.\n- 관리자는 s1\/메인의 대화다\. 지금 관리자 주소: claude:m1 \(바뀌었을 수 있으면 `node [^`]+\/scripts\/tf\.mjs address 관리자`로 다시 받는다\)\.\n- 결과·막힘·질문은 관리자에게 보고한다\. 주소는 대화 목록의 보낼 곳\(uds:…\)과 claude:<id> 꼴 둘 다 된다\. 보낼 때는 대화 목록의 것을 이 앱의 보내기 도구에 준다\(목록에 없으면 위 주소\)\./,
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

test('T8 the start hook follows /clear and continuation, gives the manager its instructions and radar (resume too), every radar line kept', () => {
  const dir = project();
  connect(dir, 'codex', 'X');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'codex:X']));
  // The manager continues as M2 (Claude: the replaced conversation is in its ancestry).
  const m2 = T.hookText(dir, { host: 'claude', id: 'M2', previous: () => ['m1'] });
  assert.ok(m2.startsWith("# 관리 TF 관리자\n이 대화는 관리 TF '하나'(tf1)의 관리자다."));
  assert.ok(m2.includes(MANAGER_BODY));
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
  // A status longer than the cap: the instructions whole in the tf part, every member in the tf-radar part.
  T.withTf(dir, (ctx) => {
    const t = ctx.get('tf1');
    for (let i = 0; i < 450; i++)
      T.reserve(ctx, t, { role: `일${i}`, host: 'claude', id: `id${i}`, slot: `s${i}`, session: 's1' });
    for (let i = 0; i < 10; i++) T.boardLine(ctx, t, 'done', { text: '끝난 일 '.repeat(30) });
  });
  const started = (part) =>
    JSON.parse(
      runHook(
        { hook_event_name: 'SessionStart', session_id: 'M2', source: 'compact', cwd: dir },
        { env: { CLAUDE_PROJECT_DIR: dir }, part },
      ),
    ).hookSpecificOutput.additionalContext;
  const text = started('tf');
  assert.ok(text.length <= HOOK_BUDGET, String(text.length));
  assert.ok(text.endsWith(MANAGER_BODY));
  const radar = started('tf-radar');
  assert.match(radar, /^\[tf:tf1\]\nask:\nmem: s1\/codex-X=run\(0\) /);
  for (let i = 0; i < 450; i++) assert.ok(radar.includes(` 일${i}=run!`), String(i));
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
  oldLine(dir, '작업', 'claude:b1');
  ok(
    tf(dir, 'claude', 'm1', [
      'board',
      '--part',
      'ask',
      '--key',
      'q1',
      '--title',
      '어느 쪽?',
      '--recommend',
      'A',
      '--text',
      '긴 물음과 근거',
      '--waiting',
      '작업',
      ...SAID,
    ]),
  );
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'q1', '--title', '어느 쪽으로?', '--recommend', 'A', ...SAID]));
  assert.deepEqual(read(dir, 'tf1').asks.map(({ at, since, ...a }) => a), [{ key: 'q1', title: '어느 쪽으로?', recommend: 'A', settles: ['정해지는 것'], unknown: ['없음'] }]);
  assert.match(fs.readFileSync(path.join(dir, '.head/tf/tf1/board.js'), 'utf8'), /어느 쪽으로\?/);
  const put = read(dir, 'tf1').asks[0];
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'answer', '--key', 'q1', '--text', 'A로']));
  // The answered ask is kept as it was, with the answer, where its line in recent says.
  const keptId = read(dir, 'tf1').recent[0].ask;
  const kept = JSON.parse(/^tfAnswered\((.*)\);\n$/s.exec(fs.readFileSync(path.join(dir, '.head/tf/tf1/answered', `${keptId}.js`), 'utf8'))[1]);
  assert.deepEqual([kept.id, kept.key, kept.answer, kept.ask], [keptId, 'q1', 'A로', put]);
  assert.match(
    ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '작업', '--status', '끝남', '--next', '없음'])),
    /^ok\(row\) \[tf:tf1 \| 0ask \| 1done\]\n$/,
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
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'a b', '--title', 'x', '--recommend', 'y', ...SAID])),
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

test('T10 spawn refused: first-run questions left (E12), session and prompt (E13, E14); a starter that throws (E15) leaves the line 막힘', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  const config = path.join(dir, '.head/config.json');
  fs.writeFileSync(config, JSON.stringify({ first_run: { setup: 'done' } }));
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 's1', '--branch', 'w15', '--prompt', 'x'])),
    /^이 프로젝트에 첫 실행 질문이 남아 있어/,
  );
  fs.writeFileSync(
    config,
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 'none', '--branch', 'w16', '--prompt', 'x'])),
    /^작업 세션 'none'이 없습니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 's1', '--branch', 'w17', '--prompt', ' '])),
    /^첫 지시는 비어 있지 않고 100,000바이트 이하여야 합니다\.$/,
  );
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 's1', '--branch', 'w18', '--prompt', '가'.repeat(40000)])),
    /100,000바이트/,
  );
  assert.deepEqual(read(dir, 'tf1').members, []);
  const was = deps.startNew;
  deps.startNew = () => new Error('시험 실패');
  try {
    assert.throws(
      () => actions.spawn({ host: 'claude', id: 'm1', project: dir }, { role: '작업', session: 's1', branch: 'w20', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘' }),
      (e) => e.code === 'E15' && e.message === '띄우지 못했습니다: 시험 실패. 줄은 막힘으로 남겼습니다. 고친 뒤 spawn --role로 다시 붙이세요.',
    );
  } finally {
    deps.startNew = was;
  }
  assert.deepEqual(
    read(dir, 'tf1').members.map((m) => [m.role, m.status, m.id, m.failed.why]),
    [['작업', '막힘', null, '시험 실패']],
  );
  assert.deepEqual(
    fs.readdirSync(path.join(dir, '.head/state/turn')).filter((f) => f.startsWith('new-') && f.endsWith('.json')),
    [],
  );
  // The line is taken up again by its name alone: the place and the owner-only request its starter reads.
  deps.startNew = () => null;
  try {
    const out = actions.spawn(
      { host: 'claude', id: 'm1', project: dir },
      { role: '작업', prompt: '해 줘' },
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
    /^---\nname: tf-manager\ndescription: Read when part of the work at hand goes on in stages and gathers context of its own, so that it is to be subcontracted to a track; before becoming the manager of a managed TF \(a TF in which one manager conversation takes charge of member conversations\)/,
  );
  assert.match(
    skill,
    /\n- A conversation becomes a member when the manager attaches it \(add\) or spawns it \(spawn\), and it can also enter by itself with `join --name <TF> --role <role>`\. If it enters by itself, it tells the manager at the address printed\. The manager then writes its draft \(`contract --role <role>`\); the one that entered can hand in its own without waiting for it\.\n/,
  );
  const html = fs.readFileSync(path.resolve('assets/tf-board.html'), 'utf8');
  for (const needed of [
    "'./board.js?t='",
    'setInterval(load, 2000)',
    "type: 'head-tf-open'",
    '현황판 파일을 읽지 못합니다 — 다시 열어 주세요',
    '지금 명령줄 턴이 돌고 있어 열면 기록이 겹칠 수 있습니다',
    "type: 'head-tf-open', host: row.host, id: row.id",
    "m.type !== 'head-tf-open-ack'",
    'var ACK_WAIT = 500;',
    '명령 복사',
  ])
    assert.ok(html.includes(needed), needed);
  // What a board says is only ever put in as text.
  assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});

test('T-join: a connected conversation joins itself (how joined, the manager address); E26, E2, E5', () => {
  const dir = project();
  for (const id of ['j1', 'm2', 'j2']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  const out = ok(tf(dir, 'claude', 'j1', ['join', '--name', 'tf1', '--role', '조사']));
  assert.match(out, /^# 관리 TF 구성원\n이 대화는 관리 TF '하나'의 구성원이고 맡은 일은 '조사'이다\./);
  assert.match(out, /관리자 주소: claude:m1\n이 주소로 관리자에게 '조사'로 들어왔다고 알리세요\. 관리자는 자기 계약을 적어야 합니다\. [^\n]+ --words <…> --unknown <…> --exclusions <…>\n$/);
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
  ok(tf(dir, 'claude', 'm1', ['close', '--all', 'keep']));
  assert.match(
    refused(tf(dir, 'claude', 'j2', ['join', '--name', 'tf1', '--role', '둘'])),
    /^관리 TF 'tf1'은 닫혀 있습니다\.$/,
  );
});

test('status and address: a member reads the status; the manager reaches a member by role', () => {
  const dir = project();
  connect(dir, 'codex', 'b1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나', '--goal', '목표']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '작업', '--conversation', 'codex:b1']));
  beforeContracts(dir);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'k', '--title', '물음', '--recommend', '예', ...SAID]));
  // A result line of a command-line turn shows in the status.
  const ended = new Date().toISOString();
  fs.mkdirSync(path.join(dir, '.head/state/turn'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.head/state/turn/codex-b1.jsonl'),
    JSON.stringify({ since: 'a', ended, result: 'ok', notified: false }) + '\n',
  );
  const s = ok(tf(dir, 'codex', 'b1', ['status']));
  assert.match(
    s.replace(ended, 'ENDED'),
    /## 정할 것 \(1\)\n- \[k\] 물음 \(추천: 예\)\n  추천대로 하면 정해지는 것:\n    - 정해지는 것\n  모르는 것:\n    - 없음\n## 구성원 \(1\)\n- 작업 · s1\/codex-b1 · 진행 · 대화 codex:b1 · 확인 안 됨 · 작업 todo 0건 · 마지막 턴: ok ENDED\n## 최근\n$/,
  );
  assert.equal(ok(tf(dir, 'claude', 'm1', ['address', '작업'])).trim(), 'codex:b1');
  assert.equal(ok(tf(dir, 'claude', 'm1', ['address', '관리자'])).trim(), 'claude:m1');
  assert.match(refused(tf(dir, 'claude', 'm1', ['address', '없음'])), /^이 TF에 '없음' 구성원이 없습니다\.$/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['nope'])), /^동작은 /);
});

test('0.10.1 board caps: short fields within their caps or refused with the cap; the long text in detail fields', () => {
  const dir = project();
  connect(dir, 'claude', 'b1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  oldLine(dir, '작업', 'claude:b1');
  const before = read(dir, 'tf1');
  const ask = (...more) => tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'q1', ...SAID, ...more]);
  // No short title or recommendation (the 0.10.0 form): E28 names both fields and the detail fields.
  assert.equal(
    refused(ask('--text', '긴 물음', '--recommend', '승인')),
    '정할 것에는 짧은 제목 --title(20자 이하)과 짧은 추천 --recommend(12자 이하)가 있어야 합니다. 물음·근거는 --text, 기다리는 일은 --waiting에 씁니다.',
  );
  assert.equal(
    refused(ask('--title', '가'.repeat(21), '--recommend', '승인')),
    '--title: 20자 이하로 짧게 쓰세요(지금 21자). 핵심 설명은 --text, 선택지는 --option/--item, 상세 근거는 --ref로 분리합니다.',
  );
  assert.match(refused(ask('--title', '제목', '--recommend', '나'.repeat(13))), /^--recommend: 12자 이하로 짧게 쓰세요\(지금 13자\)/);
  const row = (...more) => tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '작업', '--status', '진행', ...more]);
  assert.equal(
    refused(row('--next', '다'.repeat(31))),
    '--next: 30자 이하로 짧게 쓰세요(지금 31자). 핵심 설명은 --detail, 선택지는 --option/--item, 상세 근거는 --ref로 분리합니다.',
  );
  assert.deepEqual(read(dir, 'tf1'), before);
  // At the cap, counted in characters (Hangul syllables, not bytes).
  ok(ask('--title', '가'.repeat(20), '--recommend', '나'.repeat(12), '--text', '물음과 근거 '.repeat(20), '--waiting', '작업'));
  ok(row('--next', '다'.repeat(30), '--detail', '긴 설명 '.repeat(20)));
  assert.match(ok(row('--next', '다'.repeat(30))), /바뀐 것이 없습니다/);
  ok(row('--detail', '바뀐 설명'));
  const t = read(dir, 'tf1');
  assert.deepEqual([t.members[0].next, t.members[0].detail], ['다'.repeat(30), '바뀐 설명']);
  const data = JSON.parse(/^tfBoard\((.*)\);\n$/s.exec(fs.readFileSync(path.join(dir, '.head/tf/tf1/board.js'), 'utf8'))[1]);
  assert.equal(data.folder, dir);
  assert.equal(data.rows[0].detail, '바뀐 설명');
  assert.equal(data.asks[0].title, '가'.repeat(20));
  assert.equal('manager' in data || 'permission' in data, false);
  assert.match(ok(tf(dir, 'claude', 'm1', ['status'])), /- \[q1\] 가{20} \(추천: 나{12}\)\n  내용:\n    물음과 근거.*\n  기다리는 일: 작업\n.*- 작업 · 진행 · 대화 claude:b1 · 확인 안 됨 · 현황판: 다{30} · 상세: 바뀐 설명/s);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'answer', '--key', 'q1', '--text', '승인']));
  assert.deepEqual(read(dir, 'tf1').recent[0], { ...read(dir, 'tf1').recent[0], kind: '결정', text: `${'가'.repeat(20)} → 승인` });
});

test('0.10.1 the project is the folder the app recorded for the conversation, from wherever the script runs', () => {
  // The workspace above has a project of its own (a home folder with .head/config.json): before
  // 0.10.1 a script run from there found that one and refused with E24.
  const outer = fresh('outer');
  fs.mkdirSync(path.join(outer, '.head'), { recursive: true });
  fs.writeFileSync(path.join(outer, '.head/config.json'), '{}');
  const dir = path.join(outer, 'agents', 'head');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, '.head'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.head/config.json'),
    JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
  );
  sessions(dir, { host: 'claude' }).create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'm1' });
  connect(dir, 'codex', 'x1');
  connect(dir, 'antigravity', 'a1');
  const registry = fresh('registry'),
    codexData = fresh('codex-data'),
    agyData = fresh('agy-data');
  fs.writeFileSync(path.join(registry, '424242.json'), JSON.stringify({ pid: 424242, sessionId: 'm1', cwd: dir }));
  fs.mkdirSync(path.join(codexData, 'threads'));
  fs.writeFileSync(path.join(codexData, 'threads', 'x1.json'), JSON.stringify({ thread_id: 'x1', cwd: dir }));
  fs.mkdirSync(path.join(agyData, 'conversations'));
  fs.writeFileSync(path.join(agyData, 'conversations', 'a1.json'), JSON.stringify({ cwd: dir }));
  const env = { HEAD_CONTEXT_CLAUDE_SESSIONS: registry, HEAD_CONTEXT_CODEX_DATA: codexData, PLUGIN_DATA: agyData };
  const from = (where, host, id, args) => {
    const clean = { ...process.env };
    for (const k of Object.values(ENV_ID)) delete clean[k];
    const r = spawnSync(path.join(apps, host === 'antigravity' ? 'agy' : host), args, {
      cwd: where,
      env: { ...clean, [ENV_ID[host]]: id, ...env },
      encoding: 'utf8',
    });
    return { status: r.status, out: r.stdout, err: r.stderr.trim() };
  };
  for (const [host, id] of [
    ['claude', 'm1'],
    ['codex', 'x1'],
    ['antigravity', 'a1'],
  ]) {
    ok(from(outer, host, id, ['promote', '--name', `p-${host}`]));
    const { manager } = read(dir, `p-${host}`);
    assert.deepEqual([manager.host, manager.id], [host, id]);
  }
  assert.deepEqual(
    T.allTfs(dir).map((t) => t.name),
    ['p-antigravity', 'p-claude', 'p-codex'],
  );
  assert.equal(fs.existsSync(path.join(outer, '.head/tf')), false);
  // With no record of the conversation, the folder above where it runs is the project, and the
  // refusal says which project it found and how.
  assert.equal(
    refused(from(outer, 'claude', 'loose', ['promote', '--name', 'p2'])),
    `이 대화는 작업 세션에 연결돼 있지 않습니다. 작업 세션을 먼저 불러오세요. (프로젝트 ${outer}: 실행 폴더 ${outer}에서 위로 찾음, 앱 기록에 claude:loose 대화의 작업 폴더 없음)`,
  );
});

// 0.10.3 (0.10.3-명세 1·4·5).
test('0.10.3 the start file tf_slot fills a spawned place in every app (Codex, Antigravity, Claude with its session variable)', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfs', '--title', '시작']));
  T.withTf(dir, (ctx) => {
    const tf = ctx.get('tfs');
    T.reserve(ctx, tf, { role: '코덱스', host: 'codex', id: null, slot: 'C1', session: 's1' });
    T.reserve(ctx, tf, { role: '에이', host: 'antigravity', id: null, slot: 'A1', session: 's1' });
    T.reserve(ctx, tf, { role: '클로드', host: 'claude', id: 'cl-1', slot: 'L1', session: 's1' });
  });
  const startDir = path.join(dir, '.head/state/start');
  fs.mkdirSync(startDir, { recursive: true });
  const write = (name, value) => fs.writeFileSync(path.join(startDir, name), JSON.stringify(value));
  // Codex: the start file as the starter writes it (memberStart), no variable.
  assert.deepEqual(T.memberStart('tfs', 'C1', 's1'), { session: 's1', tf_slot: 'tfs/C1' });
  write('codex-cx-1.json', T.memberStart('tfs', 'C1', 's1'));
  const cx = codexHook(
    SOURCE,
    'start',
    { hook_event_name: 'SessionStart', session_id: 'cx-1', source: 'startup', cwd: dir },
    { HEAD_CONTEXT_CODEX_DATA: fresh('data'), HEAD_CONTEXT_SESSION: '', HEAD_CONTEXT_TF_SLOT: '' },
  );
  assert.equal(cx.status, 0, cx.stderr);
  assert.match(cx.text, /# 관리 TF 구성원\n이 대화는 관리 TF '시작'의 구성원이고 맡은 일은 '코덱스'이다/);
  assert.equal(sessions(dir, { host: 'codex' }).connection('cx-1').session, 's1');
  // Antigravity: its start file (consumed) places it and fills its place.
  write('antigravity-ag-1.json', T.memberStart('tfs', 'A1', 's1'));
  const r = spawnSync(process.execPath, [path.resolve('scripts/antigravity-hook.mjs')], {
    input: JSON.stringify({ conversationId: 'ag-1', cwd: dir, hookEventName: 'SessionStart', invocationNum: 0 }),
    env: { ...process.env, PLUGIN_DATA: fresh('agydata'), PLUGIN_ROOT: SOURCE, HEAD_CONTEXT_SESSION: '', HEAD_CONTEXT_TF_SLOT: '' },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const steps = JSON.parse(r.stdout).injectSteps.map((s) => s.systemMessage.systemMessage);
  assert.ok(steps.some((s) => s.startsWith("# 관리 TF 구성원\n이 대화는 관리 TF '시작'의 구성원이고 맡은 일은 '에이'")));
  assert.equal(fs.existsSync(path.join(startDir, 'antigravity-ag-1.json')), false);
  assert.equal(sessions(dir, { host: 'antigravity' }).connection('ag-1').session, 's1');
  // Claude: placed by HEAD_CONTEXT_SESSION as before; the start file's tf_slot fills its place (the file
  // stays: every start part reads it, in any order, and it goes when a day old).
  write('claude-cl-1.json', T.memberStart('tfs', 'L1', 's1'));
  const cl = runHook(
    { hook_event_name: 'SessionStart', session_id: 'cl-1', source: 'startup', cwd: dir },
    { env: { CLAUDE_PROJECT_DIR: dir, HEAD_CONTEXT_SESSION: 's1', HEAD_CONTEXT_TF_SLOT: '' }, part: 'tf' },
  );
  assert.match(JSON.parse(cl).hookSpecificOutput.additionalContext, /맡은 일은 '클로드'이다/);
  assert.equal(fs.existsSync(path.join(startDir, 'claude-cl-1.json')), true);
  const t = read(dir, 'tfs');
  assert.deepEqual(
    T.current(t).map((m) => [m.role, m.host, m.id, 'slot' in m]),
    [
      ['코덱스', 'codex', 'cx-1', false],
      ['에이', 'antigravity', 'ag-1', false],
      ['클로드', 'claude', 'cl-1', false],
    ],
  );
  // A bad tf_slot is refused as a bad start file; with the session variable a bad file is ignored.
  write('codex-cx-2.json', { session: 's1', tf_slot: 'no-slash' });
  const bad = codexHook(
    SOURCE,
    'session',
    { hook_event_name: 'SessionStart', session_id: 'cx-2', source: 'startup', cwd: dir },
    { HEAD_CONTEXT_CODEX_DATA: fresh('data'), HEAD_CONTEXT_SESSION: '' },
  );
  assert.match(bad.text, /시작 파일의 tf_slot은 "<관리 TF 이름>\/<자리>"여야 합니다\./);
});

test('0.10.3 board --part move: an ask to a place (default the top), its key and words kept; E21, E29', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfm']));
  for (const k of ['a', 'b', 'c'])
    ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', k, '--title', `물음 ${k}`, '--recommend', 'x', ...SAID]));
  const keys = () => read(dir, 'tfm').asks.map((a) => a.key);
  assert.deepEqual(keys(), ['a', 'b', 'c']);
  assert.equal(ok(tf(dir, 'claude', 'm1', ['board', '--part', 'move', '--key', 'c'])), 'ok(move) [tf:tfm | 3ask]\n');
  assert.deepEqual(keys(), ['c', 'a', 'b']);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'move', '--key', 'c', '--to', '2']));
  assert.deepEqual(keys(), ['a', 'c', 'b']);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'move', '--key', 'a', '--to', '9']));
  assert.deepEqual(keys(), ['c', 'b', 'a']);
  assert.match(ok(tf(dir, 'claude', 'm1', ['board', '--part', 'move', '--key', 'c', '--to', '1'])), /바뀐 것이 없습니다/);
  assert.deepEqual(
    read(dir, 'tfm').asks.map(({ key, title, recommend }) => [key, title, recommend]),
    [
      ['c', '물음 c', 'x'],
      ['b', '물음 b', 'x'],
      ['a', '물음 a', 'x'],
    ],
  );
  // The board shows them in this order.
  assert.match(fs.readFileSync(path.join(dir, '.head/tf/tfm/board.js'), 'utf8'), /"key":"c".*"key":"b".*"key":"a"/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['board', '--part', 'move', '--key', 'zz'])), /^현황판에 'zz' 정할 것이 없습니다\.$/);
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'move', '--key', 'a', '--to', '0'])),
    /^--to는 1 이상의 정수입니다\(1이 맨 위\)\.$/,
  );
});

test('0.10.3 the board page carries its version: an older page (none, 0.10.0-0.10.2) is drawn over, a newer one kept; board.js always', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfb']));
  const page = path.join(dir, '.head/tf/tfb/board.html'),
    data = path.join(dir, '.head/tf/tfb/board.js');
  const asset = fs.readFileSync(path.resolve('assets/tf-board.html'), 'utf8');
  const plugin = JSON.parse(fs.readFileSync(path.resolve('plugin.json'), 'utf8')).version;
  assert.equal(T.boardVersion(asset), '0.17.0');
  assert.equal(T.newerBoard(T.boardVersion(asset), plugin), false, 'the page is not newer than the plugin');
  assert.equal(fs.readFileSync(page, 'utf8'), asset);
  // An older core (no mark) drew its page: the next drawing puts this one back.
  fs.writeFileSync(page, '<!doctype html><title>옛 현황판</title>');
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'goal', '--text', '하나']));
  assert.equal(fs.readFileSync(page, 'utf8'), asset);
  // A newer core's page stays; the data is written all the same.
  const newer = asset.replace(`content="${T.boardVersion(asset)}"`, 'content="99.0.0"');
  assert.equal(T.boardVersion(newer), '99.0.0');
  fs.writeFileSync(page, newer);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'goal', '--text', '둘']));
  assert.equal(fs.readFileSync(page, 'utf8'), newer);
  assert.match(fs.readFileSync(data, 'utf8'), /"goal":"둘"/);
  assert.deepEqual(
    [T.newerBoard('0.10.10', '0.10.3'), T.newerBoard('0.10.3', '0.10.3'), T.newerBoard(null, '0.10.3'), T.newerBoard('0.11', '0.10.9')],
    [true, false, false, true],
  );
});

// 0.10.4: letting a member go says whether its conversation is closed or kept; no default.
const living = () => {
  const child = spawn('sleep', ['60'], { stdio: 'ignore' });
  return child;
};
const turnLock = (dir, host, id, pid) => {
  const lock = path.join(dir, '.head/state/turn', `${host}-${id}.lock`);
  fs.mkdirSync(lock, { recursive: true });
  fs.writeFileSync(path.join(lock, 'owner'), String(pid));
  return lock;
};
const holds = (id, pid) => {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pid}.json`);
  fs.writeFileSync(file, JSON.stringify({ pid, sessionId: id, cwd: '/nowhere' }));
  return file;
};
// A project's closer (tf_close.claude): answers as its environment would, and keeps the requests it got.
function closer(dir, answer) {
  const script = path.join(dir, 'closer.mjs');
  fs.writeFileSync(
    script,
    `import fs from 'node:fs';\nconst r = JSON.parse(fs.readFileSync(process.argv.at(-1), 'utf8'));\nfs.appendFileSync(${JSON.stringify(path.join(dir, 'closed.jsonl'))}, JSON.stringify(r) + '\\n');\nconst a = (${JSON.stringify(answer)})[r.role] || { closed: true };\nif (a.error) { process.stderr.write(a.error + '\\n'); process.exit(1); }\nconsole.log(JSON.stringify(a));\n`,
  );
  const config = JSON.parse(fs.readFileSync(path.join(dir, '.head/config.json'), 'utf8'));
  config.tf_close = { claude: [process.execPath, script] };
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify(config));
  return () => {
    try {
      return fs.readFileSync(path.join(dir, 'closed.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  };
}
const CHOICE = /^구성원을 풀 때는 그 대화를 닫을지 남길지 정해야 합니다\(풀지 않았습니다\)\. remove --close <줄> --end <까닭> --reason <한 줄>: 브랜치를 끝내고 대화를 닫고 뺌 · remove --keep <줄>: 명단에서만 풀고 대화와 브랜치는 그대로 둠\./;
// A track taken out whatever its conversation, which never saved here, left undone.
const OUT = ['--end', '끝남', '--reason', '끝', '--discard'];

test('0.10.4 remove: no choice is refused with both choices (E30, E32); --close with nothing holding it; --keep as before', () => {
  const dir = project();
  for (const id of ['b1', 'b2']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '하나', '--conversation', 'claude:b1']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '둘', '--conversation', 'claude:b2']));
  const before = read(dir, 'tf1').members;
  assert.match(refused(tf(dir, 'claude', 'm1', ['remove', '--role', '하나'])), CHOICE);
  assert.match(refused(tf(dir, 'claude', 'm1', ['remove', '--role', '하나', '--reason', '끝'])), CHOICE);
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['remove', '--close', '하나', '--keep', '하나'])),
    /^'하나'을 닫기\(--close\)와 남기기\(--keep\)에 함께 주었습니다\. 하나만 고르세요\.$/,
  );
  assert.match(refused(tf(dir, 'claude', 'm1', ['remove', '--close', '하나', '--close', '둘'])), CHOICE);
  assert.match(refused(tf(dir, 'claude', 'm1', ['remove', '--role', '하나', '--close', '둘'])), CHOICE);
  assert.deepEqual(read(dir, 'tf1').members, before);
  // Close: a conversation nothing runs (a command-line one between turns) has no process to close.
  const closed = ok(tf(dir, 'claude', 'm1', ['remove', '--close', '하나', ...OUT]));
  assert.equal(closed.trim(), "'하나'을 내보냈습니다(끝남). 브랜치 's1/claude-b1'를 끝냈고 대화를 닫았습니다(도는 프로세스가 없음). 다시 볼 때: history --role 하나");
  assert.equal(T.trackNow(dir, { session: 's1', branch: 'claude-b1' }).closed, '끝남');
  assert.deepEqual(read(dir, 'tf1').members.map((m) => m.role), ['둘']);
  assert.match(read(dir, 'tf1').recent[0].text, /^관리자가 내보냄 · 끝남: 끝$/);
  // --role with an empty --keep at the end is the same member.
  const kept = ok(tf(dir, 'claude', 'm1', ['remove', '--role', '둘', '--keep']));
  assert.match(kept, /^'둘'을 명단에서만 풀었습니다\. 대화는 그대로 두었고 스스로 도는 대화로 돌아갑니다\.\n브랜치 's1\/claude-b2'는 열린 채 남았습니다\.\n\n관리 TF 'tf1'에서 풀렸습니다\./);
  assert.match(kept, /주소: claude:b2\n이 주소로 위 안내를 보내세요\./);
  assert.deepEqual(read(dir, 'tf1').members, []);
});

test('0.10.4 remove --close never forces: a turn running or a process holding it is told and the roster stays', () => {
  const dir = project();
  for (const id of ['b1', 'b2']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '하나', '--conversation', 'claude:b1']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '둘', '--conversation', 'claude:b2']));
  const before = read(dir, 'tf1').members;
  const a = living(),
    b = living();
  const lock = turnLock(dir, 'claude', 'b1', a.pid);
  const entry = holds('b2', b.pid);
  try {
    assert.match(
      refused(tf(dir, 'claude', 'm1', ['remove', '--close', '하나', ...OUT])),
      /^'하나'의 대화가 턴을 돌고 있습니다\. 쉴 때 다시 하세요\.$/,
    );
    assert.deepEqual(read(dir, 'tf1').members, before);
    assert.match(
      ok(tf(dir, 'claude', 'm1', ['remove', '--close', '둘', ...OUT])),
      /^'둘'의 브랜치 's1\/claude-b2'는 끝났으나 대화를 닫지 못했습니다: 다른 곳\(터미널·앱\)이 이 대화를 쥐고 있어 이 스크립트가 닫지 못합니다/,
    );
    assert.deepEqual(read(dir, 'tf1').members[0], before[0]);
    assert.match(ok(tf(dir, 'claude', 'm1', ['status'])), /## 닫거나 쉬게 하지 못한 대화 \(1\)\n- s1\/claude-b2 · 대화 claude:b2/);
    // The TF close is refused the same way before anything is closed.
    assert.match(
      refused(tf(dir, 'claude', 'm1', ['close', '--all', 'close'])),
      /^'하나'의 대화를 닫지 못했습니다: 명령줄 턴을 돌고 있습니다\. TF를 닫지 않았습니다\(아무 대화도 닫지 않음\)/,
    );
    assert.equal(read(dir, 'tf1').status, 'open');
    assert.deepEqual(read(dir, 'tf1').members[0], before[0]);
    // Keep needs nothing of the conversation.
    ok(tf(dir, 'claude', 'm1', ['remove', '--keep', '하나']));
  } finally {
    a.kill();
    b.kill();
    fs.rmSync(lock, { recursive: true, force: true });
    fs.rmSync(entry, { force: true });
  }
});

test('0.10.4 the project closer (tf_close.<host>): it closes what it holds, refuses one running, or says it does not hold it', () => {
  const dir = project();
  for (const id of ['b1', 'b2', 'b3']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '하나', '--conversation', 'claude:b1']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '둘', '--conversation', 'claude:b2']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '셋', '--conversation', 'claude:b3']));
  const got = closer(dir, { 둘: { error: '모바일챗 닫기: 대화가 턴을 돌고 있습니다' }, 셋: { held: false } });
  assert.match(
    ok(tf(dir, 'claude', 'm1', ['remove', '--close', '하나', ...OUT])),
    /^'하나'을 내보냈습니다\(끝남\)\. .*대화를 닫았습니다\(이 프로젝트의 닫기 명령으로 닫음\)/,
  );
  assert.deepEqual(got()[0], { op: 'close', project: dir, tf: 'tf1', role: '하나', host: 'claude', id: 'b1', by: 'manager' });
  assert.match(
    ok(tf(dir, 'claude', 'm1', ['remove', '--close', '둘', ...OUT])),
    /^'둘'의 브랜치 '.*'는 끝났으나 대화를 닫지 못했습니다: 모바일챗 닫기: 대화가 턴을 돌고 있습니다\./,
  );
  assert.ok(read(dir, 'tf1').members.find((m) => m.role === '둘'));
  // Not held there and nothing else holds it: no process to close.
  assert.match(ok(tf(dir, 'claude', 'm1', ['remove', '--close', '셋', ...OUT])), /\(도는 프로세스가 없음\)/);
  assert.deepEqual(got().map((r) => `${r.op} ${r.id} ${r.by}`), ['close b1 manager', 'close b2 manager', 'close b3 manager', 'closed b3 manager']);
  // The request files are gone.
  assert.deepEqual(
    fs.readdirSync(path.join(dir, '.head/state/turn')).filter((f) => f.startsWith('close-')),
    [],
  );
});

test('0.10.4 close: each member closed or kept (E31 names the ones left out, --all, E11, E34); a closer refusing one keeps the TF open', () => {
  const dir = project();
  for (const id of ['b1', 'b2', 'b3']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1', '--title', '하나']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '가', '--conversation', 'claude:b1']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '나', '--conversation', 'claude:b2']));
  ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '다', '--conversation', 'claude:b3']));
  const before = read(dir, 'tf1');
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['close'])),
    /^TF를 닫으려면 구성원마다 그 대화를 닫을지 남길지 정해야 합니다\(닫지 않았습니다\)\. 정하지 않은 구성원: '가', '나', '다'\. --close <맡은 일>: 명단에서 풀고 그 대화를 닫음 · --keep <맡은 일>: 명단에서만 풀고 대화는 그대로 둠/,
  );
  assert.match(refused(tf(dir, 'claude', 'm1', ['close', '--close', '가', '--keep', '나'])), /정하지 않은 구성원: '다'\./);
  assert.match(refused(tf(dir, 'claude', 'm1', ['close', '--close', '가', '--keep', '가', '--all', 'keep'])), /^'가'을 닫기/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['close', '--close', '없음', '--all', 'keep'])), /^이 TF에 '없음' 구성원이 없습니다\.$/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['close', '--all', 'yes'])), /^--all은 close 또는 keep입니다\.$/);
  assert.deepEqual(read(dir, 'tf1'), before);
  // The closer refuses '나': '가' is closed and off the roster, '나' and '다' stay, the TF stays open.
  const got = closer(dir, { 나: { error: '모바일챗 닫기: 대화가 턴을 돌고 있습니다' } });
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['close', '--close', '가', '--close', '나', '--keep', '다'])),
    /^'나'의 대화를 닫지 못했습니다: 모바일챗 닫기: 대화가 턴을 돌고 있습니다\. 대화를 닫은 '가'은 명단에서 풀었고, 나머지 구성원과 TF는 그대로 열려 있습니다\./,
  );
  let now = read(dir, 'tf1');
  assert.equal(now.status, 'open');
  assert.deepEqual(
    now.members.map((m) => m.role),
    ['나', '다'],
  );
  // Again, '나' kept this time (--all for the rest).
  const out = ok(tf(dir, 'claude', 'm1', ['close', '--keep', '나', '--all', 'close', '--reason', '끝']));
  assert.match(out, /^관리 TF '하나'을 닫았습니다\./m);
  assert.match(out, /대화를 닫은 구성원: '다'\(이 프로젝트의 닫기 명령으로 닫음\)\. 닫은 대화에는 안내를 보내지 않습니다\./);
  assert.match(out, /대화를 남긴 구성원\(스스로 도는 대화로 돌아감\): '나'\. 아래 안내를 각 주소로 보내세요\.\n관리 TF '하나'에서 풀렸습니다\..*\n주소: claude:b2/);
  now = read(dir, 'tf1');
  assert.equal(now.status, 'closed');
  assert.deepEqual(now.members, []);
  assert.deepEqual(got().map((r) => r.role), ['가', '나', '다']);
  // A TF with no current member closes with no choice.
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  assert.match(ok(tf(dir, 'claude', 'm1', ['close'])), /닫았습니다/);
});

// 0.10.4 gathering for the person (모아 올리기): members raise and go on, the manager gathers to a checkpoint and raises
// once; a must-check mark (필수 확인) in the person's words, a condition met (due), told once.
test('0.10.4 gathering: the member notice raises the four and goes on; the manager instructions filter, bundle, gather, raise, mark', () => {
  const dir = project();
  connect(dir, 'claude', 'g1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfg']));
  const added = ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', '조사', '--conversation', 'claude:g1']));
  for (const said of [
    '- 사용자는 이 대화가 아니라 관리자 대화에서 모아 보고 정한다. 사용자에게 직접 묻거나 질문 창을 띄우지 않고, 사용자 답을 기다리며 멈추지 않는다.',
    '- 사용자 결정이 필요하면 관리자에게 올리고, 답 없이 할 수 있는 일을 계속한다. 올릴 때는 그동안의 일을 모르는 사용자가 읽고 바로 정할 수 있게 쓴다: 무슨 일이 있었는지, 무엇을 정하면 되는지(선택지와 추천), 답을 기다리는 일과 그동안 계속할 일. 동료에게 말하듯 평범한 문장으로 쓰고, 요점이 여럿이면 불릿 하나에 한 가지씩 적는다. 시험 수치·커밋·파일명·내부 단계 이름은 판단이 달라질 때만 본문에 두고 나머지는 파일 경로로 남긴다.',
    '- 맡은 일을 끝냈거나 답 없이는 더 할 것이 없으면, 그때까지의 결과와 아직 정할 것을 관리자에게 내놓는다. 이것이 이 대화의 결과물이다. 관리자가 답을 전하면 이어 간다.',
  ])
    assert.ok(added.includes(said), said);
  // The same notice at the member's start (start hook), and for one that joins itself.
  const hooked = T.hookText(dir, { host: 'claude', id: 'g1' });
  assert.match(hooked, /관리자에게 올리고, 답 없이 할 수 있는 일을 계속한다\. 올릴 때는 그동안의 일을 모르는 사용자가 읽고 바로 정할 수 있게 쓴다/);
  assert.doesNotMatch(hooked, /사용자 결정이 필요하면 관리자를 거친다/);
  const manager = T.hookText(dir, { host: 'claude', id: 'm1', radar: false });
  assert.ok(manager.length <= HOOK_BUDGET, String(manager.length));
  // The instructions lead to the skill, which alone has how to divide work and the commands.
  assert.match(manager, /Load the tf-manager skill first: before the first work after a start, compaction or \/clear/);
  const skill = fs.readFileSync(path.resolve('skills/tf-manager/SKILL.md'), 'utf8');
  for (const said of [
    '## Raising to the User',
    '- Filter: of what members raise, a choice of method for reaching the agreed result is decided by the manager, who answers that member right away. A choice that changes the result or direction, something hard to undo, and something that goes outside',
    '- Bundle: things on the same topic or tied to each other are bundled into one decision item.',
    '`board --part checkpoint --member <role> --member <role> … [--title <short name, ≤20 chars>]`',
    'When only some have come back, do not raise.',
    '`board --part raise --text <one-line gist of what is raised>`',
    'write only the first topic, the one that holds up the most work',
    '- Pass each answer to the member concerned and take the item down with `answer`',
    '- Must-check (`필수 확인`): only when the user has directly pointed out that they themselves must check something, attach it to that decision item or member row',
    '--text <the notify condition the user stated, in the user\'s own words>`',
    'The manager does not attach one by itself because something looks important, and does not make up a condition (there is no default).',
    '`board --part due (--key <decision item> | --role <role>) --text <what you saw that made you judge so>`',
  ])
    assert.ok(skill.includes(said), said);
  assert.match(skill, /When a user decision is needed, do not stop; raise it to the manager and continue\. Write it so that a user who did not follow the work can decide from it/);
  assert.match(skill, /`marks \[--name <TF>\]`/);
  assert.match(skill, /`told --name <TF> \(--key <decision item> \| --role <role>\) \[--via <where it was notified>\]`/);
});

test('0.10.4 checkpoint and raise: what it gathers, back when a line turns 끝남·기다림 after it (or left), raised once; E35~E37, E42', () => {
  const dir = project();
  for (const id of ['c1', 'c2', 'c3']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfc']));
  oldLine(dir, '가', 'claude:c1');
  oldLine(dir, '나', 'claude:c2');
  oldLine(dir, '다', 'claude:c3');
  assert.match(refused(tf(dir, 'claude', 'm1', ['board', '--part', 'raise'])), /^이번 체크포인트가 없습니다\./);
  assert.match(refused(tf(dir, 'claude', 'm1', ['board', '--part', 'checkpoint'])), /^체크포인트에는 이번에 결과물이 모여야 할 구성원을 --member/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['board', '--part', 'checkpoint', '--member', '없음'])), /^이 TF에 '없음' 구성원이 없습니다\.$/);
  // '가' was already waiting before the checkpoint: that is not this checkpoint's result.
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '가', '--status', '기다림', '--next', '앞의 것']));
  const set = ok(tf(dir, 'claude', 'm1', ['board', '--part', 'checkpoint', '--member', '가', '--member', '나', '--title', '1차 모음']));
  assert.equal(set, 'ok(checkpoint) [tf:tfc cp:0/2 | 0ask | 2run 1wait]\n');
  const state = () => T.checkpointState(read(dir, 'tfc'));
  assert.deepEqual(
    state().roles.map((r) => [r.role, r.back]),
    [
      ['가', false],
      ['나', false],
    ],
  );
  assert.equal(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'raise'])),
    "아직 결과물이 돌아오지 않은 구성원이 있어 올리지 않았습니다: '가', '나'. 다 돌아오면(구성원 줄이 끝남·기다림) 올립니다. 급해서 먼저 올려야 하면 --early <까닭>.",
  );
  // Raising an ask and going on is 진행: not back. Handing over the result (기다림) or finishing (끝남) is back.
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '가', '--status', '진행', '--next', '올리고 계속']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '다', '--status', '끝남', '--next', '다른 일']));
  assert.equal(state().back, 0);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '가', '--status', '기다림', '--next', '결과·정할 것 내놓음']));
  assert.equal(state().back, 1);
  assert.match(refused(tf(dir, 'claude', 'm1', ['board', '--part', 'raise'])), /돌아오지 않은 구성원이 있어 올리지 않았습니다: '나'\./);
  // The board shows it, and the status: what it gathers, how many are back, not raised.
  const data = () => JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tfc/board.js'), 'utf8').replace(/^tfBoard\(/, '').replace(/\);\n$/, ''));
  assert.deepEqual(
    { ...data().checkpoint, set_at: 0 },
    { title: '1차 모음', roles: [{ role: '가', back: true }, { role: '나', back: false }], back: 1, set_at: 0, raised_at: null },
  );
  assert.match(
    ok(tf(dir, 'claude', 'm1', ['status'])),
    /\n체크포인트 '1차 모음': 돌아옴 1\/2 \(가 돌아옴, 나 아직\) · 모으는 중\(다 돌아오면 raise\)\n/,
  );
  // A member let go after the checkpoint was set no longer holds it up.
  ok(tf(dir, 'claude', 'm1', ['remove', '--keep', '나', '--reason', '다른 데로']));
  assert.deepEqual(state().roles[1], { role: '나', back: true, left: true });
  const raised = ok(tf(dir, 'claude', 'm1', ['board', '--part', 'raise', '--text', '결과 둘, 정할 것 하나']));
  assert.equal(raised, 'ok(raise) [tf:tfc cp:done | 0ask | 1wait 1done]\n');
  const t = read(dir, 'tfc');
  assert.ok(Date.parse(t.checkpoint.raised_at) > 0);
  assert.equal(t.checkpoint.raised_text, '결과 둘, 정할 것 하나');
  assert.deepEqual([t.recent[0].kind, t.recent[0].text], ['올림', '1차 모음 올림 (돌아옴 2/2)']);
  assert.match(data().checkpoint.raised_at, /^\d{4}-/);
  assert.equal(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'raise'])),
    `이번 체크포인트는 이미 올렸습니다(${t.checkpoint.raised_at}). 다음에 모을 것은 새 checkpoint로 정합니다.`,
  );
  // A new checkpoint starts over; one not all back goes up only --early, with the reason kept.
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'checkpoint', '--member', '가', '--member', '다']));
  assert.equal(read(dir, 'tfc').checkpoint.raised_at, null);
  assert.equal(state().back, 0);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'raise', '--early', '오늘 안에 결제 막힘']));
  assert.equal(read(dir, 'tfc').checkpoint.early, '오늘 안에 결제 막힘');
  assert.equal(read(dir, 'tfc').recent[0].text, '체크포인트 올림 (돌아옴 0/2, 먼저: 오늘 안에 결제 막힘)');
  // A member cannot set or raise one.
  assert.match(refused(tf(dir, 'claude', 'c1', ['board', '--part', 'raise', '--early', 'x'])), /^관리 TF의 관리자만 할 수 있습니다\.$/);
  // No checkpoint at all: raise --early makes one that is raised.
  const other = project();
  ok(tf(other, 'claude', 'm1', ['promote', '--name', 'tfe']));
  ok(tf(other, 'claude', 'm1', ['board', '--part', 'raise', '--early', '급함']));
  assert.deepEqual(
    (({ roles, early }) => ({ roles, early }))(read(other, 'tfe').checkpoint),
    { roles: [], early: '급함' },
  );
});

test('0.10.4 must-check (필수 확인): the person\'s words kept with when it was put, a time only when named; due; told once; marks', () => {
  const dir = project();
  connect(dir, 'claude', 'k1');
  connect(dir, 'claude', 'sec', 's2');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfk', '--title', '모아 올리기 시험']));
  oldLine(dir, '배포', 'claude:k1');
  const ask = (key, ...more) =>
    tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', key, '--title', `물음 ${key}`, '--recommend', 'A', ...SAID, ...more]);
  ok(ask('q1', '--must', '오늘 3시 반까지 답 없으면 알려줘', '--check-at', '2026-12-11 15:30'));
  ok(ask('q2'));
  const q1 = () => read(dir, 'tfk').asks.find((a) => a.key === 'q1');
  assert.deepEqual(
    { ...q1().must, at: typeof q1().must.at },
    { text: '오늘 3시 반까지 답 없으면 알려줘', at: 'string', check_at: new Date(2026, 11, 11, 15, 30).toISOString() },
  );
  assert.equal(read(dir, 'tfk').asks.find((a) => a.key === 'q2').must, undefined);
  // Written again: when it was first put up and its mark stay.
  const first = q1();
  ok(ask('q1', '--text', '고친 물음'));
  assert.equal(q1().since, first.since);
  assert.deepEqual(q1().must, first.must);
  // No default condition; a time needs a mark; a time with its zone; one or the other target.
  assert.equal(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--key', 'q2'])),
    '필수 확인 표시에는 사용자가 말한 알릴 조건을 --text에 사용자 말 그대로 적습니다(기본값 없음).',
  );
  assert.match(refused(ask('q3', '--check-at', '2026-12-11 15:30')), /^필수 확인 표시에는 사용자가 말한 알릴 조건을 --must에/);
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--key', 'q2', '--text', 'x', '--check-at', '내일'])),
    /^--check-at은 시각입니다/,
  );
  assert.match(refused(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--text', 'x'])), /^--key <정할 것> 또는 --role <구성원> 중 하나만 줍니다\.$/);
  assert.match(
    refused(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--key', 'q2', '--role', '배포', '--text', 'x'])),
    /중 하나만 줍니다/,
  );
  assert.match(refused(tf(dir, 'claude', 'm1', ['board', '--part', 'due', '--key', 'q2'])), /^정할 것 'q2'에 필수 확인 표시가 없습니다\.$/);
  // On a member line, with a zoned time; taken off with --off (a flag that takes no value).
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--role', '배포', '--text', '배포 전에 꼭 물어봐', '--check-at', '2026-12-11T15:30+09:00']));
  assert.equal(read(dir, 'tfk').members[0].must.check_at, '2026-12-11T06:30:00.000Z');
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--key', 'q2', '--text', '다른 조건']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--off', '--key', 'q2']));
  assert.equal(read(dir, 'tfk').asks.find((a) => a.key === 'q2').must, undefined);
  // The manager sees a condition that is not a time met: kept once.
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'due', '--role', '배포', '--text', '배포 창이 열림']));
  assert.match(ok(tf(dir, 'claude', 'm1', ['board', '--part', 'due', '--role', '배포'])), /바뀐 것이 없습니다/);
  assert.equal(read(dir, 'tfk').members[0].must.due_text, '배포 창이 열림');
  // The board and the status show the marks.
  const board = fs.readFileSync(path.join(dir, '.head/tf/tfk/board.js'), 'utf8');
  assert.match(board, /"must":\{"text":"오늘 3시 반까지 답 없으면 알려줘"/);
  assert.match(board, /"must":\{"text":"배포 전에 꼭 물어봐"/);
  const status = ok(tf(dir, 'claude', 'm1', ['status']));
  assert.match(status, /- \[q1\] 물음 q1 .*\n  필수 확인: '오늘 3시 반까지 답 없으면 알려줘'\(붙인 때 [^)]+\) · 확인 시각 [^ ]+ · 기다린 시간 [^·]+ · 아직 알리지 않음\n/);
  assert.match(status, /- 배포 · 진행 .* · 필수 확인: '배포 전에 꼭 물어봐'.* · 조건 됨 [^ ]+\(배포 창이 열림\) · 아직 알리지 않음/);
  // A conversation outside the TF (the one that tells the person) reads the marks and says it told, once.
  const listed = ok(tf(dir, 'claude', 'sec', ['marks']));
  assert.match(listed, /^- tfk\/정할 것 q1 · '모아 올리기 시험'의 물음 q1 · 필수 확인: '오늘 3시 반까지 답 없으면 알려줘'.* · 관리자 대화 claude:m1 · 알렸음 남기기: told --name tfk --key "q1"\n- tfk\/구성원 배포 · /);
  assert.doesNotMatch(listed, /q2/);
  assert.match(ok(tf(dir, 'claude', 'sec', ['told', '--name', 'tfk', '--key', 'q1', '--via', '디스코드'])), /^알렸음을 남겼습니다\([^)]+\): 정할 것 'q1'\./);
  assert.match(ok(tf(dir, 'claude', 'sec', ['told', '--name', 'tfk', '--key', 'q1'])), /^이미 알렸습니다\([^)]+\): 정할 것 'q1'\. 다시 알리지 않습니다\./);
  assert.equal(q1().must.told_via, '디스코드');
  assert.match(ok(tf(dir, 'claude', 'sec', ['marks', '--name', 'tfk'])), /알렸음 [^ ]+\(디스코드\)/);
  assert.match(refused(tf(dir, 'claude', 'sec', ['told', '--name', 'tfk', '--key', 'q2'])), /^정할 것 'q2'에 필수 확인 표시가 없습니다\.$/);
  assert.match(refused(tf(dir, 'claude', 'sec', ['marks', '--name', 'none'])), /^관리 TF 'none'이 없습니다\.$/);
  // Answered: off the board, so no longer waiting on the person.
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'answer', '--key', 'q1', '--text', 'A']));
  assert.doesNotMatch(ok(tf(dir, 'claude', 'sec', ['marks'])), /q1/);
  assert.equal(T.timeOf('2026-12-11 15:30:20'), new Date(2026, 11, 11, 15, 30, 20).toISOString());
  assert.equal(T.timeOf('2026-12-11T06:30:00Z'), '2026-12-11T06:30:00.000Z');
  assert.throws(() => T.timeOf('2026-12-11'), /--check-at은 시각입니다/);
});

// 0.10.5 (0.10.5-구성원-모델지정-명세).
test('0.10.5 spawn --model/--effort: kept on the request and the member line (status, board) only when given; a bad shape is E43 and nothing is written', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tf1']));
  const before = read(dir, 'tf1');
  for (const [flag, value] of [
    ['--model', ''],
    ['--model', 'two words'],
    ['--effort', ' '],
    ['--model', 'a'.repeat(81)],
  ])
    assert.match(
      refused(tf(dir, 'claude', 'm1', ['spawn', '--role', '작업', '--session', 's1', '--branch', 'w19', '--prompt', 'x', flag, value])),
      new RegExp(`^${flag}에는 그 앱이 아는 이름 하나를 줍니다.*${flag}를 빼면 그 앱의 기본으로 뜹니다\\.$`),
    );
  assert.deepEqual(read(dir, 'tf1').members, before.members);
  const was = deps.startNew;
  deps.startNew = () => null;
  try {
    assert.equal(
      actions.spawn(
        { host: 'claude', id: 'm1', project: dir },
        { role: '가벼운 일', session: 's1', branch: 'w22', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘', model: 'haiku', effort: 'low' },
      ),
      "띄우는 중: '가벼운 일'(모델 haiku · 추론 low). 첫 턴이 끝나면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다. 그 앱이 이 이름을 모르면 첫 턴이 실패해 줄이 막힘으로 남고 이 대화로 까닭이 옵니다.",
    );
    actions.spawn({ host: 'claude', id: 'm1', project: dir }, { role: '기본', session: 's1', branch: 'w23', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘' });
    actions.spawn(
      { host: 'claude', id: 'm1', project: dir },
      { role: '강도만', session: 's1', branch: 'w24', goal: 'G', problem: 'P', ...DRAFT, prompt: '해 줘', effort: 'high' },
    );
  } finally {
    deps.startNew = was;
  }
  const [light, plain, effortOnly] = read(dir, 'tf1').members;
  assert.deepEqual([light.model, light.effort], ['haiku', 'low']);
  assert.equal('model' in plain || 'effort' in plain, false, 'none given: the line says nothing of a model');
  assert.deepEqual([effortOnly.model, effortOnly.effort], [undefined, 'high']);
  const request = JSON.parse(fs.readFileSync(path.join(dir, '.head/state/turn', `new-${light.slot}.json`), 'utf8'));
  assert.deepEqual([request.model, request.effort], ['haiku', 'low']);
  const bare = JSON.parse(fs.readFileSync(path.join(dir, '.head/state/turn', `new-${plain.slot}.json`), 'utf8'));
  assert.equal('model' in bare || 'effort' in bare, false);
  const status = ok(tf(dir, 'claude', 'm1', ['status']));
  assert.match(status, /^- 가벼운 일 · s1\/\S+ · 진행 · 띄우는 중 · 계약: 합의 전 · 각자 적는 중 · 작업 todo 0건 · 모델 haiku · 추론 low$/m);
  assert.match(status, /^- 기본 · s1\/\S+ · 진행 · 띄우는 중 · 계약: 합의 전 · 각자 적는 중 · 작업 todo 0건$/m);
  assert.match(status, /^- 강도만 · s1\/\S+ · 진행 · 띄우는 중 · 계약: 합의 전 · 각자 적는 중 · 작업 todo 0건 · 추론 high$/m);
  const board = fs.readFileSync(path.join(dir, '.head/tf/tf1/board.js'), 'utf8');
  const rows = JSON.parse(board.slice('tfBoard('.length, board.lastIndexOf(');'))).rows;
  assert.deepEqual(
    rows.map((r) => [r.role, r.model, r.effort]),
    [
      ['가벼운 일', 'haiku', 'low'],
      ['기본', undefined, undefined],
      ['강도만', undefined, 'high'],
    ],
  );
  // The page shows it on the member line.
  const asset = fs.readFileSync(path.resolve('assets/tf-board.html'), 'utf8');
  assert.match(asset, /function modelOf\(row\)/);
});

test('after a compact or /clear the first steps lead a manager, and only a manager, to the tf-manager skill', () => {
  const dir = project();
  connect(dir, 'claude', 'g1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfs']));
  const store = sessions(dir, { host: 'claude' });
  const first = (id, source, before = []) =>
    store.recovery({
      place: store.locate({ conversation_id: id }),
      source,
      starts: [id, ...before].map((x) => ({ id: x, host: 'claude' })),
    });
  const line = /먼저 할 것\n(?:.*\n){1,2}0\. 이 대화는 관리 TF의 관리자다\. tf-manager 스킬을 먼저 읽는다\./;
  assert.match(first('m1', 'compact'), line);
  // Its place in the TF is still under the conversation /clear replaced when the first steps are written.
  assert.match(first('g1', 'clear', ['m1']), line);
  assert.doesNotMatch(first('g1', 'compact'), /tf-manager/);
});

test('0.10.5 the skill: one broad line on choosing a model, no model named there or in the manager instructions', () => {
  const body = fs.readFileSync(path.resolve('instructions/TF_MANAGER.md'), 'utf8');
  const skill = fs.readFileSync(path.resolve('skills/tf-manager/SKILL.md'), 'utf8');
  assert.match(skill, /`spawn --session <work session> --branch <work branch> \(--goal <[^>]+> \| --ongoing <[^>]+>\) --problem <[^>]+> --output <[^>]+> --words <[^>]+> --unknown <[^>]+> --exclusions <[^>]+> .*--prompt <the description> \[--model <model>\] \[--effort <reasoning effort>\]`/);
  assert.match(
    skill,
    /^- Choose the model and reasoning effort to match the weight of the work; if the user named a model, follow it as stated; if you cannot judge, give neither \(it starts with the app's default\)\./m,
  );
  assert.match(skill, /\[--model <model>\] \[--effort <reasoning effort>\]/);
  for (const text of [body, skill])
    assert.doesNotMatch(text, /\b(haiku|sonnet|opus|fable|gpt-[0-9]|gemini|o3)\b/i, 'no model name in the instructions');
});

// The radar (관리 TF 레이더, 2026-12-18): the TF as three lines of names and one-word states, put in front of a
// manager's turn only when it changed since that manager last saw it.
const seenFile = (dir, name) => path.join(dir, '.head/state/tf-seen', `${name}.json`);
// A TF with members of every kind the radar tells apart (spaces in a role, a mark, a stopped start, …).
function radarTf() {
  const dir = project();
  for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfr']));
  oldLine(dir, '무료 압박  실험', 'claude:c1');
  oldLine(dir, '결제', 'claude:c2');
  oldLine(dir, '잘림', 'claude:c3');
  oldLine(dir, '태그', 'claude:c4');
  oldLine(dir, '실패', 'claude:c5');
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '무료 압박  실험', '--status', '기다림']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '잘림', '--status', '막힘']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '태그', '--status', '끝남']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--role', '잘림', '--text', '막히면 알려 줘']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', '16-검색', '--title', '검색', '--recommend', 'A', ...SAID, '--waiting', '결제']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', '17-기억', '--title', '기억', '--recommend', 'B', ...SAID]));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', '28-앨범', '--title', '앨범', '--recommend', 'C', ...SAID, '--waiting', '태그', '--must', '오늘 안']));
  // Two still being started: one whose start lock lives, one whose start stopped.
  T.withTf(dir, (ctx) => {
    const t = ctx.get('tfr');
    T.reserve(ctx, t, { role: '뜨는 중', host: 'claude', id: null, slot: 'sa', session: 's1' });
    T.reserve(ctx, t, { role: '멈춤', host: 'claude', id: null, slot: 'sb', session: 's1' });
  });
  const turn = path.join(dir, '.head/state/turn');
  fs.mkdirSync(turn, { recursive: true });
  fs.writeFileSync(path.join(turn, 'claude-c5.jsonl'), `${JSON.stringify({ result: 'ok' })}\n${JSON.stringify({ result: 'failed' })}\n`);
  const locks = [hold(T.turnBase(dir, 'claude', 'c2')), hold(path.join(turn, 'new-sa'))];
  return { dir, release: () => locks.forEach((l) => l.release()) };
}

test('radar: one token per ask and member line — states, > running, err!, a start running or stopped, !must (no mark for an ask that waits on work: status --key shows it), spaces as _', () => {
  const { dir, release } = radarTf();
  try {
    assert.equal(
      T.radarText(T.radarRows(dir, read(dir, 'tfr'))),
      [
        '[tf:tfr]',
        'ask: 16-검색 17-기억 28-앨범!must',
        'mem: 무료_압박_실험=wait 결제=run> 잘림=block!must 태그=done 실패=err! 뜨는_중=run> 멈춤=run!',
      ].join('\n'),
    );
    assert.match(ok(tf(dir, 'claude', 'm1', ['status', '--key', '16-검색'])), /^\[16-검색\] 검색 \(추천: A\)\n[\s\S]*\n  기다리는 일: 결제\n$/);
  } finally {
    release();
  }
  // Running is read only by the radar: the lock gone, no > (and the board answer counts the board's states only).
  assert.match(T.radarText(T.radarRows(dir, read(dir, 'tfr'))), / 결제=run .* 뜨는_중=run! /);
  assert.equal(T.radarAck(read(dir, 'tfr'), 'row'), 'ok(row) [tf:tfr | 3ask | 4run 1wait 1block 1done]');
  // The checkpoint in the head: none, gathering, raised; empty lists keep their labels.
  const dir2 = project();
  ok(tf(dir2, 'claude', 'm1', ['promote', '--name', '빈']));
  assert.equal(T.radarText(T.radarRows(dir2, read(dir2, '빈'))), '[tf:빈]\nask:\nmem:');
  assert.equal(T.radarAck(read(dir2, '빈'), 'goal'), 'ok(goal) [tf:빈 | 0ask]');
  connect(dir2, 'claude', 'c1');
  oldLine(dir2, '가', 'claude:c1');
  ok(tf(dir2, 'claude', 'm1', ['board', '--part', 'checkpoint', '--member', '가']));
  assert.match(T.radarText(T.radarRows(dir2, read(dir2, '빈'))), /^\[tf:빈 cp:0\/1\]\n/);
  ok(tf(dir2, 'claude', 'm1', ['board', '--part', 'row', '--role', '가', '--status', '끝남']));
  assert.match(T.radarText(T.radarRows(dir2, read(dir2, '빈'))), /^\[tf:빈 cp:1\/1\]\n/);
  assert.equal(
    ok(tf(dir2, 'claude', 'm1', ['board', '--part', 'raise'])),
    'ok(raise) [tf:빈 cp:done | 0ask | 1done]\n',
  );
});

test('radar seen: the turn gets the radar once per change, * on changed lines and on the head for a line gone; board, the whole status, promote and the start text mark it seen', () => {
  const dir = project();
  for (const id of ['c1', 'c2']) connect(dir, 'claude', id);
  const promoted = ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfs']));
  assert.match(promoted, /# 관리 TF 관리자/);
  const turn = () => T.radarTurn(dir, { host: 'claude', id: 'm1' });
  assert.equal(turn(), '', 'promote printed the TF: seen');
  oldLine(dir, '가 나', 'claude:c1');
  assert.equal(turn(), '[tf:tfs]\nask:\nmem: *가_나=run', 'add answers no count: the new line comes once');
  assert.equal(turn(), '');
  assert.equal(JSON.parse(fs.readFileSync(seenFile(dir, 'tfs'), 'utf8')).manager, 'claude:m1');
  // The manager's own board: its answer is the count, nothing comes next turn.
  assert.equal(
    ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '가_나', '--status', '기다림'])),
    'ok(row) [tf:tfs | 0ask | 1wait]\n',
  );
  assert.equal(turn(), '');
  // Changed from outside (another writer of tf.json, a member's turn): the changed line marked, once.
  T.withTf(dir, (ctx) => {
    const t = ctx.get('tfs');
    T.boardLine(ctx, t, 'ask', { key: 'q1', title: '물음', recommend: 'A', settles: 'S', unknown: '없음' });
  });
  oldLine(dir, '다', 'claude:c2');
  assert.equal(turn(), '[tf:tfs]\nask: *q1\nmem: 가_나=wait *다=run');
  assert.equal(turn(), '');
  const lock = hold(T.turnBase(dir, 'claude', 'c2'));
  try {
    // A running mark alone is no change (0.10.8 self-report: the seen comparison leaves '>' out).
    assert.equal(turn(), '');
  } finally {
    lock.release();
  }
  assert.equal(turn(), '');
  // A line gone (an ask answered, a member let go): the head carries the *.
  T.withTf(dir, (ctx) => T.boardLine(ctx, ctx.get('tfs'), 'answer', { key: 'q1', text: 'A로' }));
  assert.equal(turn(), '*[tf:tfs]\nask:\nmem: 가_나=wait 다=run');
  // One line opened is not the whole: still told next turn. The whole status is.
  T.withTf(dir, (ctx) => T.boardLine(ctx, ctx.get('tfs'), 'row', { role: '다', status: '막힘' }));
  assert.match(ok(tf(dir, 'claude', 'm1', ['status', '--role', '다'])), /^다 · 막힘 · 대화 claude:c2/);
  assert.equal(turn(), '[tf:tfs]\nask:\nmem: 가_나=wait *다=block!');
  T.withTf(dir, (ctx) => T.boardLine(ctx, ctx.get('tfs'), 'row', { role: '다', status: '진행' }));
  ok(tf(dir, 'claude', 'm1', ['status']));
  assert.equal(turn(), '');
  // A member's own status changes nothing of the manager's seen.
  const before = fs.readFileSync(seenFile(dir, 'tfs'), 'utf8');
  ok(tf(dir, 'claude', 'c1', ['status']));
  assert.equal(fs.readFileSync(seenFile(dir, 'tfs'), 'utf8'), before);
  // Not the manager, not in a TF, no .head/tf: nothing, nothing written.
  assert.equal(T.radarTurn(dir, { host: 'claude', id: 'c1' }), '');
  assert.equal(T.radarTurn(dir, { host: 'claude', id: 'nobody' }), '');
  const bare = fresh('bare');
  assert.equal(T.radarTurn(bare, { host: 'claude', id: 'm1' }), '');
  assert.deepEqual(fs.readdirSync(bare), []);
  // The start text marks it seen for the conversation that gets it (a /clear took the manager's place).
  T.withTf(dir, (ctx) => T.boardLine(ctx, ctx.get('tfs'), 'row', { role: '다', status: '끝남' }));
  const started = T.hookText(dir, { host: 'claude', id: 'M2', previous: ['m1'] });
  assert.match(started, /^# 관리 TF 관리자/);
  assert.equal(JSON.parse(fs.readFileSync(seenFile(dir, 'tfs'), 'utf8')).manager, 'claude:M2');
  assert.equal(T.radarTurn(dir, { host: 'claude', id: 'M2' }), '');
  // Another manager's seen counts as none: the whole radar, unmarked.
  fs.writeFileSync(seenFile(dir, 'tfs'), JSON.stringify({ manager: 'claude:m1', text: 'x' }));
  assert.equal(T.radarTurn(dir, { host: 'claude', id: 'M2' }), '[tf:tfs]\nask:\nmem: 가_나=wait 다=done');
  fs.writeFileSync(seenFile(dir, 'tfs'), '{broken');
  assert.equal(T.radarTurn(dir, { host: 'claude', id: 'M2' }), '[tf:tfs]\nask:\nmem: 가_나=wait 다=done');
  assert.equal(T.radarTurn(dir, { host: 'claude', id: 'M2' }), '');
});

test('role names as the radar writes them: every command that names a member takes the _ form and keeps the roster name; new names without radar marks', () => {
  const dir = project();
  for (const id of ['c1', 'c2', 'c3', 'c4']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfn']));
  oldLine(dir, '크리스마스 이벤트 기획', 'claude:c1');
  oldLine(dir, '무료 압박', 'claude:c2');
  oldLine(dir, '닫을 일', 'claude:c3');
  for (const role of ['a=b', 'a*', '>a', 'a!', 'a:b', '[a]'])
    assert.match(
      refused(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', role, '--conversation', 'claude:c4'])),
      /레이더 표기 기호\(= \* > ! : \[ \]\)를 쓰지 않고/,
      role,
    );
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'checkpoint', '--member', '크리스마스_이벤트_기획', '--member', '무료 압박']));
  assert.deepEqual(read(dir, 'tfn').checkpoint.roles, ['크리스마스 이벤트 기획', '무료 압박']);
  assert.equal(
    ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '크리스마스_이벤트_기획', '--status', '끝남'])),
    'ok(row) [tf:tfn cp:1/2 | 0ask | 2run 1done]\n',
  );
  assert.match(refused(tf(dir, 'claude', 'm1', ['board', '--part', 'raise'])), /돌아오지 않은 구성원이 있어 올리지 않았습니다: '무료 압박'\./);
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'must', '--role', '무료_압박', '--text', '끝나면']));
  assert.equal(read(dir, 'tfn').members[1].must.text, '끝나면');
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'due', '--role', '무료_압박']));
  assert.match(ok(tf(dir, 'claude', 'c4', ['told', '--name', 'tfn', '--role', '무료_압박'])), /구성원 '무료 압박'/);
  assert.match(ok(tf(dir, 'claude', 'm1', ['status', '--role', '크리스마스_이벤트_기획'])), /^크리스마스 이벤트 기획 · 끝남 · 대화 claude:c1/);
  assert.equal(ok(tf(dir, 'claude', 'm1', ['address', '무료_압박'])), 'claude:c2\n');
  ok(tf(dir, 'claude', 'm1', ['remove', '--keep', '닫을_일']));
  assert.equal(read(dir, 'tfn').members.length, 2);
  // Two members with the same radar form: the exact name still works, the _ form is E11.
  oldLine(dir, '무료_압박', 'claude:c3');
  assert.equal(ok(tf(dir, 'claude', 'm1', ['address', '무료_압박'])), 'claude:c3\n');
  ok(tf(dir, 'claude', 'm1', ['remove', '--keep', '무료_압박']));
  oldLine(dir, '무료  압박', 'claude:c3');
  assert.match(refused(tf(dir, 'claude', 'm1', ['address', '무료_압박'])), /^이 TF에 '무료_압박' 구성원이 없습니다\.$/);
  ok(tf(dir, 'claude', 'm1', ['remove', '--close', '무료  압박', ...OUT]));
  ok(tf(dir, 'claude', 'm1', ['close', '--keep', '크리스마스_이벤트_기획', '--close', '무료_압박']));
  const t = read(dir, 'tfn');
  assert.equal(t.status, 'closed');
  assert.deepEqual(t.members, []);
});

test('status --key / --role: one ask or one member line, whole (text, waiting, detail, mark); E41 for both, E21/E11 for none', () => {
  const dir = project();
  connect(dir, 'claude', 'c1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfk']));
  oldLine(dir, '조사 일', 'claude:c1');
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'row', '--role', '조사 일', '--status', '막힘', '--next', '권한', '--detail', '긴 상세 설명']));
  ok(tf(dir, 'claude', 'm1', ['board', '--part', 'ask', '--key', 'q1', '--title', '물음', '--recommend', 'A', ...SAID, '--text', '긴 물음 본문', '--waiting', '조사 일', '--must', '오늘']));
  assert.match(
    ok(tf(dir, 'claude', 'm1', ['status', '--key', 'q1'])),
    /^\[q1\] 물음 \(추천: A\)\n  필수 확인: '오늘'.*\n  내용:\n    긴 물음 본문\n[\s\S]*\n  기다리는 일: 조사 일\n/,
  );
  assert.match(ok(tf(dir, 'claude', 'm1', ['status', '--role', '조사_일'])), /^조사 일 · 막힘 · 대화 claude:c1 · 확인 안 됨 · 현황판: 권한 · 상세: 긴 상세 설명\n$/);
  assert.match(ok(tf(dir, 'claude', 'c1', ['status', '--role', '조사 일'])), /^조사 일 · 막힘/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['status', '--key', 'q1', '--role', '조사 일'])), /^--key <정할 것> 또는 --role <구성원> 중 하나만/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['status', '--key', 'q9'])), /^현황판에 'q9' 정할 것이 없습니다\.$/);
  assert.match(refused(tf(dir, 'claude', 'm1', ['status', '--role', '없음'])), /^이 TF에 '없음' 구성원이 없습니다\.$/);
});

test('start text of a big TF: the instructions whole and the radar with every ask and member, no status body', () => {
  const dir = project();
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tff']));
  T.withTf(dir, (ctx) => {
    const t = ctx.get('tff');
    for (let i = 0; i < 12; i++) {
      T.reserve(ctx, t, { role: `일 ${i}`, host: 'claude', id: `id${i}`, slot: `s${i}`, session: 's1' });
      T.boardLine(ctx, t, 'row', { role: `일 ${i}`, status: '기다림', next: '다음', detail: '상세 '.repeat(150) });
    }
    for (let i = 0; i < 9; i++)
      T.boardLine(ctx, t, 'ask', { key: `k${i}`, title: '물음', recommend: 'A', settles: 'S', unknown: '없음', text: '본문 '.repeat(150), waiting: '일' });
    for (let i = 0; i < 10; i++) T.boardLine(ctx, t, 'done', { text: `끝난 일 ${i}` });
  });
  assert.ok(T.statusText(dir, read(dir, 'tff')).length > HOOK_BUDGET);
  const text = T.hookText(dir, { host: 'claude', id: 'm1' });
  assert.ok(text.includes(MANAGER_BODY));
  assert.ok(
    text.endsWith(
      `\n\n[tf:tff]\nask: ${Array.from({ length: 9 }, (_, i) => `k${i}`).join(' ')}\nmem: ${Array.from({ length: 12 }, (_, i) => `일_${i}=wait!`).join(' ')}`,
    ),
    text.slice(-400),
  );
  assert.doesNotMatch(text, /본문 본문|상세 상세|## 정할 것|끝난 일|접음/);
});

test('radar hooks: Claude UserPromptSubmit radar, Codex inbox (after the messages), Antigravity PreInvocation (a restore: the start radar only); none for a task, a non-manager, or a failure', () => {
  const dir = project();
  connect(dir, 'claude', 'c1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfh']));
  oldLine(dir, '가', 'claude:c1');
  const change = (status) => T.withTf(dir, (ctx) => T.boardLine(ctx, ctx.get('tfh'), 'row', { role: '가', status }));
  const claude = (input, part = 'radar') =>
    runHook({ hook_event_name: 'UserPromptSubmit', cwd: dir, prompt: 'hi', ...input }, { env: { CLAUDE_PROJECT_DIR: dir }, part });
  const said = (out) => JSON.parse(out).hookSpecificOutput;
  // Claude (runHook: exit 0, stderr empty).
  // promote marked it seen; add answers no count, so its new line comes once.
  assert.equal(said(claude({ session_id: 'm1' })).additionalContext, '[tf:tfh]\nask:\nmem: *가=run');
  assert.equal(claude({ session_id: 'm1' }), '');
  change('기다림');
  assert.equal(claude({ session_id: 'm1', agent_id: 'a1' }), '', 'a task inside the conversation');
  assert.equal(claude({ session_id: 'c1' }), '', 'a member');
  assert.equal(claude({ session_id: 'm1' }, null), '', 'no part');
  const got = said(claude({ session_id: 'm1' }));
  assert.deepEqual(got, { hookEventName: 'UserPromptSubmit', additionalContext: '[tf:tfh]\nask:\nmem: *가=wait' });
  assert.equal(claude({ session_id: 'm1' }), '');
  // A failure: one line on stderr, nothing out, exit 0.
  change('진행');
  fs.mkdirSync(path.join(dir, '.head/state'), { recursive: true });
  fs.rmSync(path.join(dir, '.head/state/tf-seen'), { recursive: true, force: true });
  fs.writeFileSync(path.join(dir, '.head/state/tf-seen'), 'not a folder');
  const failed = spawnSync(process.execPath, [path.resolve('scripts/hook.mjs'), 'radar'], {
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'm1', cwd: dir }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    encoding: 'utf8',
  });
  assert.deepEqual([failed.status, failed.stdout, failed.stderr.trim().split('\n').length], [0, '', 1]);
  assert.match(failed.stderr, /^head-context: /);
  fs.rmSync(path.join(dir, '.head/state/tf-seen'));

  // Codex: the inbox hook gives the messages, then the radar; a radar that fails leaves the messages.
  const cx = project();
  connect(cx, 'codex', 'x1');
  connect(cx, 'claude', 'c1');
  ok(tf(cx, 'codex', 'x1', ['promote', '--name', 'tfx']));
  oldLine(cx, '나', 'claude:c1');
  const data = fresh('cxdata');
  const inbox = (input) =>
    codexHook(SOURCE, 'inbox', { hook_event_name: 'UserPromptSubmit', cwd: cx, prompt: 'hi', ...input }, { HEAD_CONTEXT_CODEX_DATA: data });
  assert.equal(inbox({ session_id: 'x1' }).text, '[tf:tfx]\nask:\nmem: *나=run');
  assert.equal(inbox({ session_id: 'x1' }).text, '');
  queueCodex(cx, 'x1', { from: 'claude:c1', text: '보고' });
  T.withTf(cx, (ctx) => T.boardLine(ctx, ctx.get('tfx'), 'row', { role: '나', status: '끝남' }));
  assert.equal(inbox({ session_id: 'x1', agent_id: 'a1' }).text, '');
  const both = inbox({ session_id: 'x1' });
  assert.equal(both.stderr, '');
  assert.equal(both.text, '<cross-session-message from="claude:c1">\n보고\n</cross-session-message>\n\n[tf:tfx]\nask:\nmem: *나=done');
  queueCodex(cx, 'x1', { from: 'claude:c1', text: '또' });
  T.withTf(cx, (ctx) => T.boardLine(ctx, ctx.get('tfx'), 'row', { role: '나', status: '진행' }));
  fs.rmSync(path.join(cx, '.head/state/tf-seen'), { recursive: true, force: true });
  fs.writeFileSync(path.join(cx, '.head/state/tf-seen'), 'not a folder');
  const kept = inbox({ session_id: 'x1' });
  assert.equal(kept.status, 0);
  assert.equal(kept.text, '<cross-session-message from="claude:c1">\n또\n</cross-session-message>');
  assert.match(kept.stderr, /^head-context: /);
  assert.equal(inbox({ session_id: 'x1' }).text, '', 'the message went once');

  // Antigravity: the start text marks it seen; each invocation after gives the radar once per change; an
  // invocation that puts the start text back (a new CHECKPOINT) gives the start radar once, unmarked, as its own
  // step, and no turn radar beside it.
  const ag = project();
  connect(ag, 'antigravity', 'g1');
  connect(ag, 'claude', 'c1');
  ok(tf(ag, 'antigravity', 'g1', ['promote', '--name', 'tfg']));
  oldLine(ag, '다', 'claude:c1');
  const agData = fresh('agdata');
  const transcript = path.join(ag, 'transcript.jsonl');
  fs.writeFileSync(transcript, '');
  const agy = (hookEventName, n, input = {}) => {
    const r = spawnSync(process.execPath, [path.resolve('scripts/antigravity-hook.mjs')], {
      input: JSON.stringify({ conversationId: 'g1', cwd: ag, transcriptPath: transcript, hookEventName, invocationNum: n, lastUserInput: 'hi', ...input }),
      env: { ...process.env, PLUGIN_DATA: agData, PLUGIN_ROOT: SOURCE },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout).injectSteps.map((s) => s.systemMessage.systemMessage) : [];
  };
  const radarOf = (steps) => steps.filter((s) => s.startsWith('[tf:') || s.startsWith('*[tf:'));
  assert.ok(agy('SessionStart', 0).some((s) => s.startsWith('# 관리 TF 관리자')));
  assert.deepEqual(radarOf(agy('PreInvocation', 1)), []);
  T.withTf(ag, (ctx) => T.boardLine(ctx, ctx.get('tfg'), 'row', { role: '다', status: '기다림' }));
  assert.deepEqual(radarOf(agy('PreInvocation', 2)), ['[tf:tfg]\nask:\nmem: *다=wait']);
  assert.deepEqual(radarOf(agy('PreInvocation', 3)), []);
  T.withTf(ag, (ctx) => T.boardLine(ctx, ctx.get('tfg'), 'row', { role: '다', status: '끝남' }));
  assert.deepEqual(radarOf(agy('PreInvocation', 4, { lastUserInput: '/compact' })), []);
  fs.writeFileSync(
    transcript,
    JSON.stringify({ step_index: 0, type: 'CHECKPOINT', content: '# Resuming from a compaction', source: 'SYSTEM', status: 'DONE', created_at: '2026-12-18T10:00:00Z' }) + '\n',
  );
  const restored = agy('PreInvocation', 5);
  assert.ok(restored.some((s) => s.startsWith('# 관리 TF 관리자')));
  assert.deepEqual(radarOf(restored), ['[tf:tfg]\nask:\nmem: 다=done']);
  assert.deepEqual(radarOf(agy('PreInvocation', 6)), []);
});

// The structured ask (--option, --item, --ref) and long texts of several lines.
const boardOf = (dir, name) =>
  JSON.parse(/^tfBoard\((.*)\);\n$/s.exec(fs.readFileSync(path.join(dir, '.head/tf', name, 'board.js'), 'utf8'))[1]);
const withMember = (name) => {
  const dir = project();
  connect(dir, 'claude', 'c1');
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', name]));
  oldLine(dir, '작업', 'claude:c1');
  const board = (part, ...more) => tf(dir, 'claude', 'm1', ['board', '--part', part, ...more]);
  return {
    dir,
    board,
    ask: (...more) => board('ask', '--key', 'q1', '--title', '제목', '--recommend', 'A', ...SAID, ...more),
    row: (...more) => board('row', '--role', '작업', '--status', '진행', ...more),
    status: (...more) => ok(tf(dir, 'claude', 'm1', ['status', ...more])),
  };
};

test('a structured ask and long texts: from the flags to tf.json, board.js and status; written again, what is kept', () => {
  const { dir, ask, row, board, status } = withMember('tfs');
  const long = '긴 글 '.repeat(400).trim();
  ok(
    ask(
      '--text', '\r\n첫 줄\r\n\r\n- 하나\r- 둘\n', '--must', '오늘 안에', '--waiting', long,
      '--option', '* 지금 반영 | 5분 | 멈춤 없음', '--option', '미룬다', '--option', `${long} | ${long}`,
      '--ref', '계획|work/a/plan.md', '--ref', 'https://example.com/x', '--ref', '|~/b.md',
    ),
  );
  const first = read(dir, 'tfs').asks[0];
  assert.equal(first.text, '첫 줄\n\n- 하나\n- 둘');
  assert.deepEqual(first.options, [
    { label: '지금 반영', note: '5분 | 멈춤 없음', rec: true },
    { label: '미룬다', rec: false },
    { label: long, note: long, rec: false },
  ]);
  assert.deepEqual(first.refs, [{ label: '계획', path: 'work/a/plan.md' }, { path: 'https://example.com/x' }, { path: '~/b.md' }]);
  assert.equal(first.waiting, long);
  assert.deepEqual(boardOf(dir, 'tfs').asks, [first]);
  const shown = status('--key', 'q1');
  assert.match(shown, /^\[q1\] 제목 \(추천: A\)\n  필수 확인: '오늘 안에'.*\n  내용:\n    첫 줄\n\n    - 하나\n    - 둘\n  추천대로 하면 정해지는 것:\n    - 정해지는 것\n  선택지:\n    \* 지금 반영 \| 5분 \| 멈춤 없음\n    미룬다\n/);
  assert.ok(shown.endsWith(`\n  모르는 것:\n    - 없음\n  기다리는 일: ${long}\n  세부 (승인 범위 밖):\n    계획|work/a/plan.md\n    https://example.com/x\n    ~/b.md\n`));
  assert.ok(status().includes(`- ${shown.trimEnd()}\n## 구성원`));

  // Written again: the new one takes its place whole; when it was first put up and its mark stay.
  const items = ['D1 |  | 제거 | 유지', 'D2 | 연결 0 | 중지', 'D3 | 사용처\n없음 | 정리 | 유지', 'D4 | 대상 0건 | 수동 | 자동', 'D5 | 필요 | 쉴 때 | 바로'];
  ok(ask(...items.flatMap((v) => ['--item', v])));
  const again = read(dir, 'tfs').asks[0];
  assert.deepEqual([again.since, again.must], [first.since, first.must]);
  assert.deepEqual(['text', 'options', 'refs', 'waiting'].filter((k) => k in again), []);
  assert.deepEqual(again.items.slice(0, 3), [
    { name: 'D1', why: '', rec: '제거', alt: '유지' },
    { name: 'D2', why: '연결 0', rec: '중지' },
    { name: 'D3', why: '사용처 없음', rec: '정리', alt: '유지' },
  ]);
  // What status prints for the items and options goes back in as the same ones.
  const printed = /  항목:\n((?: {4}.*\n)+)/.exec(status('--key', 'q1'))[1].trimEnd().split('\n').map((l) => l.slice(4));
  assert.equal(printed[0], 'D1 |  | 제거 | 유지');
  ok(ask(...printed.flatMap((v) => ['--item', v])));
  assert.deepEqual(read(dir, 'tfs').asks[0].items, again.items);

  // A member line: refs left out stay, given alone they are a change, given they are the whole list.
  ok(row('--next', '구현', '--detail', '한 일\r\n- 가\n- 나', '--ref', '보고|work/r.md', '--ref', 'work/s.md'));
  const member = () => read(dir, 'tfs').members[0];
  assert.equal(member().detail, '한 일\n- 가\n- 나');
  ok(row('--next', '검증'));
  assert.deepEqual(member().refs, [{ label: '보고', path: 'work/r.md' }, { path: 'work/s.md' }]);
  assert.match(ok(row('--ref', '보고|work/r.md', '--ref', 'work/s.md')), /바뀐 것이 없습니다/);
  assert.match(ok(row('--ref', 'work/t.md')), /^ok\(row\)/);
  assert.deepEqual(member().refs, [{ path: 'work/t.md' }]);
  assert.deepEqual(boardOf(dir, 'tfs').rows[0].refs, [{ path: 'work/t.md' }]);
  assert.equal(status('--role', '작업'), '작업 · 진행 · 대화 claude:c1 · 확인 안 됨 · 현황판: 검증\n  상세:\n    한 일\n    - 가\n    - 나\n  근거:\n    work/t.md\n');
  assert.match(ok(board('ask', '--key', 'q2', '--title', '둘', '--recommend', 'B', ...SAID, '--text', long)), /^ok\(ask\)/);
});

test('a value out of its form is refused in one line (E44-E46) and writes nothing; a tf.json without the new fields reads as before', () => {
  const { dir, ask, row, status } = withMember('tfs');
  ok(ask('--text', '물음 본문', '--waiting', '작업'));
  ok(row('--next', '구현', '--detail', '상세 한 줄'));
  const files = () => ['tf.json', 'board.js'].map((f) => fs.readFileSync(path.join(dir, '.head/tf/tfs', f), 'utf8'));
  const before = files();
  assert.match(refused(ask('--option', 'a', '--item', 'a | b | c')), /^한 정할 것에는 --option과 --item을 함께 쓸 수 없습니다\./);
  const item = '"항목 \\| 핵심 이유 \\| 추천안\\[ \\| 대안\\]"으로 씁니다\\.$';
  for (const bad of ['a | b', 'a | b | c | d | e', ' | b | c', 'a | b | ', ''])
    assert.match(refused(ask('--item', 'a | b | c', '--item', bad)), new RegExp(`^--item 2번째 값의 꼴이 맞지 않습니다\\. ${item}`), bad);
  for (const bad of ['', '* ', ' | 영향', '* | 영향']) assert.match(refused(ask('--option', bad)), /^--option 1번째 값의 꼴이/, bad);
  for (const bad of ['', '라벨|']) {
    assert.match(refused(ask('--ref', bad)), /^--ref 1번째 값의 꼴이 .*"\[라벨\|\]경로 또는 URL"/, bad);
    assert.match(refused(row('--ref', bad)), /^--ref 1번째 값의 꼴이/, bad);
  }
  assert.equal(refused(ask('--text', ' \n ')), '--text은 비워 둘 수 없습니다.');
  assert.equal(refused(row('--detail', '')), '--detail은 비워 둘 수 없습니다.');
  for (const [flag, bad] of [['--settles', ' '], ['--unknown', '']])
    assert.match(refused(ask(flag, bad)), new RegExp(`^정할 것을 올리지 않았습니다\\. 빈 칸: ${flag}\\(`));
  assert.deepEqual(files(), before);
  // One line each, as before the new fields.
  T.withTf(dir, (ctx) => {
    const t = ctx.get('tfs');
    for (const k of ['settles', 'unknown']) delete t.asks[0][k];
    ctx.save(t);
  });
  assert.equal(status('--key', 'q1'), '[q1] 제목 (추천: A) — 물음 본문 (기다리는 일: 작업)\n');
  assert.equal(status('--role', '작업'), '작업 · 진행 · 대화 claude:c1 · 확인 안 됨 · 현황판: 구현 · 상세: 상세 한 줄\n');
  const { asks, rows } = boardOf(dir, 'tfs');
  assert.deepEqual(asks, read(dir, 'tfs').asks);
  assert.deepEqual([Object.keys(asks[0]), 'refs' in rows[0]], [['key', 'title', 'recommend', 'text', 'waiting', 'at', 'since'], false]);
});

// 0.12.0: what a member's report says of its app process, context size, automatic compaction and last error.
test('0.12.0 the physical state of a member on status and the board: only what is known; a manager with automatic compaction off is warned', () => {
  const dir = project();
  for (const id of ['p1', 'p2', 'p3', 'p4']) connect(dir, 'claude', id);
  ok(tf(dir, 'claude', 'm1', ['promote', '--name', 'tfp']));
  for (const [role, id] of [['산', 'p1'], ['죽은', 'p2'], ['옛', 'p3'], ['없음', 'p4']])
    ok(tf(dir, 'claude', 'm1', ['add', ...DRAFTED, '--role', role, '--conversation', `claude:${id}`]));
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const said = (id, pid, end) => {
    startReport(dir, { host: 'claude', id, text: '일', owner: { pid }, autoCompactOff: end.autoCompactOff });
    endReport(dir, { host: 'claude', id, outcome: 'ok', text: '끝', ...end });
  };
  said('p1', process.pid, { tokens: 187_000, autoCompactOff: false });
  said('p2', gone, { tokens: 976_559, autoCompactOff: true, error: { at: Infinity, text: 'Prompt is too long' } });
  // A report written before 0.12.0.
  fs.writeFileSync(
    path.join(dir, '.head/state/report/claude-p3.json'),
    JSON.stringify({ host: 'claude', id: 'p3', active: null, last: { at: 1, outcome: 'ok', kind: null, line: null } }),
  );
  const WARNING = '경고: 자동 컴팩트가 꺼져 있음(DISABLE_AUTO_COMPACT=1). 한도에 닿으면 멈춥니다';
  const state = read(dir, 'tfp');
  const line = (role) => T.statusItem(dir, state, { role });
  assert.ok(line('산').includes(' · 확인 안 됨 · ') && line('산').endsWith(' · 컨텍스트 19만 토큰'), line('산'));
  assert.ok(line('죽은').endsWith(` · 컨텍스트 98만 토큰 · 오류: Prompt is too long · ${WARNING}`), line('죽은'));
  for (const role of ['옛', '없음']) assert.doesNotMatch(line(role), /토큰|오류|경고/);
  const none = { alive: null, tokens: null, autoCompactOff: null, error: null };
  assert.deepEqual(
    T.boardData(dir, state).rows.map(({ alive, tokens, autoCompactOff, error }) => ({ alive, tokens, autoCompactOff, error })),
    [
      { alive: true, tokens: 187_000, autoCompactOff: false, error: null },
      { alive: false, tokens: 976_559, autoCompactOff: true, error: 'Prompt is too long' },
      none,
      none,
    ],
  );
  // The manager's own environment: the same warning at the head of its instructions, still within one output.
  const text = (value) => {
    const was = process.env.DISABLE_AUTO_COMPACT;
    if (value === undefined) delete process.env.DISABLE_AUTO_COMPACT;
    else process.env.DISABLE_AUTO_COMPACT = value;
    try {
      return T.managerText(dir, state);
    } finally {
      if (was === undefined) delete process.env.DISABLE_AUTO_COMPACT;
      else process.env.DISABLE_AUTO_COMPACT = was;
    }
  };
  assert.ok(!text(undefined).includes(WARNING));
  const warned = text('1');
  assert.ok(warned.indexOf(WARNING) > 0 && warned.indexOf(WARNING) < warned.indexOf(MANAGER_BODY));
  assert.ok(warned.length <= HOOK_BUDGET, String(warned.length));
});
