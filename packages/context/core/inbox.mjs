import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicText, locations, noSymlink, parsePreviousRef, readLoose, recordFile } from './storage.mjs';
import { pidAlive } from './liveness.mjs';
import { envelope } from './protocol.mjs';

export const STALE_MS = 10 * 60 * 1000;
// The inbox folder of one conversation of any app.
export const inboxDir = (project, host, id) => {
  const { state } = locations(project);
  recordFile(state, 'inbox', id, host); // refuses a bad host or id
  return noSymlink(path.join(state, 'inbox', `${host}-${id}`));
};
// A Claude conversation's own handoff inbox: separate from claude-<id> (core/app-turn.mjs) so messages moved at
// handoff stay owned by the successor even if a replaced conversation later takes a new active TF seat.
export const handoffInboxDir = (project, host, id) => {
  const { state } = locations(project);
  recordFile(state, 'inbox', id, host);
  return noSymlink(path.join(state, 'inbox', `handoff-${host}-${id}`));
};
// Move waiting top-level *.json messages from replaced conversations' inboxes into the successor's inbox at handoff
// time. Preserves arrival-ordered filenames and leaves .taking-*/.broken/.overflow untouched.
// activeSeats (optional Set of "<host>:<id>"): older ancestors holding an active TF seat are excluded so a second
// handoff (B -> C) never steals mail addressed to a reactivated earlier holder (A), while directRefs (B, which may
// still hold the transferring seat until parallel SessionStart tf finishes follow()) are always migrated.
export function migrateInbox(project, self, directRefs, toDir, activeSeats = null) {
  let exclude = null;
  if (activeSeats?.size) {
    exclude = new Set(activeSeats);
    for (const entry of directRefs) {
      const ref = parsePreviousRef(entry, self.host);
      if (ref?.host) exclude.delete(`${ref.host}:${ref.id}`);
    }
  }
  const fromTargets = previousInboxChain(project, self, directRefs, { includeSelf: false, exclude });
  let made = false;
  for (const target of fromTargets) {
    const dirs = target.dir
      ? [target.dir]
      : [
          inboxDir(project, target.host, target.id),
          ...(target.host === 'claude' ? [handoffInboxDir(project, 'claude', target.id)] : []),
        ];
    for (const fromDir of dirs) {
      if (fromDir === toDir) continue;
      let files;
      try {
        files = fs
          .readdirSync(fromDir)
          .filter((f) => f.endsWith('.json'))
          .sort();
      } catch {
        continue;
      }
      if (!files.length) continue;
      if (!made) {
        fs.mkdirSync(toDir, { recursive: true });
        made = true;
      }
      for (const f of files) {
        try {
          fs.renameSync(path.join(fromDir, f), path.join(toDir, f));
        } catch {
          /* taken or moved concurrently */
        }
      }
    }
  }
}
// A new message file's name in an inbox folder. Names sort in the order the messages came in: the
// time, then a count within that millisecond (past this process's last one and past any file
// already waiting with the same time), then a random part.
let lastAt = '',
  lastCount = -1;
export function inboxName(dir, at = new Date().toISOString()) {
  const stamp = at.replace(/[:.]/g, '-');
  let count = at === lastAt ? lastCount + 1 : 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      const m = f.startsWith(`${stamp}-`) && /^(\d{6})-/.exec(f.slice(stamp.length + 1));
      if (m) count = Math.max(count, Number(m[1]) + 1);
    }
  } catch {
    /* no folder yet: the first */
  }
  lastAt = at;
  lastCount = count;
  return path.join(dir, `${stamp}-${String(count).padStart(6, '0')}-${randomUUID()}.json`);
}
// The waiting messages, oldest first, taken out of the inbox for one prompt.
// A message is taken by moving its file into this taker's own folder (.taking-<pid>-<id>),
// so two takers at once never both get it; the folder is removed by done(), after the
// messages were given. A taker that died before that leaves its folder behind, and the next
// taker puts those messages back first (its process is gone, or it is older than STALE_MS).
// So a message is given once, or once more: if a taker dies between giving and done(), or if
// a living taker is held past STALE_MS and another taker puts its messages back.
// A message file that cannot be read is not given and not removed: it is moved to the
// inbox's .broken folder, and its path is returned (broken) for the conversation to be told.
// The caller does the first folder listing by its own rules. items: the messages with where each is held
// ({message, file, claim}), for a caller that puts some of them back (takeChain).
export function takeFrom(dir, names, { now = Date.now() } = {}) {
  for (const name of names) {
    const m = /^\.taking-(\d+)-/.exec(name);
    if (!m) continue;
    const claim = path.join(dir, name);
    let old = false;
    try {
      old = now - fs.statSync(claim).mtimeMs > STALE_MS;
    } catch {
      continue;
    }
    if (pidAlive(Number(m[1])) && !old) continue;
    try {
      for (const f of fs.readdirSync(claim))
        if (f.endsWith('.json')) fs.renameSync(path.join(claim, f), path.join(dir, f));
      fs.rmSync(claim, { recursive: true, force: true });
    } catch {
      /* another taker is putting them back */
    }
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  if (!files.length) return { messages: [], broken: [], items: [], done() {} };
  const claim = path.join(dir, `.taking-${process.pid}-${randomUUID()}`);
  fs.mkdirSync(claim);
  const messages = [],
    broken = [],
    items = [];
  for (const f of files) {
    try {
      fs.renameSync(path.join(dir, f), path.join(claim, f));
    } catch {
      continue;
    } // another taker has it
    const message = readLoose(path.join(claim, f));
    if (message) {
      messages.push(message);
      items.push({ message, file: f, claim });
      continue;
    }
    const aside = path.join(dir, '.broken');
    fs.mkdirSync(aside, { recursive: true });
    fs.renameSync(path.join(claim, f), path.join(aside, f));
    broken.push(path.join(aside, f));
  }
  const done = () => fs.rmSync(claim, { recursive: true, force: true });
  if (!messages.length) done();
  return { messages, broken, items, done };
}
// A waiting message as the conversation is given it (core/protocol.mjs envelope).
export const asMessage = (m) => envelope({ from: m.from, fromName: m.from_name, text: m.text });
// What a conversation is told of messages that could not be read.
export const brokenNotice = (broken) =>
  broken.length
    ? `head-context: 이 대화로 온 메시지 ${broken.length}개를 읽을 수 없어 전하지 못하고 따로 두었습니다: ${broken.join(', ')}`
    : '';

const CHAIN = 32;
// The conversations whose inboxes `self` ({host, id}) takes: itself and the ones it replaced, over every app.
// extra: the ones its start file or registration names (refs as in core/storage.mjs parsePreviousRef); from each,
// the `previous` of its connection record. includeSelf: false leaves its own inbox out (a Claude conversation's own
// is for the turns core/app-turn.mjs runs).
export function previousInboxChain(project, self, extra = [], { includeSelf = true, exclude = null } = {}) {
  const { state } = locations(project);
  const selfKey = `${self.host}:${self.id}`;
  const queue = [self, ...extra.map((entry) => parsePreviousRef(entry, self.host)).filter((ref) => ref?.host)],
    seen = new Set(),
    chain = [];
  while (queue.length && chain.length < CHAIN) {
    const { host, id } = queue.shift();
    const key = `${host}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (key !== selfKey && exclude?.has(key)) continue;
    chain.push({ host, id });
    const bound = readLoose(recordFile(state, 'conversations', id, host));
    for (const entry of Array.isArray(bound?.previous) ? bound.previous : []) {
      const previous = parsePreviousRef(entry, host);
      if (previous) queue.push(previous);
    }
  }
  return includeSelf ? chain : chain.slice(1);
}

const leftNotice = (count) => `…(이전 대화 인박스에 남은 메시지 ${count}건은 다음 턴에 전달됩니다.)`;
// One message alone over the limit: its whole text goes to a file beside the inboxes, and what is given is its
// beginning with that file's path, inside a whole envelope.
function overflow(item, rendered, limit) {
  const name = `${item.host}-${item.id}-${path.basename(item.file, '.json')}.txt`;
  const file = path.join(path.dirname(item.dir), '.overflow', name);
  atomicText(file, rendered);
  const pointer = `\n…(전문: ${file})`;
  const room = Math.max(0, limit - asMessage({ ...item.message, text: pointer }).length);
  const start = String(item.message.text ?? '')
    .slice(0, room)
    .replace(/[\uD800-\uDBFF]$/, ''); // never half a character
  return asMessage({ ...item.message, text: start + pointer });
}
// The waiting messages of several inboxes ([{host, id}]) as one take: texts (each as the conversation is given it)
// in arrival order, broken, remaining, and done() for every folder taken from, to be called after they were given.
// strict: an inbox folder that is there but cannot be listed is an error (Antigravity), else it is empty.
// budget: the characters texts and brokenNotice may fill, a blank line between each. Messages past it go back to
// their inbox at once for the next turn (remaining; the last text says so); one alone over it is cut (overflow).
export function takeChain(project, targets, { strict = false, now, budget = Infinity } = {}) {
  const takes = [],
    items = [];
  for (const target of targets) {
    const { host, id } = target;
    const dir = target.dir || inboxDir(project, host, id);
    let names;
    if (strict) {
      if (!fs.existsSync(dir)) continue;
      names = fs.readdirSync(dir);
    } else
      try {
        names = fs.readdirSync(dir);
      } catch {
        continue; // no inbox yet: nothing waits
      }
    const take = takeFrom(dir, names, { now });
    takes.push(take);
    items.push(...take.items.map((item) => ({ ...item, dir, host, id })));
  }
  const at = (item) => String(item.message.at);
  items.sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
  const broken = takes.flatMap((t) => t.broken);
  const done = () => takes.forEach((t) => t.done());
  if (budget === Infinity) return { texts: items.map((i) => asMessage(i.message)), broken, remaining: 0, done };

  const GAP = 2; // the blank line between two texts
  const available = budget - (broken.length ? brokenNotice(broken).length + GAP : 0);
  const texts = [];
  let used = 0;
  for (const [i, item] of items.entries()) {
    const after = items.length - i - 1,
      reserve = after ? leftNotice(after).length + GAP : 0,
      rendered = asMessage(item.message);
    if (!texts.length && rendered.length > available) {
      texts.push(overflow(item, rendered, available - reserve));
      used = texts[0].length;
      break;
    }
    const size = (texts.length ? GAP : 0) + rendered.length;
    if (texts.length && used + size + reserve > available) break;
    texts.push(rendered);
    used += size;
  }
  const left = items.slice(texts.length);
  for (const item of left) fs.renameSync(path.join(item.claim, item.file), path.join(item.dir, item.file));
  if (left.length && used + GAP + leftNotice(left.length).length <= available) texts.push(leftNotice(left.length));
  return { texts, broken, remaining: left.length, done };
}
