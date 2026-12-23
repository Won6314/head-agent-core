import fs from 'node:fs';
import { socketThere } from '../../core/platform.mjs';
import { pidAlive } from '../../core/liveness.mjs';
import { readTail } from '../../core/storage.mjs';
import { restoreRead } from '../../core/instruction.mjs';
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
// task_complete ('ok') or turn_aborted ('interrupted') event after the turn started, else null. The first, not the
// last: a compaction task that follows an interrupted turn completes after it. Read from the last 1 MiB; when that
// starts after the turn did (a turn that wrote more), from the whole file.
const ROLLOUT_TAIL = 1024 * 1024;
function firstEnd(lines, startedAt) {
  let earliest = null;
  for (const l of lines) {
    let row;
    try {
      row = JSON.parse(l);
    } catch {
      continue;
    }
    const at = Date.parse(row?.timestamp);
    if (earliest === null && Number.isFinite(at)) earliest = at;
    if (row?.type !== 'event_msg' || !(at > startedAt)) continue;
    if (row.payload?.type === 'turn_aborted') return { closed: 'interrupted', earliest };
    if (row.payload?.type === 'task_complete') return { closed: 'ok', earliest };
  }
  return { closed: null, earliest };
}
export function turnClosed(project, id, active) {
  const file = readPresence(project, id)?.transcript_path;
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
// One row of the rollout for core/turn-tail.mjs: {at, tokens?, compact?, error?, acted?}, or null. A save is found by
// the first token_count after it (Codex writes a call's usage once the call is over), so no saveCall is told.
// Shell commands are not counted as acting: reading a file is one too.
export const USAGE_LINE = /"token_count"|"type":\s*"compacted"|"type":\s*"error"|"FileChange"|"McpToolCall"/;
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
  if (p?.type !== 'item_completed') return null;
  const item = p.item;
  if (item?.type === 'FileChange') return { at, acted: true };
  if (item?.type === 'McpToolCall')
    return ownTool(item) && restoreRead(item.tool, item.arguments?.action) ? null : { at, acted: true };
  return null;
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
export const newArgs = ({ prompt, permission, model, effort }) => [
  'exec',
  '--skip-git-repo-check',
  '--json',
  ...(permission === 'project' ? [] : ['-s', 'danger-full-access']),
  ...chosen({ model, effort }),
  prompt,
];
// `exec resume` takes no -s (measured: "unexpected argument '-s'").
export const resumeArgs = ({ id, message, full, model, effort }) => [
  'exec',
  'resume',
  '--skip-git-repo-check',
  '--json',
  ...(full ? ['--dangerously-bypass-approvals-and-sandbox'] : []),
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
