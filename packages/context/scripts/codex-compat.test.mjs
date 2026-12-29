import { COURSE } from './test-env.mjs';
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
    const hook = codexHook(writer, 'start', start('w1', dir), env);
    assert.equal(hook.stderr, '');
    // `kind` came with 0.12.0: given to a writer that knows it.
    const { DEFINITIONS } = await load(writer, 'core/mcp.mjs');
    const kind = DEFINITIONS.find((t) => t.name === 'todo').inputSchema.properties.kind ? { kind: 'needs_decision' } : {};
    // So did `problem`, after 0.13.0, and the expected course after 0.14.0.
    const takes = DEFINITIONS.find((t) => t.name === 'branch').inputSchema.properties;
    const problem = { ...(takes.problem ? { problem: 'P' } : {}), ...(takes.course ? COURSE : {}) };
    const writes = server(
      writer,
      'codex-mcp.mjs',
      [
        codexCall('w1', 'setup', { action: 'setup' }),
        codexCall('w1', 'create', { name: 'demo', context: '# demo\n\nCROSS DIRECTION' }),
        codexCall('w1', 'branch', { action: 'create', branch: 'work', goal: 'work', ...problem }),
        codexCall('w1', 'save', {
          branch: 'work',
          summary: 'CROSS SUMMARY',
          history: 'CROSS BODY',
          next: 'CROSS NEXT',
          files: [],
        }),
        codexCall('w1', 'todo', { action: 'add', text: 'CROSS TODO', due: '2099-01-05', ...kind }),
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

    // The reader's Codex start hook: a new conversation placed by the start file gets the work context.
    const begun = codexHook(reader, 'start', start('r1', dir), env);
    assert.equal(begun.status, 0);
    assert.equal(begun.stderr, '');
    assert.doesNotMatch(begun.text, /넣지 못했습니다|시작 파일을 쓰지 못했습니다/);
    assert.ok(begun.text.startsWith('# HEAD Core'));
    assert.match(
      begun.text,
      /CROSS DIRECTION[\s\S]*이 대화의 작업 브랜치: work[\s\S]*CROSS SUMMARY[\s\S]*다음: CROSS NEXT/,
    );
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
        codexCall('r1', 'read', { action: 'map', name: 'demo', branch: 'main' }),
        codexCall('r1', 'read', { action: 'find', name: 'demo', branch: 'main', query: 'CROSS BODY' }),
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

// 0.10.0: the managed TF record (tf.json), the Antigravity presence's run and the Claude
// connection's client are written by one side and read by the other.
for (const [writer, reader, name] of [
  [SOURCE, CODEX_FOLDER, 'source writes, the Codex folder reads'],
  [CODEX_FOLDER, SOURCE, 'the Codex folder writes, the source reads'],
])
  test(`managed TF, presence run and client across releases: ${name}`, async () => {
    const dir = fresh();
    const W = await load(writer, 'core/tf.mjs'),
      R = await load(reader, 'core/tf.mjs');
    W.withTf(dir, (ctx) => {
      const { tf } = W.promote(ctx, { name: 'tfx', title: '교차', host: 'codex', id: 'mgr' });
      W.addMember(ctx, tf, { role: '작업', host: 'claude', id: 'mem', session: 's1', how: 'bound' });
    });
    assert.match(
      R.hookText(dir, { host: 'codex', id: 'mgr' }),
      /^# 관리 TF 관리자\n이 대화는 관리 TF '교차'\(tfx\)의 관리자다\./,
    );
    assert.match(R.hookText(dir, { host: 'claude', id: 'mem' }), /지금 관리자 주소: codex:mgr/);
    R.withTf(dir, (ctx) => R.boardLine(ctx, ctx.get('tfx'), 'row', { role: '작업', status: '끝남' }));
    assert.equal(W.allTfs(dir)[0].members[0].status, '끝남');
    // Presence run (Antigravity) as the writer's rule gives it, read by the reader's terminal check.
    const { runOf } = await load(writer, 'hosts/antigravity/process.mjs');
    const file = path.join(dir, '.head/state/presence/antigravity-a1.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ host: 'antigravity', conversation_id: 'a1', cwd: dir, pid: 0, run: runOf(['agy', '-p', 'x']) }),
    );
    const { readPresence } = await load(reader, 'hosts/antigravity/threads.mjs');
    const agy = await load(reader, 'hosts/antigravity/turn.mjs');
    assert.equal(agy.isTerminal(readPresence(dir, 'a1')), true);
    // A Claude conversation a client holds is never run from the command line, whoever wrote it.
    const { sessions: writerSessions } = await load(writer, 'core/sessions.mjs');
    writerSessions(dir, { host: 'claude' }).note('held', { entrypoint: 'sdk-cli', client: 'mobile-chat' });
    const claude = await load(reader, 'hosts/claude/turn.mjs');
    assert.equal(claude.isTerminal(dir, 'held'), false);
  });
