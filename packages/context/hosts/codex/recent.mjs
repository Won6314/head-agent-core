import fs from 'node:fs';
import path from 'node:path';
import { EXCHANGES, renderRecent } from '../../core/recent.mjs';

// Where a rollout is now. Codex moves it from <home>/sessions/YYYY/MM/DD to <home>/archived_sessions when the
// conversation is archived (mobile chat's close, /clear and handoff do that), and no hook runs to record it.
export function rolloutAt(file) {
  if (!file || fs.existsSync(file)) return file;
  const archived = path.resolve(path.dirname(file), '../../../..', 'archived_sessions', path.basename(file));
  return fs.existsSync(archived) ? archived : file;
}

// The recent exchanges of a Codex conversation (its rollout file), for the conversation a
// /clear replaced: what the person said (a UserMessage item) and the text the model showed
// after it (AgentMessage items). Tool calls, reasoning, developer and hook text are left out.
// A compaction (a `compacted` line) starts a new stretch; the last stretch that has any
// exchange is read, as for Claude.
const texts = (content) =>
  Array.isArray(content)
    ? content
        .filter((p) => /^text$/i.test(p?.type || '') && typeof p.text === 'string')
        .map((p) => p.text)
        .join('\n')
        .trim()
    : '';
export function exchanges(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const spans = [[]];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (r.type === 'compacted') {
      spans.push([]);
      continue;
    }
    const item = r.type === 'event_msg' && r.payload?.type === 'item_completed' ? r.payload.item : null;
    if (!item) continue;
    const span = spans.at(-1);
    if (item.type === 'UserMessage') {
      const text = texts(item.content);
      if (text && !/^\/[A-Za-z][\w:-]*(\s|$)/.test(text)) span.push({ at: r.timestamp, user: text, model: [] });
    } else if (item.type === 'AgentMessage' && span.length) {
      const text = texts(item.content);
      if (text) span.at(-1).model.push(text);
    }
  }
  return spans.findLast((s) => s.length)?.slice(-EXCHANGES) || [];
}
export const recentPart = (file, options) => (file ? renderRecent(exchanges(file), file, options) : '');
