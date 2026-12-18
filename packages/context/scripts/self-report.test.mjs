import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  parseStatusFooter,
  maintenanceInput,
  startReport,
  endReport,
  reportOf,
  pruneReports,
} from '../core/self-report.mjs';
import * as T from '../core/tf.mjs';
import { processStart, processBirth } from '../core/platform.mjs';
import { queue as queueCodex } from '../hosts/codex/threads.mjs';
import { queue as queueAgy } from '../hosts/antigravity/threads.mjs';

// The conversation's own report (core/self-report.mjs): the status line parser, the maintenance mark, the three apps'
// start and end hooks as each app runs them (a stand-in owner process among the hook's ancestors), the reading that
// puts the physical state over the file, and what the managed TF shows of it (명세 §5.1 U1~U27).
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = (name) => fs.mkdtempSync(path.join(root, `${name}-`));
const project = () => {
  const dir = fresh('sr');
  fs.mkdirSync(path.join(dir, '.head'));
  return dir;
};
const reportPath = (dir, host, id) => path.join(dir, '.head/state/report', `${host}-${id}.json`);
const readReport = (dir, host, id) => JSON.parse(fs.readFileSync(reportPath(dir, host, id), 'utf8'));
const hasReport = (dir, host, id) => fs.existsSync(reportPath(dir, host, id));
const putReport = (dir, host, id, value = {}) => {
  const file = reportPath(dir, host, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ host, id, active: null, last: null, ...value }));
  return file;
};
const age = (file, ms) => {
  const t = (Date.now() - ms) / 1000;
  fs.utimesSync(file, t, t);
};
const mtime = (file) => fs.statSync(file).mtimeMs;
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
const ALIVE = { ownerPid: process.pid, ownerStart: processStart(process.pid) };
const active = (startedAt, extra = {}) => ({ startedAt, ...ALIVE, maintenance: false, ...extra });
const WAIT = { at: 1797303720114, outcome: 'ok', kind: 'wait', line: '구성원 4명 중 2명 수합' };
const RUNNING = (last = null) => ({ running: true, maintenance: false, last });
const ENDED = (outcome, derived) => ({
  running: false,
  maintenance: false,
  last: { at: null, outcome, kind: null, line: null, derived },
});
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Mobile chat's automatic inputs (compact-input.js), copied as they are.
const COMPACT_INPUT = '(자동 입력 · 컴팩트 직후) 복원부터 해라. 작업 맥락 끝의 「컴팩트 뒤 먼저 할 것」을 따르고, 작업 브랜치면 그 첫 기록(read entry)과 최근 기록(read recent)을 반드시 읽어 최초 목적과 지금 할 일을 확인한다(메인 대화면 이 대화가 남긴 기록과 최근 대화로 확인한다). 그 일이 사용자가 정한 것인지 본 뒤 이어라.';
const IDLE_COMPACT_INPUT = '(자동 입력 · 유휴 컴팩트 직후) 복원만 해라. 작업 맥락 끝의 「컴팩트 뒤 먼저 할 것」을 따르고, 작업 브랜치면 그 첫 기록(read entry)과 최근 기록(read recent)을 반드시 읽어 최초 목적과 지금 할 일을 확인한다(메인 대화면 이 대화가 남긴 기록과 최근 대화로 확인한다). 그 일이 사용자가 정한 것인지 본 뒤 하던 일을 두세 줄로 정리하고 멈춰서 사용자의 다음 지시를 기다린다.';
const IDLE_CLEAR_INPUT = '(자동 입력 · 유휴 클리어 직후) 복원만 해라. 작업 맥락 끝의 「/clear 뒤 먼저 할 것」을 따르고, 이 작업 브랜치의 첫 기록(read entry)과 최근 기록(read recent)을 반드시 읽어 최초 목적과 지금 할 일을 확인한다. 그 일이 사용자가 정한 것인지 본 뒤 하던 일을 두세 줄로 정리하고 멈춰서 사용자의 다음 지시를 기다린다.';
const CLEAR_INPUT = '(자동 입력 · 클리어 직후) 복원만 해라. 작업 맥락 끝의 「/clear 뒤 먼저 할 것」을 따르고, 작업 브랜치면 그 첫 기록(read entry)과 최근 기록(read recent)을 반드시 읽어 최초 목적과 지금 할 일을 확인한다(메인 대화면 이 대화가 남긴 기록과 최근 대화로 확인한다). 그 일이 사용자가 정한 것인지 본 뒤 하던 일을 두세 줄로 정리하고 멈춰서 사용자의 다음 지시를 기다린다.';
const COMPACT_INPUT_V1 = '(자동 입력 · 컴팩트 직후) 복원부터 해라. 작업 맥락 끝의 「컴팩트 뒤 먼저 할 것」대로 최초 목적과 지금 할 일을 확인하고, 그 일이 사용자가 정한 것인지 본 뒤 이어라. 그 블록이 없으면 작업 브랜치의 첫 기록(read entry)과 최근 대화에서 확인한다.';
const IDLE_COMPACT_INPUT_V1 = '(자동 입력 · 유휴 컴팩트 직후) 복원만 해라. 작업 맥락 끝의 「컴팩트 뒤 먼저 할 것」대로 최초 목적과 지금 할 일을 확인하고, 그 일이 사용자가 정한 것인지 본 뒤 하던 일을 두세 줄로 정리하고 멈춰서 사용자의 다음 지시를 기다린다. 그 블록이 없으면 작업 브랜치의 첫 기록(read entry)과 최근 대화에서 확인한다.';
const IDLE_CLEAR_INPUT_V2 = '(자동 입력 · 유휴 클리어 직후) 복원만 해라. 작업 맥락 끝의 「/clear 뒤 먼저 할 것」대로 최초 목적과 지금 할 일을 확인하고, 그 일이 사용자가 정한 것인지 본 뒤 하던 일을 두세 줄로 정리하고 멈춰서 사용자의 다음 지시를 기다린다. 그 블록이 없으면 이 작업 브랜치의 첫 기록(read entry)과 최근 기록으로 확인한다.';
const IDLE_CLEAR_INPUT_V1 = '(자동 입력 · 유휴 클리어 직후) 복원만 해라. 작업 맥락에 있는 이 작업 브랜치의 첫 기록을 read entry로 읽어 최초 목적을 확인하고, 최근 기록과 최근 대화로 지금 할 일을 확인한 뒤, 하던 일을 두세 줄로 정리하고 멈춰서 사용자의 다음 지시를 기다린다.';
const RESTORE_ONLY = [
  IDLE_COMPACT_INPUT,
  IDLE_CLEAR_INPUT,
  CLEAR_INPUT,
  IDLE_COMPACT_INPUT_V1,
  IDLE_CLEAR_INPUT_V2,
  IDLE_CLEAR_INPUT_V1,
];

// Claude: the hook as the app runs it, the owner a registry row (HEAD_CONTEXT_CLAUDE_SESSIONS) naming this process.
const registry = fresh('registry');
process.env.HEAD_CONTEXT_CLAUDE_SESSIONS = registry;
const claudeOwner = (id, extra = {}) => {
  for (const name of fs.readdirSync(registry)) fs.rmSync(path.join(registry, name));
  if (id)
    fs.writeFileSync(
      path.join(registry, `${process.pid}.json`),
      JSON.stringify({ pid: process.pid, sessionId: id, procStart: processStart(process.pid), status: 'busy', statusUpdatedAt: 0, ...extra }),
    );
};
const CLAUDE_HOOK = path.resolve('scripts/hook.mjs');
const claudeHook = (dir, input, part) =>
  spawnSync(process.execPath, [CLAUDE_HOOK, ...(part ? [part] : [])], {
    input: JSON.stringify({ cwd: dir, ...input }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, HEAD_CONTEXT_SESSION: '', CLAUDE_CODE_ENTRYPOINT: '', HEAD_CONTEXT_PARENT: '' },
    encoding: 'utf8',
  });
const clean = (r) => {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  return r.stdout;
};
const failedOnce = (r) => {
  assert.equal(r.status, 0);
  assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
  assert.match(r.stderr, /^head-context: /);
};
const claude = {
  start: (dir, id, prompt = 'hi', extra = {}) =>
    claudeHook(dir, { hook_event_name: 'UserPromptSubmit', session_id: id, prompt, ...extra }, 'radar'),
  stop: (dir, id, text, extra = {}) =>
    claudeHook(dir, { hook_event_name: 'Stop', session_id: id, last_assistant_message: text, ...extra }, 'turn-end'),
  failure: (dir, id) => claudeHook(dir, { hook_event_name: 'StopFailure', session_id: id }, 'turn-end'),
  interrupt: (dir, id) => claudeHook(dir, { hook_event_name: 'Interrupt', session_id: id }, 'turn-end'),
};

// Codex: the hook runs under a stand-in engine process (node …/codex.js: an embedded Codex window to engineOf).
const codexBin = fresh('codexbin');
fs.writeFileSync(path.join(codexBin, 'package.json'), '{"type":"commonjs"}\n');
const CODEX_JS = path.join(codexBin, 'codex.js');
fs.writeFileSync(
  CODEX_JS,
  "const { spawnSync } = require('node:child_process');\nconst r = spawnSync(process.execPath, process.argv.slice(2), { stdio: 'inherit' });\nprocess.exitCode = r.status ?? 1;\n",
);
const CODEX_HOOK = path.resolve('scripts/codex-hook.mjs');
const codexData = fresh('codexdata');
const codexHook = (dir, part, input, { owner = true } = {}) =>
  spawnSync(process.execPath, [...(owner ? [CODEX_JS] : []), CODEX_HOOK, part], {
    input: JSON.stringify({ cwd: dir, ...input }),
    env: { ...process.env, HEAD_CONTEXT_CODEX_DATA: codexData, HEAD_CONTEXT_SESSION: '' },
    encoding: 'utf8',
  });
const codex = {
  start: (dir, id, prompt = 'hi', extra = {}, o) =>
    codexHook(dir, 'inbox', { hook_event_name: 'UserPromptSubmit', session_id: id, prompt, ...extra }, o),
  stop: (dir, id, text, extra = {}) =>
    codexHook(dir, 'stop', { hook_event_name: 'Stop', session_id: id, last_assistant_message: text, ...extra }),
};

// Antigravity: the hook runs under a stand-in `agy` (a shell script, as agy launches hooks), its owner to agyOwner.
const agyBin = fresh('agybin');
const AGY = path.join(agyBin, 'agy');
fs.writeFileSync(AGY, '#!/bin/sh\n"$SR_NODE" "$SR_HOOK"\nstatus=$?\nexit $status\n', { mode: 0o755 });
const AGY_HOOK = path.resolve('scripts/antigravity-hook.mjs');
function agyHook(dir, input, { owner = true, data = fresh('agydata') } = {}) {
  const env = { ...process.env, SR_NODE: process.execPath, SR_HOOK: AGY_HOOK, PLUGIN_DATA: data, HEAD_CONTEXT_SESSION: '' };
  delete env.PLUGIN_ROOT;
  return spawnSync(owner ? AGY : process.execPath, owner ? [] : [AGY_HOOK], {
    input: JSON.stringify({ conversationId: 'g1', cwd: dir, ...input }),
    env,
    encoding: 'utf8',
  });
}
const agyRows = (dir, rows) => {
  const file = path.join(dir, `transcript-${Math.random().toString(36).slice(2)}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return file;
};
const userInput = (text) => ({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>` });
const planner = (content) => ({ type: 'PLANNER_RESPONSE', content });
const agy = {
  start: (dir, id, said = 'hi', extra = {}, o) =>
    agyHook(dir, { conversationId: id, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: said, ...extra }, o),
  stop: (dir, id, reason, extra = {}, o) =>
    agyHook(dir, { conversationId: id, hookEventName: 'Stop', terminationReason: reason, lastUserInput: 'hi', ...extra }, o),
};

const FOOTED = '답입니다.\n\n[[status: wait | 구성원 4명 중 2명 수합]]';

test('U1 parseStatusFooter: the four kinds, any case, the summary cut to 60 code points, control characters, | inside, blank lines after', () => {
  for (const kind of ['ask', 'wait', 'report', 'done'])
    assert.deepEqual(parseStatusFooter(`본문\n\n[[status: ${kind} | 한 줄]]`), { kind, line: '한 줄', clean: '본문' });
  assert.deepEqual(parseStatusFooter('[[STATUS: Wait]]'), { kind: 'wait', line: null, clean: '' });
  assert.deepEqual(parseStatusFooter('본문\n[[status: done]]'), { kind: 'done', line: null, clean: '본문' });
  assert.deepEqual(parseStatusFooter('본문\n[[status:report|짧게]]'), { kind: 'report', line: '짧게', clean: '본문' });
  const long = parseStatusFooter(`a\n[[status: report | ${'가'.repeat(70)}]]`);
  assert.equal(long.line, '가'.repeat(60));
  assert.equal(parseStatusFooter(`[[status: ask | ${'😀'.repeat(61)}]]`).line, '😀'.repeat(60));
  assert.equal(parseStatusFooter('[[status: report | a\tb\u0001c   d\u007fe ]]').line, 'a b c d e');
  assert.equal(parseStatusFooter('[[status: wait | a | b]]').line, 'a | b');
  assert.deepEqual(parseStatusFooter('본문\n\n[[status: done | x]]\n\n  \n'), { kind: 'done', line: 'x', clean: '본문' });
  assert.deepEqual(parseStatusFooter('a\r\n\r\n[[status: ask | q]]\r\n'), { kind: 'ask', line: 'q', clean: 'a' });
  assert.deepEqual(parseStatusFooter('a\n\n\n  [[status: done]]  '), { kind: 'done', line: null, clean: 'a\n' });
  assert.equal(parseStatusFooter('[[status: done | \u0001\t ]]').line, null);
});

test('U2 parseStatusFooter: a status line mid-answer or inside a fence is none; after a closed fence it counts; not a string', () => {
  const none = (text) => assert.deepEqual(parseStatusFooter(text), { kind: null, line: null, clean: text });
  none('[[status: wait | x]]\n본문');
  none('a\n```\n[[status: wait]]\n```');
  none('a\n```\n[[status: wait]]');
  none('a\n~~~\nb\n[[status: done]]');
  none('a\n  ````md\n[[status: done]]\n```\n');
  none('[[status: later | x]]');
  none('[[status: wait |]]');
  none('');
  assert.deepEqual(parseStatusFooter('a\n```js\ncode\n```\n\n[[status: report | ok]]'), {
    kind: 'report',
    line: 'ok',
    clean: 'a\n```js\ncode\n```',
  });
  assert.deepEqual(parseStatusFooter('~~~\n```\n~~~\n[[status: ask]]'), { kind: 'ask', line: null, clean: '~~~\n```\n~~~' });
  for (const value of [42, null, undefined, {}]) assert.deepEqual(parseStatusFooter(value), { kind: null, line: null, clean: '' });
});

test('U3 maintenanceInput: the six restore-only inputs; not the compaction input, a person, /compact', () => {
  for (const text of RESTORE_ONLY) {
    assert.equal(maintenanceInput(text), true, text.slice(0, 20));
    assert.equal(maintenanceInput(`  ${text}\n`), true);
  }
  for (const text of [COMPACT_INPUT, COMPACT_INPUT_V1, '복원만 해라', '안녕', '/compact', '', null, 7])
    assert.equal(maintenanceInput(text), false, String(text).slice(0, 20));
});

test('U4 transitions, Claude: UPS → Stop / StopFailure / Interrupt; maintenance keeps last; /clear opens a new file; a second start overwrites', () => {
  const dir = project();
  claudeOwner('c1');
  // T1
  assert.equal(clean(claude.start(dir, 'c1')), '');
  const started = readReport(dir, 'claude', 'c1');
  assert.deepEqual(started, {
    host: 'claude',
    id: 'c1',
    active: { startedAt: started.active.startedAt, ownerPid: process.pid, ownerStart: processStart(process.pid), maintenance: false },
    last: null,
  });
  assert.ok(Number.isFinite(started.active.startedAt));
  assert.equal(clean(claude.stop(dir, 'c1', FOOTED)), '');
  const t1 = readReport(dir, 'claude', 'c1');
  assert.equal(t1.active, null);
  assert.deepEqual(t1.last, { at: t1.last.at, outcome: 'ok', kind: 'wait', line: '구성원 4명 중 2명 수합' });
  assert.ok(t1.last.at >= started.active.startedAt);
  // T2: no status line, the old last is not kept
  clean(claude.start(dir, 'c1'));
  clean(claude.stop(dir, 'c1', '꼬리표 없는 답'));
  assert.deepEqual({ ...readReport(dir, 'claude', 'c1').last, at: 0 }, { at: 0, outcome: 'ok', kind: null, line: null });
  // T3, T4
  clean(claude.start(dir, 'c1'));
  clean(claude.failure(dir, 'c1'));
  let f = readReport(dir, 'claude', 'c1');
  assert.deepEqual([f.active, { ...f.last, at: 0 }], [null, { at: 0, outcome: 'error', kind: null, line: null }]);
  clean(claude.start(dir, 'c1'));
  clean(claude.interrupt(dir, 'c1'));
  f = readReport(dir, 'claude', 'c1');
  assert.deepEqual([f.active, { ...f.last, at: 0 }], [null, { at: 0, outcome: 'interrupted', kind: null, line: null }]);
  // T6: a restore-only turn keeps the last report; the file is written again (newer mtime)
  clean(claude.start(dir, 'c1'));
  clean(claude.stop(dir, 'c1', FOOTED));
  const before = readReport(dir, 'claude', 'c1').last;
  age(reportPath(dir, 'claude', 'c1'), 600_000);
  clean(claude.start(dir, 'c1', IDLE_COMPACT_INPUT));
  assert.equal(readReport(dir, 'claude', 'c1').active.maintenance, true);
  assert.deepEqual(readReport(dir, 'claude', 'c1').last, before);
  age(reportPath(dir, 'claude', 'c1'), 600_000);
  clean(claude.stop(dir, 'c1', '복원했습니다.\n[[status: done | 다른 것]]'));
  assert.deepEqual(readReport(dir, 'claude', 'c1'), { host: 'claude', id: 'c1', active: null, last: before });
  assert.ok(mtime(reportPath(dir, 'claude', 'c1')) > Date.now() - 60_000);
  // T12: a second start overwrites the first, last as it was
  clean(claude.start(dir, 'c1'));
  const first = readReport(dir, 'claude', 'c1').active.startedAt;
  sleep(5);
  clean(claude.start(dir, 'c1'));
  const again = readReport(dir, 'claude', 'c1');
  assert.ok(again.active.startedAt > first);
  assert.deepEqual(again.last, before);
  // T8: after /clear the new id gets its own file (mobile chat's first input: maintenance, last stays null)
  const old = fs.readFileSync(reportPath(dir, 'claude', 'c1'), 'utf8');
  claudeOwner('c2');
  clean(claude.start(dir, 'c2', CLEAR_INPUT));
  clean(claude.stop(dir, 'c2', FOOTED));
  assert.deepEqual(readReport(dir, 'claude', 'c2'), { host: 'claude', id: 'c2', active: null, last: null });
  assert.equal(fs.readFileSync(reportPath(dir, 'claude', 'c1'), 'utf8'), old);
  clean(claude.start(dir, 'c2'));
  clean(claude.stop(dir, 'c2', '[[status: report | 새 대화]]'));
  assert.equal(readReport(dir, 'claude', 'c2').last.kind, 'report');
  // Without the part (a hooks.json of an older version): nothing
  claudeOwner('c3');
  clean(claudeHook(dir, { hook_event_name: 'UserPromptSubmit', session_id: 'c3', prompt: 'hi' }));
  clean(claudeHook(dir, { hook_event_name: 'Stop', session_id: 'c3', last_assistant_message: FOOTED }));
  assert.equal(hasReport(dir, 'claude', 'c3'), false);
  claudeOwner(null);
});

test('U4 transitions, Codex: inbox → Stop; maintenance keeps last; a new id; a second start overwrites', () => {
  const dir = project();
  assert.equal(clean(codex.start(dir, 'x1')), '');
  const started = readReport(dir, 'codex', 'x1');
  assert.ok(Number.isInteger(started.active.ownerPid) && started.active.ownerPid !== process.pid);
  assert.equal(typeof started.active.ownerStart, 'string');
  assert.equal(started.active.maintenance, false);
  assert.equal(started.last, null);
  assert.equal(clean(codex.stop(dir, 'x1', FOOTED)), '');
  const t1 = readReport(dir, 'codex', 'x1');
  assert.deepEqual([t1.active, t1.last.outcome, t1.last.kind, t1.last.line], [null, 'ok', 'wait', '구성원 4명 중 2명 수합']);
  clean(codex.start(dir, 'x1'));
  clean(codex.stop(dir, 'x1', '꼬리표 없음'));
  assert.deepEqual({ ...readReport(dir, 'codex', 'x1').last, at: 0 }, { at: 0, outcome: 'ok', kind: null, line: null });
  clean(codex.start(dir, 'x1'));
  clean(codex.stop(dir, 'x1', '[[status: ask | 무엇을 정할까]]'));
  const before = readReport(dir, 'codex', 'x1').last;
  age(reportPath(dir, 'codex', 'x1'), 600_000);
  clean(codex.start(dir, 'x1', IDLE_CLEAR_INPUT));
  assert.equal(readReport(dir, 'codex', 'x1').active.maintenance, true);
  clean(codex.stop(dir, 'x1', FOOTED));
  assert.deepEqual(readReport(dir, 'codex', 'x1'), { host: 'codex', id: 'x1', active: null, last: before });
  assert.ok(mtime(reportPath(dir, 'codex', 'x1')) > Date.now() - 60_000);
  clean(codex.start(dir, 'x1'));
  const first = readReport(dir, 'codex', 'x1').active.startedAt;
  clean(codex.start(dir, 'x1'));
  assert.ok(readReport(dir, 'codex', 'x1').active.startedAt > first);
  assert.deepEqual(readReport(dir, 'codex', 'x1').last, before);
  const old = fs.readFileSync(reportPath(dir, 'codex', 'x1'), 'utf8');
  clean(codex.start(dir, 'x2', CLEAR_INPUT));
  clean(codex.stop(dir, 'x2', FOOTED));
  assert.deepEqual(readReport(dir, 'codex', 'x2'), { host: 'codex', id: 'x2', active: null, last: null });
  assert.equal(fs.readFileSync(reportPath(dir, 'codex', 'x1'), 'utf8'), old);
});

test('U4 transitions, Antigravity: PreInvocation (invocation 0) → Stop; maintenance keeps last; a new id; a second start overwrites', () => {
  const dir = project();
  const transcript = agyRows(dir, [userInput('hi'), planner('생각 중'), planner('답\n\n[[status: report | 끝냈음]]')]);
  assert.equal(clean(agy.start(dir, 'g1', 'hi', { transcriptPath: transcript })), '');
  const started = readReport(dir, 'antigravity', 'g1');
  assert.ok(Number.isInteger(started.active.ownerPid));
  assert.equal(typeof started.active.ownerStart, 'string');
  assert.equal(started.active.maintenance, false);
  assert.equal(clean(agy.stop(dir, 'g1', 'NO_TOOL_CALL', { transcriptPath: transcript })), '');
  const t1 = readReport(dir, 'antigravity', 'g1');
  assert.deepEqual([t1.active, t1.last.outcome, t1.last.kind, t1.last.line], [null, 'ok', 'report', '끝냈음']);
  // T2, T3, T4
  const bare = agyRows(dir, [userInput('hi'), planner('꼬리표 없는 답')]);
  clean(agy.start(dir, 'g1'));
  clean(agy.stop(dir, 'g1', 'NO_TOOL_CALL', { transcriptPath: bare }));
  assert.deepEqual({ ...readReport(dir, 'antigravity', 'g1').last, at: 0 }, { at: 0, outcome: 'ok', kind: null, line: null });
  for (const [reason, outcome] of [['ERROR', 'error'], ['USER_CANCELED', 'interrupted']]) {
    clean(agy.start(dir, 'g1'));
    clean(agy.stop(dir, 'g1', reason));
    const f = readReport(dir, 'antigravity', 'g1');
    assert.deepEqual([f.active, { ...f.last, at: 0 }], [null, { at: 0, outcome, kind: null, line: null }]);
  }
  // T6: /compact (agy runs hooks on it) keeps the last report
  clean(agy.start(dir, 'g1', 'hi', { transcriptPath: transcript }));
  clean(agy.stop(dir, 'g1', 'NO_TOOL_CALL', { transcriptPath: transcript }));
  const before = readReport(dir, 'antigravity', 'g1').last;
  age(reportPath(dir, 'antigravity', 'g1'), 600_000);
  clean(agy.start(dir, 'g1', '/compact'));
  assert.equal(readReport(dir, 'antigravity', 'g1').active.maintenance, true);
  clean(agy.stop(dir, 'g1', 'TERMINAL_CUSTOM_HOOK', { lastUserInput: '/compact' }));
  assert.deepEqual(readReport(dir, 'antigravity', 'g1'), { host: 'antigravity', id: 'g1', active: null, last: before });
  assert.ok(mtime(reportPath(dir, 'antigravity', 'g1')) > Date.now() - 60_000);
  // T12
  clean(agy.start(dir, 'g1'));
  const first = readReport(dir, 'antigravity', 'g1').active.startedAt;
  clean(agy.start(dir, 'g1'));
  assert.ok(readReport(dir, 'antigravity', 'g1').active.startedAt > first);
  assert.deepEqual(readReport(dir, 'antigravity', 'g1').last, before);
  // T8
  const old = fs.readFileSync(reportPath(dir, 'antigravity', 'g1'), 'utf8');
  clean(agy.start(dir, 'g2', CLEAR_INPUT));
  clean(agy.stop(dir, 'g2', 'NO_TOOL_CALL', { lastUserInput: CLEAR_INPUT, transcriptPath: transcript }));
  assert.deepEqual(readReport(dir, 'antigravity', 'g2'), { host: 'antigravity', id: 'g2', active: null, last: null });
  assert.equal(fs.readFileSync(reportPath(dir, 'antigravity', 'g1'), 'utf8'), old);
});

test('U5 Antigravity Stop reasons: ok / interrupted / error / error / maintenance / error / maintenance', () => {
  const dir = project();
  const transcript = agyRows(dir, [userInput('hi'), planner('[[status: done | 끝]]')]);
  const cases = [
    [{ terminationReason: 'NO_TOOL_CALL' }, { outcome: 'ok', kind: 'done', line: '끝' }],
    [{ terminationReason: 'USER_CANCELED' }, { outcome: 'interrupted', kind: null, line: null }],
    [{ terminationReason: 'ERROR' }, { outcome: 'error', kind: null, line: null }],
    [{ terminationReason: 'MAX_INVOCATIONS' }, { outcome: 'error', kind: null, line: null }],
    [{ terminationReason: 'TERMINAL_CUSTOM_HOOK', lastUserInput: '/compact' }, 'kept'],
    [{ terminationReason: 'TERMINAL_CUSTOM_HOOK' }, { outcome: 'error', kind: null, line: null }],
    [{ terminationReason: 'NO_TOOL_CALL', lastUserInput: IDLE_COMPACT_INPUT }, 'kept'],
    [{ terminationReason: 'INJECTED_RESPONSE' }, { outcome: 'error', kind: null, line: null }],
    [{ terminationReason: 'constructor' }, { outcome: 'error', kind: null, line: null }],
  ];
  cases.forEach(([input, want], i) => {
    const id = `s${i}`;
    putReport(dir, 'antigravity', id, { last: WAIT });
    const r = agyHook(dir, { conversationId: id, hookEventName: 'Stop', lastUserInput: 'hi', transcriptPath: transcript, ...input });
    assert.equal(clean(r), '', 'Stop outputs nothing');
    const f = readReport(dir, 'antigravity', id);
    assert.equal(f.active, null);
    if (want === 'kept') assert.deepEqual(f.last, WAIT, input.terminationReason);
    else assert.deepEqual({ ...f.last, at: 0 }, { at: 0, ...want }, input.terminationReason);
  });
});

test('U6 Antigravity Stop reads only this turn: an earlier status line is not taken when this turn has no answer text', () => {
  const dir = project();
  const transcript = agyRows(dir, [
    userInput('앞 턴'),
    planner('앞 답\n[[status: wait]]'),
    userInput('이번 턴'),
    { ...planner(''), tool_calls: [{ name: 'run_command' }] },
    planner('   '),
  ]);
  putReport(dir, 'antigravity', 'g6', { last: WAIT });
  clean(agy.stop(dir, 'g6', 'NO_TOOL_CALL', { transcriptPath: transcript }));
  assert.deepEqual({ ...readReport(dir, 'antigravity', 'g6').last, at: 0 }, { at: 0, outcome: 'ok', kind: null, line: null });
  // No USER_INPUT at all: the whole transcript.
  clean(agy.stop(dir, 'g6', 'NO_TOOL_CALL', { transcriptPath: agyRows(dir, [planner('[[status: ask | 물음]]'), planner('')]) }));
  assert.equal(readReport(dir, 'antigravity', 'g6').last.kind, 'ask');
  // No transcript: no text.
  clean(agy.stop(dir, 'g6', 'NO_TOOL_CALL', { transcriptPath: path.join(dir, 'none.jsonl') }));
  assert.equal(readReport(dir, 'antigravity', 'g6').last.kind, null);
});

test('U7 Antigravity PreInvocation after the first (invocationNum 1, 2) or without it: no start', () => {
  const dir = project();
  clean(agy.start(dir, 'g7'));
  const first = readReport(dir, 'antigravity', 'g7');
  for (const n of [1, 2, undefined, '0']) {
    clean(agy.start(dir, 'g7', 'hi', { invocationNum: n }));
    assert.deepEqual(readReport(dir, 'antigravity', 'g7'), first, String(n));
  }
});

test('U8 reportOf with no turn open: stale only when the file is more than 5 seconds older than idleSince', () => {
  const dir = project();
  const file = putReport(dir, 'claude', 'u8', { last: WAIT });
  const m = mtime(file);
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'u8', idleSince: m + 6000 }), {
    running: false,
    maintenance: false,
    last: { at: null, outcome: 'ok', kind: null, line: null, derived: 'stale' },
  });
  for (const idleSince of [m + 4000, m + 5000, undefined, NaN, Infinity, String(m + 6000)])
    assert.deepEqual(reportOf(dir, { host: 'claude', id: 'u8', idleSince }), { running: false, maintenance: false, last: WAIT });
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'u8' }), { running: false, maintenance: false, last: WAIT });
});

test('U9 a maintenance turn rewrites the file: idleSince after it still gives the last report', () => {
  const dir = project();
  const owner = { pid: process.pid, start: processStart(process.pid) };
  endReport(dir, { host: 'codex', id: 'u9', outcome: 'ok', text: '[[status: wait | 대기]]' });
  const last = readReport(dir, 'codex', 'u9').last;
  age(reportPath(dir, 'codex', 'u9'), 600_000);
  startReport(dir, { host: 'codex', id: 'u9', text: IDLE_COMPACT_INPUT, owner });
  endReport(dir, { host: 'codex', id: 'u9', outcome: 'ok', text: '[[status: done]]' });
  const end = Date.now();
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'u9', idleSince: end + 1000 }), { running: false, maintenance: false, last });
  assert.equal(last.kind, 'wait');
});

test('U10 a turn no hook saw: an old wait read with idleSince now is stale', () => {
  const dir = project();
  age(putReport(dir, 'codex', 'u10', { last: WAIT }), 600_000);
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'u10', idleSince: Date.now() }).last, {
    at: null,
    outcome: 'ok',
    kind: null,
    line: null,
    derived: 'stale',
  });
});

// A Codex rollout: one event per line.
const ev = (t, type, extra = {}) => ({ timestamp: new Date(t).toISOString(), type: 'event_msg', payload: { type, ...extra } });
const item = (t, size = 0) => ({ timestamp: new Date(t).toISOString(), type: 'response_item', payload: { type: 'message', text: 'x'.repeat(size) } });
function codexRollout(dir, id, rows, { presence = true } = {}) {
  const file = path.join(dir, `rollout-${id}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  if (presence) {
    const p = path.join(dir, '.head/state/presence', `codex-${id}.json`);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ host: 'codex', thread_id: id, transcript_path: file }));
  }
  return file;
}
function agyTranscript(dir, id, rows) {
  const file = agyRows(dir, rows);
  const p = path.join(dir, '.head/state/presence', `antigravity-${id}.json`);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ host: 'antigravity', conversation_id: id, transcript_path: file }));
  return file;
}
const S = Date.now() - 60_000;

test('U11 Codex rollout: turn_aborted, then a compaction task that completes: interrupted (the first end event)', () => {
  const dir = project();
  putReport(dir, 'codex', 'u11', { active: active(S) });
  codexRollout(dir, 'u11', [
    { timestamp: new Date(S - 10_000).toISOString(), type: 'session_meta', payload: {} },
    ev(S - 5000, 'task_complete'),
    ev(S + 100, 'task_started'),
    ev(S + 1000, 'turn_aborted', { reason: 'interrupted' }),
    ev(S + 2000, 'task_started'),
    ev(S + 3000, 'task_complete'),
  ]);
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'u11' }), ENDED('interrupted', 'closed'));
});

test('U12 Codex rollout: an earlier turn only / complete after the start / no event / no presence / a turn over 1 MiB', () => {
  const dir = project();
  const at = (id, rows, o) => {
    putReport(dir, 'codex', id, { active: active(S), last: WAIT });
    codexRollout(dir, id, rows, o);
    return reportOf(dir, { host: 'codex', id });
  };
  assert.deepEqual(at('a', [ev(S - 5000, 'task_started'), ev(S - 1000, 'task_complete')]), RUNNING(WAIT));
  assert.deepEqual(at('b', [ev(S - 1000, 'task_complete'), ev(S + 1000, 'task_complete')]), ENDED('ok', 'closed'));
  assert.deepEqual(at('c', [ev(S + 1000, 'task_started'), item(S + 2000)]), RUNNING(WAIT));
  assert.deepEqual(at('d', [ev(S + 1000, 'task_complete')], { presence: false }), RUNNING(WAIT));
  const big = Array.from({ length: 1200 }, (_, i) => item(S + 2000 + i, 1000));
  assert.deepEqual(at('e', [ev(S + 1000, 'task_started'), ...big, ev(S + 9000, 'turn_aborted')]), ENDED('interrupted', 'closed'));
  // The first end event lies before the last 1 MiB: the whole file is read.
  const file = path.join(dir, 'rollout-f.jsonl');
  assert.deepEqual(
    at('f', [ev(S - 1000, 'task_complete'), ev(S + 1000, 'turn_aborted'), ...big, ev(S + 9000, 'task_complete')]),
    ENDED('interrupted', 'closed'),
  );
  assert.ok(fs.statSync(file).size > 1024 * 1024);
});

test('U13 a turn interrupted, then the owner gone: interrupted (the record is read before the owner)', () => {
  const dir = project();
  const dead = deadPid();
  putReport(dir, 'codex', 'u13', { active: active(S, { ownerPid: dead }) });
  codexRollout(dir, 'u13', [ev(S + 1000, 'turn_aborted'), ev(S + 3000, 'task_complete')]);
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'u13' }), ENDED('interrupted', 'closed'));
  const second = Math.floor((S + 999) / 1000) * 1000;
  putReport(dir, 'antigravity', 'u13', { active: active(S + 999, { ownerPid: dead, ownerStart: processBirth(process.pid) }) });
  agyTranscript(dir, 'u13', [
    userInput('hi'),
    { type: 'PLANNER_RESPONSE', status: 'CANCELED', created_at: new Date(second).toISOString() },
    '{"cut',
  ]);
  assert.deepEqual(reportOf(dir, { host: 'antigravity', id: 'u13' }), ENDED('interrupted', 'closed'));
});

test('U14 the owner gone with no end recorded: error (dead), also when the pid is another process now', () => {
  const dir = project();
  const dead = deadPid();
  putReport(dir, 'codex', 'a', { active: active(S, { ownerPid: dead }), last: WAIT });
  codexRollout(dir, 'a', [ev(S + 1000, 'task_started')]);
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'a' }), ENDED('error', 'dead'));
  putReport(dir, 'codex', 'b', { active: active(S, { ownerStart: 'another' }) });
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'b' }), ENDED('error', 'dead'));
  putReport(dir, 'codex', 'c', { active: active(S, { ownerStart: null }) });
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'c' }), RUNNING());
  putReport(dir, 'antigravity', 'a', { active: active(S, { ownerPid: dead }) });
  agyTranscript(dir, 'a', [userInput('hi'), { type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(S + 2000).toISOString() }]);
  assert.deepEqual(reportOf(dir, { host: 'antigravity', id: 'a' }), ENDED('error', 'dead'));
  putReport(dir, 'antigravity', 'b', { active: active(S, { ownerStart: 'another' }) });
  assert.deepEqual(reportOf(dir, { host: 'antigravity', id: 'b' }), ENDED('error', 'dead'));
  putReport(dir, 'antigravity', 'c', { active: active(S, { ownerStart: processBirth(process.pid) }) });
  assert.deepEqual(reportOf(dir, { host: 'antigravity', id: 'c' }), RUNNING());
  // Claude reads its owner first: a registry row gone idle does not hide a dead owner.
  claudeOwner('k1', { status: 'idle', statusUpdatedAt: S + 1000 });
  putReport(dir, 'claude', 'k1', { active: active(S, { ownerPid: dead }) });
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'k1' }), ENDED('error', 'dead'));
  claudeOwner(null);
});

test('U15 Claude registry: idle after the start ends the turn (ok, closed); busy or idle before it runs', () => {
  const dir = project();
  putReport(dir, 'claude', 'k2', { active: active(S), last: WAIT });
  claudeOwner('k2', { status: 'idle', statusUpdatedAt: S + 1 });
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'k2' }), ENDED('ok', 'closed'));
  claudeOwner('k2', { status: 'busy', statusUpdatedAt: S + 1 });
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'k2' }), RUNNING(WAIT));
  claudeOwner('k2', { status: 'idle', statusUpdatedAt: S - 1 });
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'k2' }), RUNNING(WAIT));
  claudeOwner(null);
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'k2' }), RUNNING(WAIT));
});

test('U16 a maintenance turn that ended (dead or closed) or runs: never running, the last report as it was', () => {
  const dir = project();
  const kept = { running: false, maintenance: false, last: WAIT };
  putReport(dir, 'codex', 'm1', { active: active(S, { ownerPid: deadPid(), maintenance: true }), last: WAIT });
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'm1' }), kept);
  putReport(dir, 'codex', 'm2', { active: active(S, { maintenance: true }), last: WAIT });
  codexRollout(dir, 'm2', [ev(S + 1000, 'task_complete')]);
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'm2' }), kept);
  putReport(dir, 'codex', 'm3', { active: active(S, { maintenance: true }), last: WAIT });
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'm3' }), { running: false, maintenance: true, last: WAIT });
});

test('U17 reportOf never throws: no file, broken JSON, a bad host or id, another host inside, a bad shape: null', () => {
  const dir = project();
  assert.equal(reportOf(dir, { host: 'claude', id: 'none' }), null);
  const file = putReport(dir, 'claude', 'broken');
  fs.writeFileSync(file, '{broken');
  assert.equal(reportOf(dir, { host: 'claude', id: 'broken' }), null);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken', 'nothing written or moved');
  putReport(dir, 'claude', 'ok', { last: WAIT });
  for (const args of [
    { host: 'x', id: 'ok' },
    { host: 'claude', id: 'a/b' },
    { host: 'claude', id: '' },
    { host: 'claude' },
    {},
  ])
    assert.equal(reportOf(dir, args), null, JSON.stringify(args));
  assert.equal(reportOf('relative', { host: 'claude', id: 'ok' }), null);
  assert.equal(reportOf(undefined, { host: 'claude', id: 'ok' }), null);
  assert.equal(reportOf(dir), null);
  fs.writeFileSync(reportPath(dir, 'claude', 'other'), JSON.stringify({ host: 'codex', id: 'other', active: null, last: null }));
  assert.equal(reportOf(dir, { host: 'claude', id: 'other' }), null);
  for (const [id, value] of [
    ['a1', { active: { startedAt: 'now' } }],
    ['a2', { last: { outcome: 'fine' } }],
    ['a3', { last: [] }],
  ]) {
    putReport(dir, 'claude', id, value);
    assert.equal(reportOf(dir, { host: 'claude', id }), null, id);
  }
  fs.writeFileSync(reportPath(dir, 'claude', 'a4'), '[]');
  assert.equal(reportOf(dir, { host: 'claude', id: 'a4' }), null);
});

test('U18 a report that cannot be written: one line on stderr, exit 0, no output of its own; the radar and the messages still go', () => {
  // Claude: the radar after a failed start; the end hooks print nothing.
  const dir = project();
  T.withTf(dir, (ctx) => {
    const { tf } = T.promote(ctx, { name: 'tfc', host: 'claude', id: 'm1' });
    T.addMember(ctx, tf, { role: '가', host: 'claude', id: 'c1', session: 's1', how: 'bound' });
  });
  fs.mkdirSync(path.join(dir, '.head/state'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.head/state/report'), 'not a folder');
  claudeOwner('m1');
  const ups = claude.start(dir, 'm1');
  failedOnce(ups);
  assert.equal(JSON.parse(ups.stdout).hookSpecificOutput.additionalContext, '[tf:tfc]\nask:\nmem: 가=run');
  for (const r of [claude.stop(dir, 'm1', FOOTED), claude.failure(dir, 'm1'), claude.interrupt(dir, 'm1')]) {
    failedOnce(r);
    assert.equal(r.stdout, '');
  }
  claudeOwner(null);
  // Codex: the messages and the radar after a failed start.
  const cx = project();
  T.withTf(cx, (ctx) => {
    const { tf } = T.promote(ctx, { name: 'tfx', host: 'codex', id: 'x1' });
    T.addMember(ctx, tf, { role: '나', host: 'claude', id: 'c1', session: 's1', how: 'bound' });
  });
  queueCodex(cx, 'x1', { from: 'claude:c1', text: '보고' });
  fs.writeFileSync(path.join(cx, '.head/state/report'), 'not a folder');
  const inbox = codex.start(cx, 'x1');
  failedOnce(inbox);
  assert.equal(
    JSON.parse(inbox.stdout).hookSpecificOutput.additionalContext,
    '<cross-session-message from="claude:c1">\n보고\n</cross-session-message>\n\n[tf:tfx]\nask:\nmem: 나=run',
  );
  const stop = codex.stop(cx, 'x1', FOOTED);
  failedOnce(stop);
  assert.equal(stop.stdout, '');
  // Antigravity: the message after a failed start; Stop prints nothing.
  const ag = project();
  queueAgy(ag, 'g1', { from: 'claude:c1', text: '전할 말' });
  fs.writeFileSync(path.join(ag, '.head/state/report'), 'not a folder');
  const data = fresh('agydata');
  const pre = agy.start(ag, 'g1', 'hi', {}, { data });
  failedOnce(pre);
  assert.deepEqual(
    JSON.parse(pre.stdout).injectSteps.map((s) => s.systemMessage.systemMessage),
    ['<cross-session-message from="claude:c1">\n전할 말\n</cross-session-message>'],
  );
  const end = agy.stop(ag, 'g1', 'NO_TOOL_CALL', {}, { data });
  failedOnce(end);
  assert.equal(end.stdout, '');
});

test('U19 a task inside the conversation (Claude, Codex agent_id; Antigravity parent): no report', () => {
  const dir = project();
  claudeOwner('c1');
  clean(claude.start(dir, 'c1', 'hi', { agent_id: 'a1' }));
  clean(claude.stop(dir, 'c1', FOOTED, { agent_id: 'a1' }));
  assert.equal(clean(claudeHook(dir, { hook_event_name: 'Interrupt', session_id: 'c1', agent_id: 'a1' }, 'turn-end')), '');
  assert.equal(hasReport(dir, 'claude', 'c1'), false);
  claudeOwner(null);
  clean(codex.start(dir, 'x1', 'hi', { agent_id: 'a1' }));
  clean(codex.stop(dir, 'x1', FOOTED, { agent_id: 'a1' }));
  assert.equal(hasReport(dir, 'codex', 'x1'), false);
  // A subagent agy registered with its parent, and one known by its parent's message.
  const data = fresh('agydata');
  fs.mkdirSync(path.join(data, 'conversations'));
  fs.writeFileSync(path.join(data, 'conversations', 'sub1.json'), JSON.stringify({ cwd: dir, parent: 'p1' }));
  clean(agy.start(dir, 'sub1', 'hi', {}, { data }));
  clean(agy.stop(dir, 'sub1', 'NO_TOOL_CALL', {}, { data }));
  assert.equal(hasReport(dir, 'antigravity', 'sub1'), false);
  const sub = 'a2c4e6f8-0000-4000-8000-000000000001';
  const artifacts = path.join(fresh('brain'), sub);
  fs.mkdirSync(path.join(artifacts, '.system_generated', 'messages'), { recursive: true });
  fs.writeFileSync(
    path.join(artifacts, '.system_generated', 'messages', '1.json'),
    JSON.stringify({ renderDetails: { messageTitle: 'Message from Parent Agent' }, sender: 'a2c4e6f8-0000-4000-8000-000000000002', timestamp: '1' }),
  );
  clean(agy.stop(dir, sub, 'NO_TOOL_CALL', { artifactDirectoryPath: artifacts }, { data }));
  assert.equal(hasReport(dir, 'antigravity', sub), false);
  assert.equal(fs.existsSync(path.join(dir, '.head/state/report')), false);
});

test('U20 a folder without .head: the report code makes none; Codex and Antigravity presence (as in 0.10.8) makes one first', () => {
  const empty = () => fresh('bare');
  // Claude: nothing at all.
  const cl = empty();
  claudeOwner('c1');
  clean(claude.start(cl, 'c1'));
  clean(claude.stop(cl, 'c1', FOOTED));
  clean(claude.failure(cl, 'c1'));
  clean(claude.interrupt(cl, 'c1'));
  assert.deepEqual(fs.readdirSync(cl), []);
  claudeOwner(null);
  // Codex: no report at the first inbox (no .head when it was asked); its presence makes .head, the Stop of the same
  // turn writes the last.
  const cx = empty();
  clean(codex.start(cx, 'x1'));
  assert.equal(hasReport(cx, 'codex', 'x1'), false);
  assert.ok(fs.existsSync(path.join(cx, '.head/state/presence/codex-x1.json')));
  clean(codex.stop(cx, 'x1', FOOTED));
  assert.deepEqual({ ...readReport(cx, 'codex', 'x1'), last: { ...readReport(cx, 'codex', 'x1').last, at: 0 } }, {
    host: 'codex',
    id: 'x1',
    active: null,
    last: { at: 0, outcome: 'ok', kind: 'wait', line: '구성원 4명 중 2명 수합' },
  });
  // A Codex Stop alone in an empty folder: nothing.
  const cx2 = empty();
  clean(codex.stop(cx2, 'x1', FOOTED));
  assert.deepEqual(fs.readdirSync(cx2), []);
  // Antigravity: the start comes after the presence write, so it writes; Stop too.
  const ag = empty();
  clean(agy.start(ag, 'g1'));
  assert.ok(fs.existsSync(path.join(ag, '.head/state/presence/antigravity-g1.json')));
  assert.equal(readReport(ag, 'antigravity', 'g1').active.maintenance, false);
  clean(agy.stop(ag, 'g1', 'ERROR'));
  assert.equal(readReport(ag, 'antigravity', 'g1').last.outcome, 'error');
  const ag2 = empty();
  clean(agy.stop(ag2, 'g1', 'NO_TOOL_CALL'));
  assert.deepEqual(fs.readdirSync(ag2), []);
  // The writers themselves never make .head.
  const direct = empty();
  const owner = { pid: process.pid, start: processStart(process.pid) };
  for (const host of ['claude', 'codex', 'antigravity']) {
    startReport(direct, { host, id: 'd1', text: 'hi', owner });
    endReport(direct, { host, id: 'd1', outcome: 'ok', text: FOOTED });
    endReport(direct, { host, id: 'd1', outcome: 'error' });
  }
  pruneReports(direct);
  assert.deepEqual(fs.readdirSync(direct), []);
  startReport('relative/path', { host: 'claude', id: 'd1', owner });
  endReport(undefined, { host: 'claude', id: 'd1', outcome: 'ok' });
  // An empty id is quiet too.
  const dir = project();
  startReport(dir, { host: 'claude', id: '', owner });
  endReport(dir, { host: 'claude', id: undefined, outcome: 'ok' });
  assert.deepEqual(fs.readdirSync(path.join(dir, '.head')), []);
});

test('U21 pruneReports: only a regular .json file unchanged for over 30 days; at each app start of a new or cleared conversation', () => {
  const dir = project();
  const folder = path.join(dir, '.head/state/report');
  const DAY = 86_400_000;
  const make = (name, days) => {
    const file = path.join(folder, name);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(file, '{}');
    age(file, days * DAY);
    return file;
  };
  const fill = () => {
    make('claude-old.json', 31);
    make('claude-recent.json', 29);
    make('notes.txt', 31);
    const target = make('target.data', 31);
    fs.rmSync(path.join(folder, 'link.json'), { force: true });
    fs.symlinkSync(target, path.join(folder, 'link.json'));
    fs.mkdirSync(path.join(folder, 'dir.json'), { recursive: true });
    age(path.join(folder, 'dir.json'), 31 * DAY);
  };
  const LEFT = ['claude-recent.json', 'dir.json', 'link.json', 'notes.txt', 'target.data'];
  fill();
  pruneReports(dir);
  assert.deepEqual(fs.readdirSync(folder).sort(), LEFT);
  pruneReports(project());
  // Claude: the session part of a start or /clear prunes; a resume does not.
  fill();
  const session = (source) =>
    clean(claudeHook(dir, { hook_event_name: 'SessionStart', session_id: 'c1', source, transcript_path: path.join(dir, 't.jsonl') }, 'session'));
  session('resume');
  assert.ok(fs.existsSync(path.join(folder, 'claude-old.json')));
  session('startup');
  assert.deepEqual(fs.readdirSync(folder).sort(), LEFT);
  fill();
  session('clear');
  assert.deepEqual(fs.readdirSync(folder).sort(), LEFT);
  // Codex: the start (session part) of a new conversation; not for a task inside one.
  fill();
  clean(codexHook(dir, 'start', { hook_event_name: 'SessionStart', session_id: 'x1', source: 'startup', agent_id: 'a1' }));
  assert.ok(fs.existsSync(path.join(folder, 'claude-old.json')));
  clean(codexHook(dir, 'start', { hook_event_name: 'SessionStart', session_id: 'x1', source: 'resume' }));
  assert.ok(fs.existsSync(path.join(folder, 'claude-old.json')));
  clean(codexHook(dir, 'start', { hook_event_name: 'SessionStart', session_id: 'x1', source: 'clear' }));
  assert.deepEqual(fs.readdirSync(folder).sort(), LEFT);
  // Antigravity: SessionStart of a conversation, not a subagent's.
  fill();
  const data = fresh('agydata');
  fs.mkdirSync(path.join(data, 'conversations'));
  clean(agy.start(dir, 'g1', 'hi', { invocationNum: 1 }, { data }));
  assert.ok(fs.existsSync(path.join(folder, 'claude-old.json')), 'PreInvocation does not prune');
  clean(agyHook(dir, { conversationId: 'g9', hookEventName: 'SessionStart' }, { data }));
  assert.deepEqual(fs.readdirSync(folder).sort(), LEFT);
  // A folder in the way: one line on stderr, the start goes on.
  const blocked = project();
  fs.mkdirSync(path.join(blocked, '.head/state'), { recursive: true });
  fs.writeFileSync(path.join(blocked, '.head/state/report'), 'x');
  assert.throws(() => pruneReports(blocked));
});

test('U22 importing core/self-report.mjs alone writes, reads and prints nothing', () => {
  const cwd = fresh('import');
  const home = fresh('home');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(path.resolve('core/self-report.mjs'))});`], {
    cwd,
    input: 'stdin is not read',
    env: { ...process.env, HOME: home },
    encoding: 'utf8',
  });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  assert.deepEqual(fs.readdirSync(cwd), []);
  assert.deepEqual(fs.readdirSync(home), []);
});

// A TF whose members' reports the radar, status and board read.
function tfWith(roles, { name = 'tfr', manager = 'm1' } = {}) {
  const dir = project();
  T.withTf(dir, (ctx) => {
    const { tf } = T.promote(ctx, { name, host: 'claude', id: manager });
    roles.forEach(([role, id]) => T.addMember(ctx, tf, { role, host: 'claude', id, session: 's1', how: 'bound' }));
  });
  const tf = () => JSON.parse(fs.readFileSync(path.join(dir, '.head/tf', name, 'tf.json'), 'utf8'));
  const updated = (role) => Date.parse(tf().members.find((m) => m.role === role).updated_at);
  return { dir, tf, updated };
}
const said = (at, kind, line = null) => ({ last: { at, outcome: 'ok', kind, line } });
const memLine = (dir, tf) => T.radarRows(dir, tf).mem.map(([, token]) => token).join(' ');
const turnLine = (dir, id, line) => {
  const file = T.turnBase(dir, 'claude', id) + '.jsonl';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(line) + '\n');
};

test('U23 radar: report/ask/done after the row changed show as /kind (ask warns); wait, older reports, err and running do not', () => {
  const roles = [['가', 'c1'], ['나', 'c2'], ['다', 'c3'], ['라', 'c4'], ['마', 'c5'], ['바', 'c6'], ['사', 'c7'], ['아', 'c8']];
  const { dir, tf, updated } = tfWith(roles);
  T.withTf(dir, (ctx) => T.boardLine(ctx, ctx.get('tfr'), 'must', { role: '아', text: '직접 볼 것' }));
  const after = (role) => updated(role) + 1000;
  putReport(dir, 'claude', 'c1', said(after('가'), 'report', '끝냄'));
  putReport(dir, 'claude', 'c2', said(after('나'), 'ask', '물음'));
  putReport(dir, 'claude', 'c3', said(after('다'), 'done'));
  putReport(dir, 'claude', 'c4', said(after('라'), 'wait', '기다림'));
  putReport(dir, 'claude', 'c5', said(updated('마'), 'report'));
  putReport(dir, 'claude', 'c6', said(after('바'), 'ask'));
  turnLine(dir, 'c6', { ended: new Date(after('바') + 5000).toISOString(), result: 'failed' });
  putReport(dir, 'claude', 'c7', { active: active(Date.now()), ...said(after('사'), 'report') });
  putReport(dir, 'claude', 'c8', said(after('아'), 'ask'));
  assert.equal(memLine(dir, tf()), '가=run/report 나=run/ask! 다=run/done 라=run 마=run 바=err! 사=run> 아=run/ask!must');
});

test('U24 seen: run ↔ run> alone gives no radar; a new /report does, * on that line only', () => {
  const { dir } = tfWith([['가', 'c1'], ['나', 'c2']], { name: 'tfs' });
  const turn = () => T.radarTurn(dir, { host: 'claude', id: 'm1' });
  const given = [];
  const count = () => {
    const r = turn();
    if (r) given.push(r);
    return r;
  };
  assert.equal(count(), '[tf:tfs]\nask:\nmem: 가=run 나=run');
  putReport(dir, 'claude', 'c1', { active: active(Date.now()) });
  assert.equal(T.radarRows(dir, JSON.parse(fs.readFileSync(path.join(dir, '.head/tf/tfs/tf.json'), 'utf8'))).mem[0][1], '가=run>');
  assert.equal(count(), '');
  putReport(dir, 'claude', 'c1', {});
  assert.equal(count(), '');
  assert.equal(given.length, 1, 'no radar for the running mark alone');
  putReport(dir, 'claude', 'c1', said(Date.now() + 1000, 'report', '다 했음'));
  putReport(dir, 'claude', 'c2', { active: active(Date.now()) });
  assert.equal(count(), '[tf:tfs]\nask:\nmem: *가=run/report 나=run>');
  assert.equal(count(), '');
  assert.equal(given.length, 2);
});

test('U25 lastTurn: the later of the command-line turn and the report; a derived last counts as the later', () => {
  const { dir, tf, updated } = tfWith([['가', 'c1']], { name: 'tfl' });
  const A = updated('가') + 1000;
  putReport(dir, 'claude', 'c1', said(A, 'wait'));
  turnLine(dir, 'c1', { since: new Date(A).toISOString(), ended: new Date(A + 5000).toISOString(), result: 'denied' });
  assert.equal(T.lastTurn(dir, 'claude', 'c1').result, 'denied');
  assert.equal(memLine(dir, tf()), '가=err!');
  putReport(dir, 'claude', 'c1', said(A + 10_000, 'report'));
  assert.deepEqual(T.lastTurn(dir, 'claude', 'c1'), { result: 'ok', ended: new Date(A + 10_000).toISOString() });
  assert.equal(memLine(dir, tf()), '가=run/report');
  putReport(dir, 'claude', 'c1', { active: active(A, { ownerPid: deadPid() }), ...said(A, 'wait') });
  turnLine(dir, 'c1', { ended: new Date(Date.now() + 60_000).toISOString(), result: 'ok' });
  assert.deepEqual(T.lastTurn(dir, 'claude', 'c1'), { result: 'failed', ended: null, derived: 'dead' });
  assert.equal(memLine(dir, tf()), '가=err!');
  putReport(dir, 'claude', 'c1', { last: { at: A, outcome: 'interrupted', kind: null, line: null } });
  turnLine(dir, 'c1', { ended: 'not a time', result: 'denied' });
  assert.equal(T.lastTurn(dir, 'claude', 'c1').result, 'interrupted');
  fs.rmSync(T.turnBase(dir, 'claude', 'c1') + '.jsonl');
  fs.rmSync(reportPath(dir, 'claude', 'c1'));
  assert.equal(T.lastTurn(dir, 'claude', 'c1'), null);
});

test('U26 status and board: the member line and the board row carry the report', () => {
  const { dir, tf, updated } = tfWith([['가', 'c1'], ['나', 'c2'], ['다', 'c3']], { name: 'tfb' });
  T.withTf(dir, (ctx) => T.boardLine(ctx, ctx.get('tfb'), 'must', { role: '가', text: '직접 볼 것' }));
  const at = updated('가') + 1000;
  putReport(dir, 'claude', 'c1', said(at, 'wait', '두 명 수합'));
  putReport(dir, 'claude', 'c2', said(at, 'done'));
  const status = T.statusText(dir, tf());
  assert.match(status, new RegExp(`- 가 · 진행 · claude:c1 · 마지막 턴: ok ${new Date(at).toISOString()} · 자가보고: \\[wait\\] 두 명 수합 · 필수 확인: `));
  assert.match(status, /- 나 · 진행 · claude:c2 · 마지막 턴: ok \S+ · 자가보고: \[done\]\n/);
  assert.match(status, /- 다 · 진행 · claude:c3\n/);
  const rows = T.boardData(dir, tf()).rows;
  assert.deepEqual(rows.map((r) => r.report), [{ kind: 'wait', line: '두 명 수합', at }, { kind: 'done', line: null, at }, null]);
  T.withTf(dir, (ctx) => ctx.render(ctx.get('tfb')));
  assert.match(fs.readFileSync(path.join(dir, '.head/tf/tfb/board.js'), 'utf8'), /"report":\{"kind":"wait","line":"두 명 수합"/);
  const asset = fs.readFileSync(path.resolve('assets/tf-board.html'), 'utf8');
  assert.match(asset, /'자가보고: \[' \+ r\.report\.kind \+ '\]'/);
  assert.match(asset, /\.next, \.report \{/);
});

test('U27 no owner found: no start written (an open turn already there is left as it is); the end hooks still write', () => {
  const dir = project();
  claudeOwner(null);
  clean(claude.start(dir, 'c1'));
  assert.equal(hasReport(dir, 'claude', 'c1'), false);
  clean(claude.stop(dir, 'c1', FOOTED));
  assert.deepEqual({ ...readReport(dir, 'claude', 'c1').last, at: 0 }, { at: 0, outcome: 'ok', kind: 'wait', line: '구성원 4명 중 2명 수합' });
  const file = putReport(dir, 'claude', 'c2', { active: active(S), last: WAIT });
  const before = fs.readFileSync(file, 'utf8');
  clean(claude.start(dir, 'c2'));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  clean(claude.interrupt(dir, 'c2'));
  assert.equal(readReport(dir, 'claude', 'c2').active, null);
  assert.equal(readReport(dir, 'claude', 'c2').last.outcome, 'interrupted');
  // Codex with no Codex among the ancestors, Antigravity with no agy.
  clean(codex.start(dir, 'x1', 'hi', {}, { owner: false }));
  assert.equal(hasReport(dir, 'codex', 'x1'), false);
  clean(agy.start(dir, 'g1', 'hi', {}, { owner: false }));
  assert.equal(hasReport(dir, 'antigravity', 'g1'), false);
  clean(agy.stop(dir, 'g1', 'USER_CANCELED', {}, { owner: false }));
  assert.equal(readReport(dir, 'antigravity', 'g1').last.outcome, 'interrupted');
  startReport(dir, { host: 'claude', id: 'c3', owner: {} });
  startReport(dir, { host: 'claude', id: 'c3' });
  assert.equal(hasReport(dir, 'claude', 'c3'), false);
});
