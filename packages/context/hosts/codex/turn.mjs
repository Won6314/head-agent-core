import fs from 'node:fs';
import { isLinux, socketThere } from '../../core/platform.mjs';
import { pidAlive } from '../../core/liveness.mjs';
import { connectedTranscript, readTail, recordLines } from '../../core/storage.mjs';
import { quietCommand, restoreRead, shellRead } from '../../core/instruction.mjs';
import { rolloutAt } from './recent.mjs';
import { isCodexProcess, readPresence } from './threads.mjs';

// Codex for the command-line turn (core/app-turn.mjs). A conversation run from a terminal is one
// whose presence names the shared engine or a window running its own (presence mode, mode.mjs);
// the desktop app and editors are apps. It has ended when its engine is gone: the shared engine's
// socket, or the window's codex process.
export const isTerminal = (presence) => presence?.mode === 'shared' || presence?.mode === 'embedded';
export const ended = (presence) =>
  (presence?.mode === 'shared' && !socketThere(presence.socket)) ||
  (presence?.mode === 'embedded' && !(pidAlive(Number(presence.pid)) && isCodexProcess(presence.pid)));
// A turn open in the conversation's report (core/self-report.mjs) that has ended, from its rollout: the first
// task_complete (success or error) or turn_aborted ('interrupted') event after the turn started, else null.
// A compaction task that follows an interrupted turn completes after it. Read from the last 1 MiB; when that
// starts after the turn did (a turn that wrote more), from the whole file.
const ROLLOUT_TAIL = 1024 * 1024;
function completionError(error) {
  const message = typeof error === 'string' ? error : error?.message;
  return typeof message === 'string' ? message.trim() : '';
}
function firstEnd(lines, startedAt) {
  let earliest = null,
    tokens = null;
  for (const l of lines) {
    let row;
    try {
      row = JSON.parse(l);
    } catch {
      continue;
    }
    const at = Date.parse(row?.timestamp);
    if (earliest === null && Number.isFinite(at)) earliest = at;
    if (row?.type !== 'event_msg' || !Number.isFinite(at)) continue;
    if (row.payload?.type === 'token_count') {
      const count = usageOf(row)?.tokens;
      if (Number.isFinite(count) && count > 0) tokens = count;
    }
    if (!(at > startedAt)) continue;
    if (row.payload?.type === 'turn_aborted') return { closed: 'interrupted', earliest };
    if (row.payload?.type === 'task_complete') {
      const error = completionError(row.payload.error);
      return { closed: error ? { at, outcome: 'error', error, tokens } : 'ok', earliest };
    }
  }
  return { closed: null, earliest };
}
export function turnClosed(project, id, active) {
  const file = rolloutAt(readPresence(project, id)?.transcript_path);
  if (!file) return null;
  const whole = fs.statSync(file).size <= ROLLOUT_TAIL;
  const tail = readTail(file, ROLLOUT_TAIL);
  if (tail === null) return null;
  const lines = tail.split('\n');
  if (!whole) lines.shift(); // its first line may be cut
  const found = firstEnd(lines, active.startedAt);
  if (!whole && found.earliest !== null && found.earliest > active.startedAt)
    return firstEnd(fs.readFileSync(file, 'utf8').split('\n'), active.startedAt).closed;
  return found.closed;
}
// One row of the rollout for core/turn-tail.mjs: {at, tokens?, compact?, error?, acted?, worked?, began?}, or null.
// worked: something a save would keep was done; began: when, for a command that ended at `at`. A save is found by
// the first token_count after it (Codex writes a call's usage once the call is over), so no saveCall is told.
export const USAGE_LINE =
  /"token_count"|"task_complete"|"type":\s*"(?:compacted|error)"|"FileChange"|"McpToolCall"|"CommandExecution"|"SubAgentActivity"|"CollabAgentToolCall"/;
const ownTool = (item) => /^head-context(@|$)/.test(item.pluginId || '') || /head-context/.test(item.server || '');
export function usageOf(row) {
  if (!row || typeof row !== 'object') return null;
  const at = Date.parse(row.timestamp);
  if (row.type === 'compacted') return { at, compact: true };
  if (row.type !== 'event_msg') return null;
  const p = row.payload;
  if (p?.type === 'token_count')
    return p.info ? { at, tokens: p.info.last_token_usage?.input_tokens || 0 } : null;
  if (p?.type === 'error') return { at, error: String(p.message || 'error') };
  if (p?.type === 'task_complete') {
    const error = completionError(p.error);
    return error ? { at, error } : null;
  }
  if (p?.type !== 'item_completed') return null;
  const item = p.item;
  if (item?.type === 'FileChange') return { at, acted: true, worked: true };
  if (item?.type === 'CommandExecution') {
    if (shellRead(item.command)) return null;
    const { secs = 0, nanos = 0 } = item.duration || {};
    return { at, acted: true, ...(quietCommand(item.command) ? {} : { worked: true, began: at - secs * 1000 - nanos / 1e6 }) };
  }
  if (item?.type === 'McpToolCall') {
    if (!ownTool(item)) return { at, acted: true, worked: true };
    return restoreRead(item.tool, item.arguments?.action) ? null : { at, acted: true };
  }
  if (item?.type === 'CollabAgentToolCall') return item.tool === 'wait' ? null : { at, worked: true };
  if (item?.type === 'SubAgentActivity') return item.kind === 'completed' ? null : { at, worked: true };
  return null;
}
// The file the conversation's records are in; null when none is known.
export const recordOf = (project, id) =>
  rolloutAt(readPresence(project, id)?.transcript_path || connectedTranscript(project, 'codex', id)) || null;
// What the conversation still runs while its turn rests, by name; null when that cannot be told. A subagent: the last
// word of it is that it started or was given more (one never started here is another conversation's). A command: a
// process Codex gave this conversation's id (CODEX_THREAD_ID); its records tell of a command only once it ended.
export function background(project, id) {
  const file = recordOf(project, id);
  if (!isLinux || !file) return null;
  const agents = new Map();
  try {
    for (const text of recordLines(file)) {
      if (!text.includes('"SubAgentActivity"')) continue;
      let item;
      try {
        item = JSON.parse(text).payload?.item;
      } catch {
        continue;
      }
      if (item?.type !== 'SubAgentActivity') continue;
      const known = agents.get(item.agent_thread_id);
      if (known || item.kind === 'started')
        agents.set(item.agent_thread_id, { name: item.agent_path || known?.name, runs: item.kind !== 'completed' });
    }
    const running = [...agents].filter(([, a]) => a.runs).map(([agent, a]) => a.name || agent);
    return [...running, ...commandsOf(id)];
  } catch {
    return null;
  }
}
function commandsOf(id) {
  const mark = `CODEX_THREAD_ID=${id}`;
  return fs.readdirSync('/proc').flatMap((pid) => {
    if (!/^\d+$/.test(pid)) return [];
    try {
      if (!fs.readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0').includes(mark)) return [];
      return [fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim() || `pid ${pid}`];
    } catch {
      return []; // gone meanwhile, or another user's
    }
  });
}
// The last turn_context of the conversation's records: 'full' when its sandbox was full access.
export function lastPermission(transcript) {
  const text = transcript ? readTail(transcript, 16 * 1024 * 1024) : null;
  if (!text) return null;
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"turn_context"')) continue;
    try {
      const row = JSON.parse(lines[i]);
      if (row.type !== 'turn_context') continue;
      return row.payload?.sandbox_policy?.type === 'danger-full-access' ? 'full' : 'other';
    } catch {
      /* a cut line */
    }
  }
  return null;
}
// model, effort (0.10.5): a TF member's chosen model (-m) and reasoning effort (the model_reasoning_effort setting),
// on its first turn and every resumed one.
const chosen = ({ model, effort }) => [
  ...(model ? ['-m', model] : []),
  ...(effort ? ['-c', `model_reasoning_effort=${JSON.stringify(effort)}`] : []),
];
const FULL = ['--dangerously-bypass-approvals-and-sandbox'];
export const newArgs = ({ prompt, permission, model, effort }) => [
  'exec',
  '--skip-git-repo-check',
  '--json',
  // `-s danger-full-access` alone leaves the approval policy: exec then cancels every tool call that writes.
  ...(permission === 'project' ? [] : FULL),
  ...chosen({ model, effort }),
  prompt,
];
// `exec resume` takes no -s (measured: "unexpected argument '-s'").
export const resumeArgs = ({ id, message, full, model, effort }) => [
  'exec',
  'resume',
  '--skip-git-repo-check',
  '--json',
  ...(full ? FULL : []),
  ...chosen({ model, effort }),
  id,
  message,
];
// `codex exec --json` prints one event per line; the first names the thread.
export function parse(stdout, stderr, code) {
  let id = null,
    failure = null;
  for (const l of String(stdout || '').split('\n')) {
    if (!l.trim()) continue;
    try {
      const event = JSON.parse(l);
      if (event.type === 'thread.started' && event.thread_id) id = event.thread_id;
      if (event.type === 'turn.failed') failure = event.error?.message || 'turn.failed';
      if (event.type === 'error' && event.message) failure = failure || event.message;
    } catch {
      /* not an event */
    }
  }
  const all = `${stdout || ''}\n${stderr || ''}`;
  const activeWriter = /active writer/.test(all);
  const ok = code === 0 && !failure;
  const error = ok ? null : failure || (stderr || '').trim().split('\n').filter(Boolean).pop() || `종료 코드 ${code}`;
  return { id, ok, denied: false, error, activeWriter };
}
