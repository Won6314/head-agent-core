import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import { runStart, runHook } from './hook-run.mjs';
import { UNCONNECTED } from '../core/recovery.mjs';

const title = '## 컴팩트 뒤 먼저 할 것';
const intro = `${title}\n아래를 차례로 확인한다. 확인한 뒤 이어서 할지 기다릴지는 지금 받은 입력(사용자의 말이나 자동 입력)을 따른다. 턴 도중에 압축됐으면 하던 턴이 그 입력이다.\n1. 지금 목표와 기준: 위에 들어온 context.md가 최신이다. 오래된 기록과 다르면 context.md를 따른다.\n`;
const main =
  intro +
  '2. 최근 경과: 「이 대화가 남긴 기록」과 최근 대화에서 무엇이 정해졌는지 본다. 메인의 다른 기록은 다른 대화 것일 수 있다.\n3. 지금 할 일: 최근 대화에서 사용자가 마지막으로 정한 일을 찾는다.';
const recent =
  '2. 최근 경과: 이 작업 브랜치의 최근 기록과 최근 대화에서 무엇이 정해졌는지 본다. 본문이 줄어 있으면 `read recent, branch: job`로 읽는다.\n';

for (const host of ['claude', 'codex'])
  test(`${host}: compact restores branch and main people only, once at the end and within the cap; unconnected keeps the host summary`, () => {
    const dir = fs.mkdtempSync(path.join(process.env.HEAD_CONTEXT_TEST_ROOT, 'compact-recovery-'));
    try {
      const s = sessions(dir, { host });
      const start = (id, source = 'compact', env = {}, extra = {}) => {
        const input = { hook_event_name: 'SessionStart', session_id: id, source, cwd: dir, ...extra };
        if (host === 'claude') {
          const options = { env: { CLAUDE_PROJECT_DIR: dir, ...env } };
          const result = runStart(input, options);
          const out = runHook(input, { ...options, part: 'recovery' });
          result.parts.recovery = out ? JSON.parse(out).hookSpecificOutput.additionalContext : '';
          result.text = Object.values(result.parts).join('\n\n');
          return result;
        }
        const parts = {};
        for (const part of ['session', 'context', 'core', 'instructions', 'recovery']) {
          const r = spawnSync(process.execPath, ['scripts/codex-hook.mjs', part], {
            input: JSON.stringify(input),
            encoding: 'utf8',
            env: { ...process.env, ...env },
          });
          assert.equal(r.status, 0);
          assert.equal(r.stderr, '');
          parts[part] = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
        }
        return { parts, text: Object.values(parts).join('\n\n') };
      };
      // An unconnected conversation keeps the host's summary: no summary instruction, no recovery
      // block, no exchanges as said; the core and the one unconnected line still go in.
      const said = path.join(dir, 'said.jsonl');
      fs.writeFileSync(
        said,
        [
          { type: 'user', timestamp: '2026-12-07T01:00:00.000Z', message: { role: 'user', content: 'SAID-ASK' } },
          { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'SAID-ANSWER' }] } },
        ]
          .map((line) => JSON.stringify(line))
          .join('\n') + '\n',
      );
      fs.mkdirSync(path.join(dir, '.head'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ first_run: { setup: 'done' } }));
      const loose = start('loose', 'compact', {}, { transcript_path: said });
      assert.equal(loose.parts.recovery, '');
      assert.equal(loose.parts.session, UNCONNECTED);
      assert.ok(!loose.text.includes('SAID-ASK'));
      if (host === 'claude') {
        assert.equal(loose.parts.recent, '');
        const env = { CLAUDE_PROJECT_DIR: dir };
        assert.equal(runHook({ hook_event_name: 'PreCompact', session_id: 'loose', cwd: dir }, { env }), '');
        const core = runHook(
          { hook_event_name: 'SessionStart', session_id: 'loose', source: 'compact', cwd: dir },
          { env, args: ['core', '1', '2'] },
        );
        assert.ok(JSON.parse(core).hookSpecificOutput.additionalContext);
      } else assert.ok(loose.parts.core);
      s.create({ name: 'demo', context: 'direction '.repeat(4000), conversation_id: 'person' });
      // The same records, for a conversation that works in a work session, come back as said.
      const named = start('named', 'compact', { HEAD_CONTEXT_SESSION: 'demo' }, { transcript_path: said });
      assert.ok(named.parts.recovery.startsWith(main));
      if (host === 'claude') {
        assert.ok(named.parts.recent.includes('SAID-ASK'));
        assert.match(
          runHook({ hook_event_name: 'PreCompact', session_id: 'named', cwd: dir }, { env: { CLAUDE_PROJECT_DIR: dir } }),
          /^OVERRIDE FOR THIS SUMMARY/,
        );
      }
      assert.ok(start('person').parts.recovery.startsWith(main));
      s.save({ branch: null, files: [],
        summary: 'main is not the purpose',
        history: 'main body',
        next: 'main next',
        conversation_id: 'person',
      });
      s.branch({ action: 'create', branch: 'parent', goal: 'parent', problem: 'P', ...COURSE, conversation_id: 'person' });
      s.save({ branch: 'parent', files: [],
        summary: 'inherited is not the purpose',
        history: 'parent body',
        next: 'parent next',
        conversation_id: 'person',
      });
      s.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'person' });
      assert.ok(
        start('person').parts.recovery.startsWith(
          intro + recent + '3. 지금 할 일: 최근 대화에서 사용자가 마지막으로 정한 일을 찾는다.',
        ),
      );
      s.save({ branch: 'job', files: [], summary: '첫 목적 요약', history: '처음 문제와 목표', next: 'old next', conversation_id: 'person' });
      s.save({ branch: 'job', files: [], summary: '마지막 요약', history: '진행', next: '실제 다음 할 일', conversation_id: 'person' });
      const map = s.inspect({ action: 'map', conversation_id: 'person' });
      const id = /([0-9a-f]{5,})[^\n]*첫 목적 요약/.exec(map)[1];
      assert.match(s.inspect({ action: 'entry', id, conversation_id: 'person' }), /처음 문제와 목표/);
      const expected =
        intro + recent + '3. 지금 할 일: 마지막 기록의 다음 — 실제 다음 할 일. 사용자가 정한 일인지 최근 대화에서 확인한다.';
      const result = start('person');
      assert.ok(result.parts.recovery.startsWith(expected));
      // The first record never changes: nothing sends the conversation back to it.
      assert.ok(!result.parts.recovery.includes(`read entry ${id}`) && !result.parts.recovery.includes('최초 목적'));
      assert.ok(!result.parts.session.includes(title));
      if (host === 'claude') {
        assert.ok(result.parts.session.length <= 9000);
        assert.match(result.parts.session, /context.md 뒷부분 생략/);
      } else {
        const startup = start('person', 'startup').parts.session;
        const head = s.parts(s.locate({ conversation_id: 'person' })).head;
        assert.equal(result.parts.session, head);
        assert.equal(startup.slice(0, head.length), head);
        assert.ok(!result.parts.session.includes('context.md 뒷부분 생략'));
        assert.ok(result.parts.recovery.length <= 9000);
      }
      assert.equal(result.text.split(title).length - 1, 1);
      for (const source of ['startup', 'resume', 'clear', 'fork'])
        assert.ok(!start('person', source).text.includes(title));
      if (host === 'claude') {
        assert.ok(!start('person', 'compact', { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }).text.includes(title));
        assert.ok(
          start('person', 'compact', {
            CLAUDE_CODE_ENTRYPOINT: 'sdk-cli',
            HEAD_CONTEXT_PERSON: '1',
          }).parts.recovery.startsWith(expected),
        );
      }
      assert.ok(!start('person', 'compact', {}, { agent_id: 'child' }).text.includes(title));
      // An older, still-open branch can have a last record without a next.
      const file = path.join(dir, '.head/sessions/demo/history.md');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('다음: 실제 다음 할 일', ''));
      const noNext = start('person').parts.recovery;
      assert.ok(noNext.includes('3. 지금 할 일: 최근 대화에서 사용자가 마지막으로 정한 일을 찾는다.'));
      assert.ok(!noNext.includes('마지막 기록의 다음 — old next'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
