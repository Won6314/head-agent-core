import { connectedTranscript, readTail, recordLines } from '../../core/storage.mjs';
import { antigravityAlive } from './process.mjs';
import { readPresence } from './threads.mjs';
import { quietCommand, restoreRead } from '../../core/instruction.mjs';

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
// One row of the transcript for core/turn-tail.mjs: {at, tokens?, compact?, error?, acted?, worked?, saveCall?}
// (worked: something a save would keep was done), or null.
export const USAGE_LINE = /"PLANNER_RESPONSE"|"CHECKPOINT"|"ERROR_MESSAGE"/;
const READ_TOOLS = ['read_file', 'view_file', 'grep_search'];
const QUIET_TOOLS = [...READ_TOOLS, 'search_web', 'update_steps', 'finish'];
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
  const quiet = (c, i) =>
    QUIET_TOOLS.includes(c?.name) ||
    Boolean(own[i]) ||
    (c?.name === 'run_command' && quietCommand(unquote(c.args?.CommandLine)));
  return {
    at,
    tokens: (row.input_tokens || 0) + (row.cache_read_tokens || 0),
    ...(calls.some((c, i) => !onlyReads(c, i)) ? { acted: true } : {}),
    ...(calls.some((c, i) => !quiet(c, i)) ? { worked: true } : {}),
    ...(own.some((c) => c?.tool === 'save') ? { saveCall: true } : {}),
  };
}
export const recordOf = (project, id) =>
  readPresence(project, id)?.transcript_path || connectedTranscript(project, 'antigravity', id);
// What the conversation still runs while its turn rests, by name; null when its records cannot be read. A command sent
// to the background and a subagent are told as they start; their end, a cancel and a restart of the app's server are
// told too. A schedule only wakes the conversation later: it is not counted.
const STARTED = /Tool is running as a background task with task id: (\S+)/;
const SUBAGENT = /Created the following subagent:\s*\{[\s\S]*?"conversationId":\s*"([^"]+)"/;
const FINISHED = /Task id "([^"]+)" (?:finished|was canceled) with result/;
const CANCELLED = /Task "([^"]+)" cancelled\./;
const SENDER = /\bsender=(\S+)/;
const RESTARTED = 'All your subagents and background tasks have been stopped due to server restart';
const BACKGROUND_LINE = /"tool_calls"|"GENERIC"|"SYSTEM_MESSAGE"/;
export function background(project, id) {
  const file = recordOf(project, id);
  if (!file) return null;
  const calls = new Map(),
    running = new Map();
  const dropSubagents = () => [...running].forEach(([key, t]) => t.subagent && running.delete(key));
  try {
    for (const text of recordLines(file)) {
      if (!BACKGROUND_LINE.test(text)) continue;
      let row;
      try {
        row = JSON.parse(text);
      } catch {
        continue;
      }
      const content = typeof row.content === 'string' ? row.content : '';
      if (row.type === 'PLANNER_RESPONSE' && Array.isArray(row.tool_calls))
        // The result of the nth call is the nth step after this one.
        row.tool_calls.forEach((call, i) => {
          calls.set(row.step_index + 1 + i, call);
          if (call?.name !== 'manage_subagents') return;
          if (call.args?.Action === 'kill') for (const key of call.args.ConversationIds || []) running.delete(key);
          if (call.args?.Action === 'kill_all') dropSubagents();
        });
      else if (row.type === 'GENERIC') {
        const call = calls.get(row.step_index),
          started = row.status === 'RUNNING' && STARTED.exec(content),
          subagent = (!call || call.name === 'invoke_subagent') && SUBAGENT.exec(content);
        if (started) {
          if (call?.name !== 'schedule' && !/Task Description: Cron:/.test(content))
            running.set(started[1], { name: call?.args?.toolSummary || call?.args?.CommandLine || call?.name || started[1] });
        } else if (subagent)
          running.set(subagent[1], { name: call?.args?.Role || call?.args?.TypeName || subagent[1], subagent: true });
        else running.delete(CANCELLED.exec(content)?.[1]);
      } else if (row.type === 'SYSTEM_MESSAGE') {
        const sender = SENDER.exec(content)?.[1];
        if (sender === 'system' && content.includes(RESTARTED)) running.clear();
        running.delete(FINISHED.exec(content)?.[1]);
        if (running.get(sender)?.subagent) running.delete(sender);
      }
    }
  } catch {
    return null;
  }
  return [...running.values()].map((t) => t.name);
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
