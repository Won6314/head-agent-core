import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  INSTRUCTIONS,
  instructionsFor,
  APP_INSTRUCTIONS,
  DEFINITIONS,
  SUBAGENT_NOTICE,
  FORK_WRITE_REFUSED,
} from '../core/mcp.mjs';

// The app tools each app's own instructions name; the shared text names none of them.
const TOOLS = {
  claude: [/SendMessage/, /subagent_type/, /Agent tool/],
  codex: [/spawn_agent/, /fork_turns/, /send_message_to_thread/, /\bsend\(/],
};
const none = (text, patterns, what) => {
  for (const p of patterns) assert.doesNotMatch(text, p, `${what}: ${p}`);
};
const skill = fs.readFileSync(new URL('../skills/start-job/SKILL.md', import.meta.url), 'utf8');
// What one app's server says at the start and lists as its tools.
const server = (script, env) => {
  const r = spawnSync(process.execPath, [path.resolve('scripts', script)], {
    input:
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ]
        .map((m) => JSON.stringify(m))
        .join('\n') + '\n',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    encoding: 'utf8',
  });
  const [init, list] = r.stdout
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  return { instructions: init.result.instructions, tools: list.result.tools.map((t) => JSON.stringify(t)).join('\n') };
};

test('shared instructions, the start-job skill and the shared notices name no app tool', () => {
  const all = [...TOOLS.claude, ...TOOLS.codex];
  none(INSTRUCTIONS, all, 'shared instructions');
  none(skill, all, 'start-job');
  none(SUBAGENT_NOTICE, all, 'subagent notice');
  none(FORK_WRITE_REFUSED, all, 'write refused');
  none(DEFINITIONS.map((d) => JSON.stringify(d)).join('\n'), all, 'shared tool descriptions');
  assert.match(skill, /Tools in this app/);
});

test("each app reads the shared part and its own part, never the other app's tools", () => {
  const dir = fs.mkdtempSync(path.join(process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir(), 'instr-'));
  const claude = server('mcp.mjs', { CLAUDE_PROJECT_DIR: dir });
  assert.equal(claude.instructions, instructionsFor('claude'));
  assert.ok(claude.instructions.startsWith(INSTRUCTIONS));
  assert.ok(claude.instructions.endsWith(APP_INSTRUCTIONS.claude));
  assert.match(claude.instructions, /SendMessage\(to: <recipient>\)/);
  assert.match(claude.instructions, /subagent_type "fork"/);
  none(claude.instructions + claude.tools, TOOLS.codex, 'Claude');
  const codex = server('codex-mcp.mjs', { HEAD_CONTEXT_CODEX_DATA: dir });
  assert.equal(codex.instructions, instructionsFor('codex'));
  const hook = spawnSync(process.execPath, [path.resolve('scripts/codex-hook.mjs'), 'instructions'], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'i1', source: 'startup', cwd: dir }),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, HEAD_CONTEXT_CODEX_DATA: dir },
    encoding: 'utf8',
  });
  assert.equal(JSON.parse(hook.stdout).hookSpecificOutput.additionalContext, instructionsFor('codex'));
  assert.match(codex.instructions, /send\(threadId: <recipient>, prompt\)/);
  assert.match(codex.instructions, /fork_turns "all"/);
  none(codex.instructions + codex.tools, TOOLS.claude, 'Codex');
});

// 2026-12-18 Antigravity default fork: the native swarm fork (verified in agy 1.6.0: same-turn reply,
// inherited context, no MCP servers inside the fork). Only Antigravity's own part names it.
test('Antigravity names its native swarm fork; the shared part and the other apps do not', () => {
  const ag = instructionsFor('antigravity');
  assert.ok(ag.startsWith(INSTRUCTIONS));
  assert.ok(ag.endsWith(APP_INSTRUCTIONS.antigravity));
  assert.match(APP_INSTRUCTIONS.antigravity, /- Fork \(calling a subagent so that it takes over this conversation's context\): swarm with action "add", fork "coordinator"/);
  assert.match(APP_INSTRUCTIONS.antigravity, /wait for the reply within the same turn \(schedule, then read_board\)/);
  assert.match(APP_INSTRUCTIONS.antigravity, /no MCP servers; MCP-dependent work stays in this conversation or goes to an agent\./);
  none(INSTRUCTIONS + skill + APP_INSTRUCTIONS.claude + APP_INSTRUCTIONS.codex, [/\bswarm\b/, /read_board/], 'not Antigravity');
});

// 2026-12 read tool: Claude Code loads read upfront instead of behind tool search; the same
// server code answers in every app, and an upfront description is cut at 4,096 characters.
test('only read carries _meta anthropic/alwaysLoad, in each app server; its description fits 4,096 characters', () => {
  const dir = fs.mkdtempSync(path.join(process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir(), 'upfront-'));
  for (const [script, env] of [
    ['mcp.mjs', { CLAUDE_PROJECT_DIR: dir }],
    ['codex-mcp.mjs', { HEAD_CONTEXT_CODEX_DATA: dir }],
    ['antigravity-mcp.mjs', { PLUGIN_DATA: dir }],
  ]) {
    const r = spawnSync(process.execPath, [path.resolve('scripts', script)], {
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
      encoding: 'utf8',
    });
    const tools = JSON.parse(r.stdout.trim()).result.tools;
    assert.deepEqual(
      tools.filter((t) => t._meta).map((t) => [t.name, t._meta]),
      [['read', { 'anthropic/alwaysLoad': true }]],
      script,
    );
  }
  assert.ok(DEFINITIONS.find((d) => d.name === 'read').description.length <= 4096);
});

// Claude Code 2.1.352 cuts a tool server's instructions after 4,096 UTF-16 units (measured 12-18; JS length counts
// the same units). Codex and Antigravity take them from the start hook, far above that.
const INSTRUCTIONS_CAP = 3800;
test('every app reads its instructions whole: shared part + its own part under the smallest measured cap', () => {
  for (const host of Object.keys(APP_INSTRUCTIONS)) {
    const n = instructionsFor(host).length;
    assert.ok(
      n <= INSTRUCTIONS_CAP,
      `${host}: 서버 안내문 ${n}자 > ${INSTRUCTIONS_CAP}자. Claude Code는 4,096자 뒤를 잘라 앱 부분이 모델에 닿지 않습니다. 늘린 문장을 줄이거나, 도구 설명·start-job에 이미 있는 내용은 공용 부분에서 빼세요.`,
    );
  }
});
