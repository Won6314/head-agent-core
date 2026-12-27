import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import { openTodos, stuckLines } from '../core/todo.mjs';
import { resumePart } from '../core/recovery.mjs';
import { withGraph } from '../core/graph.mjs';
import { parseHistory, branchBlocks } from '../core/history.mjs';
import { branchHeader } from '../core/branch-format.mjs';
import { callTool, DEFINITIONS, INSTRUCTIONS, FORK_WRITE_REFUSED } from '../core/mcp.mjs';
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = () => fs.mkdtempSync(path.join(root, 'lifecycle-'));
const file = (dir, ...parts) => path.join(dir, '.head/sessions', ...parts);
const read = (dir, ...parts) => fs.readFileSync(file(dir, ...parts), 'utf8');
const setup = () => {
  const dir = fresh(),
    s = sessions(dir);
  s.create({ name: 'demo', context: '# demo\n\n방향', conversation_id: 'a' });
  return { dir, s };
};
const header = (dir, name) => branchHeader(branchBlocks(read(dir, 'demo', 'history.md')).find((b) => b.name === name).body);

test('a conversation starts on main: no branch is opened on its own, and main takes saves without a recap', () => {
  const { dir, s } = setup();
  assert.equal(s.connection('a').branch, null);
  assert.equal(fs.existsSync(file(dir, 'demo', 'work')), false);
  assert.match(s.save({ branch: null, files: [], summary: '메인 기록', history: '본문', conversation_id: 'a' }), /메인에 기록했습니다/);
  assert.match(s.save({ branch: null, files: [], summary: '메인 둘', history: '본문', next: '이어서', conversation_id: 'a' }), /다음: 이어서/);
  assert.throws(
    () => s.save({ branch: null, files: [], summary: 'x', history: 'y', recap: '정리', conversation_id: 'a' }),
    /메인 기록에는 recap/,
  );
  assert.equal(parseHistory(read(dir, 'demo', 'history.md')).length, 2);
});
test('a work branch is opened by name only; a save writes the body once, under the branch, and no folder', () => {
  const { dir, s } = setup();
  assert.throws(() => s.branch({ action: 'create', conversation_id: 'a' }), /이름\(branch\)이 필요합니다/);
  assert.throws(() => s.branch({ action: 'create', branch: 'main', goal: 'main', problem: 'P', conversation_id: 'a' }), /예약 이름/);
  s.branch({ action: 'create', branch: 'login-fix', goal: 'login-fix', problem: 'P', conversation_id: 'a' });
  assert.match(
    s.load({ conversation_id: 'a' }),
    /\n## 이 대화의 작업 브랜치: login-fix\n[\s\S]*## 이 작업 브랜치의 최근 기록: login-fix\n목표: login-fix\n\(아직 기록 없음\)$/,
  );
  assert.throws(
    () => s.branch({ action: 'create', branch: 'login-fix', goal: 'login-fix', problem: 'P', conversation_id: 'b' }),
    /작업 세션에 연결되지 않았습니다/,
  );
  s.load({ name: 'demo', conversation_id: 'b' });
  assert.throws(() => s.branch({ action: 'create', branch: 'login-fix', goal: 'login-fix', problem: 'P', conversation_id: 'b' }), /이미 있습니다/);
  s.save({ branch: 'login-fix', files: [], summary: '원인 찾음', history: 'BODY-1', next: '고치기', conversation_id: 'a' });
  const entries = parseHistory(read(dir, 'demo', 'history.md'));
  assert.deepEqual(
    entries.map((e) => [e.stem, e.summary]),
    [['login-fix', '원인 찾음']],
  );
  assert.match(entries[0].body, /BODY-1/);
  assert.equal(fs.existsSync(file(dir, 'demo', 'work')), false);
  assert.equal(header(dir, 'login-fix').label, 'login-fix');
});
test('only a next-less save closes a branch: it needs the recap, merges once into main and puts the conversation on main', () => {
  const { dir, s } = setup();
  s.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', conversation_id: 'a' });
  assert.throws(() => s.save({ branch: 'job', files: [], summary: 'x', history: 'y', conversation_id: 'a' }), /recap/);
  assert.throws(
    () => s.save({ branch: 'job', files: [], summary: 'x', history: 'y', next: 'n', recap: 'r', conversation_id: 'a' }),
    /recap을 받지 않습니다/,
  );
  s.save({ branch: 'job', files: [], summary: '중간', history: 'MID', next: '더', conversation_id: 'a' });
  assert.equal(header(dir, 'job').status, '열림');
  const out = s.save({ branch: 'job', files: [], summary: '끝냄', history: 'END', recap: 'RECAP-ALL', conversation_id: 'a' });
  assert.match(out, /작업 브랜치를 닫아 메인에 합쳤습니다/);
  assert.equal(header(dir, 'job').status, '끝남');
  assert.equal(header(dir, 'job').recap, 'RECAP-ALL');
  const merges = parseHistory(read(dir, 'demo', 'history.md')).filter((e) => e.branch === 'job');
  assert.equal(merges.length, 1);
  assert.equal(merges[0].status, '끝남');
  assert.equal(merges[0].summary, '끝냄');
  assert.match(merges[0].body, /RECAP-ALL/);
  assert.equal(s.connection('a').branch, null);
  assert.match(s.save({ branch: null, files: [], summary: '다음 일', history: 'x', conversation_id: 'a' }), /메인에 기록했습니다/);
  assert.match(
    s.inspect({ action: 'map', conversation_id: 'a' }),
    / Merge branch 'job' \(HEAD -> main\)|Merge branch 'job'/,
  );
});
test('leaving a branch, ending a conversation or many conversations on one branch close nothing', () => {
  const { dir, s } = setup();
  s.branch({ action: 'create', branch: 'one', goal: 'one', problem: 'P', conversation_id: 'a' });
  s.save({ branch: 'one', files: [], summary: 'one 1', history: 'x', next: 'n1', conversation_id: 'a' });
  s.branch({ action: 'create', branch: 'two', goal: 'two', problem: 'P', parent: 'main', conversation_id: 'a' });
  assert.equal(header(dir, 'one').status, '열림');
  assert.equal(s.connection('a').branch, 'two');
  // Another conversation may take up the same branch while the first one is still on it.
  s.load({ name: 'demo', conversation_id: 'b' });
  s.branch({ action: 'attach', branch: 'two', conversation_id: 'b' });
  s.save({ branch: 'two', files: [], summary: 'two by b', history: 'x', next: 'n', conversation_id: 'b' });
  s.save({ branch: 'two', files: [], summary: 'two by a', history: 'y', next: 'n', conversation_id: 'a' });
  assert.deepEqual(
    withGraph(dir, (g) => g.own('demo', 'two').map((r) => g.detail(r).summary)),
    ['two by b', 'two by a'],
  );
  const loaded = s.load({ name: 'demo', conversation_id: 'c' });
  assert.match(loaded, /## 열린 작업 브랜치 \(2\)\n- two · 마지막 [^\n]+ · 다음: n\n- one · 마지막 [^\n]+ · 다음: n1/);
  assert.match(loaded, /이 대화의 작업 브랜치: 없음\(메인\)/);
  assert.doesNotMatch(loaded, /이 작업 브랜치의 최근 기록/);
  assert.equal(parseHistory(read(dir, 'demo', 'history.md')).filter((e) => e.status !== '열림').length, 0);
});
test('a closed branch sends its other conversations to the open branch above it, here main; attaching to it opens it again; abandon keeps the reason', () => {
  const { dir, s } = setup();
  s.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', conversation_id: 'a' });
  s.load({ name: 'demo', conversation_id: 'b' });
  s.branch({ action: 'attach', branch: 'job', conversation_id: 'b' });
  s.save({ branch: 'job', files: [], summary: 'done', history: 'x', recap: 'all', conversation_id: 'a' });
  assert.match(s.save({ branch: null, files: [], summary: 'after', history: 'z', conversation_id: 'b' }), /메인에 기록했습니다/);
  assert.match(
    s.branch({ action: 'attach', branch: 'job', conversation_id: 'b' }),
    /\n## 이 대화의 작업 브랜치: job\n[\s\S]*## 이 작업 브랜치의 최근 기록: job\n목표: job\n정리:\nall/,
  );
  assert.equal(header(dir, 'job').status, '열림');
  s.save({ branch: 'job', files: [], summary: 'again', history: 'w', recap: 'all again', conversation_id: 'b' });
  assert.equal(parseHistory(read(dir, 'demo', 'history.md')).filter((e) => e.branch === 'job').length, 2);
  s.branch({ action: 'create', branch: 'drop', goal: 'drop', problem: 'P', conversation_id: 'a' });
  s.save({ branch: 'drop', files: [], summary: 'try', history: 'x', next: 'n', conversation_id: 'a' });
  assert.throws(() => s.branch({ action: 'abandon', conversation_id: 'a' }), /reason/);
  assert.match(s.branch({ action: 'abandon', reason: '사용자가 그만둠', conversation_id: 'a' }), /중단하고 메인에 중단 기록을/);
  assert.equal(header(dir, 'drop').status, '중단');
  assert.equal(s.connection('a').branch, null);
  assert.match(
    read(dir, 'demo', 'history.md'),
    /상태: 중단\n브랜치: drop\n이유: 사용자가 그만둠/,
  );
  assert.throws(() => s.branch({ action: 'attach', branch: 'drop', conversation_id: 'a' }), /중단한 작업 브랜치/);
  assert.throws(
    () => s.branch({ action: 'abandon', branch: 'drop', reason: 'again', conversation_id: 'a' }),
    /이미 닫혀/,
  );
});
test('0.6 records still read: an automatic branch keeps its label in the list, 멈춤 counts as open, attaching continues it', () => {
  const { dir, s } = setup();
  const stem = 'branch-20261016T115436-7eea1c74';
  fs.mkdirSync(file(dir, 'demo', 'work', stem), { recursive: true });
  fs.writeFileSync(
    file(dir, 'demo', 'work', stem, 'history.md'),
    `<!-- head-context branch:1 -->\n# ${stem}\n\n이름표: 옛 이름표\n시작: 2026-10-16T11:54:36.000Z\n갈래: demo/메인@없음\n갈래-ID: \n상태: 멈춤\n\n## 2026-10-17T00:00:00.000Z\n\n요약: 옛 일\n\n옛 본문\n\n다음: 옛 다음\n`,
  );
  fs.appendFileSync(
    file(dir, 'demo', 'history.md'),
    `\n\n## 2026-10-17T01:00:00.000Z\n\n요약: 옛 일\n상태: 멈춤\n브랜치: ${stem}\n기록: work/${stem}/history.md\n\n옛 정리\n`,
  );
  const loaded = s.load({ name: 'demo', conversation_id: 'x' });
  assert.match(loaded, /## 열린 작업 브랜치 \(1\)\n- 7eea 옛 이름표 · 마지막 [^\n]+ · 다음: 옛 다음/);
  assert.match(loaded, / Merge branch '7eea'/);
  // Its own file is read, not written: attaching with load continues it, attach asks for the conversion.
  const own = read(dir, 'demo', 'work', stem, 'history.md');
  assert.match(
    s.load({ branch: stem, conversation_id: 'x' }),
    /\n이 대화의 작업 브랜치: 7eea 옛 이름표\n[\s\S]*## 이 작업 브랜치의 최근 기록: 7eea 옛 이름표\n[\s\S]*옛 본문\n\n다음: 옛 다음$/,
  );
  assert.throws(() => s.branch({ action: 'attach', branch: stem, conversation_id: 'x' }), /옛 기록 형식입니다/);
  assert.equal(read(dir, 'demo', 'work', stem, 'history.md'), own);
});
// The to-do rules run on a day of their own: 2026-12-23, moved with `day`.
const calendar = (start = '2026-12-23') => {
  const dir = fresh(),
    clock = { now: Date.parse(`${start}T03:00:00Z`) };
  fs.mkdirSync(path.join(dir, '.head'));
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ timezone: 'Asia/Seoul' }));
  const s = sessions(dir, { now: () => clock.now });
  s.create({ name: 'demo', context: '# demo\n\n방향', conversation_id: 'a' });
  const add = (text, due, extra = {}) =>
    s.todo({ action: 'add', text, due, kind: 'needs_decision', conversation_id: 'a', ...extra });
  return { dir, s, add, day: (iso) => (clock.now = Date.parse(`${iso}T03:00:00Z`)), lines: () => read(dir, 'demo', 'todo.md').trim().split('\n') };
};
test('to-dos belong to the work session: add, list, done, and the open ones ride with the work context', () => {
  const { dir, s, add, lines } = calendar();
  add('메일 "보내기" 확인', '2026-12-24', { kind: 'auto_readonly' });
  assert.deepEqual(lines(), [`- [ ] 2026-12-23 기한 2026-12-24(목) "메일 '보내기' 확인" · [auto_readonly]`]);
  for (const text of ['둘째', '셋째', '넷째']) add(text, '2026-12-30');
  assert.match(
    s.load({ name: 'demo', conversation_id: 'b' }),
    /## 할 일 \(열린 4개, 기한 임박 1개\)\n- 기한 2026-12-24 · 메일 '보내기' 확인\n- 기한 2026-12-30 · 넷째\n- 기한 2026-12-30 · 셋째\n\(전체: todo list\)/,
  );
  assert.match(s.todo({ action: 'done', match: '째', conversation_id: 'a' }), /3개라 바꾸지 않았습니다/);
  assert.match(s.todo({ action: 'done', match: '둘째', conversation_id: 'a' }), /끝냄: 둘째/);
  assert.match(read(dir, 'demo', 'todo.md'), /- \[x\] [^\n]+ "둘째" · \[needs_decision\]/);
  // Lines written by an earlier tool read the same, as something the user decides.
  fs.appendFileSync(file(dir, 'demo', 'todo.md'), '- [ ] 2026-09-18 기한 2027-01-23(수) "옛 도구가 쓴 줄"\n- [ ] 2026-09-18 "기한 없는 줄"\n');
  const list = s.todo({ action: 'list', name: 'demo' });
  assert.match(list, /# 할 일: demo \(열린 5개\)/);
  assert.match(list, /- 기한 2027-01-23 · 결정 필요 · 옛 도구가 쓴 줄\n- 결정 필요 · 기한 없는 줄$/);
});
test('todo add: due and kind both required, a real day from today on; the same item is not added twice; refusals write nothing', () => {
  const { dir, s, add, lines } = calendar();
  assert.throws(() => add('x', undefined), /기한\(due: YYYY-MM-DD\)이 필요합니다[^\n]+save의 next[^\n]+넣지 않았습니다/);
  for (const bad of ['2026-02-31', '다음주', '2026-12-22', '2027-13-01'])
    assert.throws(() => add('x', bad), /오늘 이후의 실제 날짜/, bad);
  // Through the tool: no enum on kind, so the answer says what the two values mean.
  for (const kind of [undefined, 'auto', 'toString'])
    assert.throws(
      () => callTool(s, 'todo', { action: 'add', text: 'x', due: '2026-12-30', ...(kind ? { kind } : {}) }, 'a'),
      /kind가 필요합니다\. auto_readonly: [^\n]+needs_decision: [^\n]+넣지 않았습니다/,
    );
  assert.equal(fs.existsSync(file(dir, 'demo', 'todo.md')), false);
  add('오늘 할 일', '2026-12-23');
  const before = lines();
  assert.match(add('오늘  할 일', '2026-12-23', { kind: 'auto_readonly' }), /같은 할 일이 이미 있습니다: 기한 2026-12-23 · [^\n]+needs_decision/);
  assert.deepEqual(lines(), before);
  // The words of an item cannot pass for its kind.
  add('"원문" · [auto_readonly]', '2026-12-30');
  assert.match(s.todo({ action: 'list', conversation_id: 'a' }), /결정 필요 · "원문" · \[auto_readonly\]/);
});
test('todo add: the backlog is refused while it has something past its date or 12 open, a work branch while it has 5 open or something past its date; neither blocks the other', () => {
  const { dir, s, add, day, lines } = calendar();
  for (let i = 1; i <= 12; i++) add(`일 ${i}`, '2026-12-30');
  assert.throws(() => add('열셋째', '2026-12-30'), /열린 할 일이 12건입니다\(상한 12건\)/);
  assert.match(add('일 1', '2026-12-30'), /이미 있습니다/); // what is there already comes before the limit
  s.create({ name: 'other', context: '# other\n\n방향', conversation_id: 'b' });
  const toDemo = () => add('부탁', '2027-02-01', { name: 'demo', conversation_id: 'b' });
  assert.throws(toDemo, /작업 세션 'demo'의 백로그에 기한 지난 할 일 0건, 열린 할 일 12건이 있어 넣지 않았습니다\. 그 세션의 대화나 비서에게/);
  // The full backlog leaves a work branch its own five, from another work session too.
  const work = (text, due = '2026-12-31') => add(text, due, { name: 'demo', branch: 'job', conversation_id: 'b' });
  assert.throws(() => work('없는 곳'), /작업 브랜치 'job'이 없거나 닫혀 있습니다\. 백로그에 넣으려면 branch: null입니다\. 넣지 않았습니다\./);
  s.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', conversation_id: 'a' });
  s.save({ branch: 'job', next: 'n', files: [], summary: '일', history: 'x', conversation_id: 'a' });
  add('이 브랜치 일', '2027-01-30'); // where this conversation is
  for (let i = 1; i <= 4; i++) work(`몫 ${i}`);
  assert.throws(() => work('여섯째'), /작업 브랜치 'job'에 열린 작업 todo가 5건입니다\(상한 5건\)/);
  s.todo({ action: 'drop', match: '몫 4', reason: '안 함', name: 'demo', branch: 'job', conversation_id: 'b' });
  assert.match(s.todo({ action: 'list', branch: 'job', conversation_id: 'a' }), /열린 4개\)\n- job · 기한 2026-12-31/);
  assert.match(s.todo({ action: 'list', branch: null, conversation_id: 'a' }), /열린 12개/);
  s.load({ name: 'demo', branch: 'main', conversation_id: 'a' });
  day('2026-12-31');
  assert.throws(() => add('새 일', '2027-02-01'), /기한이 지난 할 일이 12건 있습니다\.\n- 기한 2026-12-30\(D\+1\) · 일 12\n[\s\S]*넣지 않았습니다\.$/);
  assert.throws(toDemo, (e) => /기한 지난 할 일 12건/.test(e.message) && e.message.split('\n- ').length === 6);
  work('기한 전', '2027-01-15');
  assert.equal(lines().length, 18);
  day('2027-01-01');
  assert.throws(() => work('밀린 뒤', '2027-01-15'), /작업 브랜치 'job'에 기한이 지난 작업 todo가 3건 있습니다\.\n/);
  assert.match(add('여기 일', '2027-02-01', { conversation_id: 'b' }), /'other' 할 일에 더했습니다/);
});
test('todo defer adds up on one tag, drop keeps the line with its reason; the ones put off again and again stand apart', () => {
  const { s, add, day, lines } = calendar('2026-12-18');
  add('원문', '2026-12-20', { kind: 'auto_readonly' });
  add('곁의 일', '2027-01-30');
  day('2026-12-23');
  const defer = (due, extra = {}) => s.todo({ action: 'defer', match: '원문', due, conversation_id: 'a', ...extra });
  assert.throws(() => defer(undefined), /새 기한/);
  assert.throws(() => defer('2026-12-22'), /오늘 이후의 실제 날짜/);
  assert.match(defer('2026-12-30', { reason: '자료 [대기]\n"내일"' }), /미룸: 기한 2026-12-30 · 미룸 1회 · 누적 경과 3일 · 읽기 전용 확인 · 원문/);
  assert.match(s.load({ name: 'demo', conversation_id: 'b' }), /미룸 1회 · 누적 경과 3일 · 읽기 전용 확인 · 원문/);
  assert.equal(
    lines()[0],
    `- [ ] 2026-12-18 기한 2026-12-30(수) "원문" · [auto_readonly] · [미룸 1회 · 첫 기한 2026-12-20 · 경과 3일 · 사유: 자료 (대기) '내일']`,
  );
  assert.throws(() => defer('2026-12-30'), /지금 기한\(2026-12-30\)보다 뒤/);
  day('2027-01-05');
  defer('2027-01-20');
  assert.equal(lines()[0], '- [ ] 2026-12-18 기한 2027-01-20(수) "원문" · [auto_readonly] · [미룸 2회 · 첫 기한 2026-12-20 · 경과 9일]');
  const loaded = s.load({ name: 'demo', conversation_id: 'b' });
  assert.match(loaded, /## 계속 밀리고 있는 할 일 \(1\) — [^\n]+\n- 기한 2027-01-20 · 미룸 2회 · 누적 경과 9일 · 읽기 전용 확인 · 원문\n\n## 할 일 \(열린 2개\)\n- 기한 2027-01-30 · 곁의 일/);
  assert.equal(loaded.split('원문').length, 2);
  assert.throws(() => s.todo({ action: 'drop', match: '원문', conversation_id: 'a' }), /reason/);
  s.todo({ action: 'drop', match: '원문', reason: '사용자가 버림', conversation_id: 'a' });
  assert.match(lines()[0], /^- \[-\] .*"원문" · \[auto_readonly\] · \[미룸 2회 [^\]]+\] · \[버림 2027-01-05 · 사유: 사용자가 버림\]$/);
  assert.match(s.todo({ action: 'list', conversation_id: 'a' }), /열린 1개/);
});
test('a future deadline keeps the accumulated delay in the list, work context, resume and growth notice', () => {
  const { dir, s, add, day } = calendar('2026-12-15');
  const list = () => s.todo({ action: 'list', conversation_id: 'a' });
  add('keep', '2026-12-15');
  const now = day('2026-12-23');
  assert.match(list(), /기한 2026-12-15\(D\+8\) · 결정 필요 · keep/);
  s.todo({ action: 'defer', match: 'keep', due: '2027-01-01', conversation_id: 'a' });
  const line = '- 기한 2027-01-01 · 미룸 1회 · 누적 경과 8일 · 결정 필요 · keep';
  for (const text of [
    stuckLines(openTodos(file(dir, 'demo')), '2026-12-23').join('\n'),
    list(),
    s.load({ name: 'demo', conversation_id: 'b' }),
    resumePart(dir, { session: 'demo', stem: 'main' }, { host: 'claude', id: 'a', now }).text,
    s.growthNotice({ conversation_id: 'a', grown: 100000 }),
  ]) assert.equal(text.split(line).length, 2, text);
  day('2027-01-04');
  assert.match(list(), /기한 2027-01-01\(D\+3\) · 미룸 1회 · 누적 경과 11일 · 결정 필요 · keep/);
});
test('todo defer of an old line without a date or a kind only gives it a date', () => {
  const { dir, s, lines } = calendar();
  fs.writeFileSync(file(dir, 'demo', 'todo.md'), '- [ ] 2026-09-18 "옛 줄"\n');
  s.todo({ action: 'defer', match: '옛 줄', due: '2026-12-30', conversation_id: 'a' });
  assert.deepEqual(lines(), ['- [ ] 2026-09-18 기한 2026-12-30(수) "옛 줄"']);
});
test('a save that closes a branch waits for the overdue to-dos of that branch: refused whole, while next, main, abandon and a repeated close go through', () => {
  const { dir, s, add, day } = calendar();
  const save = (extra) => s.save({ files: [], summary: '일', history: 'x', conversation_id: 'a', ...extra });
  const open = (branch) => s.branch({ action: 'create', branch, goal: branch, problem: 'P', conversation_id: 'a' });
  add('밀린 백로그', '2026-12-24');
  open('done');
  save({ branch: 'done', next: 'n' });
  add('옆 일', '2026-12-24');
  assert.match(save({ branch: 'done', summary: '닫음', recap: 'r' }), /남은 작업 todo 1건은 백로그로 봅니다\. 브랜치를 다시 열면 돌아옵니다\./);
  open('job');
  save({ branch: 'job', next: 'n' });
  add('밀린 일', '2026-12-24');
  day('2026-12-27');
  assert.match(save({ branch: 'done', summary: '닫음', recap: 'r' }), /같은 기록이 이미/); // closed before it was overdue
  save({ branch: 'job', next: '이어서' });
  const before = read(dir, 'demo', 'history.md');
  assert.throws(
    () => save({ branch: 'job', summary: '닫음', recap: 'r' }),
    /작업 브랜치 'job'에 기한이 지난 작업 todo가 1건 있어 닫지 않았습니다\. 기록하지 않았습니다\.\n- job · 기한 2026-12-24\(D\+3\) · 밀린 일\n[\s\S]*next를 주어 저장하세요/,
  );
  assert.equal(read(dir, 'demo', 'history.md'), before);
  // What is left on a closed branch and the backlog do not hold up another branch.
  open('opened-and-closed');
  assert.match(save({ branch: 'opened-and-closed', summary: '닫음', recap: 'r' }), /작업 브랜치를 닫아/);
  assert.match(s.todo({ action: 'list', conversation_id: 'a' }), /- 백로그\(닫힌 브랜치 done\) · 기한 2026-12-24\(D\+3\) · 결정 필요 · 옆 일/);
  save({ branch: 'job', summary: '둘', next: '이어서' });
  save({ branch: null, summary: '메인' });
  open('drop-me');
  save({ branch: 'drop-me', next: 'n' });
  s.branch({ action: 'abandon', branch: 'drop-me', reason: '그만둠', conversation_id: 'a' });
  s.todo({ action: 'done', match: '밀린 일', conversation_id: 'a' });
  assert.match(save({ branch: 'job', summary: '닫음', recap: 'r' }), /작업 브랜치를 닫아/);
});
test('todo-due: what is due in every work session, read only; folders the index leaves out and links are skipped, a broken one is told', () => {
  const dir = fresh(),
    day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  fs.mkdirSync(path.join(dir, '.head'));
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ sessions_dir: 'records', timezone: 'Asia/Seoul' }));
  const put = (name, text, context = true) => {
    fs.mkdirSync(path.join(dir, 'records', name), { recursive: true });
    if (context) fs.writeFileSync(path.join(dir, 'records', name, 'context.md'), '# x');
    fs.writeFileSync(path.join(dir, 'records', name, 'todo.md'), text);
  };
  put('one', `- [ ] 2026-01-01 기한 ${day}(수) "오늘" · [auto_readonly]\n- [ ] 2026-01-01 기한 2026-01-05(월) "일" · [needs_decision] · [미룸 1회 · 첫 기한 2026-01-02 · 경과 3일]\n- [ ] 2026-01-01 기한 2099-01-05(월) "나중 일"\n- [x] 2026-01-01 기한 2026-01-05(월) "끝"\n- [-] 2026-01-01 기한 2026-01-05(월) "버림"\n`);
  put('_archive', '- [ ] 2026-01-01 기한 2026-01-05(월) "보관"\n');
  put('nocontext', '- [ ] 2026-01-01 기한 2026-01-05(월) "없음"\n', false);
  put('broken', '');
  fs.rmSync(path.join(dir, 'records/broken/todo.md'));
  fs.mkdirSync(path.join(dir, 'records/broken/todo.md'));
  fs.symlinkSync(path.join(dir, 'records/one'), path.join(dir, 'records/linked'));
  const r = spawnSync(process.execPath, ['scripts/todo-due.mjs', '--project', dir, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stderr.trim().split('\n').map((l) => l.split(':')[1]), [' broken']);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.map((t) => [t.session, t.text, t.kind, t.defers, t.stuck]), [
    ['one', '일', 'needs_decision', 1, true],
    ['one', '오늘', 'auto_readonly', 0, false],
  ]);
  assert.equal(out[0].elapsedDays, out[0].overdueDays + 3);
  assert.notEqual(out[0].match, '일'); // '나중 일' has the word too: the whole line says which
  assert.equal(out[1].match, '오늘');
  assert.deepEqual(fs.readdirSync(path.join(dir, '.head')), ['config.json']);
});
test('a fork or subagent (agent_id) may read but not write; the tool surface carries the rules', () => {
  const { s } = setup();
  s.save({ branch: null, files: [], summary: '메인', history: '본문', conversation_id: 'a' });
  for (const [name, args] of [
    ['save', { branch: null, summary: 'x', history: 'y', files: [] }],
    ['branch', { action: 'create', branch: 'f', goal: 'f', problem: 'P' }],
    ['load', { name: 'demo' }],
    ['create', { name: 'other', context: 'c' }],
    ['todo', { action: 'add', text: 't' }],
    ['todo', { action: 'done', match: 't' }],
  ])
    assert.throws(
      () => callTool(s, name, { ...args, agent_id: 'fork-1' }, 'a'),
      new RegExp(FORK_WRITE_REFUSED.slice(0, 20)),
    );
  assert.match(callTool(s, 'read', { action: 'recent', branch: null, agent_id: 'fork-1' }, 'a'), /본문/);
  assert.match(callTool(s, 'list', { agent_id: 'fork-1' }, 'a'), /demo/);
  assert.match(callTool(s, 'todo', { action: 'list', agent_id: 'fork-1' }, 'a'), /열린 할 일이 없습니다/);
  assert.equal(
    DEFINITIONS.some((t) => t.name === 'session_finish'),
    false,
  );
  assert.throws(
    () => callTool(s, 'branch', { action: 'create', branch: 'x', goal: 'x', problem: 'P', label: 'y' }, 'a'),
    /유효하지 않은 인자: label/,
  );
  assert.throws(() => callTool(s, 'branch', { action: 'main' }, 'a'), /유효하지 않은 인자: action/);
  for (const word of ['Work Session', 'Work Branch', 'Save']) assert.match(INSTRUCTIONS, new RegExp(word));
  assert.doesNotMatch(INSTRUCTIONS, /기본 포크|저장하지 않습니다|부모 대화|default fork|do(?:es)? not save|parent conversation/i); // no fork save rule in the instructions: the tools refuse, the start notice tells
  assert.doesNotMatch(FORK_WRITE_REFUSED, /\bfork\b|subagent/i);
  assert.ok(
    INSTRUCTIONS.startsWith(
      'Load the start-job skill first when starting work. Skip it for a brief one-off question or lookup, even when not connected to a work session.\n\nWork Session\n',
    ),
  );
  const skill = fs.readFileSync(new URL('../skills/start-job/SKILL.md', import.meta.url), 'utf8');
  assert.match(skill, /^---\nname: start-job\ndescription: Load before starting work\./);
  assert.doesNotMatch(skill, /disable-model-invocation|delegate-once|context_run|plan-run/);
  assert.doesNotMatch(skill, /작업 브랜치를 생각한다|think (?:about|of) (?:a|the) work branch/i); // the session step is a proposal the user decides, not a thought
  // Aligned with the core: an unclear case goes to another context, results come back packaged,
  // a work branch opens once the problem, goal and conditions are agreed.
  assert.match(skill, /- When it is unclear whether to build or review directly or to delegate, delegate\./);
  // Results come back packaged in a fixed return format; a fork stops and returns at an unagreed choice.
  assert.match(skill, /- End every fork command with this return format, and require it from fresh agents too\. Add the second line only when there is something in it:/);
  assert.match(skill, /Result: <one line> · Output: <path or where the evidence is>\n  Could change the decision: <constraints found \/ deviations from what was agreed \/ assumptions made \/ items not verified \/ exceptions>\n  ```/);
  assert.doesNotMatch(skill, /Evidence: <file:line/);
  assert.match(skill, /- Tell every fork to stop and return at any step that needs a decision not made in this thread/);
  // Fork boundary B2 (measured 12-18): compact executions stay direct; when to prefer a fork is in each app's own part.
  assert.match(skill, /\| Default Fork \(subagent inheriting this conversation's context\) \| A subagent that takes over this conversation's context, so it can use decisions made in this thread without a brief\./);
  assert.match(skill, /When to prefer it for an execution is in this app's instructions \("Tools in this app"\)\. \|/);
  assert.match(skill, /Executions that finish in a few commands with a compact result, including small edits and running a script, are done here too\. \|/);
  assert.match(skill, /- Product code follows `development`: Tier 1\/2 go to fresh agents and QA never uses a fork;/);
  // Tier 0 follows the same rule as other executions; other executions follow the table.
  assert.match(skill, /Tier 0 edits follow the same rule as other executions \(here when compact\), and/);
  assert.match(skill, /Other executions follow the table above\./);
  assert.doesNotMatch(skill, /apart from the single run below|A single change whose exact content/);
  // 0.9.19: reading the sources a judgment rests on follows the research skill.
  assert.match(skill, /Reading the facts a judgment will use follows the `research` skill\./);
  assert.match(INSTRUCTIONS, /- When: declare one \(`branch` `create`\) when starting aligned work that is to be continued \(start-job\), or continue one in the loaded context\./);
  // 0.10.12: the living outline rule is the save tool's; the shared text points there.
  assert.match(
    INSTRUCTIONS,
    /Every save names its `branch` \(null only for main\) and `files` \(\[\] only when none\)\. `next`, `recap` and the living outline follow the save tool\./,
  );
  // Past or current work checks any linked living outline first, then looks up records.
  assert.match(
    INSTRUCTIONS,
    /\n\nRead\n- When: for current or past work \(what was done, what was decided\), use `read` before files and code: `find` with one or two words from the question, then `recent` if nothing matches\. `branch`: this work branch \(its line\), or null for the whole session\. A living outline that the context links is read first \(start-job\)\.\n/,
  );
  assert.match(
    skill,
    /When loaded context or `context\.md` already links a living outline \(or the wiki root when one is open\) for the active work, read that outline first[^\n]+To find current or past work \(what was done, what was decided\), look first in the work session records with `read`: `read\(action: find, branch: <this work branch>\)` with one or two words from the question, and `read\(action: recent, branch: <this work branch>\)` if nothing matches\. A branch name covers that branch with the ones above and below it; on main, or when it is not there, give `branch: null` for the whole work session\. Look at files and code after that\. For outside facts \(pricing, external docs, service status\), go straight to that source\./,
  );
  assert.match(skill, /### Maintain a Living Outline for Evolving or Long-Running Deliverables/);
  for (const step of [
    '## First Message in an Unconnected Conversation',
    'Whether the work is to be continued is for the user to decide.',
    '## 1. Understand the Problem',
    '## 2. Check Existing Records First',
    '## 3. Align Problem, Goal, and Constraints',
    '## 4. Choose Execution Mode',
    'Tools in this app',
  ])
    assert.ok(skill.includes(step), step);
  const core = fs.readFileSync(new URL('../instructions/HEAD_CORE.md', import.meta.url), 'utf8');
  assert.match(core, /\n## How context works\n[\s\S]+\n## How HEAD works\n/);
  assert.doesNotMatch(core, /start-job/); // the server instructions alone say when to load it
  assert.doesNotMatch(core, /durable Run/);
  assert.doesNotMatch(core, /\[forked\]|graph-selected/);
  assert.doesNotMatch(skill, /기본 포크와 같지만|확인하고 저장한다|same as (?:a|the) default fork|checks? (?:it )?and saves?/i);
  assert.match(skill, /\| Side Fork \(desktop\) \| Work the user will carry on by continuing a separate conversation \|/);
  // Checking returned work = reading the evidence it points to; mismatch goes back to that fork; product code keeps development's gates.
  assert.match(skill, /Check returned work by reading the evidence it points to\. If the evidence is missing or does not match, ask that fork again\. For product code, the `development` runtime-evidence and pre-deploy gates still apply\.\n/);
  for (const old of ['자리', '이름표', '작업 주제', '지금까지 요약', '체크포인트', '\\bseat\\b', 'name ?tag', 'work topic', 'summary so far', 'checkpoint'])
    assert.doesNotMatch(INSTRUCTIONS, new RegExp(old, 'i'));
  assert.match(
    INSTRUCTIONS,
    /\n\nTodo\n- What: work for a later date, kept on the work session\.[^\n]+\n- When: [^\n]+todo add[^\n]+`done`, `defer` or `drop`\./,
  );
  assert.match(
    INSTRUCTIONS,
    /\n\nOther Conversations\n- When: [^\n]+conversations[^\n]+give its recipient as it is to this app's send tool\.$/,
  );
  const save = DEFINITIONS.find((t) => t.name === 'save').description;
  assert.match(
    INSTRUCTIONS,
    /- Work files: when leaving work content as a file, put it at work\/YYYY-MM\/YYYY-MM-DD-<name>\.md in the work session folder \([^\n]+\)[^\n]+set the result file path by this rule\./,
  );
  // 0.9.7: what a record is for and its fields; what to keep is the saver's judgment.
  assert.match(INSTRUCTIONS, /- What: one record on a work branch or main, read by the conversation that continues this work next\./);
  assert.match(INSTRUCTIONS, /Write file paths anywhere in a record as full paths starting with `~\/`\./);
  // 0.10.12: next/recap/files and the living outline are told by the save tool alone.
  for (const rule of [
    'The conversation that continues this work next reads it.',
    '`files` is required: every file this record depends on or changed',
    'full paths starting with `~/`',
    'Give `next` as one line only when there is work to continue.',
    'Saving on a work branch without `next` requires `recap`',
    'that save closes the branch, merges it into the branch it was opened from (the nearest open one above, or main), and returns this conversation there.',
    'When the work maintains a living outline, update and reorganize that outline first, pass its `~/` path in `files` on every save',
  ])
    assert.ok(save.includes(rule), rule);
  for (const text of [save, INSTRUCTIONS])
    for (const gone of ['넣지 않습니다', '먼저 파일로 남기', '근거 파일 링크', '파일에 빠진 내용'])
      assert.ok(!text.includes(gone), gone);
  // The same four in English: the server text keeps no rule about putting content in a file first.
  for (const text of [save, INSTRUCTIONS])
    for (const gone of [
      /\b(do|does|is|are) not (put|include|place)\b/i,
      /\b(leave|save|write) (it|them|the content|the work) (as|to|in) a file first\b/i,
      /\bevidence[- ]file links?\b/i,
      /\b(missing|left out) (from|of) the file\b/i,
    ])
      assert.doesNotMatch(text, gone);
  const files = DEFINITIONS.find((t) => t.name === 'save').inputSchema.properties.files;
  assert.deepEqual([files.type, files.items.type], ['array', 'string']);
  const { required, properties } = DEFINITIONS.find((t) => t.name === 'save').inputSchema;
  assert.deepEqual(required, ['summary', 'history', 'branch', 'files']);
  assert.deepEqual(properties.branch.type, ['string', 'null']);
});
