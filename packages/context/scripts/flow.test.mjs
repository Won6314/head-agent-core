import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sessions } from '../core/sessions.mjs';
import { withGraph } from '../core/graph.mjs';
import { parseHistory, mapSummary } from '../core/history.mjs';
import { callTool } from '../core/mcp.mjs';
import { fittedContext } from '../core/recovery.mjs';
import { runStart, runHook } from './hook-run.mjs';
const root = process.env.HEAD_CONTEXT_TEST_ROOT;
const fixture = () => {
  const dir = fs.mkdtempSync(path.join(root, 'flow-')),
    s = sessions(dir);
  s.create({ name: 'demo', context: 'FLOW DIRECTION', conversation_id: 'seed' });
  s.save({
    branch: null,
    files: [],
    summary: 'MAIN SUMMARY',
    history: 'MAIN FULL BODY',
    next: 'main cursor',
    conversation_id: 'seed',
  });
  return { dir, s };
};

test('map summary precedence: explicit then literal work label then body; label text only in the record body', () => {
  const { dir, s } = fixture(),
    file = path.join(dir, '.head/sessions/demo/history.md');
  fs.writeFileSync(
    file,
    '## 2020-01-01 work:LABEL_SECRET_42\n\nfirst body\n다음: x\n\n## 2020-01-02 work:ignored\n\n요약:explicit summary\nbody\n다음: x\n\n## 2020-01-03 run:not-work\n\n**body** fallback\n다음: x\n',
  );
  const map = s.inspect({ action: 'map', conversation_id: 'seed' });
  assert.match(map, /LABEL_SECRET_42/);
  assert.match(map, /explicit summary/);
  assert.match(map, /body fallback/);
  assert.doesNotMatch(map, /not-work|ignored/);
  const entries = parseHistory(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(
    entries.map((e) => mapSummary(e).source),
    ['label', 'summary', 'body'],
  );
  assert.equal(entries[0].summary, 'first body');
  assert.ok(
    !JSON.stringify(
      withGraph(dir, (g) => g.db.prepare('SELECT id,kind,session,stem,stamp,file,hash,seq FROM nodes').all()),
    ).includes('LABEL_SECRET_42'),
  );
});
test("work context: data only — the work session part, then open branches, to-dos, the map and this branch's newest saves", () => {
  const { dir, s } = fixture();
  s.branch({ action: 'create', branch: 'job', goal: 'THE-GOAL', problem: 'P', ...COURSE, conversation_id: 'seed' });
  for (let i = 0; i < 6; i++)
    s.save({
      branch: 'job',
      files: [],
      summary: 'SUM-' + i,
      history: 'BODY-' + i,
      next: 'NEXT-' + i,
      conversation_id: 'seed',
    });
  s.todo({ action: 'add', text: '할 일 하나', due: '2099-01-05', kind: 'needs_decision', conversation_id: 'seed' });
  const text = s.load({ conversation_id: 'seed' });
  assert.ok(
    text.startsWith(
      `# 작업 세션: demo\n작업 세션 폴더: ${fs.realpathSync(dir)}/.head/sessions/demo\n\n## context.md (전체)\nFLOW DIRECTION\n\n## 이 대화의 작업 브랜치: job\n문서: `,
    ),
  );
  assert.match(
    text,
    /\n문서: [^\n]+\/branches\/job\.md · 선언 \d\d-\d\d \d\d:\d\d · 목표 있음\n\n### 목표\nTHE-GOAL\n\n### 문제\nP\n\n### 일하는 예상 과정\n\*\*아웃풋\*\*\nO\n\*\*인풋\*\*\nI\n\*\*과정\*\*\nC\n\n## 열린 작업 브랜치 \(1\)\n- job \(이 대화\) · 마지막 \d\d-\d\d \d\d:\d\d\n/,
  );
  assert.match(
    text,
    /## 작업 todo \(열린 1개\)\n- job · 기한 2099-01-05 · 할 일 하나\n\n## 흐름 \(최신이 위\)\n\| \* [0-9a-f]{5} [^\n]+ SUM-5 \(HEAD -> job\)\n/,
  );
  assert.match(text, /\|\/\n\* [0-9a-f]{5} [^\n]+ MAIN SUMMARY \(main\)\n\n## 이 작업 브랜치의 최근 기록: job\n목표: THE-GOAL\n\n### /);
  assert.match(
    text,
    /### [0-9a-f]{5} \d\d-\d\d \d\d:\d\d SUM-3\nBODY-3\n\n### [^\n]+SUM-4\nBODY-4\n\n### [^\n]+SUM-5\nBODY-5\n\n다음: NEXT-5$/,
  );
  assert.doesNotMatch(text, /BODY-2|NEXT-4|요약:|demo\/main@|MAIN FULL BODY/);
  // No reading guide in the data: the meaning lives in the server instructions.
  assert.doesNotMatch(text, /읽는 법|이어 가거나|자리|이름표|남은 일/);
  assert.match(s.load({ conversation_id: 'seed', map_limit: 3 }), /그 앞 4개 — read map, branch: job/);
  const main = s.load({ name: 'demo', conversation_id: 'other' });
  assert.match(main, /이 대화의 작업 브랜치: 없음\(메인\)/);
  assert.match(main, /\n- job — THE-GOAL · 마지막 [^\n]+ · 다음: NEXT-5\n/);
  assert.doesNotMatch(main, /BODY-/);
});
test('Claude start hook: each part is its own output; the work context over the cap is cut down to fit while the work session part still arrives', () => {
  const { dir, s } = fixture();
  callTool(s, 'setup', { action: 'never_ask', step: 'setup' }, undefined, dir); // the first-run guide is covered in first-run.test
  const start = (id, source = 'startup') =>
    runStart({ session_id: id, source, cwd: dir }, { env: { CLAUDE_PROJECT_DIR: dir, HEAD_CONTEXT_SESSION: 'demo' } });
  const small = start('small');
  assert.equal(small.text, s.load({ conversation_id: 'small' }));
  assert.equal(small.parts.recent, '');
  // A resumed conversation holds all that: only what changed since, and where its work stands.
  const again = start('small', 'resume');
  assert.match(again.parts.session, /^## 재개 — 이 대화가 마지막으로 받은 뒤 바뀐 것\n\n이 대화의 작업 브랜치: 없음\(메인\)\n/);
  assert.doesNotMatch(again.text, /FLOW DIRECTION|MAIN FULL BODY/);
  assert.deepEqual([again.parts.context, again.parts.recent], ['', '']);
  s.branch({ action: 'create', branch: 'big', goal: 'BIG-GOAL', problem: 'P', ...COURSE, conversation_id: 'seed' });
  for (let i = 0; i < 5; i++)
    s.save({
      branch: 'big',
      files: [],
      summary: 'BIG-' + i,
      history: '긴 본문 '.repeat(800),
      next: '더',
      conversation_id: 'seed',
    });
  const big = start('seed', 'compact').parts;
  assert.match(
    big.session,
    /^# 작업 세션: demo\n작업 세션 폴더: [^\n]+\/\.head\/sessions\/demo\n\n## context\.md \(전체\)\nFLOW DIRECTION\n\n## 이 대화의 작업 브랜치: big\n문서: [^\n]+\/branches\/big\.md · 선언 \d\d-\d\d \d\d:\d\d · 목표 있음\n\n### 목표\nBIG-GOAL\n\n### 문제\nP\n\n### 일하는 예상 과정\n\*\*아웃풋\*\*\nO\n\*\*인풋\*\*\nI\n\*\*과정\*\*\nC$/,
  );
  assert.match(
    JSON.parse(
      runHook(
        { hook_event_name: 'SessionStart', session_id: 'seed', source: 'compact', cwd: dir },
        { env: { CLAUDE_PROJECT_DIR: dir, HEAD_CONTEXT_SESSION: 'demo' }, part: 'recovery' },
      ),
    ).hookSpecificOutput.additionalContext,
    /^## 컴팩트 뒤 먼저 할 것\n/,
  );
  assert.ok(big.context.length <= 9000);
  assert.doesNotMatch(big.context, /load를 불러/);
  assert.match(big.context, /## 열린 작업 브랜치 \(1\)\n- big \(이 대화\) · 마지막 \d\d-\d\d \d\d:\d\d\n/);
  assert.match(big.context, /## 이 작업 브랜치의 최근 기록: big\n목표: BIG-GOAL\n/);
  assert.match(big.context, /BIG-4\n[\s\S]*\n\n다음: 더$/);
  assert.doesNotMatch(big.context, /### [^\n]+BIG-2/);
  assert.equal(fs.existsSync(path.join(dir, '.head/state/pending-load')), false);
  // A long document and a long context.md: every output stays under the cap, with the goal in both.
  const folder = path.join(dir, '.head/sessions/demo');
  fs.appendFileSync(path.join(folder, 'branches/big.md'), '\n## 제약\n' + '제약 '.repeat(1300) + 'DOC-END\n');
  assert.match(start('seed', 'compact').parts.session, /\(전체\)[\s\S]*DOC-END$/);
  fs.writeFileSync(path.join(folder, 'context.md'), 'FLOW DIRECTION ' + '방향 '.repeat(4000));
  const long = start('seed', 'compact').parts;
  for (const text of Object.values(long)) assert.ok(text.length <= 9000);
  assert.match(
    long.session,
    /## context\.md \(일부\)\nFLOW DIRECTION [^\n]+\n…\(context\.md 뒷부분 생략 — 전문: [^\n]+\/context\.md\)\n\n## 이 대화의 작업 브랜치: big\n[\s\S]*\n### 목표\nBIG-GOAL\n[\s\S]*\n…\(문서 뒷부분 생략\. 일하기 전에 전문을 읽는다: [^\n]+\/branches\/big\.md\)$/,
  );
  assert.match(long.context, /\n목표: BIG-GOAL\n/);
});
test('the work context is cut down in order: fewer saves, then bodies to their first part with a pointer, then a shorter map; branches, to-dos and the last next stay', () => {
  const { dir, s } = fixture();
  s.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'seed' });
  s.todo({ action: 'add', text: 'TODO-STAYS', due: '2099-01-05', kind: 'needs_decision', conversation_id: 'seed' });
  for (let i = 0; i < 3; i++)
    s.save({
      branch: 'job',
      files: [],
      summary: 'HUGE-' + i,
      history: 'HEAD-OF-BODY ' + '몸 '.repeat(5000),
      next: 'NEXT-' + i,
      conversation_id: 'seed',
    });
  const fit = (budget) =>
    withGraph(dir, (g) =>
      fittedContext(
        g,
        {
          name: 'demo',
          stem: 'job',
          todos: [{ text: 'TODO-STAYS', due: '', created: '2026-10-19' }],
          today: '2026-10-19',
        },
        budget,
      ),
    );
  const one = fit(9000);
  assert.ok(one.length <= 9000);
  const id = /### ([0-9a-f]{5}) [^\n]+ HUGE-2\n/.exec(one)[1];
  assert.match(
    one,
    new RegExp(`### ${id} [^\\n]+ HUGE-2\\nHEAD-OF-BODY [^\\n]* …\\(전문: read entry ${id}, branch: null\\)\\n\\n다음: NEXT-2$`),
  );
  assert.doesNotMatch(one, /### [^\n]+ HUGE-1\n/);
  assert.match(one, /## 열린 작업 브랜치 \(1\)\n- job \(이 대화\) · 마지막 \d\d-\d\d \d\d:\d\d\n/);
  assert.match(one, /TODO-STAYS/);
  // A long map goes to 15 lines once the bodies are short.
  for (let i = 0; i < 40; i++)
    s.save({
      branch: 'job',
      files: [],
      summary: `LONG-${i} ` + '요약 '.repeat(120),
      history: 'b',
      next: 'NEXT-LAST',
      conversation_id: 'seed',
    });
  const two = fit(9000);
  assert.ok(two.length <= 9000);
  assert.equal(/## 흐름 \(최신이 위\)\n([\s\S]*?)\n그 앞 \d+개 — read map/.exec(two)[1].split('\n').length, 15);
  assert.match(two, /\n\n다음: NEXT-LAST$/);
  assert.match(two, /TODO-STAYS/);
  // load is not cut.
  assert.match(s.load({ conversation_id: 'seed' }), /## 흐름 \(최신이 위\)\n(?:[^\n]*\n){30}그 앞/);
});
test('overview: a work session read without connecting — context.md whole, open branches, to-dos, the map, the newest saves of the whole session', () => {
  const { dir, s } = fixture();
  s.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'seed' });
  s.save({
    branch: 'job',
    files: [],
    summary: 'JOB-1',
    history: 'JOB-BODY-1',
    next: 'JOB-NEXT',
    conversation_id: 'seed',
  });
  s.save({
    branch: 'job',
    files: [],
    summary: 'JOB-2',
    history: 'JOB-BODY-2',
    next: 'JOB-NEXT-2',
    conversation_id: 'seed',
  });
  s.todo({ action: 'add', text: 'TODO-X', due: '2099-01-05', kind: 'needs_decision', conversation_id: 'seed' });
  const out = s.inspect({ action: 'overview', name: 'demo', conversation_id: 'stranger' });
  assert.equal(s.connection('stranger'), null);
  assert.ok(
    out.startsWith(
      `# 작업 세션: demo\n작업 세션 폴더: ${fs.realpathSync(dir)}/.head/sessions/demo\n\n## context.md (전체)\nFLOW DIRECTION\n\n## 열린 작업 브랜치 (1)\n- job · 마지막 `,
    ),
  );
  assert.match(out, /## 할 일 \(열린 1개\)\n- job · 기한 2099-01-05 · TODO-X/);
  assert.match(out, /## 흐름 \(최신이 위\)\n\| \* [0-9a-f]{5} [^\n]+ JOB-2 \(job\)\n/);
  assert.match(
    out,
    /## 최근 기록 \(작업 세션 전체, 3개\)\n\n### [^\n]+ MAIN SUMMARY\nMAIN FULL BODY\n\n### [^\n]+ JOB-1\nJOB-BODY-1\n\n### [^\n]+ JOB-2\nJOB-BODY-2\n\n다음: JOB-NEXT-2$/,
  );
  assert.doesNotMatch(out, /이 대화|HEAD ->/);
  assert.equal(callTool(s, 'read', { action: 'overview', name: 'demo', branch: null, agent_id: 'f' }, 'x'), out);
  assert.match(callTool(s, 'read', { action: 'overview', branch: null }, 'seed'), /^# 작업 세션: demo/); // a connected conversation may leave the name out
});
