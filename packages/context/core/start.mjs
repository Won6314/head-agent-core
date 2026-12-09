import fs from 'node:fs';
import path from 'node:path';
import { locations, recordFile } from './storage.mjs';

// A start file: a client that opens a conversation (mobile chat) writes
// .head/state/start/<host>-<id>.json after it has the new ID and before the first prompt:
//   { session?, branch?, previous? } — at least session or previous.
// previous is the conversation this one replaces (a /clear): the new one takes over its place
// the way a Claude /clear does, and records it as previous. session/branch place a
// conversation with no previous place. Only the start hook reads it; no model or tool call
// is needed to choose this conversation's work.
//
// consume: read once and remove (Antigravity: one start hook). Without it the file stays
// (Codex: several hook parts read the same file, in any order) until it is a day old.
export function readStart(project, id, host, { consume = false } = {}) {
  const now = Date.now();
  const file = recordFile(locations(project).state, 'start', id, host);
  const dir = path.dirname(file);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const mine = new RegExp(`^${host}-[A-Za-z0-9_-]+\\.json$`);
  for (const name of entries) {
    if (!name.isFile() || !mine.test(name.name)) continue;
    const old = path.join(dir, name.name);
    try {
      if (now - fs.statSync(old).mtimeMs > 86400000) fs.unlinkSync(old);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  // A consumed request (including a bad one or one overridden by the env) must
  // not unexpectedly attach a later start. Errors go to the hook's one-line notice.
  if (consume) fs.unlinkSync(file);
  if (process.env.HEAD_CONTEXT_SESSION) return null;
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object') throw new Error('시작 파일은 JSON 객체여야 합니다.');
  const given = (key) => value[key] !== undefined && value[key] !== null;
  if (given('session') && (typeof value.session !== 'string' || !value.session.trim()))
    throw new Error('시작 파일의 session은 비어 있지 않은 작업 세션 이름이어야 합니다.');
  if (given('branch') && (typeof value.branch !== 'string' || !value.branch.trim()))
    throw new Error('시작 파일의 branch는 비어 있지 않은 작업 브랜치 이름이어야 합니다.');
  if (given('branch') && !given('session')) throw new Error('시작 파일의 branch는 session과 함께 줍니다.');
  if (given('previous') && (typeof value.previous !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value.previous)))
    throw new Error('시작 파일의 previous는 이전 대화 ID(영문·숫자·_·-)여야 합니다.');
  if (given('previous') && value.previous === id) throw new Error('시작 파일의 previous가 이 대화 자신입니다.');
  if (!given('session') && !given('previous'))
    throw new Error('시작 파일에는 session(작업 세션 이름)이나 previous(이전 대화 ID)가 있어야 합니다.');
  return {
    ...(given('session') ? { session: value.session } : {}),
    ...(given('branch') ? { branch: value.branch } : {}),
    ...(given('previous') ? { previous: value.previous } : {}),
  };
}
