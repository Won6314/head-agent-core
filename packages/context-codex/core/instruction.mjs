import { PEER_WAKE_TEXT, AGENT_TASK_HEADS } from './protocol.mjs';

// Mobile chat's automatic inputs that only restore (its compact-input.js owns these two marks).
const AUTO_INPUT = '(자동 입력 · ';
const RESTORE_ONLY = '복원만 해라';
// An input that only restores the conversation after mobile chat compacted or cleared it: a maintenance turn.
export const maintenanceInput = (text) => {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  return t.startsWith(AUTO_INPUT) && t.includes(RESTORE_ONLY);
};
// Whether a head-context tool call only reads to restore (a turn that did no more keeps its last report).
export const restoreRead = (tool, action) =>
  ['read', 'load', 'conversations'].includes(tool) ||
  (tool === 'wiki' && (action === 'read' || action === 'pack')) ||
  (tool === 'todo' && action === 'list');
// An input an Antigravity ACP client put in by itself (core/protocol.mjs): 'peer' for its wake line,
// 'agent-task' for an agent-task result's first line; null for anything else.
export function clientInput(text) {
  if (typeof text !== 'string') return null;
  const first = text.trim().split(/\r?\n/)[0].trim();
  if (first === PEER_WAKE_TEXT) return 'peer';
  return AGENT_TASK_HEADS.includes(first) ? 'agent-task' : null;
}
// What a person typed, as opposed to what reached a conversation on its own: a slash
// command, a task or channel notice, another conversation's message, a colleague's
// message relayed into the pane ([동료 …]), the summary a compaction leaves, a plugin's prompt,
// an ACP client's wake line or agent-task result, mobile chat's restore-only input.
// Returns the line that says it (a paste's first line for a pasted block), or null. A short
// reply ("응", "그래. 그렇게 하자") is what the person said last too, so any length counts.
export function instructionLine(text) {
  if (typeof text !== 'string' || clientInput(text) || maintenanceInput(text)) return null;
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let first = lines.find(Boolean) || '';
  if (/^<pasted_content\b[^>]*>$/i.test(first))
    first = lines.slice(lines.indexOf(first) + 1).find((l) => l && !/^<\/pasted_content/i.test(l)) || '';
  if (
    !first ||
    /^\/[^\s/]+(?:\s|$)/.test(first) ||
    /^\[(?:forked|quick_task|context_run|agent-task|다른 세션 HEAD|frozen_wave|head_advisor|from |동료 )/i.test(first)
  )
    return null;
  if (
    /^(?:<system|<task-notification|<channel|<cross-session-message|<local-command|<command-|<pasted_content|Caveat:|This session is being continued from a previous conversation|This is a message from another|Another Claude session sent|The \S+ plugin sent a message)/i.test(
      first,
    )
  )
    return null;
  return first;
}
// Who runs a conversation: a person at a terminal or in the desktop app, or a program
// that started a copy or a worker.
// A program runs a conversation through the SDK (claude -p is 'sdk-cli', the libraries
// 'sdk-ts' / 'sdk-py'); a person runs it everywhere else (cli, claude-desktop, an editor).
export const isCopy = (entrypoint) => /^sdk-/.test(String(entrypoint || ''));
export function kindKey(entrypoint) {
  if (!entrypoint) return null;
  return isCopy(entrypoint) ? 'copy' : 'person';
}
export function kindOf(entrypoint) {
  const k = kindKey(entrypoint);
  return k ? (k === 'person' ? '사람' : '포크·워커') : null;
}
