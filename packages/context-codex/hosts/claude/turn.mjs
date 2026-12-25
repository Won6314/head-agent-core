import path from 'node:path';
import { locations, recordFile, readLoose, readTail } from '../../core/storage.mjs';
import { pidAlive } from '../../core/liveness.mjs';
import { quietCommand, restoreRead } from '../../core/instruction.mjs';
import { registry, transcriptsOf, entrypointOf, desktopIndex, ownerOf } from './process.mjs';

// Claude Code for the command-line turn (core/app-turn.mjs): which conversations are run from a
// terminal, who holds one now, and the `claude -p` command lines and their answer.
const TERMINAL = ['cli', 'sdk-cli', 'sdk-ts', 'sdk-py'];
const connectionOf = (project, id) => readLoose(recordFile(locations(project).state, 'conversations', id, 'claude'));
export const transcriptOf = (project, id) =>
  connectionOf(project, id)?.transcript_path || path.join(transcriptsOf(project), `${id}.jsonl`);
// The entrypoint the connection file keeps, else the one the conversation's records carry.
function entrypoint(project, id, connection = connectionOf(project, id)) {
  return connection?.entrypoint || entrypointOf(path.join(transcriptsOf(project), `${id}.jsonl`));
}
// A terminal conversation: no client holds it (mobile chat names itself), its entrypoint is the
// terminal's or a program's, and the desktop app does not list it. Anything else is an app's.
export function isTerminal(project, id) {
  const connection = connectionOf(project, id);
  if (connection?.client) return false;
  if (!TERMINAL.includes(entrypoint(project, id, connection))) return false;
  return !desktopIndex().has(id);
}
// A person's conversation (marked so, or run at a terminal); any other sdk-* one is a copy.
export function isPerson(project, id) {
  const connection = connectionOf(project, id);
  return connection?.person === true || entrypoint(project, id, connection) === 'cli';
}
// Another process runs this conversation now (its registry file and a living pid); `except`:
// the pids of the turns we started.
export const heldNow = (id, except = []) =>
  registry().some((r) => r.sessionId === id && pidAlive(r.pid) && !except.includes(r.pid));
// A turn open in the conversation's report (core/self-report.mjs) that has ended: Claude Code marks its registry
// row idle when a turn ends. 'ok' when the row went idle after the turn started, else null.
export function turnClosed(project, id, active) {
  const row = ownerOf(id);
  return row && row.status === 'idle' && Number(row.statusUpdatedAt) > active.startedAt ? 'ok' : null;
}
// One row of the conversation's record for core/turn-tail.mjs: {at, tokens?, compact?, error?, acted?, worked?, saveCall?}
// (worked: something a save would keep was done), or null for a row that says none of these or is not this conversation's own (a sidechain, a copied record).
export const USAGE_LINE = /"type":\s*"assistant"|"compact_boundary"/;
const SAVE_TOOL = /^mcp__.*head-context.*__save$/;
const HEAD_TOOL = /^mcp__.*head-context.*__([a-z_]+)$/;
const READ_TOOLS = ['Read', 'Grep', 'Glob', 'ToolSearch', 'Skill'];
const onlyReads = ({ name = '', input }) =>
  READ_TOOLS.includes(name) || restoreRead(HEAD_TOOL.exec(name)?.[1], input?.action);
const QUIET_TOOLS = [
  ...READ_TOOLS,
  'WebFetch',
  'WebSearch',
  'SendMessage',
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
];
const quiet = ({ name = '', input }) =>
  QUIET_TOOLS.includes(name) || HEAD_TOOL.test(name) || (name === 'Bash' && quietCommand(input?.command));
export function usageOf(row, id) {
  if (!row || typeof row !== 'object' || row.isSidechain || Object.hasOwn(row, 'forkedFrom')) return null;
  if (id && row.sessionId && row.sessionId !== id) return null;
  const at = Date.parse(row.timestamp);
  if (row.type === 'system') return row.subtype === 'compact_boundary' ? { at, compact: true } : null;
  if (row.type !== 'assistant') return null;
  const content = Array.isArray(row.message?.content) ? row.message.content : [];
  const calls = content.filter((p) => p?.type === 'tool_use');
  const usage = row.message?.usage;
  const failed = row.isApiErrorMessage || row.apiError;
  const said = content.flatMap((p) => (p?.type === 'text' && p.text ? [p.text] : [])).join(' ');
  return {
    at,
    ...(usage
      ? {
          tokens:
            (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0),
        }
      : {}),
    ...(failed ? { error: said || String(row.apiError?.message || row.apiError || 'API error') } : {}),
    ...(calls.some((c) => !onlyReads(c)) ? { acted: true } : {}),
    ...(calls.some((c) => !quiet(c)) ? { worked: true } : {}),
    ...(calls.some((c) => SAVE_TOOL.test(c.name || '')) ? { saveCall: true } : {}),
  };
}
export const recordOf = transcriptOf;
// Of the background tasks its last turn end left running ([{id, name}], core/self-report.mjs), those whose end has
// not come since: the app puts a notice in the conversation's records when one ends.
export function background(project, id, { tasks, since }) {
  if (!tasks.length) return [];
  const text = readTail(transcriptOf(project, id), 16 * 1024 * 1024) || '';
  const ended = new Set();
  for (const line of text.split('\n')) {
    if (!line.includes('"queue-operation"') || !line.includes('<task-id>')) continue;
    try {
      const row = JSON.parse(line);
      if (row.operation === 'enqueue' && Date.parse(row.timestamp) >= since)
        ended.add(/<task-id>([^<]+)<\/task-id>/.exec(row.content)?.[1]);
    } catch {
      /* a cut line */
    }
  }
  return tasks.filter((t) => !ended.has(t.id)).map((t) => t.name);
}
// The permission mode of the conversation's last turn, from its records (each user line keeps one).
export function lastPermission(transcript) {
  const text = transcript ? readTail(transcript, 16 * 1024 * 1024) : null;
  if (!text) return null;
  const all = [...text.matchAll(/"permissionMode":"([A-Za-z]+)"/g)];
  return all.length ? all.at(-1)[1] : null;
}
const allowTf = (pluginRoot) => ['--allowedTools', `Bash(node ${path.join(pluginRoot, 'scripts', 'tf.mjs')}:*)`];
// A new conversation's first turn, its id given: full runs without asking; project asks nothing
// and allows only what the TF script needs.
// model, effort (0.10.5): a TF member's chosen model and reasoning effort, on its first turn and every resumed one
// (a resumed turn runs on the default model unless told again).
const chosen = ({ model, effort }) => [...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])];
export const newArgs = ({ id, prompt, permission, pluginRoot, model, effort }) => [
  '-p',
  '--session-id',
  id,
  '--output-format',
  'json',
  '--permission-mode',
  permission === 'project' ? 'dontAsk' : 'bypassPermissions',
  ...(permission === 'project' ? allowTf(pluginRoot) : []),
  ...chosen({ model, effort }),
  '--',
  prompt,
];
export const resumeArgs = ({ id, message, mode, tfProject, pluginRoot, model, effort }) => [
  '-p',
  '--resume',
  id,
  '--output-format',
  'json',
  ...(mode ? ['--permission-mode', mode] : []),
  ...(tfProject ? allowTf(pluginRoot) : []),
  ...chosen({ model, effort }),
  '--',
  message,
];
// The JSON answer of `claude -p --output-format json`. With `verbose` on in the settings of the folder it runs
// in, Claude Code prints the whole message list (an array) instead of the result object; the answer is then
// the list's last `type: "result"` element.
export function parse(stdout, stderr, code) {
  let answer = null;
  for (const l of String(stdout || '')
    .trim()
    .split('\n')
    .reverse())
    try {
      answer = JSON.parse(l);
      break;
    } catch {
      /* not the answer line */
    }
  if (Array.isArray(answer)) answer = answer.findLast((e) => e && typeof e === 'object' && e.type === 'result') || null;
  const error = (stderr || '').trim().split('\n').filter(Boolean).pop() || `종료 코드 ${code}`;
  if (!answer || typeof answer !== 'object') return { id: null, ok: false, error };
  if (code !== 0 || answer.is_error)
    return { id: answer.session_id || null, ok: false, error: String(answer.result || answer.subtype || error) };
  const denials = Array.isArray(answer.permission_denials) ? answer.permission_denials : [];
  return {
    id: answer.session_id || null,
    ok: true,
    denied: denials.length > 0,
    error: denials.length ? `권한 거절: ${denials.map((d) => d.tool_name || JSON.stringify(d)).join(', ')}` : null,
  };
}
