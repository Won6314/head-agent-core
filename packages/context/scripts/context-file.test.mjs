import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import { parseContext, fixedParts } from '../core/context-file.mjs';
import { resumePart } from '../core/recovery.mjs';
import { tailFile } from '../core/turn-tail.mjs';

// The documents a work session pins, how they reach a conversation, and what one opened again is told.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const PLACE = { session: 'demo', stem: 'main' };
function fixture(pins, files = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(root, 'pins-'))),
    base = path.join(dir, '.head/sessions/demo');
  const put = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
    fs.writeFileSync(path.join(base, name), text);
  };
  put('context.md', `---\npins:\n${pins.map((p) => `  - ${p}\n`).join('')}---\n# demo\n\nDIRECTION-1\n`);
  for (const [name, text] of Object.entries(files)) put(name, text);
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ timezone: 'Asia/Seoul', first_run: { setup: 'done' } }));
  return { dir, base, put };
}
const count = (text, word) => text.split(word).length - 1;

test('front matter only with `---` first, a closing one and pins between; anything else is the body as it is', () => {
  assert.deepEqual(parseContext('---\npins:\n  - work/a.md\n  - work/log.md | tail: 20\n---\n# t\nbody'), {
    pins: [{ path: 'work/a.md', tail: null }, { path: 'work/log.md', tail: '20' }],
    body: '# t\nbody',
  });
  for (const text of ['# t\n---\npins:\n  - a\n---\n', '---\npins:\n  - a\n', '---\ntitle: x\n---\nbody', ' ---\npins:\n---\n', '', '--- \npins:\n---\n'])
    assert.deepEqual(parseContext(text), { pins: [], body: text });
});

test('pinned documents: in order, the last lines with tail, a line for one that cannot go in', () => {
  const { dir, base } = fixture(
    ['work/b.md', 'work/log.md | tail: 2', 'work/none.md', '../out.md', '/etc/hosts', 'work/link.md', 'work/b.md | tail: 501', 'work'],
    { 'work/b.md': 'B-TEXT\n', 'work/log.md': 'L1\nL2\nL3\n' },
  );
  fs.symlinkSync(path.join(base, 'work/b.md'), path.join(base, 'work/link.md'));
  assert.deepEqual(fixedParts(dir, PLACE), [
    [
      '(고정 문서 1/1)',
      '===== work/b.md =====\nB-TEXT',
      '===== work/log.md =====\nL2\nL3',
      '(파일 없음 — work/none.md)',
      '(넣지 못함: 상위 폴더(..) 경로 — ../out.md)',
      '(넣지 못함: 절대 경로 — /etc/hosts)',
      '(넣지 못함: 심볼릭 링크 — work/link.md)',
      '(넣지 못함: tail은 1~500 — work/b.md)',
      '(넣지 못함: 파일이 아님 — work)',
    ].join('\n'),
  ]);
});

test('parts: cut at line ends within the budget, every line once; a document with no room is named, not cut, and a later one still goes in', () => {
  const lines = (mark, n) => Array.from({ length: n }, (_, i) => `${mark}-${i} ${'가'.repeat(60)}`).join('\n');
  const { dir } = fixture(['a.md', 'big.md', 'c.md'], { 'a.md': lines('A', 200), 'big.md': lines('B', 500), 'c.md': 'C-TEXT' });
  const parts = fixedParts(dir, PLACE);
  assert.ok(parts.length <= 4);
  parts.forEach((p, i) => {
    assert.ok(p.length <= 9000);
    assert.ok(p.startsWith(`(고정 문서 ${i + 1}/${parts.length})\n=====`));
  });
  const all = parts.join('\n');
  for (let i = 0; i < 200; i++) assert.equal(count(all, `A-${i} `), 1);
  assert.equal(count(all, 'B-'), 0);
  assert.ok(all.includes('(자리가 모자라 넣지 못함 — big.md)\n===== c.md =====\nC-TEXT'));
  // Filled to the end, the documents left over are still named.
  const full = fixture(['a.md', 'x.md', 'y.md'], { 'a.md': lines('A', 496), 'x.md': lines('X', 40), 'y.md': lines('Y', 40) });
  const last = fixedParts(full.dir, PLACE);
  assert.ok(last.every((p) => p.length <= 9000));
  for (const name of ['x.md', 'y.md']) assert.ok(last.join('\n').includes(`— ${name})`) || last.join('\n').includes(`===== ${name} =====`), name);
});

const run = (file, args, input, env) => {
  const r = spawnSync(process.execPath, [path.resolve('scripts', file), ...args], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env } });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  return r.stdout;
};
const added = (out) => (out ? JSON.parse(out).hookSpecificOutput.additionalContext : '');
const steps = (out) => (out ? JSON.parse(out).injectSteps.map((s) => s.systemMessage.systemMessage) : []);
const CLAUDE_PARTS = [['session'], ...[1, 2, 3, 4].map((i) => ['pins', String(i), '4']), ['memory'], ['context']];
const claudeStart = (dir, source, env = {}) =>
  CLAUDE_PARTS.map((args) => added(run('hook.mjs', args, { hook_event_name: 'SessionStart', session_id: 'c', source, cwd: dir }, { CLAUDE_PROJECT_DIR: dir, ...env })));
const codexStart = (dir, source, env = {}) =>
  added(run('codex-hook.mjs', ['start'], { hook_event_name: 'SessionStart', session_id: 'c', source, cwd: dir }, { HEAD_CONTEXT_CODEX_DATA: path.join(dir, 'data'), ...env }));

test('every start and load puts the pinned documents in once, beside context.md without its front matter; resume does not', () => {
  const { dir } = fixture(['work/a.md', 'work/b.md'], { 'work/a.md': 'A-TEXT ' + '가 '.repeat(4400), 'work/b.md': Array.from({ length: 90 }, (_, i) => `B${i}. ${'나'.repeat(60)}`).join('\n') });
  const env = { HEAD_CONTEXT_SESSION: 'demo' };
  const whole = (text, what) => {
    for (const word of ['DIRECTION-1', 'A-TEXT', 'B0. ', 'B89. ']) assert.equal(count(text, word), 1, `${what} ${word}`);
    assert.doesNotMatch(text, /pins:/, what);
  };
  for (const source of ['startup', 'compact', 'clear']) {
    const parts = claudeStart(dir, source, env);
    whole(parts.join('\n'), `claude ${source}`);
    assert.ok(parts.every((p) => p.length <= 9000));
    assert.deepEqual([parts[1] !== '', parts[2] !== '', parts[3], parts[4]], [true, true, '', '']);
    whole(codexStart(dir, source, env), `codex ${source}`);
  }
  assert.doesNotMatch(claudeStart(dir, 'resume', env).join('\n') + codexStart(dir, 'resume', env), /A-TEXT|B0\. |DIRECTION-1/);
  assert.equal(claudeStart(dir, 'fork', env).join('') + codexStart(dir, 'fork', env), '');
  const begun = steps(run('antigravity-hook.mjs', [], { hookEventName: 'SessionStart', conversationId: 'c', cwd: dir }, { PLUGIN_DATA: path.join(dir, 'data'), ...env }));
  whole(begun.join('\n'), 'antigravity');
  assert.ok(begun.findIndex((p) => p.startsWith('(고정 문서')) === begun.findIndex((p) => p.startsWith('# 작업 세션')) + 1);
  const s = sessions(dir);
  whole(s.load({ name: 'demo', conversation_id: 'x' }), 'load');
  assert.doesNotMatch(s.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'x' }), /A-TEXT/);
  assert.match(s.create({ name: 'other', context: '---\npins:\n  - none.md\n---\n# other\n\n방향', conversation_id: 'y' }), /# other[\s\S]*\(파일 없음 — none\.md\)/);
  assert.match(s.list(), /- demo — DIRECTION-1/);
});

test('resume: what changed outside, late to-dos, where the work stands and the other branches; what was given again is not repeated', () => {
  const { dir, put } = fixture(['work/a.md'], { 'work/a.md': 'A-TEXT' });
  const env = { HEAD_CONTEXT_SESSION: 'demo' };
  claudeStart(dir, 'startup', env);
  const s = sessions(dir);
  s.branch({ action: 'create', branch: 'job', goal: 'job', problem: 'P', ...COURSE, conversation_id: 'c' });
  s.save({ branch: 'job', files: [], summary: 'JOB-SAVED', history: 'JOB-BODY', next: 'JOB-NEXT', conversation_id: 'c' });
  const quiet = claudeStart(dir, 'resume')[0];
  assert.doesNotMatch(quiet, /바뀜|바뀐 고정 문서|할 일/);
  s.load({ name: 'demo', conversation_id: 'other' });
  s.branch({ action: 'create', branch: 'side', goal: 'SIDE-GOAL', problem: 'P', ...COURSE, conversation_id: 'other' });
  s.save({ branch: 'side', files: [], summary: 'SIDE-SAVED', history: 'b', next: 'SIDE-NEXT', conversation_id: 'other' });
  put('context.md', fs.readFileSync(path.join(dir, '.head/sessions/demo/context.md'), 'utf8').replace('DIRECTION-1', 'DIRECTION-2'));
  put('work/a.md', 'A-CHANGED');
  put('todo.md', '- [ ] 2026-01-01 기한 2099-01-05(월) "거듭 미룬 일" · [needs_decision] · [미룸 3회 · 첫 기한 2026-01-02 · 경과 1일]\n');
  const [text, ...rest] = claudeStart(dir, 'resume');
  assert.deepEqual(rest, rest.map(() => ''));
  assert.match(text, /^## 재개 — 이 대화가 마지막으로 받은 뒤 바뀐 것\n\n### context\.md \(바뀜\)\n# demo\n\nDIRECTION-2\n\n## 계속 밀리고 있는 할 일 \(1\)[\s\S]*거듭 미룬 일\n\n이 대화의 작업 브랜치: job\n목표: job\n마지막 다음: JOB-NEXT\n최근 기록:\n- [^\n]+JOB-SAVED\n## 열린 작업 브랜치 \(2\)\n- side — SIDE-GOAL · 마지막 [^\n]+\n- job \(이 대화\)[\s\S]*## 흐름[\s\S]*바뀐 고정 문서[^\n]*\n- [^\n]+work\/a\.md$/);
  assert.doesNotMatch(text, /A-CHANGED|SIDE-NEXT|작업 브랜치 문서|JOB-BODY|HEAD Core|pins:/);
  assert.doesNotMatch(claudeStart(dir, 'resume')[0], /DIRECTION-2/);
  // The document of the branch comes whole when it changed since, and once.
  put('branches/job.md', '# job\n종류: 목표 있음\n\n## 목표\njob\n\n## 문제\nP-CHANGED\n');
  assert.match(claudeStart(dir, 'resume')[0], /\n\n### 작업 브랜치 문서 \(바뀜\)\n## 이 대화의 작업 브랜치: job\n[\s\S]*P-CHANGED\n\n[\s\S]*이 대화의 작업 브랜치: job\n목표: job\n/);
  assert.doesNotMatch(claudeStart(dir, 'resume')[0], /P-CHANGED/);
  // A conversation of before 0.12.0 has seen nothing: all of it counts as changed.
  fs.rmSync(tailFile(dir, 'claude', 'c'));
  assert.match(claudeStart(dir, 'resume')[0], /DIRECTION-2/);
});

test('a resume block over the budget: the branches and the map give way, then the last parts go to a path; a context.md left out is not seen', () => {
  const { dir, put } = fixture([]);
  const s = sessions(dir);
  s.load({ name: 'demo', conversation_id: 'c' });
  for (let i = 0; i < 40; i++) {
    s.branch({ action: 'create', branch: `b${i}`, goal: '목표 '.repeat(40) + i, problem: 'P', ...COURSE, conversation_id: 'c' });
    s.save({ branch: `b${i}`, files: [], summary: '요약 '.repeat(40) + i, history: 'x', next: '다음 '.repeat(40), conversation_id: 'c' });
  }
  const block = () => resumePart(dir, { session: 'demo', stem: 'b39' }, { host: 'claude', id: 'c' });
  put('context.md', 'C'.repeat(4000));
  let r = block();
  assert.ok(r.text.length <= 9000);
  assert.ok(r.text.includes('C'.repeat(4000)) && /이 대화의 작업 브랜치: b39/.test(r.text) && /\(외 \d+개/.test(r.text));
  assert.ok(r.seen.context);
  put('context.md', 'C'.repeat(20000));
  r = block();
  assert.ok(r.text.length <= 9000);
  assert.match(r.text, /\(길어서 뺌 — [^\n]+context\.md\)/);
  assert.equal(r.seen.context, undefined);
  assert.match(r.text, /이 대화의 작업 브랜치: b39\n목표: 목표 /);
});

test('Antigravity: opened again by another process gets the resume block once; the turn after its start, or the same process, does not', () => {
  const { dir, put } = fixture(['a.md'], { 'a.md': 'OLD-PIN' });
  const agy = path.join(dir, 'agy');
  // One agy process that runs the hook once for each input file.
  fs.writeFileSync(agy, '#!/bin/sh\nfor f in "$@"; do "$SR_NODE" "$SR_HOOK" < "$f" || exit 1; done\nexit 0\n', { mode: 0o755 });
  const turns = (...inputs) => {
    const files = inputs.map((input, i) => {
      const file = path.join(dir, `in-${i}.json`);
      fs.writeFileSync(file, JSON.stringify({ conversationId: 'g', cwd: dir, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'hi', ...input }));
      return file;
    });
    const r = spawnSync(agy, files, { encoding: 'utf8', env: { ...process.env, SR_NODE: process.execPath, SR_HOOK: path.resolve('scripts/antigravity-hook.mjs'), PLUGIN_DATA: path.join(dir, 'data'), HEAD_CONTEXT_SESSION: 'demo', AGENT_TASK_WORKER: '' } });
    assert.deepEqual([r.status, r.stderr], [0, '']);
    return r.stdout.split('\n').filter(Boolean).flatMap(steps);
  };
  const resumed = (list) => list.filter((t) => t.startsWith('## 재개'));
  assert.deepEqual(resumed(turns({ hookEventName: 'SessionStart' }, {}, { invocationNum: 1 }, {})), []);
  put('b.md', 'NEW-PIN');
  put('context.md', '---\npins:\n  - a.md\n  - b.md\n---\n# demo\n\nDIRECTION-2\n');
  const again = turns({}, { invocationNum: 1 }, {});
  assert.equal(again.length, 1);
  assert.match(resumed(again)[0], /DIRECTION-2[\s\S]*이 대화의 작업 브랜치: 없음\(메인\)/);
  assert.match(again[0], /바뀐 고정 문서[\s\S]*\/b\.md/);
  assert.doesNotMatch(again[0], /\/a\.md|OLD-PIN|NEW-PIN/);
});
