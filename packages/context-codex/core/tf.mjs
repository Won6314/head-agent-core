import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { locations, atomicJSON, atomicText, readState, validName, noSymlink, line } from './storage.mjs';
import { locked, heldBy } from './lock.mjs';
import { sessions } from './sessions.mjs';

// The managed TF (관리 TF): one manager conversation that runs member conversations, with a
// board the user reads beside it. Its records live in the project, .head/tf/<name>/:
//   tf.json   — {version, name, title, goal, status:'open'|'closed', permission:'full'|'project',
//                manager:{host,id,since,previous}, members:[{role,host,id,previous,session,how,
//                slot?,status,next,detail?,added_at,updated_at,removed_at?,removed_reason?,left?}],
//                asks:[{key,title,recommend,text?,waiting?,at}] (in the order the board shows), recent, created_at, updated_at,
//                closed_at?}. Nothing is deleted: a closed TF stays closed,
//                a member who left keeps its line with removed_at, and (0.10.4) left: 'closed' (its
//                conversation was closed) or 'kept' (its conversation was left as it was).
//   board.js  — tfBoard(<JSON>); the board page (board.html, a copy of assets/tf-board.html)
//                loads it again every 2 seconds.
// This module is the only writer of these files, always under .head/tf/.all.lock (withTf). It
// knows no app: the caller says which app and conversation it is.
const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANAGER_FILE = path.join(PLUGIN, 'instructions', 'TF_MANAGER.md');
const BOARD_ASSET = path.join(PLUGIN, 'assets', 'tf-board.html');
export const MANAGER = '관리자';
export const STATUSES = ['진행', '막힘', '기다림', '끝남'];
const RECENT = 10;
// The board is read at a glance: these fields are short, with a cap in characters; the long text
// goes to the detail fields (an ask's text and waiting, a row's detail), shown when opened.
export const LIMITS = { title: 20, recommend: 12, next: 30 };
const KEY = /^[A-Za-z0-9가-힣._-]{1,20}$/;
const ID = /^[A-Za-z0-9_-]+$/;

// A refusal of the TF script, told as one line (상세변경계획 A ④).
export class TfError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const fail = (code, message) => {
  throw new TfError(code, message);
};
export const E = {
  E2: (tf, who) =>
    fail(
      'E2',
      `이 대화는 이미 관리 TF '${tf.title}'의 ${who.role === 'manager' ? MANAGER : `구성원 '${who.member.role}'`}입니다. 한 대화는 관리 TF 하나에만 속합니다.`,
    ),
  E3: (tf) =>
    fail(
      'E3',
      `관리 TF '${tf.name}'에는 이미 관리자(${tf.manager.host}:${String(tf.manager.id).slice(0, 8)})가 있습니다.`,
    ),
  E4: () => fail('E4', '관리 TF의 관리자만 할 수 있습니다.'),
  E5: (tf) => fail('E5', `관리 TF '${tf.name}'은 닫혀 있습니다.`),
  E6: () =>
    fail('E6', "맡은 일 이름은 한 줄, 40자 이하이고 '관리자'가 아니며 이 TF의 현재 구성원과 겹치지 않아야 합니다."),
  E7: () => fail('E7', '대화 목록(conversations)의 보낼 곳을 그대로 주세요(claude:/codex:/antigravity:/uds:).'),
  E8: (address) => fail('E8', `이 프로젝트의 대화가 아닙니다: ${address}`),
  E9: () => fail('E9', '이 대화 자신은 대상이 될 수 없습니다.'),
  E10: (tf) =>
    fail(
      'E10',
      `그 대화는 관리 TF '${tf.title}'에 속해 있습니다. 사용자가 옮기라고 하면 그 TF 관리자가 먼저 풀어야 합니다.`,
    ),
  E11: (role) => fail('E11', `이 TF에 '${role}' 구성원이 없습니다.`),
  E12: () =>
    fail(
      'E12',
      '이 프로젝트에 첫 실행 질문이 남아 있어 띄운 대화의 첫 답을 가로챕니다. 사용자에게 먼저 답을 받으세요.',
    ),
  E13: (session) => fail('E13', `작업 세션 '${session}'이 없습니다.`),
  E14: () => fail('E14', '첫 지시는 비어 있지 않고 100,000바이트 이하여야 합니다.'),
  E15: (cause) => fail('E15', `띄우지 못했습니다: ${cause}. 명단은 되돌렸습니다.`),
  E16: () => fail('E16', '이 대화는 관리 TF에 속하지 않습니다.'),
  E17: () => fail('E17', '구성원은 "관리자" 주소만 받습니다.'),
  E18: (role) => fail('E18', `'${role}'은 아직 띄우는 중입니다. 첫 턴이 끝나면 주소가 생깁니다.`),
  E21: (key) => fail('E21', `현황판에 '${key}' 정할 것이 없습니다.`),
  E22: () => fail('E22', 'key는 영문·숫자·한글·._- 20자 이하입니다.'),
  E23: () => fail('E23', 'status는 진행·막힘·기다림·끝남 중 하나입니다.'),
  E24: (where) =>
    fail('E24', `이 대화는 작업 세션에 연결돼 있지 않습니다. 작업 세션을 먼저 불러오세요.${where ? ` (${where})` : ''}`),
  E25: () =>
    fail('E25', '그 대화는 작업 세션에 연결돼 있지 않습니다. 그 대화가 작업 세션을 먼저 불러와야 묶을 수 있습니다.'),
  E26: (name) => fail('E26', `관리 TF '${name}'이 없습니다.`),
  E29: () => fail('E29', '--to는 1 이상의 정수입니다(1이 맨 위).'),
  // 0.10.4: letting a member go says what becomes of its conversation; there is no default.
  E30: () =>
    fail(
      'E30',
      `구성원을 풀 때는 그 대화를 닫을지 남길지 정해야 합니다(풀지 않았습니다). ${CHOICES} 한 번에 한 구성원씩 풉니다.`,
    ),
  E31: (roles) =>
    fail(
      'E31',
      `TF를 닫으려면 구성원마다 그 대화를 닫을지 남길지 정해야 합니다(닫지 않았습니다). 정하지 않은 구성원: ${roles.map((r) => `'${r}'`).join(', ')}. --close <맡은 일>: 명단에서 풀고 그 대화를 닫음 · --keep <맡은 일>: 명단에서만 풀고 대화는 그대로 둠(스스로 도는 대화로 돌아감). 구성원마다 여러 번 주거나 --all close|keep으로 모두 같게 정합니다.`,
    ),
  E32: (role) => fail('E32', `'${role}'을 닫기(--close)와 남기기(--keep)에 함께 주었습니다. 하나만 고르세요.`),
  E33: (role, why, after) => fail('E33', `'${role}'의 대화를 닫지 못했습니다: ${why}. ${after}`),
  E34: () => fail('E34', '--all은 close 또는 keep입니다.'),
  E27: (field, count, detail) =>
    fail(
      'E27',
      `--${field}: ${LIMITS[field]}자 이하로 짧게 쓰세요(지금 ${count}자). 현황판은 한눈에 보는 곳이라 긴 글은 --${detail}에 씁니다.`,
    ),
  E28: () =>
    fail(
      'E28',
      `정할 것에는 짧은 제목 --title(${LIMITS.title}자 이하)과 짧은 추천 --recommend(${LIMITS.recommend}자 이하)가 있어야 합니다. 물음·근거는 --text, 기다리는 일은 --waiting에 씁니다.`,
    ),
};
const CHOICES =
  "remove --close <맡은 일>: 명단에서 풀고 그 대화를 닫음(돌고 있는 대화는 닫지 않고 알림) · remove --keep <맡은 일>: 명단에서만 풀고 대화는 그대로 둠(스스로 도는 대화로 돌아감).";
export const LEFT = { close: 'closed', keep: 'kept' };
export const W1 =
  '이 컴퓨터에서는 Codex 기본 샌드박스로 셸이 돌지 않습니다(codex sandbox 확인 실패). project 권한이면 구성원이 보고 스크립트를 못 돌립니다. full을 권합니다.';

const tfRoot = (project) => noSymlink(path.join(locations(project).root, 'tf'));
export const tfDir = (project, name) => path.join(tfRoot(project), validName(name));
export const boardFile = (project, name) => path.join(tfDir(project, name), 'board.html');
const turnFile = (project, name) => noSymlink(path.join(locations(project).state, 'turn', name));
const nowIso = () => new Date().toISOString();

// Every TF of the project, by name. A broken tf.json is moved aside and told (readState).
export function allTfs(project) {
  const root = tfRoot(project);
  let names;
  try {
    names = fs.readdirSync(root, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return names
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => {
      try {
        validName(d.name);
      } catch {
        return null;
      }
      return readState(path.join(root, d.name, 'tf.json'), null);
    })
    .filter((tf) => tf && typeof tf === 'object' && tf.name)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
export const current = (tf) => (tf.members || []).filter((m) => !m.removed_at);
const isOpen = (tf) => tf.status === 'open';
// What one conversation is in one TF: the manager, a current member, or nothing (null).
export function roleOf(tf, host, id) {
  if (!id) return null;
  if (tf.manager?.host === host && tf.manager?.id === id) return { role: 'manager' };
  const member = current(tf).find((m) => m.host === host && m.id === id);
  return member ? { role: 'member', member } : null;
}
// The TF a conversation belongs to: an open TF where it is the manager or a current member,
// else a closed TF it managed (its members were all let go when it closed). null when none.
export function belonging(tfs, host, id) {
  for (const tf of tfs.filter(isOpen)) {
    const who = roleOf(tf, host, id);
    if (who) return { tf, ...who };
  }
  for (const tf of tfs.filter((t) => !isOpen(t)))
    if (tf.manager?.host === host && tf.manager?.id === id) return { tf, role: 'manager' };
  return null;
}
// The open TF (other than `except`) that already holds this conversation.
const otherOpen = (tfs, host, id, except) => {
  for (const tf of tfs.filter((t) => isOpen(t) && t.name !== except)) {
    const who = roleOf(tf, host, id);
    if (who) return { tf, ...who };
  }
  return null;
};

// A role name: one line, at most 40 characters, not the manager's name (E6). Whether it is
// taken by another current member is asked where the member is known (taken()).
export function checkRole(role) {
  if (typeof role !== 'string' || !role.trim() || /[\r\n]/.test(role) || role.trim().length > 40) E.E6();
  role = role.trim();
  if (role === MANAGER) E.E6();
  return role;
}
const taken = (tf, role) => current(tf).find((m) => m.role === role) || null;
const oneLine = (value, label) => (value === undefined || value === null ? undefined : line(String(value), label));
// A short board field: one line within its cap (E27), counted in characters as the page shows them.
const short = (value, field, detail) => {
  const text = line(String(value), field);
  const count = [...text].length;
  if (count > LIMITS[field]) E.E27(field, count, detail);
  return text;
};
const given = (value) => value !== undefined && value !== null && String(value).trim() !== '';

// withTf: everything that changes TF records, under one lock. fn gets {tfs, get(name), save(tf),
// render(tf)}: save writes tf.json and draws its board, render only draws the board (a
// command-line turn started or ended). Saved and rendered after fn returns.
export function withTf(project, fn) {
  const root = tfRoot(project);
  fs.mkdirSync(root, { recursive: true });
  return locked(path.join(root, '.all'), () => {
    const tfs = allTfs(project);
    const saved = new Map(),
      drawn = new Map();
    const result = fn({
      tfs,
      get: (name) => tfs.find((t) => t.name === name) || null,
      add: (tf) => tfs.push(tf),
      save: (tf) => saved.set(tf.name, tf),
      render: (tf) => drawn.set(tf.name, tf),
    });
    for (const tf of saved.values()) {
      tf.updated_at = nowIso();
      atomicJSON(path.join(tfDir(project, tf.name), 'tf.json'), tf);
      renderBoard(project, tf);
    }
    for (const tf of drawn.values()) if (!saved.has(tf.name)) renderBoard(project, tf);
    return result;
  });
}
const pushRecent = (tf, kind, text) => {
  tf.recent = [{ kind, text, at: nowIso() }, ...(tf.recent || [])].slice(0, RECENT);
};

// ②-1 promote (inside withTf). Returns the TF and whether anything changed.
export function promote(ctx, { name, title, goal, permission, host, id }) {
  validName(name);
  const other = otherOpen(ctx.tfs, host, id, name);
  if (other) E.E2(other.tf, other);
  let tf = ctx.get(name);
  const at = nowIso();
  if (!tf) {
    tf = {
      version: 1,
      name,
      title: title ?? name,
      goal: goal ?? '',
      status: 'open',
      permission: permission || 'full',
      manager: { host, id, since: at, previous: [] },
      members: [],
      asks: [],
      recent: [],
      created_at: at,
      updated_at: at,
    };
    ctx.add(tf);
    ctx.save(tf);
    return { tf, changed: true };
  }
  if (isOpen(tf)) {
    if (tf.manager?.host === host && tf.manager?.id === id) return { tf, changed: false };
    E.E3(tf);
  }
  // Closed: opened again with this conversation as its manager; old member lines stay let go.
  tf.status = 'open';
  delete tf.closed_at;
  tf.manager = { host, id, since: at, previous: [] };
  if (title !== undefined) tf.title = title;
  if (goal !== undefined) tf.goal = goal;
  if (permission) tf.permission = permission;
  ctx.save(tf);
  return { tf, changed: true };
}
// ②-2 close. left: each current member's role → 'closed' | 'kept' (0.10.4), what became of its conversation.
export function close(ctx, tf, reason, left = {}) {
  const at = nowIso();
  tf.status = 'closed';
  tf.closed_at = at;
  for (const m of current(tf)) {
    m.removed_at = at;
    m.removed_reason = reason || 'TF 닫음';
    if (left[m.role]) m.left = left[m.role];
  }
  tf.asks = [];
  pushRecent(tf, '끝남', 'TF 닫음');
  ctx.save(tf);
}
// ②-3 add / C9 join: a member line for an existing conversation. Same TF, same role, same
// conversation: nothing changes. Returns the member.
export function addMember(ctx, tf, { role, host, id, session, how }) {
  const holder = taken(tf, role);
  if (holder) {
    if (holder.host === host && holder.id === id) return holder;
    E.E6();
  }
  const at = nowIso();
  const member = {
    role,
    host,
    id,
    previous: [],
    session,
    how,
    status: '진행',
    next: '',
    added_at: at,
    updated_at: at,
  };
  tf.members = [...(tf.members || []), member];
  ctx.save(tf);
  return member;
}
// ②-4 remove. left: 'closed' | 'kept' (0.10.4), what became of its conversation.
export function removeMember(ctx, tf, role, reason, left) {
  const member = taken(tf, role);
  if (!member) E.E11(role);
  member.removed_at = nowIso();
  member.removed_reason = reason || '';
  if (left) member.left = left;
  ctx.save(tf);
  return member;
}
// ②-5 spawn: an empty place for a conversation still being started (slot), with its request file.
export function reserve(ctx, tf, { role, host, id, slot, session }) {
  if (taken(tf, role)) E.E6();
  const at = nowIso();
  const member = {
    role,
    host,
    id,
    previous: [],
    slot,
    session,
    how: 'spawned',
    status: '진행',
    next: '',
    added_at: at,
    updated_at: at,
  };
  tf.members = [...(tf.members || []), member];
  ctx.save(tf);
  return member;
}
// Undo of reserve when the starter could not be run.
export function unreserve(ctx, tf, slot) {
  tf.members = (tf.members || []).filter((m) => m.slot !== slot);
  ctx.save(tf);
}
// The started conversation takes its place: its id, and the slot is gone. Same id again: nothing.
export function fill(ctx, tf, { slot, host, id }) {
  const member = current(tf).find((m) => m.slot === slot && m.host === host);
  if (!member) return null;
  member.id = id;
  delete member.slot;
  member.updated_at = nowIso();
  ctx.save(tf);
  return member;
}
// A conversation that replaced another (/clear, a continuation) takes over its place in an open
// TF: the old id goes to previous (once), the new id stands. Returns whether anything changed.
export function follow(ctx, tf, { host, id, previous }) {
  let changed = false;
  for (const old of previous || []) {
    if (!old || old === id) continue;
    if (tf.manager?.host === host && tf.manager?.id === old) {
      tf.manager.previous = [...new Set([...(tf.manager.previous || []), old])];
      tf.manager.id = id;
      changed = true;
    }
    for (const m of current(tf))
      if (m.host === host && m.id === old) {
        m.previous = [...new Set([...(m.previous || []), old])];
        m.id = id;
        m.updated_at = nowIso();
        changed = true;
      }
  }
  if (changed) ctx.save(tf);
  return changed;
}
// ②-6 board: one line of the board. Returns what it says it did.
export function boardLine(ctx, tf, part, o) {
  const key = () => {
    if (typeof o.key !== 'string' || !KEY.test(o.key)) E.E22();
    return o.key;
  };
  if (part === 'goal') tf.goal = line(String(o.text ?? ''), 'text');
  else if (part === 'ask') {
    const k = key();
    if (!given(o.title) || !given(o.recommend)) E.E28();
    const ask = {
      key: k,
      title: short(o.title, 'title', 'text'),
      recommend: short(o.recommend, 'recommend', 'text'),
      ...(o.text !== undefined ? { text: oneLine(o.text, 'text') } : {}),
      ...(o.waiting !== undefined ? { waiting: oneLine(o.waiting, 'waiting') } : {}),
      at: nowIso(),
    };
    const asks = tf.asks || [];
    const i = asks.findIndex((a) => a.key === k);
    tf.asks = i >= 0 ? asks.map((a, j) => (j === i ? ask : a)) : [...asks, ask];
  } else if (part === 'answer') {
    const k = key();
    const text = line(String(o.text ?? ''), 'text');
    const ask = (tf.asks || []).find((a) => a.key === k);
    if (!ask) E.E21(k);
    tf.asks = tf.asks.filter((a) => a.key !== k);
    pushRecent(tf, '결정', `${ask.title || ask.text} → ${text}`);
  } else if (part === 'move') {
    // An ask to place `to` (1 is the top, past the end is the last); its key and words stay.
    const k = key();
    const asks = [...(tf.asks || [])];
    const i = asks.findIndex((a) => a.key === k);
    if (i < 0) E.E21(k);
    const to = o.to === undefined || o.to === '' ? 1 : Number(o.to);
    if (!Number.isInteger(to) || to < 1) E.E29();
    const j = Math.min(to, asks.length) - 1;
    if (i === j) return 'same';
    const [ask] = asks.splice(i, 1);
    asks.splice(j, 0, ask);
    tf.asks = asks;
  } else if (part === 'row') {
    const role = typeof o.role === 'string' ? o.role.trim() : o.role;
    const member = taken(tf, role);
    if (!member) E.E11(role);
    if (!STATUSES.includes(o.status)) E.E23();
    const next = o.next === undefined ? member.next : short(o.next, 'next', 'detail');
    const detail = o.detail === undefined ? member.detail : line(String(o.detail), 'detail');
    const ended = o.status === '끝남' && member.status !== '끝남';
    if (member.status === o.status && member.next === next && member.detail === detail) return 'same';
    member.status = o.status;
    member.next = next;
    if (detail !== undefined) member.detail = detail;
    member.updated_at = nowIso();
    if (ended) pushRecent(tf, '끝남', next ? `${member.role}: ${next}` : member.role);
  } else if (part === 'done') pushRecent(tf, '끝남', line(String(o.text ?? ''), 'text'));
  else throw new Error('part는 goal·ask·move·answer·row·done 중 하나입니다.');
  ctx.save(tf);
  return 'saved';
}

// The state of a command-line turn of one conversation (core/app-turn.mjs): whether one runs now
// (its turn lock has a living owner, whatever the app) and the last turn's result line.
export const turnBase = (project, host, id) => turnFile(project, `${host}-${id}`);
export function running(project, member) {
  try {
    if (member.id) return heldBy(turnBase(project, member.host, member.id));
    if (member.slot) return heldBy(turnFile(project, `new-${member.slot}`));
  } catch {
    /* no state folder yet */
  }
  return false;
}
export function lastTurn(project, host, id) {
  if (!id) return null;
  try {
    const lines = fs
      .readFileSync(turnBase(project, host, id) + '.jsonl', 'utf8')
      .trim()
      .split('\n');
    return JSON.parse(lines.at(-1));
  } catch {
    return null;
  }
}
const address = (who) => (who?.id ? `${who.host}:${who.id}` : null);

// ②-9 the board: board.html (the asset, written again when it differs) and board.js.
// `folder`: where the conversations run (the project), for the command that goes on with one.
export function boardData(project, tf) {
  return {
    name: tf.name,
    title: tf.title,
    goal: tf.goal || '',
    status: tf.status,
    closed_at: tf.closed_at || null,
    folder: project,
    asks: tf.asks || [],
    recent: tf.recent || [],
    rows: current(tf).map((m) => ({
      role: m.role,
      status: m.status,
      next: m.next || '',
      detail: m.detail || '',
      host: m.host,
      id: m.id || null,
      session: m.session || null,
      pending: !m.id,
      running: running(project, m),
      updated_at: m.updated_at || null,
    })),
    updated_at: tf.updated_at || nowIso(),
  };
}
// The board page carries the version of the core that last changed it (<meta name="head-tf-board">).
// A core draws its page over one of the same or a lower version (or none: 0.10.0-0.10.2 wrote none),
// never over a higher one: a TF that an older core still writes to keeps the newer page. board.js
// is always written.
const BOARD_MARK = /<meta name="head-tf-board" content="([0-9.]+)">/;
export const boardVersion = (html) => (BOARD_MARK.exec(html || '') || [])[1] || null;
export function newerBoard(a, b) {
  const x = String(a || '0').split('.').map(Number),
    y = String(b || '0').split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
export function renderBoard(project, tf) {
  const dir = tfDir(project, tf.name);
  fs.mkdirSync(dir, { recursive: true });
  const html = fs.readFileSync(BOARD_ASSET, 'utf8'),
    target = path.join(dir, 'board.html');
  let was = null;
  try {
    was = fs.readFileSync(target, 'utf8');
  } catch {
    /* not written yet */
  }
  if (was !== html && !newerBoard(boardVersion(was), boardVersion(html))) atomicText(target, html);
  atomicText(path.join(dir, 'board.js'), `tfBoard(${JSON.stringify(boardData(project, tf))});\n`);
}

// ②-7 status: the TF as text. `cut` shortens it to fit (the start hook's cap): fewer recent
// lines, then fewer member lines.
function statusLines(project, tf) {
  const head = [
    `# 관리 TF '${tf.title}' (${tf.name}) — ${isOpen(tf) ? '열림' : `닫힘${tf.closed_at ? ` ${tf.closed_at}` : ''}`}`,
    `목표: ${tf.goal || '(없음)'}`,
    `관리자: ${address(tf.manager) || '(없음)'} · 권한: ${tf.permission}`,
  ];
  const asks = (tf.asks || []).map(
    (a) =>
      `- [${a.key}] ${a.title || a.text}${a.recommend ? ` (추천: ${a.recommend})` : ''}${a.title && a.text ? ` — ${a.text}` : ''}${a.waiting ? ` (기다리는 일: ${a.waiting})` : ''}`,
  );
  const members = current(tf).map((m) => {
    const last = lastTurn(project, m.host, m.id);
    const bits = [
      `- ${m.role} · ${m.status}${m.next ? ` · 다음: ${m.next}` : ''}${m.detail ? ` · 상세: ${m.detail}` : ''}`,
      m.id ? `${m.host}:${m.id}` : `${m.host}: 띄우는 중`,
      ...(running(project, m) ? ['도는 중'] : []),
      ...(last ? [`마지막 턴: ${last.result}${last.ended ? ` ${last.ended}` : ''}`] : []),
    ];
    return bits.join(' · ');
  });
  const recent = (tf.recent || []).map((r) => `- [${r.kind}] ${r.text}`);
  const left = (tf.members || []).filter((m) => m.removed_at).length;
  return { head, asks, members, recent, left };
}
function joinStatus({ head, asks, members, recent, left }, more = '') {
  return [
    ...head,
    `## 정할 것 (${asks.length})`,
    ...asks,
    `## 구성원 (${members.length})`,
    ...members,
    `## 최근`,
    ...recent,
    `풀린 구성원: ${left}`,
    ...(more ? [more] : []),
  ].join('\n');
}
export const statusText = (project, tf) => joinStatus(statusLines(project, tf));
// Fit the status into `budget` characters: recent lines go first (oldest first), then member
// lines from the end, then asks; the cut status says where the whole is.
function fittedStatus(project, tf, budget, pluginRoot) {
  const parts = statusLines(project, tf);
  const whole = joinStatus(parts);
  if (whole.length <= budget) return whole;
  const more = `전체: \`node ${path.join(pluginRoot, 'scripts', 'tf.mjs')} status\``;
  const cut = { ...parts, asks: [...parts.asks], members: [...parts.members], recent: [...parts.recent] };
  for (const list of ['recent', 'members', 'asks'])
    while (cut[list].length && joinStatus(cut, more).length > budget) cut[list].pop();
  const text = joinStatus(cut, more);
  return text.length > budget ? text.slice(0, Math.max(0, budget - more.length - 2)) + '\n' + more : text;
}
// The manager's text: who it is, the manager instructions (instructions/TF_MANAGER.md) and the
// status. promote prints it; the start hook puts it in again after a compact, /clear or restart.
export function managerText(project, tf, { budget = Infinity, pluginRoot = PLUGIN } = {}) {
  const head = `# 관리 TF 관리자\n이 대화는 관리 TF '${tf.title}'(${tf.name})의 관리자다. 현황판: \`${boardFile(project, tf.name)}\` 관리 스크립트: \`node ${path.join(pluginRoot, 'scripts', 'tf.mjs')}\``;
  const body = fs.readFileSync(MANAGER_FILE, 'utf8').trim();
  const fixed = `${head}\n\n${body}\n\n`;
  return fixed + fittedStatus(project, tf, Math.max(0, budget - fixed.length), pluginRoot);
}
// Where the manager works, as its connection says: '<work session>/<work branch>' (main: '<session>/메인').
function managerPlace(project, tf) {
  try {
    const bound = tf.manager?.id ? sessions(project, { host: tf.manager.host }).connection(tf.manager.id) : null;
    return bound?.session ? `${bound.session}/${bound.branch || '메인'}` : null;
  } catch {
    return null;
  }
}
// What a member is told (the start hook, add, join): its TF and role, that its own work goes on,
// the manager (where it works and its address now) and how to send.
export function memberText(project, tf, member, { pluginRoot = PLUGIN } = {}) {
  const place = managerPlace(project, tf);
  return [
    '# 관리 TF 구성원',
    `이 대화는 관리 TF '${tf.title}'의 구성원이고 맡은 일은 '${member.role}'이다. 하던 일은 그대로 이어 간다.`,
    `- 관리자는 ${place ? `${place}의 대화` : '이 TF의 관리자 대화'}다. 지금 관리자 주소: ${address(tf.manager)} (바뀌었을 수 있으면 \`node ${path.join(pluginRoot, 'scripts', 'tf.mjs')} address 관리자\`로 다시 받는다).`,
    '- 결과·막힘·질문은 관리자에게 보고한다. 주소는 대화 목록의 보낼 곳(uds:…)과 claude:<id> 꼴 둘 다 된다. 보낼 때는 대화 목록의 것을 이 앱의 보내기 도구에 준다(목록에 없으면 위 주소).',
    '- 사용자 결정이 필요하면 관리자를 거친다.',
  ].join('\n');
}
export const releasedText = (tf) => `관리 TF '${tf.title}'에서 풀렸습니다. 이제 관리자에게 보고하지 않아도 됩니다.`;

// ②-8 the start hook's tf part. previous: the conversations this one replaced (ids, or a function
// giving them, asked only when this conversation is not in an open TF already). slot: the
// HEAD_CONTEXT_TF_SLOT a spawned conversation starts with (<TF name>/<slot>).
export function hookText(project, { host, id, previous = [], slot, pluginRoot = PLUGIN, budget = Infinity }) {
  if (!id || !ID.test(id)) return '';
  const open = allTfs(project).filter(isOpen);
  if (!open.length) return '';
  const known = open.some((tf) => roleOf(tf, host, id));
  const before = known ? [] : (typeof previous === 'function' ? previous() : previous || []).filter(Boolean);
  const [slotTf, slotId] = typeof slot === 'string' && slot.includes('/') ? slot.split('/') : [null, null];
  const fillable =
    slotTf && open.some((tf) => tf.name === slotTf && current(tf).some((m) => m.slot === slotId && m.host === host));
  const followable = before.some((old) => open.some((tf) => roleOf(tf, host, old)));
  let tfs = open;
  if (fillable || followable)
    tfs = withTf(project, (ctx) => {
      for (const tf of ctx.tfs.filter(isOpen)) {
        if (fillable && tf.name === slotTf) fill(ctx, tf, { slot: slotId, host, id });
        follow(ctx, tf, { host, id, previous: before });
      }
      return ctx.tfs.filter(isOpen);
    });
  for (const tf of tfs) {
    const who = roleOf(tf, host, id);
    if (who?.role === 'manager') return managerText(project, tf, { budget, pluginRoot });
    if (who?.role === 'member') return memberText(project, tf, who.member, { pluginRoot });
  }
  return '';
}
// What a spawned conversation starts with: its work session and its TF place, which its first start hook fills.
export const memberEnv = (name, slot, session) => ({ HEAD_CONTEXT_SESSION: session, HEAD_CONTEXT_TF_SLOT: `${name}/${slot}` });
// The same as a start file (core/start.mjs): what a starter that learns the conversation's id only once it
// has started it (an engine holding many conversations) writes to .head/state/start/<host>-<id>.json.
export const memberStart = (name, slot, session) => ({ session, tf_slot: `${name}/${slot}` });
// The request a spawn leaves for its starter (state/turn/new-<slot>.json, owner-only).
export function writeRequest(project, slot, request) {
  const file = turnFile(project, `new-${slot}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(request, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  return file;
}
export const requestFile = (project, slot) => turnFile(project, `new-${slot}.json`);
// The request a close leaves for the project's closer (state/turn/close-<key>.json, owner-only, 0.10.4).
export function writeCloseRequest(project, key, request) {
  const file = turnFile(project, `close-${key}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(request, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  return file;
}
export const PLUGIN_ROOT = PLUGIN;
