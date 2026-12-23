import path from 'node:path';
import { atomicJSON, readLoose } from '../../core/storage.mjs';

const ID = /^[A-Za-z0-9_-]+$/;
// agy gives both the hook and the MCP server PLUGIN_DATA. The MCP process cwd is
// the plugin directory, never evidence of the caller's project.
// `dir`: the plugin's data folder, given by a caller agy does not start (the TF script).
const fileOf = (id, dir = process.env.PLUGIN_DATA) => {
  if (!dir) throw new Error('Antigravity PLUGIN_DATA가 없습니다.');
  if (!ID.test(id || '')) throw new Error('대화 ID가 유효하지 않습니다.');
  return path.join(dir, 'conversations', `${id}.json`);
};
export const registered = (id, dir) => (id ? readLoose(fileOf(id, dir)) : null);
// The conversations this one replaced, newest first: its record's `replaces` (the conversation a /clear
// left, written at its SessionStart), that one's, and so on, until a record without one or not readable.
export function replacedChain(id) {
  const seen = new Set([id]);
  let next = registered(id)?.replaces;
  while (typeof next === 'string' && ID.test(next) && !seen.has(next)) {
    seen.add(next);
    next = registered(next)?.replaces;
  }
  return [...seen].slice(1);
}
// The record is written whole. person (the project's instructions for a person's conversation went in, hook.mjs) stays
// once set: a turn that did not put them in again must not lose it, or they would go in every turn.
export function register(id, value) {
  if (!path.isAbsolute(value.cwd || '')) throw new Error('절대 작업 폴더가 필요합니다.');
  const person = value.person ?? registered(id)?.person;
  atomicJSON(fileOf(id), { ...value, ...(person === undefined ? {} : { person }) });
}
export function callerOf(request) {
  const meta = request?.params?._meta || {};
  const id = meta['antigravity.google/conversation_id'];
  const root = meta['antigravity.google/root_conversation_id'];
  return id && root && id !== root ? { conversation: root, agent: id } : { conversation: id, agent: null };
}
