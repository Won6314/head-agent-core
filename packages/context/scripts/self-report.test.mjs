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
} from '../core/self-report.mjs';
import { sessions } from '../core/sessions.mjs';
import * as T from '../core/tf.mjs';
import { hold } from '../core/lock.mjs';
import { processStart, processBirth } from '../core/platform.mjs';
import { queue as queueCodex } from '../hosts/codex/threads.mjs';
import { queue as queueAgy } from '../hosts/antigravity/threads.mjs';

// The conversation's own report (core/self-report.mjs): what its consumers and the flow lean on and a real app cannot
// easily make again — the status line parser, the maintenance mark, the one writer's transitions (Claude hook input),
// the reading that puts the physical state over the file, a hook failure that blocks nothing, and lastTurn (명세 §5.1,
// §9.1). The rest is checked with the real apps: scripts/e2e/self-report/README.md.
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
// A report without the fields 0.12.0 added: not known.
const UNKNOWN = { alive: null, tokens: null, autoCompactOff: null };
const RUNNING = (last = null) => ({ running: true, maintenance: false, last, ...UNKNOWN });
const ENDED = (outcome, derived) => ({
  running: false,
  maintenance: false,
  last: { at: null, outcome, kind: null, line: null, derived },
  ...UNKNOWN,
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

test('U4 transitions, Claude: UPS → Stop / StopFailure / Interrupt; a turn that only restored keeps last; a new id opens a new file; a second start overwrites', () => {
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
    owner: { pid: process.pid, start: processStart(process.pid) },
    autoCompactOff: false,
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
  clean(claude.stop(dir, 'c1', '복원했습니다.\n[[status: ask | 기다립니다]]'));
  const restored = readReport(dir, 'claude', 'c1');
  assert.deepEqual([restored.active, restored.last], [null, before]);
  assert.ok(mtime(reportPath(dir, 'claude', 'c1')) > Date.now() - 60_000);
  // T12: a second start overwrites the first, last as it was
  clean(claude.start(dir, 'c1'));
  const first = readReport(dir, 'claude', 'c1').active.startedAt;
  sleep(5);
  clean(claude.start(dir, 'c1'));
  const again = readReport(dir, 'claude', 'c1');
  assert.ok(again.active.startedAt > first);
  assert.deepEqual(again.last, before);
  // T8: a new id gets its own file; with no conversation known to be the one it replaced there is no last report to
  // keep, so the restore-only turn is a report of its own
  const old = fs.readFileSync(reportPath(dir, 'claude', 'c1'), 'utf8');
  claudeOwner('c2');
  clean(claude.start(dir, 'c2', CLEAR_INPUT));
  clean(claude.stop(dir, 'c2', '복원했습니다.'));
  f = readReport(dir, 'claude', 'c2');
  assert.deepEqual([f.active, { ...f.last, at: 0 }], [null, { at: 0, outcome: 'ok', kind: null, line: null }]);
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

test('U8 reportOf with no turn open: stale only when the file is more than 5 seconds older than idleSince', () => {
  const dir = project();
  const file = putReport(dir, 'claude', 'u8', { last: WAIT });
  const m = mtime(file);
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'u8', idleSince: m + 6000 }), {
    running: false,
    maintenance: false,
    last: { at: null, outcome: 'ok', kind: null, line: null, derived: 'stale' },
    ...UNKNOWN,
  });
  for (const idleSince of [m + 4000, m + 5000, undefined, NaN, Infinity, String(m + 6000)])
    assert.deepEqual(reportOf(dir, { host: 'claude', id: 'u8', idleSince }), { running: false, maintenance: false, last: WAIT, ...UNKNOWN });
  assert.deepEqual(reportOf(dir, { host: 'claude', id: 'u8' }), { running: false, maintenance: false, last: WAIT, ...UNKNOWN });
});

test('U9 a maintenance turn rewrites the file: idleSince after it still gives the last report', () => {
  const dir = project();
  const owner = { pid: process.pid, start: processStart(process.pid) };
  endReport(dir, { host: 'codex', id: 'u9', outcome: 'ok', text: '[[status: wait | 대기]]' });
  const last = readReport(dir, 'codex', 'u9').last;
  age(reportPath(dir, 'codex', 'u9'), 600_000);
  startReport(dir, { host: 'codex', id: 'u9', text: IDLE_COMPACT_INPUT, owner });
  endReport(dir, { host: 'codex', id: 'u9', outcome: 'ok', text: '복원했습니다.' });
  const end = Date.now();
  const { running, maintenance, last: read } = reportOf(dir, { host: 'codex', id: 'u9', idleSince: end + 1000 });
  assert.deepEqual({ running, maintenance, last: read }, { running: false, maintenance: false, last });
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

test('Codex task_complete.error without Stop replaces a maintenance report, retaining the last valid tokens', () => {
  const dir = project(), me = { host: 'codex', id: 'failed' };
  const message = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Prompt is too long' } });
  putReport(dir, 'codex', 'before', { last: WAIT, tokens: 20000 });
  startReport(dir, { ...me, text: IDLE_CLEAR_INPUT, previous: 'before', owner: { pid: process.pid } });
  const at = readReport(dir, me.host, me.id).active.startedAt + 100;
  const complete = ev(at, 'task_complete', { last_agent_message: null, error: { message, codex_error_info: 'other' } });
  codexRollout(dir, me.id, [complete]);
  const r = reportOf(dir, me);
  assert.deepEqual([r.running, r.maintenance, r.tokens], [false, false, 20000]);
  assert.deepEqual(r.last, { at, outcome: 'error', kind: null, line: null, error: message, derived: 'closed' });
  const tf = { members: [{ ...me, role: 'worker', status: '진행' }] };
  assert.match(T.statusText(dir, tf), /마지막 턴: failed .*컨텍스트 2만 토큰 · 오류: .*Prompt is too long/);
  const [row] = T.boardData(dir, tf).rows;
  assert.deepEqual([row.report, row.error, row.tokens], [null, message, 20000]);
  const count = (n) => ev(at - 1, 'token_count', { info: { last_token_usage: { input_tokens: n } } });
  codexRollout(dir, me.id, [count(30000), count(0), ev(at, 'task_complete', { error: 'too\nlong' }), count(40000)]);
  const again = reportOf(dir, me);
  assert.deepEqual([again.last.error, again.tokens], ['too long', 30000]);
  clean(codex.stop(dir, me.id, '', { transcript_path: codexRollout(dir, me.id, [complete]) }));
  assert.deepEqual([reportOf(dir, me).last.error, reportOf(dir, me).tokens], [message, 20000]);
});

test('Codex idle restore: shell reads preserve the prior report, shell writes publish the new answer', () => {
  const dir = project(), me = { host: 'codex', id: 'shell' };
  const turn = (cmd, text) => {
    putReport(dir, me.host, me.id, { last: WAIT });
    const transcript_path = codexRollout(dir, me.id, [ev(S, 'task_started')]);
    clean(codex.start(dir, me.id, IDLE_CLEAR_INPUT, { transcript_path }));
    const item = {
      type: 'CommandExecution', command: ['/bin/bash', '-lc', cmd], parsed_cmd: [{ type: 'unknown', cmd }],
      source: 'unified_exec_startup', status: 'completed', exit_code: 0,
    };
    const complete = ev(Date.now() + 1, 'task_complete', { last_agent_message: text });
    for (const row of [ev(Date.now(), 'item_completed', { item }), complete])
      fs.appendFileSync(transcript_path, JSON.stringify(row) + '\n');
    clean(codex.stop(dir, me.id, complete.payload.last_agent_message, { transcript_path }));
    return reportOf(dir, me).last;
  };
  const done = '끝냈다.\n\n[[status: done | 셸로 완료]]';
  assert.deepEqual(turn('cat a | head', done), WAIT);
  for (const kind of ['done', 'report', 'wait', null]) {
    const r = turn('echo FIN > file.txt', kind ? done.replace('done', kind) : '편집했습니다.');
    assert.deepEqual([r.outcome, r.kind, r.line], ['ok', kind, kind ? '셸로 완료' : null]);
  }
});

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

test('U11b Codex rollout archived after an interrupted turn: read where Codex moved it', () => {
  const dir = project();
  putReport(dir, 'codex', 'u11b', { active: active(S) });
  codexRollout(dir, 'u11b', [ev(S + 1000, 'turn_aborted')]);
  const presence = path.join(dir, '.head/state/presence/codex-u11b.json');
  const value = JSON.parse(fs.readFileSync(presence, 'utf8'));
  const archived = path.join(dir, 'cx/archived_sessions/rollout-u11b.jsonl');
  fs.mkdirSync(path.dirname(archived), { recursive: true });
  fs.renameSync(value.transcript_path, archived);
  value.transcript_path = path.join(dir, 'cx/sessions/2026/12/20/rollout-u11b.jsonl');
  fs.writeFileSync(presence, JSON.stringify(value));
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'u11b' }), ENDED('interrupted', 'closed'));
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

test('U16 a maintenance turn: ended by itself or still running, the last report as it was; its owner gone or interrupted, that', () => {
  const dir = project();
  const kept = { running: false, maintenance: false, last: WAIT, ...UNKNOWN };
  putReport(dir, 'codex', 'm1', { active: active(S, { ownerPid: deadPid(), maintenance: true }), last: WAIT });
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'm1' }), ENDED('error', 'dead'));
  putReport(dir, 'codex', 'm4', { active: active(S, { maintenance: true }), last: WAIT });
  codexRollout(dir, 'm4', [ev(S + 1000, 'turn_aborted')]);
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'm4' }), ENDED('interrupted', 'closed'));
  putReport(dir, 'codex', 'm2', { active: active(S, { maintenance: true }), last: WAIT });
  codexRollout(dir, 'm2', [ev(S + 1000, 'task_complete')]);
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'm2' }), kept);
  putReport(dir, 'codex', 'm5', { active: active(S, { maintenance: true }) });
  codexRollout(dir, 'm5', [ev(S + 1000, 'task_complete')]);
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'm5' }), ENDED('ok', 'closed'));
  putReport(dir, 'codex', 'm3', { active: active(S, { maintenance: true }), last: WAIT });
  assert.deepEqual(reportOf(dir, { host: 'codex', id: 'm3' }), { running: false, maintenance: true, last: WAIT, ...UNKNOWN });
});

test('a restore-only turn keeps the last report whatever its status line says; a failure, something done or no last report makes one of its own', () => {
  const dir = project();
  const owner = { pid: process.pid, start: processStart(process.pid) };
  const me = { host: 'claude', id: 'r1' };
  const turn = (end, before = WAIT) => {
    putReport(dir, 'claude', 'r1', { last: before });
    startReport(dir, { ...me, text: IDLE_CLEAR_INPUT, owner });
    endReport(dir, { ...me, outcome: 'ok', ...end });
    const { outcome, kind, error } = readReport(dir, 'claude', 'r1').last;
    return [outcome, kind, ...(error ? [error] : [])];
  };
  const last = ['ok', 'wait'];
  assert.deepEqual(turn({ text: '복원했습니다.' }), last);
  assert.deepEqual(readReport(dir, 'claude', 'r1').last, WAIT);
  assert.deepEqual(turn({ text: '[[status: ask | 무엇을 할까요]]' }), last);
  assert.deepEqual(turn({ text: '[[status: ask | 무엇을 할까요]]', acted: true }), ['ok', 'ask']);
  assert.deepEqual(turn({ text: '고쳤습니다.', acted: true }), ['ok', null]);
  for (const kind of ['done', 'report', 'wait', 'ask']) {
    const text = `[[status: ${kind} | 새 줄]]`;
    turn({ text });
    assert.deepEqual(readReport(dir, 'claude', 'r1').last, WAIT, kind);
    assert.deepEqual(turn({ text, acted: true }), ['ok', kind]);
    assert.deepEqual(turn({ text }, null), ['ok', kind]);
  }
  assert.deepEqual(turn({ outcome: 'error' }), ['error', null]);
  assert.deepEqual(turn({ outcome: 'interrupted' }), ['interrupted', null]);
  assert.deepEqual(turn({ text: '복원', error: { at: Date.now() + 1, text: 'Prompt is\ntoo long' } }), ['error', null, 'Prompt is too long']);
  // An error from before this turn is not this turn's.
  assert.deepEqual(turn({ text: '복원했습니다.', error: { at: S, text: 'old' } }), last);
});

test('startReport previous: the last report of the conversation /clear replaced goes on until this one has its own', () => {
  const dir = project();
  const owner = { pid: process.pid, start: processStart(process.pid) };
  const me = { host: 'claude', id: 'n1' };
  const REPORT = { ...WAIT, kind: 'report', line: '앞 보고' };
  putReport(dir, 'claude', 'old', { last: REPORT });
  putReport(dir, 'claude', 'empty');
  putReport(dir, 'codex', 'other', { last: REPORT });
  const begin = (previous) => {
    fs.rmSync(reportPath(dir, 'claude', 'n1'), { force: true });
    startReport(dir, { ...me, text: IDLE_CLEAR_INPUT, owner, previous });
    return readReport(dir, 'claude', 'n1').last;
  };
  for (const none of [undefined, null, [], 'absent', 'empty', 'other', 'n1', '../old', [null, 7]]) assert.equal(begin(none), null);
  for (const from of ['old', ['old'], ['absent', 'empty', 'old']]) assert.deepEqual(begin(from), REPORT);
  const ended = (end) => {
    begin('old');
    endReport(dir, { ...me, outcome: 'ok', ...end });
    return readReport(dir, 'claude', 'n1').last;
  };
  for (const kind of ['done', 'report']) assert.deepEqual(ended({ text: `[[status: ${kind} | 복원 완료]]` }), REPORT);
  assert.equal(ended({ text: '[[status: done | 고침]]', acted: true }).line, '고침');
  assert.equal(ended({ outcome: 'error' }).outcome, 'error');
  assert.equal(ended({ outcome: 'interrupted' }).outcome, 'interrupted');
  // Its own last report comes first.
  startReport(dir, { ...me, text: 'hi', owner, previous: 'old' });
  assert.equal(readReport(dir, 'claude', 'n1').last.outcome, 'interrupted');
  assert.deepEqual(readReport(dir, 'claude', 'old').last, REPORT);
});

test('/clear with a new id, the three hooks: a turn that only restores keeps the report of the conversation it replaced', () => {
  const dir = project();
  sessions(dir).create({ name: 'demo', context: '# demo\n\n방향', conversation_id: 'maker' });
  const REPORT = '[[status: report | 앞 보고]]',
    RESTORED = '복원했습니다.\n[[status: done | 복원 완료]]';
  const startFile = (host, id, value) => {
    const file = path.join(dir, '.head/state/start', `${host}-${id}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const check = (host, start, stop) => {
    const before = readReport(dir, host, 'a1').last;
    assert.equal(before.line, '앞 보고');
    start(IDLE_CLEAR_INPUT);
    assert.deepEqual(readReport(dir, host, 'a2').last, before, host);
    stop(RESTORED);
    assert.deepEqual(readReport(dir, host, 'a2').last, before, host);
    start('다음 일');
    stop('[[status: done | 새 일]]');
    assert.equal(readReport(dir, host, 'a2').last.line, '새 일', host);
  };
  // Claude: the app's process keeps its registry row, now with the new id.
  const begin = (id, source) => clean(claudeHook(dir, { hook_event_name: 'SessionStart', session_id: id, source }, 'session'));
  claudeOwner('a1');
  sessions(dir).load({ name: 'demo', conversation_id: 'a1' });
  begin('a1', 'startup');
  clean(claude.start(dir, 'a1'));
  clean(claude.stop(dir, 'a1', REPORT));
  claudeOwner('a2');
  begin('a2', 'clear');
  check('claude', (text) => clean(claude.start(dir, 'a2', text)), (text) => clean(claude.stop(dir, 'a2', text)));
  claudeOwner(null);
  // Codex: the client's start file names it; once that is gone, the connection does.
  sessions(dir, { host: 'codex' }).load({ name: 'demo', conversation_id: 'a1' });
  clean(codex.start(dir, 'a1'));
  clean(codex.stop(dir, 'a1', REPORT));
  const file = startFile('codex', 'a2', { previous: 'a1' });
  clean(codexHook(dir, 'session', { hook_event_name: 'SessionStart', session_id: 'a2', source: 'clear' }));
  const turn = [(text) => clean(codex.start(dir, 'a2', text)), (text) => clean(codex.stop(dir, 'a2', text))];
  check('codex', ...turn);
  fs.rmSync(file);
  fs.rmSync(reportPath(dir, 'codex', 'a2'));
  check('codex', ...turn);
  // Antigravity: the start file is read once, at the start; the conversation's record keeps it.
  const o = { data: fresh('agydata') };
  const answer = (text) => ({ transcriptPath: agyRows(dir, [userInput('hi'), { type: 'PLANNER_RESPONSE', content: text }]) });
  sessions(dir, { host: 'antigravity' }).load({ name: 'demo', conversation_id: 'a1' });
  clean(agy.start(dir, 'a1', 'hi', {}, o));
  clean(agy.stop(dir, 'a1', 'NO_TOOL_CALL', answer(REPORT), o));
  startFile('antigravity', 'a2', { previous: 'a1' });
  clean(agyHook(dir, { conversationId: 'a2', hookEventName: 'SessionStart' }, o));
  check(
    'antigravity',
    (text) => clean(agy.start(dir, 'a2', text, {}, o)),
    (text) => clean(agy.stop(dir, 'a2', 'NO_TOOL_CALL', answer(text), o)),
  );
});

test('the physical state beside the report: the owner kept after the end, the context size, the error in one line, compaction off', () => {
  const dir = project();
  const me = { host: 'claude', id: 'p1' };
  startReport(dir, { ...me, text: 'hi', owner: { pid: process.pid, start: processStart(process.pid) }, autoCompactOff: true });
  endReport(dir, { ...me, outcome: 'ok', text: '답', tokens: 976559, error: { at: Date.now() + 1, text: `a\n${'b'.repeat(300)}` }, autoCompactOff: true });
  const r = reportOf(dir, me);
  assert.deepEqual([r.alive, r.tokens, r.autoCompactOff, r.last.outcome], [true, 976559, true, 'error']);
  assert.equal(r.last.error.length, 160);
  assert.ok(r.last.error.startsWith('a b'));
  // The app gone after the turn ended.
  putReport(dir, 'claude', 'p2', { last: WAIT, owner: { pid: deadPid(), start: '1' }, tokens: null });
  assert.deepEqual([reportOf(dir, { host: 'claude', id: 'p2' }).alive, reportOf(dir, { host: 'claude', id: 'p2' }).tokens], [false, null]);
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

test('a member\'s turn end draws its board again; records held, a manager or a stranger: nothing', () => {
  const { dir } = tfWith([['가', 'c1']], { name: 'tfb' });
  const board = path.join(dir, '.head/tf/tfb/board.js');
  const drawn = (id) => {
    fs.writeFileSync(board, 'old');
    claudeOwner(id);
    clean(claude.start(dir, id));
    clean(claude.stop(dir, id, FOOTED));
    claudeOwner(null);
    return fs.readFileSync(board, 'utf8') !== 'old';
  };
  assert.equal(drawn('c1'), true);
  assert.match(fs.readFileSync(board, 'utf8'), /"kind":"wait"/);
  for (const id of ['m1', 'stranger']) assert.equal(drawn(id), false, id);
  const held = hold(path.join(dir, '.head/tf/.all'));
  assert.equal(drawn('c1'), false);
  held.release();
});
