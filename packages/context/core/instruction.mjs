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
// Only simple reads and pipelines of reads count as restoring. Treat unknown syntax as work.
function readCommand([program, ...args]) {
  const name = program?.split('/').at(-1);
  if (name === 'git') {
    while (args[0] === '-C' && args.length > 1) args.splice(0, 2);
    return /^(status|log|diff|show)$/.test(args[0]) && !args.some((a) => /^--(output|ext-diff|exec)(=|$)/.test(a));
  }
  if (name === 'find') return !args.some((a) => /^-(delete|exec(dir)?|ok(dir)?|fprint(f|0)?|fls)$/.test(a));
  if (name === 'sed') {
    if (args.shift() !== '-n') return false;
    if (args[0] === '-e') args.shift();
    const print = /^(?:\d+|\$|\/[^/]+\/)?(?:,(?:\d+|\$|\/[^/]+\/))?p$/;
    return (
      args[0]?.split(';').every((part) => print.test(part.trim())) &&
      !args.slice(1).some((a) => a.startsWith('-') && a !== '-')
    );
  }
  if (name === 'rg') return !args.some((a) => /^--pre(=|$)/.test(a));
  return /^(cat|head|tail|ls|grep|wc|stat|pwd)$/.test(name);
}
// A line of a shell that is one simple command or a pipeline of them, each accepted by `accepts` (given its words).
// Quoted words are kept together ('|' in a search pattern too). Substitutions, redirects and lists are no such line.
function pipeline(text, accepts) {
  const words = /(?:'([^']*)'|"([^"$\\\x60]*)"|([^\s|'"\\;&$<>()\x60]+))(?=[ \t|]|$)|(\|)|([ \t]+)/y;
  const line = text.trim();
  let args = [];
  while (words.lastIndex < line.length) {
    const m = words.exec(line);
    if (!m) return false;
    if (m[4]) {
      if (!accepts(args)) return false;
      args = [];
    } else if (!m[5]) args.push(m[1] ?? m[2] ?? m[3]);
  }
  return accepts(args);
}
// command: a shell's line, or the words of a program run (a shell's -c line among them).
function commandOf(command, accepts) {
  if (typeof command === 'string') return pipeline(command, accepts);
  if (!Array.isArray(command) || !command.every((s) => typeof s === 'string')) return false;
  if (!/^(?:.*\/)?(?:ba|da|z)?sh$/.test(command[0])) return accepts(command);
  if (!/^-(?:l?c|cl)$/.test(command[1]) || !command[2]) return false;
  return pipeline(command[2], accepts);
}
export const shellRead = (command) => Boolean(commandOf(command, readCommand));
// Whether a command leaves nothing to save: simple reads, and the managed TF script (scripts/tf.mjs), alone or piped.
const tfScript = ([program, script]) =>
  program?.split('/').at(-1) === 'node' && /(?:^|\/)scripts\/tf\.mjs$/.test(script || '');
export const quietCommand = (command) => Boolean(commandOf(command, (words) => tfScript(words) || readCommand(words)));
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
