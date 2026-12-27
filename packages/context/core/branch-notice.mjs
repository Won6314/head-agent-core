import fs from 'node:fs';
import path from 'node:path';
import { atomicJSON, locations, noSymlink, parsePreviousRef } from './storage.mjs';
import { isOpen } from './lifecycle.mjs';

// Notices for the conversations on a work branch, left by any program as .head/state/branch-notice/<name>.json, whole
// from the moment they have that name: {session, branch, text, at, to?}. The first conversation on that branch to start
// a turn or save is given it, once; with `to` ("<app>:<id>") only that conversation, wherever it is, or the one that
// replaced it by a /clear. Moving a file to given/ is what takes it, so two that come at once never both have it. There
// it says who got it (given: {to, at, where}), or that its branch was not open ({to: null, at, why: "closed"}); what is
// in given/ is for the program that left it to remove.
const TEXT_CHARS = 2000;

// What a conversation is given now, up to `limit` characters: {texts, own}; own: whether one of them was for its branch
// (without `to`). A notice that does not fit waits. place() → {session, stem} or null, headerOf(session, branch) → the
// declaration or null, clearedOf(host, id) → the conversation that one replaced by a /clear ({host, id}) or null: each
// asked only when a file needs it.
export function takeBranchNotices(project, { host, id, place, where, limit, headerOf, clearedOf }) {
  const dir = noSymlink(path.join(locations(project).state, 'branch-notice')),
    self = `${host}:${id}`,
    texts = [];
  let names,
    own = false,
    room = limit;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { texts, own };
  }
  // Whether this process is the one that moved it.
  const move = (name, as = name) => {
    fs.mkdirSync(path.join(dir, 'given'), { recursive: true });
    try {
      fs.renameSync(path.join(dir, name), path.join(dir, 'given', as));
      return true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return false;
    }
  };
  const mark = (name, notice, given) =>
    atomicJSON(path.join(dir, 'given', name), { ...notice, given: { ...given, at: new Date().toISOString() } });
  let selves;
  const isSelf = (to) => {
    if (to === self) return true;
    selves ??= replacedBy({ host, id }, clearedOf);
    return selves.has(to);
  };
  const take = (name) => {
    let raw;
    try {
      raw = fs.readFileSync(path.join(dir, name), 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return;
    }
    const notice = parsed(raw);
    if (!notice) {
      if (move(name, `${name}.broken`))
        console.error(`head-context: 읽을 수 없는 브랜치 알림을 옮겨 두었습니다: ${name}`);
      return;
    }
    const { session, branch, to } = notice;
    if (to !== undefined) {
      if (!isSelf(to)) return;
    } else {
      const header = headerOf(session, branch);
      if (!header || !isOpen(header.status)) {
        if (move(name)) mark(name, notice, { to: null, why: 'closed' });
        return;
      }
      const at = place();
      if (at?.session !== session || at.stem !== branch) return;
    }
    const chars = Array.from(notice.text),
      text = chars.length > TEXT_CHARS ? `${chars.slice(0, TEXT_CHARS).join('')}…(2,000자에서 잘랐다)` : notice.text,
      length = Array.from(text).length;
    if (length > room || !move(name)) return;
    room -= length;
    texts.push(text);
    own ||= to === undefined;
    mark(name, notice, { to: self, where });
  };
  for (const name of names.filter((n) => n.endsWith('.json')).sort())
    try {
      take(name);
    } catch (error) {
      console.error(`head-context: 브랜치 알림 ${name}: ${error.message}`); // the others still go
    }
  return { texts, own };
}
function parsed(raw) {
  let notice;
  try {
    notice = JSON.parse(raw);
  } catch {
    return null;
  }
  const { session, branch, text, to } = notice ?? {};
  if (![session, branch, text].every((v) => typeof v === 'string')) return null;
  return to === undefined || (typeof to === 'string' && parsePreviousRef(to)?.host) ? notice : null;
}
// The conversations this one replaced by a /clear, one after another, as "<app>:<id>".
function replacedBy(self, clearedOf) {
  const seen = new Set();
  for (let at = clearedOf(self.host, self.id); at && !seen.has(`${at.host}:${at.id}`); at = clearedOf(at.host, at.id))
    seen.add(`${at.host}:${at.id}`);
  return seen;
}
