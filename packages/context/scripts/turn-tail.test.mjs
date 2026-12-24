import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import { fold, growth, beginTurn, endTurn, markSaved, tailFile } from '../core/turn-tail.mjs';
import { pruneReports } from '../core/self-report.mjs';
import { hold } from '../core/lock.mjs';
import { usageOf as claudeRow } from '../hosts/claude/turn.mjs';
import { usageOf as codexRow } from '../hosts/codex/turn.mjs';
import { usageOf as agyRow } from '../hosts/antigravity/turn.mjs';

// The context size a conversation is told by: what each app's record says of a call, where a save puts the count,
// and that a notice comes once. Rows have the shape the apps write.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const project = () => {
  const dir = fs.mkdtempSync(path.join(root, 'tail-'));
  fs.mkdirSync(path.join(dir, '.head'));
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ first_run: { setup: 'done' } }));
  return dir;
};
const T0 = Date.parse('2026-12-10T06:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const usage = (n) => ({ input_tokens: 5, cache_creation_input_tokens: 995, cache_read_input_tokens: n - 1000 });
const use = (name, input = {}) => ({ type: 'tool_use', id: 't', name, input });
const SAVE = 'mcp__plugin_head-context_session__save';
const claude = (at, tokens, content = [{ type: 'text', text: 'x' }], extra = {}) => ({
  type: 'assistant', sessionId: 'c', timestamp: iso(at), message: { role: 'assistant', usage: tokens ? usage(tokens) : { input_tokens: 0 }, content }, ...extra,
});
const codex = (at, tokens) => ({
  type: 'event_msg', timestamp: iso(at), payload: { type: 'token_count', info: { last_token_usage: { input_tokens: tokens, cached_input_tokens: 1 } } },
});
const codexItem = (at, item) => ({ type: 'event_msg', timestamp: iso(at), payload: { type: 'item_completed', item } });
const agySecond = (at) => iso(at).replace(/\.\d+Z/, 'Z');
const agy = (at, tokens, tool_calls = []) => ({
  type: 'PLANNER_RESPONSE', status: 'DONE', created_at: agySecond(at), input_tokens: 1000, cache_read_tokens: tokens - 1000, tool_calls,
});
const own = (ToolName, Arguments = {}) => ({ name: 'call_mcp_tool', args: { ServerName: 'head-context_session', ToolName, Arguments } });
const state = (host, extra = {}) => ({ host, current: null, anchor: null, savedAt: null, lastSaveCall: null, error: null, acted: false, ...extra });
const rows = (read, list) => list.map((r) => read(r)).filter(Boolean);
const at = (s) => [s.anchor, s.current, s.savedAt];

test('what one row says: the size of the call, compactions, errors before sizes, saves, and what is more than reading', () => {
  assert.deepEqual(claudeRow(claude(T0, 5000)), { at: T0, tokens: 5000 });
  assert.deepEqual(claudeRow(claude(T0, 5000, [use(SAVE, { summary: 's' })])), { at: T0, tokens: 5000, acted: true, saveCall: true });
  for (const [name, input] of [['Read'], ['Grep'], ['Skill'], ['ToolSearch'], ['mcp__plugin_head-context_session__read'], ['mcp__plugin_head-context_session__todo', { action: 'list' }]])
    assert.equal(claudeRow(claude(T0, 5000, [use(name, input)])).acted, undefined, name);
  for (const [name, input] of [['Bash'], ['Edit'], ['Agent'], ['mcp__plugin_head-context_session__todo', { action: 'add' }], ['mcp__other__read']])
    assert.equal(claudeRow(claude(T0, 5000, [use(name, input)])).acted, true, name);
  const failed = claude(T0, 0, [{ type: 'text', text: 'Prompt is too long' }], { isApiErrorMessage: true });
  assert.deepEqual(claudeRow(failed), { at: T0, tokens: 0, error: 'Prompt is too long' });
  assert.deepEqual(claudeRow({ type: 'system', subtype: 'compact_boundary', timestamp: iso(T0) }), { at: T0, compact: true });
  // A sidechain's and a copied record's rows are not this conversation's.
  assert.equal(claudeRow(claude(T0, 5000, undefined, { isSidechain: true })), null);
  assert.equal(claudeRow(claude(T0, 5000, undefined, { forkedFrom: { sessionId: 'p' } })), null);
  assert.equal(claudeRow(claude(T0, 5000), 'another'), null);

  assert.deepEqual(codexRow(codex(T0, 71553)), { at: T0, tokens: 71553 });
  assert.equal(codexRow({ type: 'event_msg', timestamp: iso(T0), payload: { type: 'token_count', info: null } }), null);
  assert.deepEqual(codexRow({ type: 'compacted', timestamp: iso(T0), payload: {} }), { at: T0, compact: true });
  assert.deepEqual(codexRow({ type: 'event_msg', timestamp: iso(T0), payload: { type: 'error', message: 'E' } }), { at: T0, error: 'E' });
  assert.equal(codexRow(codexItem(T0, { type: 'FileChange', changes: {} })).acted, true);
  assert.equal(codexRow(codexItem(T0, { type: 'CommandExecution' })).acted, true);
  const mcp = (tool, args = {}, pluginId = 'head-context@head-agent-core') => codexItem(T0, { type: 'McpToolCall', server: 'session', pluginId, tool, arguments: args });
  assert.equal(codexRow(mcp('read')), null);
  assert.equal(codexRow(mcp('save')).acted, true);
  assert.equal(codexRow(mcp('read', {}, 'other@x')).acted, true);

  assert.deepEqual(agyRow(agy(T0, 302462, [own('save', { summary: 's' })])), { at: T0, tokens: 302462, acted: true, saveCall: true });
  assert.equal(agyRow(agy(T0, 5000, [{ name: 'read_file', args: {} }, own('todo', { action: 'list' }), own('read', '{"action":"recent"}')])).acted, undefined);
  assert.equal(agyRow(agy(T0, 5000, [{ name: 'run_command', args: {} }])).acted, true);
  assert.deepEqual(agyRow({ type: 'CHECKPOINT', status: 'DONE', created_at: agySecond(T0) }), { at: T0, compact: true });
  assert.deepEqual(agyRow({ type: 'ERROR_MESSAGE', created_at: agySecond(T0), error: 'E', content: 'Error: E' }), { at: T0, error: 'E' });
});

test('a save counts from its own call in each app, not from the next one', () => {
  // Codex writes the call's usage after the save returned (measured: 71,553 → saved .098 → 73,538 at .319).
  const cs = Date.parse('2026-12-10T06:04:03.098Z');
  const c = fold(state('codex', { savedAt: cs }), rows(codexRow, [codex(cs - 5457, 71553), codexItem(cs + 38, { type: 'FileChange' }), codex(cs + 221, 73538), codex(cs + 5771, 73816)]));
  assert.deepEqual(at(c), [73538, 73816, null]);
  // Claude and Antigravity write the call before the save runs, one row a content block in Claude.
  const list = [claude(T0, 225434), claude(T0 + 100, 233072), claude(T0 + 200, 233072, [use(SAVE)]), claude(T0 + 18000, 236881)];
  assert.deepEqual(at(fold(state('claude', { savedAt: T0 + 900 }), rows(claudeRow, list))), [233072, 236881, null]);
  assert.deepEqual(at(fold(state('claude', { savedAt: T0 + 900 }), rows(claudeRow, list.slice(0, 3)))), [233072, 233072, null]);
  // Whole seconds: the call and the save in the same second.
  const g = fold(state('antigravity', { savedAt: T0 + 700 }), rows(agyRow, [agy(T0 - 9000, 298076), agy(T0 + 300, 302462, [own('save')]), agy(T0 + 28000, 304704)]));
  assert.deepEqual(at(g), [302462, 304704, null]);
  // Several saves: the last.
  const two = [claude(T0, 100000, [use(SAVE)]), claude(T0 + 20000, 130000, [use(SAVE)]), claude(T0 + 30000, 140000)];
  assert.deepEqual(at(fold(state('claude', { savedAt: T0 + 21000 }), rows(claudeRow, two))), [130000, 140000, null]);
});

test('a save not found yet stays pending: over reads, until its call or a later one shows', () => {
  const pending = fold(state('claude', { savedAt: T0 + 500, current: 90000, anchor: 10000 }), []);
  assert.deepEqual(at(pending), [10000, 90000, T0 + 500]);
  assert.equal(growth(pending), 0);
  assert.deepEqual(at(fold(pending, rows(claudeRow, [claude(T0 + 100, 95000, [use(SAVE)])]))), [95000, 95000, null]);
  // The call was read before the save was marked.
  const read = fold(state('claude', { anchor: 10000 }), rows(claudeRow, [claude(T0, 95000, [use(SAVE)])]));
  assert.deepEqual(at(fold({ ...read, savedAt: T0 + 500 }, [])), [95000, 95000, null]);
  // No call to be found: the size before the first call well after it.
  assert.deepEqual(at(fold(pending, rows(claudeRow, [claude(T0 + 2000, 96000)]))), [10000, 96000, T0 + 500]);
  assert.deepEqual(at(fold(pending, rows(claudeRow, [claude(T0 + 9000, 97000)]))), [90000, 97000, null]);
  assert.deepEqual(at(fold(state('codex', { savedAt: T0, current: 90000, anchor: 10000 }), rows(codexRow, [codex(T0 - 10, 91000)]))), [10000, 91000, T0]);
});

test('compactions start the count over; one before the save leaves the save pending; an error keeps the last size', () => {
  const cut = { type: 'compacted', timestamp: iso(T0 + 1000), payload: {} };
  assert.deepEqual(at(fold(state('codex', { anchor: 5, current: 900000, savedAt: T0 }), rows(codexRow, [cut]))), [null, null, null]);
  const kept = fold(state('codex', { anchor: 5, current: 900000, savedAt: T0 + 2000 }), rows(codexRow, [cut]));
  assert.deepEqual(at(kept), [null, null, T0 + 2000]);
  assert.deepEqual(at(fold(kept, rows(codexRow, [codex(T0 + 1500, 30000), codex(T0 + 2100, 40000), codex(T0 + 3000, 50000)]))), [40000, 50000, null]);
  const failed = claude(T0 + 10, 0, [{ type: 'text', text: 'Prompt is too long' }], { isApiErrorMessage: true });
  const stuck = fold(state('claude'), rows(claudeRow, [claude(T0, 976559), failed]));
  assert.deepEqual([stuck.current, stuck.error], [976559, { at: T0 + 10, text: 'Prompt is too long' }]);
  assert.equal(fold(stuck, rows(claudeRow, [claude(T0 + 20, 976600)])).error, null); // a retry got through
  assert.deepEqual(at(fold(state('claude', { anchor: 80000, current: 90000 }), rows(claudeRow, [claude(T0, 60000)]))), [60000, 60000, null]);
});

const append = (file, list) => fs.appendFileSync(file, list.map((r) => JSON.stringify(r)).join('\n') + '\n');
const readTail = (dir, host, id) => JSON.parse(fs.readFileSync(tailFile(dir, host, id), 'utf8'));

test('Codex task_complete can be the only error row and leaves the last good count intact', () => {
  const dir = project(), me = { host: 'codex', id: 'c', transcript: path.join(dir, 'c.jsonl') };
  const message = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Prompt is too long' } });
  const complete = (error) => ({
    timestamp: iso(T0 + 10), type: 'event_msg', payload: { type: 'task_complete', last_agent_message: null, error },
  });
  const failed = complete({ message, codex_error_info: 'other' });
  assert.deepEqual(codexRow(failed), { at: T0 + 10, error: message });
  assert.deepEqual(codexRow(complete('failed')), { at: T0 + 10, error: 'failed' });
  for (const error of [undefined, null, '', '  ', {}, { message: '' }]) assert.equal(codexRow(complete(error)), null);
  append(me.transcript, [codex(T0, 20000)]);
  beginTurn(dir, me);
  append(me.transcript, [failed]);
  assert.deepEqual(endTurn(dir, me), { tokens: 20000, error: { at: T0 + 10, text: message }, acted: false });
});

test('Codex CommandExecution distinguishes restoration reads from shell work', () => {
  const shell = (cmd) => codexRow(codexItem(T0, {
    type: 'CommandExecution', command: ['/bin/bash', '-lc', cmd], parsed_cmd: [{ type: 'unknown', cmd }],
    source: 'unified_exec_startup', status: 'completed', exit_code: 0,
  }));
  for (const cmd of [
    'pwd', 'ls -la', 'stat a', 'cat a | head -20 | tail -5', "sed -n '1,40p' a",
    "rg 'a|b' . | grep foo | wc -l", "find . -name '*.md'", 'git -C . status --short',
    'git log -1', 'git diff -- a', 'git show HEAD:a | head',
  ]) assert.equal(shell(cmd), null, cmd);
  for (const cmd of [
    'echo FIN > file.txt', 'cat a >> b', 'cat a | tee b', 'cat a; touch b', 'pwd && mv a b',
    'cat $(touch x)', 'sed -i s/a/b/ a', "sed -n '1w out' a", 'find . -delete', 'find . -exec touch {} +',
    'git add a', 'git diff --output=x', 'node script.mjs',
  ]) assert.deepEqual(shell(cmd), { at: T0, acted: true, worked: true, began: T0 }, cmd);
});

test('+99,999 is quiet and +100,000 is told once, counted on from there; /compact and restore-only inputs wait a turn', () => {
  const dir = project(), transcript = path.join(dir, 'c.jsonl'), me = { host: 'claude', id: 'c', transcript };
  assert.equal(beginTurn(dir, me).grown, 0); // no record yet
  append(transcript, [claude(T0, 50000), claude(T0 + 1, 149999)]);
  assert.deepEqual(endTurn(dir, me), { tokens: 149999, error: null, acted: false });
  assert.equal(beginTurn(dir, me).grown, 0);
  append(transcript, [claude(T0 + 2, 150000, [use('Bash')])]);
  assert.equal(endTurn(dir, me).acted, true);
  for (const text of ['/compact', '(자동 입력 · 유휴 컴팩트 직후) 복원만 해라.']) assert.equal(beginTurn(dir, { ...me, text }).grown, 0);
  assert.equal(readTail(dir, 'claude', 'c').anchor, 50000);
  assert.equal(beginTurn(dir, me).grown, 100000);
  assert.equal(beginTurn(dir, me).grown, 0);
  assert.equal(readTail(dir, 'claude', 'c').acted, false);
  append(transcript, [claude(T0 + 3, 250000)]);
  assert.equal(beginTurn(dir, me).grown, 100000); // told again for as much again
  // A line still being written is read when it is whole.
  const line = JSON.stringify(claude(T0 + 4, 260000));
  fs.appendFileSync(transcript, line.slice(0, 40));
  assert.equal(endTurn(dir, me).tokens, 250000);
  fs.appendFileSync(transcript, line.slice(40) + '\n');
  assert.equal(endTurn(dir, me).tokens, 260000);
});

test('a conversation already long when first seen counts from its size now; so does one whose record was replaced', () => {
  const dir = project(), transcript = path.join(dir, 'r.jsonl'), me = { host: 'codex', id: 'r', transcript };
  append(transcript, [codex(T0, 20000), codex(T0 + 1, 700000), { type: 'response_item', timestamp: iso(T0), payload: { text: 'x'.repeat(600 * 1024) } }]);
  assert.equal(beginTurn(dir, me).grown, 0);
  assert.deepEqual(at(readTail(dir, 'codex', 'r')), [700000, 700000, null]);
  fs.writeFileSync(transcript, JSON.stringify(codex(T0 + 2, 30000)) + '\n');
  assert.equal(beginTurn(dir, me).grown, 0);
  assert.deepEqual(at(readTail(dir, 'codex', 'r')), [30000, 30000, null]);
});

test('only a new record marks a save: not the same one again, not a refused one; a mark that fails leaves the save as it is', () => {
  const dir = project(), s = sessions(dir);
  s.create({ name: 'demo', context: '# demo\n\n방향', conversation_id: 'a' });
  const saved = () => readTail(dir, 'claude', 'a').savedAt;
  const save = (extra = {}) => s.save({ branch: null, files: [], summary: '일', history: '본문', conversation_id: 'a', ...extra });
  assert.equal(saved(), null);
  assert.match(save(), /기록했습니다/);
  assert.ok(Math.abs(saved() - Date.now()) < 5000);
  const file = tailFile(dir, 'claude', 'a');
  fs.writeFileSync(file, JSON.stringify({ ...readTail(dir, 'claude', 'a'), savedAt: null }));
  assert.match(save(), /같은 기록이 이미/);
  assert.throws(() => save({ branch: 'job', summary: '닫음' }), /recap/);
  assert.equal(saved(), null);
  fs.rmSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.dirname(file), 'not a folder');
  assert.match(save({ summary: '둘' }), /기록했습니다/);
});

test('a hook goes without the count while another holds it, within its time', () => {
  const dir = project(), me = { host: 'claude', id: 'h', transcript: null };
  markSaved(dir, me);
  const held = hold(tailFile(dir, 'claude', 'h')), from = Date.now();
  assert.equal(endTurn(dir, me), null);
  assert.equal(beginTurn(dir, me).grown, 0);
  assert.ok(Date.now() - from < 2500);
  held.release();
  assert.notEqual(endTurn(dir, me), null);
});

test('states not changed for 30 days go with the reports', () => {
  const dir = project();
  for (const id of ['old', 'new']) markSaved(dir, { host: 'claude', id });
  fs.utimesSync(tailFile(dir, 'claude', 'old'), new Date(0), new Date(0));
  pruneReports(dir);
  assert.deepEqual([fs.existsSync(tailFile(dir, 'claude', 'old')), fs.existsSync(tailFile(dir, 'claude', 'new'))], [false, true]);
});

// The hooks as the apps run them.
const run = (script, args, input, env) => {
  const r = spawnSync(process.execPath, [path.resolve('scripts', script), ...args], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env } });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  return r.stdout;
};
const HOSTS = {
  claude: {
    row: claude,
    begin: (dir, transcript, env = {}) => run('hook.mjs', ['radar'], { hook_event_name: 'UserPromptSubmit', session_id: 'c', cwd: dir, prompt: 'hi', transcript_path: transcript }, { CLAUDE_PROJECT_DIR: dir, ...env }),
    end: (dir, transcript, env = {}) => run('hook.mjs', ['turn-end'], { hook_event_name: 'Stop', session_id: 'c', cwd: dir, last_assistant_message: 'x', transcript_path: transcript }, { CLAUDE_PROJECT_DIR: dir, ...env }),
  },
  codex: {
    row: codex,
    begin: (dir, transcript) => run('codex-hook.mjs', ['inbox'], { hook_event_name: 'UserPromptSubmit', session_id: 'c', cwd: dir, prompt: 'hi', transcript_path: transcript }, { HEAD_CONTEXT_CODEX_DATA: path.join(dir, 'data') }),
    end: (dir, transcript) => run('codex-hook.mjs', ['stop'], { hook_event_name: 'Stop', session_id: 'c', cwd: dir, last_assistant_message: 'x', transcript_path: transcript }, { HEAD_CONTEXT_CODEX_DATA: path.join(dir, 'data') }),
  },
  antigravity: {
    row: agy,
    begin: (dir, transcript) => run('antigravity-hook.mjs', [], { hookEventName: 'PreInvocation', invocationNum: 0, conversationId: 'c', cwd: dir, lastUserInput: 'hi', transcriptPath: transcript }, { PLUGIN_DATA: path.join(dir, 'data') }),
    end: (dir, transcript) => run('antigravity-hook.mjs', [], { hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', conversationId: 'c', cwd: dir, lastUserInput: 'hi', transcriptPath: transcript }, { PLUGIN_DATA: path.join(dir, 'data') }),
  },
};
for (const [host, h] of Object.entries(HOSTS))
  test(`${host} hooks: an ordinary turn puts out nothing; one that grew says so once, by whether it is connected, with the to-dos put off`, () => {
    const dir = project(), transcript = path.join(dir, 'c.jsonl');
    assert.equal(h.begin(dir, transcript), '');
    append(transcript, [h.row(T0, 50000), h.row(T0 + 1000, 170000)]);
    assert.equal(h.end(dir, transcript), '');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.head/state/report', `${host}-c.json`), 'utf8')).tokens, 170000);
    assert.match(h.begin(dir, transcript), /이 대화의 컨텍스트가 약 12만 토큰 늘었습니다[^\n]*작업 세션으로 묶자고/);
    assert.equal(h.begin(dir, transcript), '');
    const s = sessions(dir, { host });
    s.create({ name: 'demo', context: '# demo\n\n방향', conversation_id: 'c' });
    fs.writeFileSync(path.join(dir, '.head/sessions/demo/todo.md'), '- [ ] 2026-01-01 기한 2099-01-05(월) "밀린 일" · [needs_decision] · [미룸 2회 · 첫 기한 2026-01-02 · 경과 0일]\n');
    append(transcript, [h.row(T0 + 2000, 270000)]);
    assert.match(h.begin(dir, transcript), /마지막 저장이나 알림 뒤로 컨텍스트가 약 10만 토큰[\s\S]*계속 밀리고 있는 할 일 \(1\)[\s\S]*밀린 일/);
  });
test('Claude: a conversation a program runs keeps no count, unless it is marked a person’s', () => {
  const dir = project(), transcript = path.join(dir, 'c.jsonl'), sdk = { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' };
  append(transcript, [claude(T0, 50000)]);
  HOSTS.claude.begin(dir, transcript, sdk);
  HOSTS.claude.end(dir, transcript, sdk);
  assert.equal(fs.existsSync(tailFile(dir, 'claude', 'c')), false);
  HOSTS.claude.begin(dir, transcript, { ...sdk, HEAD_CONTEXT_PERSON: '1' });
  assert.equal(fs.existsSync(tailFile(dir, 'claude', 'c')), true);
});
