import fs from 'node:fs';
import path from 'node:path';
import { atomicJSON, locations, recordFile, readLoose, records, noSymlink } from '../../core/storage.mjs';
import { takeFrom, inboxName } from '../../core/inbox.mjs';
import { instructionLine } from '../../core/instruction.mjs';
import { agyOwner, antigravityAlive, runOf } from './process.mjs';
import { processOf, processBirth } from '../../core/platform.mjs';

const presenceFile = (project, id) => recordFile(locations(project).state, 'presence', id, 'antigravity');
export const readPresence = (project, id) => readLoose(presenceFile(project, id));
export function writePresence(project, { conversation_id, transcript_path, said }) {
  // The agy that serves the conversation to its client: a pps front, not the worker running its turn.
  const owner = agyOwner(process.ppid, processOf, processBirth, { front: true });
  // How the owner runs the conversation (process.mjs runOf); left out when its command line
  // cannot be read, and then the conversation counts as an app's (never run from the command line).
  const run = owner.pid ? runOf(processOf(owner.pid)?.argv) : null;
  const line = said && !said.trim().startsWith('/') ? instructionLine(said) : null;
  const value = {
    ...readPresence(project, conversation_id),
    host: 'antigravity',
    conversation_id,
    cwd: project,
    // Replace owner identity on resume too; do not retain a previous process's start.
    pid: undefined,
    start: undefined,
    run: undefined,
    ...owner,
    ...(run ? { run } : {}),
    ...(transcript_path ? { transcript_path } : {}),
    // An input that is not a person's (core/instruction.mjs instructionLine) keeps the last person's line.
    ...(line ? { said: line } : {}),
    at: new Date().toISOString(),
  };
  atomicJSON(presenceFile(project, conversation_id), value);
  return value;
}
// The ACP client that holds the conversation and wakes it while it rests marks itself here: the calling
// process ({pid, start}) is written as woken_by, the rest of the presence kept. Nothing is written when the
// conversation has no presence yet (its first prompt's hook writes one); false then.
export function markWoken(project, id, { pid = process.pid } = {}) {
  const presence = readPresence(project, id);
  if (!presence) return false;
  const start = processBirth(pid);
  atomicJSON(presenceFile(project, id), { ...presence, woken_by: { pid, ...(start ? { start } : {}) } });
  return true;
}
// A subagent is an in-conversation task: it is not listed, so its presence is removed.
export const dropPresence = (project, id) => fs.rmSync(presenceFile(project, id), { force: true });
export function antigravityLive(project, known = new Map()) {
  return records(path.join(locations(project).state, 'presence'), { loose: true })
    .filter((p) => p.host === 'antigravity' && antigravityAlive(p))
    .map((p) => ({
      conversation_id: p.conversation_id,
      host: 'antigravity',
      title: p.title || known.get(p.conversation_id)?.title,
      address: `antigravity:${p.conversation_id}`,
      last_at: Date.parse(p.at),
      entrypoint: 'antigravity-acp',
      said: p.said || null,
    }))
    .sort((a, b) => b.last_at - a.last_at);
}
const inboxDir = (project, id) => {
  recordFile(locations(project).state, 'inbox', id, 'antigravity');
  return noSymlink(path.join(locations(project).state, 'inbox', `antigravity-${id}`));
};
export function queue(project, id, { from, from_name, text }) {
  const at = new Date().toISOString();
  const file = inboxName(inboxDir(project, id), at);
  atomicJSON(file, {
    from,
    ...(from_name ? { from_name } : {}),
    text,
    at,
  });
  return file;
}
// Take via core/inbox.mjs as Codex does; only a missing inbox is empty, other first-listing failures become a hook error line.
function takeOne(project, id) {
  const dir = inboxDir(project, id);
  if (!fs.existsSync(dir)) return { messages: [], broken: [], done() {} };
  return takeFrom(dir, fs.readdirSync(dir));
}
// The conversation's own inbox and those of the conversations it replaced (`replaced`: the ids a /clear
// left, newest first), as one take: messages in arrival order, done() for every folder taken from.
export function take(project, id, replaced = []) {
  if (!replaced.length) return takeOne(project, id);
  const takes = [id, ...replaced].map((cid) => takeOne(project, cid));
  return {
    messages: takes.flatMap((t) => t.messages).sort((a, b) => String(a.at).localeCompare(String(b.at))),
    broken: takes.flatMap((t) => t.broken),
    done: () => takes.forEach((t) => t.done()),
  };
}
