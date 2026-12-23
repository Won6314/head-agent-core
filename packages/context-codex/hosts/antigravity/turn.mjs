import { readTail } from '../../core/storage.mjs';
import { antigravityAlive } from './process.mjs';
import { readPresence } from './threads.mjs';
import { restoreRead } from '../../core/instruction.mjs';

// Antigravity for the command-line turn (core/app-turn.mjs). A conversation run from a terminal is
// one its presence says ran in a terminal agy or `agy -p` (presence run, process.mjs runOf); ACP,
// remote agents and a presence without run (written before run existed) are an app's.
export const isTerminal = (presence) => presence?.run === 'terminal' || presence?.run === 'print';
export const ended = (presence) => !antigravityAlive(presence);
// A turn open in the conversation's report (core/self-report.mjs) that was cancelled: the last whole row of its
// transcript is CANCELED at or after the second the turn started (the transcript keeps whole seconds).
// 'interrupted', else null: a turn that ended otherwise without its end hook is not told apart here.
const TRANSCRIPT_TAIL = 256 * 1024;
export function turnClosed(project, id, active) {
  const file = readPresence(project, id)?.transcript_path;
  if (!file) return null;
  const tail = readTail(file, TRANSCRIPT_TAIL);
  if (!tail) return null;
  const lines = tail.split('\n');
  let row = null;
  for (let i = lines.length - 1; i >= 0 && !row; i--) {
    if (!lines[i].trim()) continue;
    try {
      const value = JSON.parse(lines[i]);
      if (value && typeof value === 'object' && !Array.isArray(value)) row = value;
    } catch {
      /* a line still being written, or cut */
    }
  }
  return row?.status === 'CANCELED' && Date.parse(row.created_at) >= Math.floor(active.startedAt / 1000) * 1000
    ? 'interrupted'
    : null;
}
const unquote = (value) => (typeof value === 'string' ? value.replace(/^"(.*)"$/, '$1') : value);
// A call of this plugin's own tool server as {tool, input}; null for any other call. input is null when its
// arguments cannot be read.
export function headCall(call) {
  const args = call?.args;
  if (call?.name !== 'call_mcp_tool' || unquote(args?.ServerName) !== 'head-context_session') return null;
  let input = args.Arguments;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      input = null;
    }
  }
  return { tool: unquote(args.ToolName), input: input && typeof input === 'object' ? input : null };
}
// One row of the transcript for core/turn-tail.mjs: {at, tokens?, compact?, error?, acted?, saveCall?}, or null.
export const USAGE_LINE = /"PLANNER_RESPONSE"|"CHECKPOINT"|"ERROR_MESSAGE"/;
const READ_TOOLS = ['read_file', 'view_file', 'grep_search'];
export function usageOf(row) {
  if (!row || typeof row !== 'object') return null;
  const at = Date.parse(row.created_at);
  if (row.type === 'CHECKPOINT') return row.status === 'DONE' ? { at, compact: true } : null;
  if (row.type === 'ERROR_MESSAGE') return { at, error: String(row.error || row.content || 'error') };
  if (row.type !== 'PLANNER_RESPONSE') return null;
  const calls = Array.isArray(row.tool_calls) ? row.tool_calls : [];
  const own = calls.map(headCall);
  const onlyReads = (c, i) =>
    READ_TOOLS.includes(c?.name) || Boolean(own[i] && restoreRead(own[i].tool, own[i].input?.action));
  return {
    at,
    tokens: (row.input_tokens || 0) + (row.cache_read_tokens || 0),
    ...(calls.some((c, i) => !onlyReads(c, i)) ? { acted: true } : {}),
    ...(own.some((c) => c?.tool === 'save') ? { saveCall: true } : {}),
  };
}
const skip = (full) => (full ? ['--dangerously-skip-permissions'] : []);
// model, effort (0.10.5): a TF member's chosen model and reasoning effort, on its first turn and every resumed one.
const chosen = ({ model, effort }) => [...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])];
export const newArgs = ({ prompt, permission, model, effort }) => [
  '-p',
  prompt,
  '--output-format',
  'json',
  ...skip(permission !== 'project'),
  ...chosen({ model, effort }),
];
export const resumeArgs = ({ id, message, full, model, effort }) => [
  '-p',
  message,
  '--conversation',
  id,
  '--output-format',
  'json',
  ...skip(full),
  ...chosen({ model, effort }),
];
// `agy -p --output-format json`: {conversation_id, status, response, denied_actions, ...}. A denied
// tool still reports SUCCESS with an empty response.
export function parse(stdout, stderr, code) {
  let answer = null;
  const text = String(stdout || '').trim();
  try {
    answer = JSON.parse(text);
  } catch {
    for (const l of text.split('\n').reverse())
      try {
        answer = JSON.parse(l);
        break;
      } catch {
        /* not the answer */
      }
  }
  const error = (stderr || '').trim().split('\n').filter(Boolean).pop() || `종료 코드 ${code}`;
  if (!answer || typeof answer !== 'object') return { id: null, ok: false, error };
  const id = answer.conversation_id || null;
  if (code !== 0 || answer.status !== 'SUCCESS')
    return { id, ok: false, error: String(answer.error || answer.status || error) };
  const denied = Array.isArray(answer.denied_actions) && answer.denied_actions.length > 0;
  const empty = !String(answer.response || '').trim();
  return {
    id,
    ok: true,
    denied: denied || empty,
    error: denied ? `권한 거절: ${JSON.stringify(answer.denied_actions)}` : empty ? '빈 응답' : null,
  };
}
