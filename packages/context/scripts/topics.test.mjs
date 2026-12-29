import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runStart } from './hook-run.mjs';
import { sessions } from '../core/sessions.mjs';
import { UNCONNECTED } from '../core/recovery.mjs';
import { INSTRUCTIONS, callTool } from '../core/mcp.mjs';
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const hook = (dir, id) =>
  runStart({ session_id: id, source: 'startup', cwd: dir }, { env: { CLAUDE_PROJECT_DIR: dir } }).text;
test('unconnected conversation gets one line; list gives name, first sentence, newest summary, open branches; the rule is in the instructions', () => {
  const dir = fs.mkdtempSync(path.join(root, 'topics-'));
  assert.ok(hook(dir, 'e1').startsWith(UNCONNECTED));
  assert.equal(sessions(dir).list(), '아직 작업 세션이 없습니다.');
  const api = sessions(dir);
  api.create({
    name: 'login-fix',
    context: '# login-fix\n\n로그인이 가끔 풀리는 문제를 고친다. 둘째 문장은 목록에 안 나간다.\n\n## 범위\n- 웹만',
    conversation_id: 'a',
  });
  api.save({
    branch: null,
    files: [],
    summary: '세션 만료 시간을 찾음',
    history: '본문',
    next: '고칠 자리 찾기',
    conversation_id: 'a',
  });
  api.create({ name: 'docs', context: '# docs\n\n## 작업 주제\n\n사용자 문서를 정리한다.', conversation_id: 'b' });
  const out = api.list();
  assert.match(out, /- login-fix — 로그인이 가끔 풀리는 문제를 고친다\. \(최근: 세션 만료 시간을 찾음\)/);
  assert.match(out, /- docs — 사용자 문서를 정리한다\./);
  assert.doesNotMatch(out, /둘째 문장/);
  assert.ok(out.indexOf('login-fix') < out.indexOf('- docs'));
  assert.ok(hook(dir, 'n1').startsWith(UNCONNECTED));
  assert.doesNotMatch(hook(dir, 'a'), /아직 작업 세션에 연결되지/);
  assert.match(
    INSTRUCTIONS,
    /- When: an unconnected conversation proposes one when the work looks continuing \(start-job\), not on a one-off question\. The user decides whether to keep it;/,
  );
  // 0.10.12 / 2026-12-24: choosing a name from the list is start-job's, only when proposing a work session.
  assert.match(
    fs.readFileSync(new URL('../skills/start-job/SKILL.md', import.meta.url), 'utf8'),
    /- Only when proposing a work session, check `list` — if a work session fits, give that name; if none does, give a new name\./,
  );
  assert.doesNotMatch(out, /열린 작업 브랜치/);
  api.branch({ action: 'create', branch: 'fix', goal: 'fix', problem: 'P', ...COURSE, conversation_id: 'a' });
  assert.match(api.list(), /- login-fix — [^\n]+ \(열린 작업 브랜치 1개\)/);
});

test('list caps long topic lists under 4,500 chars by default and shows all with all: true', () => {
  const dir = fs.mkdtempSync(path.join(root, 'topics-cap-'));
  const api = sessions(dir);
  for (let i = 1; i <= 60; i++) {
    const name = `session-${String(i).padStart(2, '0')}`;
    api.create({
      name,
      context: `# ${name}\n\n작업 세션 ${i}의 목적과 범위를 길게 설명하는 첫 문장입니다(실제 세션 목록처럼 100자 근처 길이를 채우기 위한 텍스트).`,
      conversation_id: `c${i}`,
    });
    api.save({
      branch: null,
      files: [],
      summary: `세션 ${i} 최근 기록 요약 한 줄 텍스트 — 진행 결과와 다음 단계까지 포함한 실제 길이`,
      history: '본문',
      conversation_id: `c${i}`,
    });
  }
  const capped = api.list();
  assert.ok(capped.length <= 4500, `default list length ${capped.length} > 4500`);
  assert.match(capped, /그 외 \d+개 — list\(all: true\)$/);
  const full = callTool(api, 'list', { all: true }, 'c1', dir);
  assert.ok(full.length > capped.length);
  assert.doesNotMatch(full, /그 외 \d+개/);
  for (let i = 1; i <= 60; i++) assert.match(full, new RegExp(`- session-${String(i).padStart(2, '0')} —`));
  assert.equal(callTool(api, 'list', {}, 'c1', dir), capped);
});
