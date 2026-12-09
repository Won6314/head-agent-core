// Test helper: run a tree's Codex hook and tool server, and its Claude hook and tool server, as
// the hosts do — one process each, input on stdin — so a test can run the source package and the
// Codex folder (packages/context-codex) side by side on the same project.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CODEX_FOLDER = path.resolve(SOURCE, '..', 'context-codex');
const run = (script, args, input, env) =>
  spawnSync(process.execPath, [script, ...args], {
    input,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, ...env },
    encoding: 'utf8',
  });
// One Codex hook part: {status, stderr, text} (text: the additional context, or '').
export function codexHook(tree, part, input, env = {}) {
  const r = run(path.join(tree, 'scripts/codex-hook.mjs'), [part], JSON.stringify(input), env);
  return {
    status: r.status,
    stderr: r.stderr,
    text: r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '',
  };
}
// JSON-RPC messages through one tool server process (Codex: scripts/codex-mcp.mjs, Claude:
// scripts/mcp.mjs), the answers in order.
export function server(tree, entry, messages, env = {}) {
  const r = run(
    path.join(tree, 'scripts', entry),
    [],
    messages.map((m, i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...m })).join('\n') + '\n',
    env,
  );
  if (r.status !== 0 || r.stderr) throw new Error(`${entry} ${r.status}: ${r.stderr}`);
  return r.stdout
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
}
// A tools/call from a Codex conversation (as Codex names it on the call) or for a Claude one.
export const codexCall = (thread, name, args = {}) => ({
  method: 'tools/call',
  params: { _meta: { threadId: thread, sessionId: thread }, name, arguments: args },
});
export const claudeCall = (conversation, name, args = {}) => ({
  method: 'tools/call',
  params: { name, arguments: { ...args, conversation_id: conversation } },
});
// The text of an answer; throws on a tool error so a test sees which call failed and why.
export const answer = (reply) => {
  if (reply.error || reply.result?.isError)
    throw new Error(`tool error: ${JSON.stringify(reply.error || reply.result.content)}`);
  return reply.result.content[0].text;
};
