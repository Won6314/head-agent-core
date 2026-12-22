import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { SOURCE, CODEX_FOLDER, codexHook, server, codexCall, answer } from './codex-tree.mjs';

// The Codex install folder (packages/context-codex) is generated from a recorded source commit
// by build-codex.mjs; these run what Codex runs, from that folder itself.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = () => fs.mkdtempSync(path.join(root, 'cxf-'));
const manifest = JSON.parse(fs.readFileSync(path.join(CODEX_FOLDER, '.codex-plugin/plugin.json'), 'utf8'));
const files = fs
  .readdirSync(CODEX_FOLDER, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) =>
    path
      .relative(CODEX_FOLDER, path.join(e.parentPath ?? e.path, e.name))
      .split(path.sep)
      .join('/'),
  );

test('Codex folder: build-codex --check — the folder is what its recorded source commit builds', () => {
  const r = spawnSync(process.execPath, [path.join(SOURCE, 'scripts/build-codex.mjs'), '--check'], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`Codex 판 ${manifest.version.replace(/\./g, '\\.')}`));
});

test('Codex folder: its tool server starts, gives its own manifest version and its own tools', async () => {
  const { DEFINITIONS } = await import(pathToFileURL(path.join(CODEX_FOLDER, 'core/mcp.mjs')));
  const data = fresh();
  const [init, list, call] = server(
    CODEX_FOLDER,
    'codex-mcp.mjs',
    [
      { method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { method: 'tools/list' },
      codexCall('nobody', 'list'),
    ],
    { HEAD_CONTEXT_CODEX_DATA: data },
  );
  assert.deepEqual(init.result.serverInfo, { name: 'head-context', version: manifest.version });
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    [...DEFINITIONS.map((t) => t.name), 'send'],
  );
  assert.equal(call.result.isError, true);
  assert.match(call.result.content[0].text, /시작 훅이 돌지 않았습니다/);
});

test('Codex folder: each of the hooks Codex runs from it finishes without an error', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(CODEX_FOLDER, 'hooks/codex-hooks.json'), 'utf8')).hooks;
  const runs = Object.entries(hooks).flatMap(([event, groups]) =>
    groups.flatMap((g) => g.hooks.map((h) => [event, h.command.split(' ').at(-1)])),
  );
  assert.equal(runs.length, 4);
  const dir = fresh(),
    data = fresh(),
    env = { HEAD_CONTEXT_CODEX_DATA: data };
  // A first conversation registers and runs the first-run setup, so the core hook has the core to give.
  codexHook(CODEX_FOLDER, 'session', { hook_event_name: 'SessionStart', session_id: 't0', cwd: dir }, env);
  answer(server(CODEX_FOLDER, 'codex-mcp.mjs', [codexCall('t0', 'setup', { action: 'setup' })], env)[0]);
  const got = {};
  for (const [event, part] of runs) {
    const input = { hook_event_name: event, session_id: 't1', source: 'startup', cwd: dir, prompt: 'hi' };
    if (event === 'SubagentStart') Object.assign(input, { agent_id: 'a1', agent_type: 'default' });
    const r = codexHook(CODEX_FOLDER, part, input, env);
    assert.equal(r.status, 0, `${event} ${part}`);
    assert.equal(r.stderr, '', `${event} ${part}`);
    assert.doesNotMatch(r.text, /넣지 못했습니다/, `${event} ${part}`);
    got[part] = r.text;
  }
  assert.deepEqual(Object.keys(got), ['start', 'inbox', 'subagent', 'stop']);
  assert.equal(got.stop, '');
  const core = fs.readFileSync(path.join(CODEX_FOLDER, 'instructions/HEAD_CORE.md'), 'utf8').trimEnd();
  assert.ok(got.start.startsWith(`${core}\n\n`));
  assert.ok(got.start.indexOf('Tools in this app (Codex)') > core.length);
  assert.ok(got.start.indexOf('작업 세션에 연결되지 않았습니다') > got.start.indexOf('Tools in this app (Codex)'));
  assert.ok(fs.existsSync(path.join(data, 'threads', 't1.json')));
});

test('Codex folder: only what Codex runs or reads — no README, Claude manifest, tests or fixtures', () => {
  for (const file of files) {
    assert.doesNotMatch(
      file,
      /(^|\/)README|\.test\.mjs$|(^|\/)fixtures\/|^\.claude-plugin\/|tsconfig|prettierrc/,
      file,
    );
    assert.notEqual(file, 'hooks/hooks.json');
    assert.notEqual(file, 'plugin.json');
  }
  for (const needed of [
    '.codex-plugin/plugin.json',
    '.codex-mcp.json',
    'hooks/codex-hooks.json',
    'instructions/HEAD_CORE.md',
    'scripts/codex-hook.mjs',
    'scripts/codex-mcp.mjs',
    'hosts/codex/query.mjs',
    'hosts/codex/trust.mjs',
    'scripts/tf.mjs',
    'scripts/app-turn.mjs',
    'scripts/migrate-single-history.mjs',
    'instructions/TF_MANAGER.md',
    'assets/tf-board.html',
    'skills/tf-manager/SKILL.md',
  ])
    assert.ok(files.includes(needed), needed);
  assert.equal(fs.existsSync(path.join(CODEX_FOLDER, 'packages')), false);
});
