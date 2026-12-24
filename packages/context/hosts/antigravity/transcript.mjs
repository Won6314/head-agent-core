import fs from 'node:fs';
import { EXCHANGES, renderRecent } from '../../core/recent.mjs';
import { clientInput } from '../../core/instruction.mjs';
import { headCall } from './turn.mjs';

// Host record adaptation only: keep explicit user requests and visible model text,
// never the host's metadata, injected system messages, thinking or tool results.
export function steps(file) {
  if (!file) return [];
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    } // includes a partial final write
  });
}
export const checkpointOf = (rows) => {
  const row = rows.findLast((r) => r.type === 'CHECKPOINT' && r.status === 'DONE');
  return row ? `${row.step_index}:${row.created_at}` : null;
};
export function agySaves(rows) {
  const result = [];
  for (const row of rows) {
    if (row.type !== 'PLANNER_RESPONSE' || !Array.isArray(row.tool_calls)) continue;
    for (const call of row.tool_calls) {
      const own = headCall(call);
      if (own?.tool === 'save' && typeof own.input?.summary === 'string')
        result.push({ summary: own.input.summary, at: Date.parse(row.created_at) });
    }
  }
  return result;
}
// An input an ACP client put in by itself (core/instruction.mjs clientInput) is no person's: it stays as an
// exchange of its own, under its own heading, so the answer of that turn neither drops nor joins the person's.
const CLIENT_LABEL = { peer: '다른 대화 메시지 알림', 'agent-task': 'agent-task 결과' };
function exchanges(rows) {
  const spans = [[]];
  for (const row of rows) {
    if (row.type === 'CHECKPOINT') {
      spans.push([]);
      continue;
    }
    const span = spans.at(-1);
    if (row.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT') {
      const text = /^<USER_REQUEST>\n([\s\S]*?)\n<\/USER_REQUEST>/.exec(row.content || '')?.[1]?.trim();
      const label = CLIENT_LABEL[clientInput(text)];
      if (text && !/^\/[A-Za-z][\w:-]*(\s|$)/.test(text))
        span.push({ at: row.created_at, user: text, model: [], ...(label ? { label } : {}) });
    } else if (row.type === 'PLANNER_RESPONSE' && span.length && typeof row.content === 'string' && row.content.trim())
      span.at(-1).model.push(row.content.trim());
  }
  return spans.findLast((s) => s.length)?.slice(-EXCHANGES) || [];
}
// beforeCheckpoint (after a compaction): the stretch before the latest checkpoint, not the new prompt already
// written after it when PreInvocation runs. false (a conversation that was replaced): the newest stretch that has
// any exchange, whatever checkpoints came before it. Rendering lives in core/recent.mjs (as for Claude).
export function recentPart(rows, file, { beforeCheckpoint = true, ...options } = {}) {
  const at = beforeCheckpoint ? rows.findLastIndex((r) => r.type === 'CHECKPOINT') : -1;
  return renderRecent(exchanges(at >= 0 ? rows.slice(0, at) : rows), file, options);
}
