import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { runHook } from './hook-run.mjs';
import { sessions } from '../core/sessions.mjs';
import { callTool, FORK_WRITE_REFUSED } from '../core/mcp.mjs';
import { HOOK_BUDGET } from '../core/recovery.mjs';
import { readStart } from '../core/start.mjs';

// The short permanent memory (core/memory.mjs): limits and refusal, the line format, the scope
// switch (the variable, a start file's memory kept on the connection: Codex compact, Antigravity
// CHECKPOINT, /clear, the tool), fork writes, and the start texts it goes in.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const NOW = Date.parse('2026-12-19T03:00:00Z');
const TODAY = '2026-12-19';
const project = () => {
  const dir = fs.mkdtempSync(path.join(root, 'memory-'));
  fs.mkdirSync(path.join(dir, '.head'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ timezone: 'Asia/Seoul' }));
  sessions(dir, { host: 'codex' }).create({ name: 's1', context: '# s1\nMEMORY TEST', conversation_id: 'seed' });
  return dir;
};
const store = (dir, host = 'codex') => sessions(dir, { host, now: () => NOW });
const globalFile = (dir) => path.join(dir, '.head/memory.md');
const sessionFile = (dir, name = 's1') => path.join(dir, '.head/sessions', name, 'memory.md');
const write = (file, lines) => fs.writeFileSync(file, lines.join('\n') + '\n');
const item = (n, text, date = TODAY) => `- [m${n}] ${date} · ${text} · 근거: 사용자 "원문"`;
// Lines of exactly `length` code points.
const sized = (n, length, date = TODAY) => {
  const bare = item(n, '', date).length;
  return item(n, 'x'.repeat(length - bare), date);
};
const withEnv = (value, fn) => {
  const before = process.env.HEAD_CONTEXT_MEMORY;
  process.env.HEAD_CONTEXT_MEMORY = value;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.HEAD_CONTEXT_MEMORY;
    else process.env.HEAD_CONTEXT_MEMORY = before;
  }
};
const GLOBAL = /## 전체 기억/,
  SESSION = /## 작업 세션 기억: s1/;

test('limits: over each limit of either layer the add is refused (Memory Full) with the list and the file unchanged', () => {
  const dir = project(),
    s = store(dir);
  const add = (scope, text) => s.memory({ action: 'add', scope, text, evidence: 'e', conversation_id: 'seed' });
  const full = (scope, text, limit) => {
    const file = scope === 'global' ? globalFile(dir) : sessionFile(dir);
    const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
    assert.throws(
      () => add(scope, text),
      (e) =>
        e.message.startsWith(`Memory Full: ${scope === 'global' ? '전체 기억' : '작업 세션 기억'}의 ${limit} 상한`) &&
        e.message.includes(scope === 'global' ? '\n\n## 전체 기억 (' : '\n\n## 작업 세션 기억: s1 ('),
    );
    assert.deepEqual(fs.existsSync(file) ? fs.readFileSync(file) : null, before);
  };
  for (let i = 1; i <= 12; i++) add('session', `item ${i}`);
  full('session', 'one more', '항목 수 12개');
  for (let i = 1; i <= 8; i++) add('global', `item ${i}`);
  full('global', 'one more', '항목 수 8개');
  // Totals and per-item limits on fresh files.
  fs.rmSync(sessionFile(dir));
  fs.rmSync(globalFile(dir));
  full('session', 'x'.repeat(300), '항목당 300자');
  for (let i = 1; i <= 9; i++) add('session', 'x'.repeat(240));
  full('session', 'x'.repeat(240), '총 2,500자');
  add('global', 'y');
  full('global', 'y'.repeat(250), '항목당 250자');
  for (let i = 1; i <= 5; i++) add('global', 'y'.repeat(200));
  full('global', 'y'.repeat(200), '총 1,200자');
});

test('limits: a file a person put over the limit goes in up to it with one line, and add is refused; an over-long line is not counted', () => {
  const dir = project(),
    s = store(dir);
  write(sessionFile(dir), [...Array.from({ length: 13 }, (_, i) => item(i + 1, `hand ${i + 1}`)), sized(14, 301)]);
  const part = s.memoryPart({ conversation_id: 'seed', session: 's1' });
  assert.match(part, /## 작업 세션 기억: s1 \(12\/12\)/);
  assert.match(part, /hand 12 ·/);
  assert.doesNotMatch(part, /hand 13 ·|\[m14\]/);
  assert.match(part, /\(상한 밖 1개 — memory list\)/);
  assert.throws(() => s.memory({ action: 'add', text: 't', evidence: 'e', conversation_id: 'seed' }), {
    message: /^Memory Full: 작업 세션 기억의 항목 수 12개/,
  });
  const list = s.memory({ action: 'list', conversation_id: 'seed' });
  assert.match(list, /^## 작업 세션 기억: s1 \(13\/12 · /);
  assert.match(list, /hand 13 ·/);
  assert.match(list, /\(상한 밖 1개\)/);
  assert.match(list, /\(형식이 맞지 않거나 항목당 상한을 넘어 넣지 않는 줄 1개\)/);
});

test('format: the line written, evidence required, removed IDs not reused (with or without the ID line), other lines kept, stale marks', () => {
  const dir = project(),
    s = store(dir);
  const add = (text, evidence = '사용자 "원문"') =>
    s.memory({ action: 'add', text, evidence, conversation_id: 'seed' });
  assert.match(add('first\n  line'), /^작업 세션 's1' 기억에 더했습니다: \[m1\]\n\n## 작업 세션 기억: s1 \(1\/12 · /);
  assert.deepEqual(fs.readFileSync(sessionFile(dir), 'utf8').split('\n'), [
    '<!-- head-context memory · next 2 -->',
    `- [m1] ${TODAY} · first line · 근거: 사용자 "원문"`,
    '',
  ]);
  assert.throws(() => add('no evidence', '  '), {
    message: /^add에는 text\(내용\)와 evidence\(근거\)가 필요합니다\.$/,
  });
  add('second');
  assert.match(s.memory({ action: 'remove', id: 'm2', conversation_id: 'seed' }), /^지웠습니다: \[m2\]/);
  assert.match(add('third'), /\[m3\]/);
  assert.throws(() => s.memory({ action: 'remove', id: 'm9', conversation_id: 'seed' }), {
    message: /^\[m9\]이 없습니다\.\n\n## /,
  });
  // No ID line: the largest ID removed is still not used again; a line out of format stays.
  write(sessionFile(dir), ['# 손으로 쓴 머리', item(1, 'a'), item(2, 'b'), item(3, 'c')]);
  s.memory({ action: 'remove', id: 'm3', conversation_id: 'seed' });
  assert.match(add('d'), /\[m4\]/);
  const lines = fs.readFileSync(sessionFile(dir), 'utf8').split('\n');
  assert.equal(lines[0], '<!-- head-context memory · next 5 -->');
  assert.ok(lines.includes('# 손으로 쓴 머리'));
  assert.equal(lines.filter((l) => l.startsWith('- [m3]')).length, 0);
  // More than 45 days old: the number of days after the line.
  write(sessionFile(dir), [item(1, 'old', '2026-11-03'), item(2, 'edge', '2026-11-04')]);
  const part = s.memoryPart({ conversation_id: 'seed', session: 's1' });
  assert.ok(part.includes(`${item(1, 'old', '2026-11-03')} (46일 지남)`));
  assert.ok(part.split('\n').includes(item(2, 'edge', '2026-11-04')));
});

test('scope: HEAD_CONTEXT_MEMORY session keeps the project layer out and refuses it; none puts nothing in and refuses all; unknown is session', () => {
  const dir = project(),
    s = store(dir);
  write(globalFile(dir), [item(1, 'GLOBAL-MARK')]);
  write(sessionFile(dir), [item(1, 'SESSION-MARK')]);
  const part = () => s.memoryPart({ conversation_id: 'seed', session: 's1' });
  const tool = (action, scope) =>
    s.memory({ action, scope, text: 't', evidence: 'e', id: 'm1', conversation_id: 'seed' });
  assert.match(part(), GLOBAL);
  assert.match(part(), SESSION);
  for (const value of ['session', 'off']) {
    withEnv(value, () => {
      assert.doesNotMatch(part(), GLOBAL);
      assert.match(part(), SESSION);
      for (const action of ['add', 'list', 'remove'])
        assert.throws(() => tool(action, 'global'), {
          message: /^이 대화는 전체 기억을 읽거나 고치지 않습니다\(범위: session\)\.$/,
        });
      assert.match(tool('list', 'session'), SESSION);
    });
  }
  withEnv('none', () => {
    assert.equal(part(), '');
    for (const scope of ['session', 'global'])
      assert.throws(() => tool('list', scope), {
        message: /^이 대화는 기억을 읽거나 고치지 않습니다\(범위: none\)\.$/,
      });
  });
});

// A start file's memory, recorded on the connection: the paths that read no start file.
const codexScript = path.resolve('scripts/codex-hook.mjs');
const codexStart = (dir, data, id, source, part = 'start') => {
  const r = spawnSync(process.execPath, [codexScript, part], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: id, source, cwd: dir }),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, HEAD_CONTEXT_CODEX_DATA: data },
    encoding: 'utf8',
  });
  assert.equal(r.stderr, '');
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
};
const startFile = (dir, host, id, value) => {
  fs.mkdirSync(path.join(dir, '.head/state/start'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.head/state/start', `${host}-${id}.json`), JSON.stringify(value));
};
const tools = (script, env, meta, args) => {
  const r = spawnSync(process.execPath, [path.resolve('scripts', script)], {
    input:
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { _meta: meta, name: 'memory', arguments: args },
      }) + '\n',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    encoding: 'utf8',
  });
  const { result } = JSON.parse(r.stdout.trim().split('\n').at(-1));
  return { error: Boolean(result.isError), text: result.content[0].text };
};
// Refused with no list: by the scope, or (a task's write) by the fork refusal before it.
const scoped = (got, fork = false) => {
  assert.equal(got.error, true);
  assert.equal(got.text, fork ? FORK_WRITE_REFUSED : '이 대화는 전체 기억을 읽거나 고치지 않습니다(범위: session).');
};
const marked = (dir) => {
  write(globalFile(dir), [item(1, 'GLOBAL-MARK')]);
  write(sessionFile(dir), [item(1, 'SESSION-MARK')]);
};

test('scope B1, Codex: memory "session" from the start file holds after compact, through a /clear (previous), and on the tool', () => {
  const dir = project(),
    data = fs.mkdtempSync(path.join(root, 'memory-codex-'));
  marked(dir);
  const s = store(dir);
  startFile(dir, 'codex', 'k0', { session: 's1' });
  const control = codexStart(dir, data, 'k0', 'startup');
  assert.match(control, GLOBAL);
  startFile(dir, 'codex', 'k1', { session: 's1', memory: 'session' });
  for (const source of ['startup', 'compact']) {
    const out = codexStart(dir, data, 'k1', source);
    assert.doesNotMatch(out, GLOBAL, source);
    assert.match(out, SESSION, source);
  }
  startFile(dir, 'codex', 'k2', { session: 's1', previous: 'k1' });
  for (const source of ['clear', 'compact']) {
    const out = codexStart(dir, data, 'k2', source);
    assert.doesNotMatch(out, GLOBAL, source);
    assert.match(out, SESSION, source);
  }
  assert.equal(s.connection('k2').memory, 'session');
  assert.equal(s.connection('k0').memory, undefined);
  // A value not known is session; the start file's session still places the conversation.
  startFile(dir, 'codex', 'k3', { session: 's1', memory: 'bogus' });
  assert.deepEqual(readStart(dir, 'k3', 'codex'), { session: 's1', memory: 'session' });
  const bogus = codexStart(dir, data, 'k3', 'startup');
  assert.match(bogus, /# 작업 세션: s1/);
  assert.doesNotMatch(bogus, GLOBAL);
  const env = { HEAD_CONTEXT_CODEX_DATA: data };
  for (const meta of [
    { threadId: 'k2', sessionId: 'k2' },
    { threadId: 'sub-1', sessionId: 'k2' },
  ])
    for (const action of ['list', 'add'])
      scoped(
        tools('codex-mcp.mjs', env, meta, { action, scope: 'global', text: 't', evidence: 'e' }),
        action === 'add' && meta.threadId !== 'k2',
      );
  assert.equal(
    tools('codex-mcp.mjs', env, { threadId: 'k0', sessionId: 'k0' }, { action: 'list', scope: 'global' }).error,
    false,
  );
});

test('scope B1, Antigravity: memory "session" holds at the CHECKPOINT restore, through a /clear (previous), and on the tool', () => {
  const dir = project(),
    data = fs.mkdtempSync(path.join(root, 'memory-agy-'));
  marked(dir);
  const file = path.join(dir, 'transcript.jsonl');
  const rows = [
    {
      step_index: 0,
      type: 'USER_INPUT',
      content: '<USER_REQUEST>\nhi\n</USER_REQUEST>',
      source: 'USER_EXPLICIT',
      status: 'DONE',
      created_at: '2026-12-19T00:00:00Z',
    },
  ];
  const save = () => fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  save();
  const hook = (id, input = {}) => {
    const r = spawnSync(process.execPath, ['scripts/antigravity-hook.mjs'], {
      input: JSON.stringify({
        conversationId: id,
        cwd: dir,
        hookEventName: 'PreInvocation',
        invocationNum: 0,
        transcriptPath: file,
        ...input,
      }),
      env: { ...process.env, PLUGIN_DATA: data },
      encoding: 'utf8',
    });
    assert.equal(r.stderr, '');
    return r.stdout ? JSON.parse(r.stdout).injectSteps.map((x) => x.systemMessage.systemMessage) : [];
  };
  startFile(dir, 'antigravity', 'a0', { session: 's1' });
  assert.match(hook('a0', { hookEventName: 'SessionStart' }).join('\n'), GLOBAL);
  startFile(dir, 'antigravity', 'a1', { session: 's1', memory: 'session' });
  const started = hook('a1', { hookEventName: 'SessionStart' });
  assert.doesNotMatch(started.join('\n'), GLOBAL);
  // The memory is a step of its own, after the work session part.
  const at = started.findIndex((t) => t.startsWith('# 기억\n'));
  assert.ok(at > 0 && started[at - 1].startsWith('# 작업 세션: s1'));
  assert.match(started[at], SESSION);
  rows.push({
    step_index: 1,
    type: 'CHECKPOINT',
    content: '# Resuming',
    source: 'SYSTEM',
    status: 'DONE',
    created_at: '2026-12-19T00:01:00Z',
  });
  save();
  const restored = hook('a1').join('\n');
  assert.match(restored, /# 작업 세션: s1/);
  assert.doesNotMatch(restored, GLOBAL);
  assert.match(restored, SESSION);
  startFile(dir, 'antigravity', 'a2', { session: 's1', previous: 'a1' });
  const cleared = hook('a2', { hookEventName: 'SessionStart' }).join('\n');
  assert.doesNotMatch(cleared, GLOBAL);
  assert.match(cleared, SESSION);
  assert.equal(store(dir, 'antigravity').connection('a2').memory, 'session');
  rows.push({ ...rows[1], step_index: 2, created_at: '2026-12-19T00:02:00Z' });
  save();
  const after = hook('a2').join('\n');
  assert.match(after, /# 작업 세션: s1/);
  assert.doesNotMatch(after, GLOBAL);
  assert.match(after, SESSION);
  const env = { PLUGIN_DATA: data };
  const meta = (id, rootId = id) => ({
    'antigravity.google/conversation_id': id,
    'antigravity.google/root_conversation_id': rootId,
  });
  for (const m of [meta('a2'), meta('sub', 'a2')])
    for (const action of ['list', 'add'])
      scoped(
        tools('antigravity-mcp.mjs', env, m, { action, scope: 'global', text: 't', evidence: 'e' }),
        action === 'add' && m['antigravity.google/conversation_id'] === 'sub',
      );
  assert.equal(tools('antigravity-mcp.mjs', env, meta('a0'), { action: 'list', scope: 'global' }).error, false);
});

test('fork writes: a task inside the conversation or a program-run one may list but not add or remove', () => {
  const dir = project(),
    s = store(dir, 'claude');
  s.load({ name: 's1', conversation_id: 'c1' });
  for (const [agent, readOnly] of [
    ['agent-1', false],
    [undefined, true],
  ]) {
    const args = (a) => ({ ...a, ...(agent ? { agent_id: agent } : {}) });
    for (const a of [
      { action: 'add', text: 't', evidence: 'e' },
      { action: 'remove', id: 'm1' },
    ])
      assert.throws(() => callTool(s, 'memory', args(a), 'c1', dir, readOnly), { message: FORK_WRITE_REFUSED });
    assert.match(callTool(s, 'memory', args({ action: 'list' }), 'c1', dir, readOnly), SESSION);
  }
  assert.equal(fs.existsSync(sessionFile(dir)), false);
});

// Both layers full, every item more than 100 days old: the largest block.
const fill = (count, total, per, date) => {
  const out = [];
  let left = total;
  for (let i = 1; i <= count; i++) {
    const want = Math.min(per, Math.floor(left / (count - i + 1)));
    out.push(sized(i, want, date));
    left -= want;
  }
  return out;
};
const claudeText = (out) => (out ? JSON.parse(out).hookSpecificOutput.additionalContext : '');
const claude = (dir, part, id = 'cl1') =>
  claudeText(
    runHook(
      { hook_event_name: 'SessionStart', session_id: id, source: 'startup', cwd: dir },
      { env: { CLAUDE_PROJECT_DIR: dir, HEAD_CONTEXT_SESSION: 's1' }, part },
    ),
  );

test('start texts: Claude memory output whole within the cap, the session output unchanged; Codex between session and context; load only', () => {
  const dir = project();
  assert.equal(claude(dir, 'memory', 'none-1'), '');
  const sessionBefore = claude(dir, 'session', 'same-1');
  const old = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
  const g = fill(8, 1200, 250, old),
    s = fill(12, 2500, 300, old);
  write(globalFile(dir), g);
  write(sessionFile(dir), s);
  const block = claude(dir, 'memory');
  assert.ok(block.length <= HOOK_BUDGET, `${block.length}`);
  for (const line of [...g, ...s]) assert.ok(block.includes(`${line} (`), line.slice(0, 20));
  assert.match(block, /^# 기억\n/);
  assert.match(block, /## 전체 기억 \(8\/8\)[\s\S]*## 작업 세션 기억: s1 \(12\/12\)/);
  assert.equal(claude(dir, 'session', 'same-2').replaceAll('same-2', 'same-1'), sessionBefore);
  // Codex: one start text, the memory after the work session part and before the context.
  const data = fs.mkdtempSync(path.join(root, 'memory-codex-'));
  const seed = store(dir);
  seed.branch({ action: 'create', branch: 'work', goal: 'work', problem: 'P', ...COURSE, conversation_id: 'seed' });
  seed.save({ branch: 'work', files: [], summary: 'S1', history: 'B1', next: 'N1', conversation_id: 'seed' });
  startFile(dir, 'codex', 'k1', { session: 's1', branch: 'work' });
  const whole = codexStart(dir, data, 'k1', 'startup');
  const at = (re) => whole.search(re);
  assert.ok(at(/# 작업 세션: s1/) < at(/\n# 기억\n/));
  const context = codexStart(dir, data, 'k1', 'startup', 'context');
  assert.ok(context && at(/\n# 기억\n/) < whole.indexOf(context));
  assert.equal(
    codexStart(dir, data, 'k1', 'startup', 'memory'),
    whole.slice(at(/\n# 기억\n/) + 1, whole.indexOf(context) - 2),
  );
  // The load tool's answer: the work session's layer only; create and branch create carry none.
  const st = store(dir);
  const loaded = st.load({ name: 's1', conversation_id: 'L1' });
  assert.match(loaded, SESSION);
  assert.doesNotMatch(loaded, GLOBAL);
  assert.doesNotMatch(
    st.branch({ action: 'create', branch: 'b1', goal: 'b1', problem: 'P', ...COURSE, conversation_id: 'L1' }),
    /# 기억/,
  );
  assert.doesNotMatch(st.create({ name: 's2', context: '# s2\nx', conversation_id: 'L2' }), /# 기억/);
});
