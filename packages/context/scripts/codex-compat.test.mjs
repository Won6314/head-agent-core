import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SOURCE, CODEX_FOLDER, codexHook, server, codexCall, claudeCall, answer } from './codex-tree.mjs';
import { runHook } from './hook-run.mjs';

// Codex users run the Codex folder of the last Codex release while Claude Code and Antigravity
// run the source package of the newest release (build-codex.mjs). Both write and read the same
// project records. A release that changes what they share — the .head state files, the record
// index, the start file, presence and inbox — must go to Codex too: here each side writes them
// with its own code and the other side reads them with its own.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = () => fs.mkdtempSync(path.join(root, 'cxc-'));
const load = (tree, file) => import(pathToFileURL(path.join(tree, file)));
const graphVersion = (tree) =>
  /const VERSION = (\d+);/.exec(fs.readFileSync(path.join(tree, 'core/graph.mjs'), 'utf8'))[1];
const start = (id, cwd, extra = {}) => ({
  hook_event_name: 'SessionStart',
  session_id: id,
  source: 'startup',
  cwd,
  ...extra,
});

test('shared record index version: the source and the Codex folder agree', () => {
  assert.equal(graphVersion(CODEX_FOLDER), graphVersion(SOURCE));
});

// writer: the tree that writes the records, start file, presence and inbox; reader: the other.
for (const [writer, reader, name] of [
  [SOURCE, CODEX_FOLDER, 'source writes, the Codex folder reads'],
  [CODEX_FOLDER, SOURCE, 'the Codex folder writes, the source reads'],
])
  test(`shared records across releases: ${name}`, async () => {
    const dir = fresh(),
      data = fresh(),
      env = { HEAD_CONTEXT_CODEX_DATA: data };
    // Records and index: a Codex conversation of the writer sets up, creates, branches, saves, adds a todo.
    const hook = codexHook(writer, 'session', start('w1', dir), env);
    assert.equal(hook.stderr, '');
    const writes = server(
      writer,
      'codex-mcp.mjs',
      [
        codexCall('w1', 'setup', { action: 'setup' }),
        codexCall('w1', 'create', { name: 'demo', context: '# demo\n\nCROSS DIRECTION' }),
        codexCall('w1', 'branch', { action: 'create', branch: 'work' }),
        codexCall('w1', 'save', { summary: 'CROSS SUMMARY', history: 'CROSS BODY', next: 'CROSS NEXT' }),
        codexCall('w1', 'todo', { action: 'add', text: 'CROSS TODO' }),
      ],
      env,
    );
    writes.forEach(answer);
    // A Claude conversation of the writer starts too (its connection record).
    runHook(start('c1', dir), { env: { CLAUDE_PROJECT_DIR: dir }, part: 'session' });
    // Start file as a client writes it, presence and a waiting message with the writer's code.
    fs.mkdirSync(path.join(dir, '.head/state/start'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.head/state/start/codex-r1.json'),
      JSON.stringify({ session: 'demo', branch: 'work' }),
    );
    const { queue, readPresence } = await load(writer, 'hosts/codex/threads.mjs');
    queue(dir, 'r1', { from: 'claude:c1', text: 'CROSS MESSAGE' });

    // The reader's Codex hooks: a new conversation placed by the start file gets the work context.
    const parts = Object.fromEntries(
      ['core', 'session', 'context'].map((p) => {
        const r = codexHook(reader, p, start('r1', dir), env);
        assert.equal(r.status, 0, p);
        assert.equal(r.stderr, '', p);
        assert.doesNotMatch(r.text, /넣지 못했습니다|시작 파일을 쓰지 못했습니다/, p);
        return [p, r.text];
      }),
    );
    assert.ok(parts.core.startsWith('# HEAD Core'));
    assert.match(parts.session, /CROSS DIRECTION[\s\S]*이 대화의 작업 브랜치: work/);
    assert.match(parts.context, /CROSS SUMMARY[\s\S]*다음: CROSS NEXT/);
    const inbox = codexHook(reader, 'inbox', { hook_event_name: 'UserPromptSubmit', session_id: 'r1', cwd: dir }, env);
    assert.equal(inbox.stderr, '');
    assert.match(inbox.text, /CROSS MESSAGE/);
    // The reader's own presence of r1 is readable by the writer's code.
    assert.equal(readPresence(dir, 'r1')?.conversation_id, 'r1');

    // The reader's Codex tool server reads the writer's records and index.
    const [list, loaded, map, found, todo, conversations] = server(
      reader,
      'codex-mcp.mjs',
      [
        codexCall('r1', 'list'),
        codexCall('r1', 'load', { name: 'demo', branch: 'work' }),
        codexCall('r1', 'read', { action: 'map', name: 'demo' }),
        codexCall('r1', 'read', { action: 'find', name: 'demo', query: 'CROSS BODY' }),
        codexCall('r1', 'todo', { action: 'list', name: 'demo' }),
        codexCall('r1', 'conversations'),
      ],
      env,
    ).map(answer);
    assert.match(list, /demo/);
    assert.match(loaded, /CROSS DIRECTION/);
    assert.match(map, /CROSS SUMMARY/);
    assert.match(found, /CROSS SUMMARY|CROSS BODY/);
    assert.match(todo, /CROSS TODO/);
    assert.equal(typeof conversations, 'string');

    // The source's Claude side reads what either wrote (Claude Code runs the source package only).
    const [claudeList, claudeLoad, claudeRead] = server(
      SOURCE,
      'mcp.mjs',
      [
        claudeCall('c1', 'list'),
        claudeCall('c1', 'load', { name: 'demo', branch: 'work' }),
        claudeCall('c1', 'read', { action: 'recent', name: 'demo', branch: 'work' }),
      ],
      { CLAUDE_PROJECT_DIR: dir },
    ).map(answer);
    assert.match(claudeList, /demo/);
    assert.match(claudeLoad, /CROSS DIRECTION/);
    assert.match(claudeRead, /CROSS BODY/);
    const context = runHook(start('c1', dir, { source: 'compact' }), {
      env: { CLAUDE_PROJECT_DIR: dir },
      part: 'context',
    });
    assert.match(JSON.parse(context).hookSpecificOutput.additionalContext, /CROSS SUMMARY/);
  });
