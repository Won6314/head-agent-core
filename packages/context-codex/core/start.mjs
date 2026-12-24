import fs from 'node:fs';
import path from 'node:path';
import { ID_RE, locations, recordFile } from './storage.mjs';

const HOSTS = ['claude', 'codex', 'antigravity'];
const MEMORY = ['all', 'session', 'none'];
// A given memory value: a known one as it is, anything else session.
const memoryOf = (v) => (v === undefined || v === null ? {} : { memory: MEMORY.includes(v) ? v : 'session' });

// A start file: a client that opens a conversation (mobile chat) writes
// .head/state/start/<host>-<id>.json after it has the new ID and before the first prompt:
//   { session?, branch?, previous?, previous_host?, tf_slot?, memory? } — at least session or previous.
// previous is the conversation this one replaces (a /clear, or a handoff from another app: previous_host names
// that app, this conversation's own when left out): the new one takes over its place
// the way a Claude /clear does, and records it as previous. session/branch place a
// conversation with no previous place. Only the start hook reads it; no model or tool call
// is needed to choose this conversation's work. tf_slot ("<TF name>/<slot>") is a TF member's
// place, the one its spawn reserved (core/tf.mjs memberStart): the start hook's tf part fills it,
// as HEAD_CONTEXT_TF_SLOT does for a conversation started with that variable.
// memory ("all" | "session" | "none") narrows what this conversation's memory is (core/memory.mjs):
// the start hook records it on the conversation's connection. A value not known is read as
// "session" and never refuses the file.
// With HEAD_CONTEXT_SESSION set the variable overrides the file's session (when previous is absent or unconnected;
// a connected previous conversation's place still takes precedence in locate(), as on Claude /clear): the file's
// other fields are read where well formed (branch only when the file names no other session) and nothing is refused.
//
// consume: read once and remove (Antigravity: one start hook). Without it the file stays
// (Claude, Codex: several hook parts read the same file, in any order) until it is a day old.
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
  const SLOT = /^[^/\r\n]+\/[A-Za-z0-9_-]+$/;
  // previous names this very conversation (the same id in another app is another conversation).
  const itself = (v) => (!v.previous_host || v.previous_host === host) && v.previous === id;
  // The variable names the work session: the file gives its other well-formed fields, and is otherwise ignored.
  if (process.env.HEAD_CONTEXT_SESSION) {
    let v;
    try {
      v = JSON.parse(text);
    } catch {
      return null;
    }
    if (!v || typeof v !== 'object') return null;
    const said = (x) => typeof x === 'string' && x.trim() !== '';
    const elsewhere = said(v.session) && v.session !== process.env.HEAD_CONTEXT_SESSION;
    const previous =
      typeof v.previous === 'string' &&
      ID_RE.test(v.previous) &&
      (v.previous_host == null || HOSTS.includes(v.previous_host)) &&
      !itself(v);
    const given = {
      ...(said(v.branch) && !elsewhere ? { branch: v.branch } : {}),
      ...(previous ? { previous: v.previous } : {}),
      ...(previous && v.previous_host ? { previous_host: v.previous_host } : {}),
      ...(typeof v.tf_slot === 'string' && SLOT.test(v.tf_slot) ? { tf_slot: v.tf_slot } : {}),
      ...memoryOf(v.memory),
    };
    return Object.keys(given).length ? given : null;
  }
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('시작 파일은 JSON 객체여야 합니다.');
  const given = (key) => value[key] !== undefined && value[key] !== null;
  if (given('tf_slot') && (typeof value.tf_slot !== 'string' || !SLOT.test(value.tf_slot)))
    throw new Error('시작 파일의 tf_slot은 "<관리 TF 이름>/<자리>"여야 합니다.');
  const slot = given('tf_slot') ? { tf_slot: value.tf_slot } : {};
  if (given('session') && (typeof value.session !== 'string' || !value.session.trim()))
    throw new Error('시작 파일의 session은 비어 있지 않은 작업 세션 이름이어야 합니다.');
  if (given('branch') && (typeof value.branch !== 'string' || !value.branch.trim()))
    throw new Error('시작 파일의 branch는 비어 있지 않은 작업 브랜치 이름이어야 합니다.');
  if (given('branch') && !given('session')) throw new Error('시작 파일의 branch는 session과 함께 줍니다.');
  if (given('previous') && (typeof value.previous !== 'string' || !ID_RE.test(value.previous)))
    throw new Error('시작 파일의 previous는 이전 대화 ID(영문·숫자·_·-)여야 합니다.');
  if (given('previous_host') && !given('previous'))
    throw new Error('시작 파일의 previous_host는 previous와 함께 줍니다.');
  if (given('previous_host') && !HOSTS.includes(value.previous_host))
    throw new Error('시작 파일의 previous_host는 claude·codex·antigravity 중 하나여야 합니다.');
  if (given('previous') && itself(value)) throw new Error('시작 파일의 previous가 이 대화 자신입니다.');
  if (!given('session') && !given('previous'))
    throw new Error('시작 파일에는 session(작업 세션 이름)이나 previous(이전 대화 ID)가 있어야 합니다.');
  return {
    ...(given('session') ? { session: value.session } : {}),
    ...(given('branch') ? { branch: value.branch } : {}),
    ...(given('previous') ? { previous: value.previous } : {}),
    ...(given('previous_host') ? { previous_host: value.previous_host } : {}),
    ...slot,
    ...memoryOf(value.memory),
  };
}
