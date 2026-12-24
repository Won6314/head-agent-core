// The managed TF script (관리 TF). A conversation runs it from its app's shell, in the project:
//   node <plugin>/scripts/tf.mjs <action> [--key value]
//   promote --name N [--title T] [--goal G] [--permission full|project]
//   join --name N [--role R]
//   close (--close R | --keep R)… [--all close|keep] [--reason R] · add --conversation ADDR [--role R]
//   remove (--close R | --keep R | --role R when it has no conversation) [--reason X]
//   spawn --session S --branch B [--role R] [--goal G] [--parent P] --prompt T [--model M] [--effort E]   (a new track)
//   spawn --role R --prompt T [--model M] [--effort E]   (a new conversation for one there already)
//   board --part P … · status [--key K | --role R]
//   address <R|관리자>   (R: a line's name, its <session>/<branch>, or a work branch no other line has)
//   marks [--name N] · told --name N (--key K | --role R) [--via X]   (any conversation of the project, 0.10.4)
// It finds the conversation itself (the nearest app among its ancestors and the conversation id
// that app gives its shell) and the project: the folder the app recorded for that conversation (the
// one its start hook and tool server use), else the nearest folder with .head/config.json above
// where it runs. Output is text on stdout; a refusal is one line on stderr and exit code 1.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { processOf } from '../core/platform.mjs';
import { sessions } from '../core/sessions.mjs';
import { guide, tfSpawnCommand, tfCloseCommand } from '../core/project.mjs';
import { line, validName } from '../core/storage.mjs';
import { registry, registryOf, sessionIdForSocket } from '../hosts/claude/process.mjs';
import { registered as codexRegistered } from '../hosts/codex/register.mjs';
import { registered as agyRegistered } from '../hosts/antigravity/register.mjs';
import { AGY as AGY_NAME } from '../hosts/antigravity/process.mjs';
import { appData } from '../hosts/antigravity/wake-key.mjs';
import * as T from '../core/tf.mjs';
import { placeOf } from '../core/tf-track.mjs';
import { binOf, startNew, startWith, closeWith, heldNow } from '../core/app-turn.mjs';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID = /^[A-Za-z0-9_-]+$/;
const ENV_ID = {
  claude: 'CLAUDE_CODE_SESSION_ID',
  codex: 'CODEX_THREAD_ID',
  antigravity: 'ANTIGRAVITY_CONVERSATION_ID',
};
const AGY = new RegExp(AGY_NAME.source, 'i');
const CODEX = /(?:^|[/\\])codex(?:\.exe|\.js)?$/i;
const CLAUDE = /(?:^|[/\\])claude(?:\.exe)?$|[/\\]claude[/\\]versions[/\\][^/\\]+$/i;
// Which app a process is, by its program or (a script run by an interpreter) its script.
export function appOf(argv) {
  for (const arg of (argv || []).slice(0, 2)) {
    if (AGY.test(arg)) return 'antigravity';
    if (CODEX.test(arg)) return 'codex';
    if (CLAUDE.test(arg)) return 'claude';
  }
  return null;
}
const NOT_FOUND = '이 대화를 알아내지 못했습니다(앱의 셸에서 실행하세요)';
// The folder an app recorded for one of its conversations, which its start hook and tool server
// take as the project: Claude's CLAUDE_PROJECT_DIR or its sessions registry (the app process `pid`
// first), the registration file the Codex and Antigravity start hooks write. null when none.
export function recordedFolder(host, id, { env = process.env, pid } = {}) {
  try {
    if (host === 'claude') {
      if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
      const own = pid ? registryOf(pid) : null;
      return (own?.sessionId === id ? own : registry().find((r) => r.sessionId === id))?.cwd || null;
    }
    if (host === 'codex') return codexRegistered(id, { env })?.cwd || null;
    if (host === 'antigravity')
      return agyRegistered(id, env.PLUGIN_DATA || path.join(appData(), 'plugin_data', 'head-context'))?.cwd || null;
  } catch {
    /* a record that cannot be read is no record */
  }
  return null;
}
// ②-0: the calling conversation and its project. `found` says where the project came from, for a
// refusal that depends on it (E24).
export function caller({
  env = process.env,
  cwd = process.cwd(),
  pid = process.ppid,
  read = processOf,
  recorded = recordedFolder,
} = {}) {
  let host = null,
    app = null;
  for (let at = pid, i = 0; at > 1 && i < 8; i++) {
    const p = read(at);
    if (!p) break;
    host = appOf(p.argv);
    if (host) {
      app = at;
      break;
    }
    at = p.ppid;
  }
  const id = host ? env[ENV_ID[host]] : null;
  if (!host || !id || !ID.test(id)) throw new T.TfError('E0', NOT_FOUND);
  const who = `${host}:${id.slice(0, 8)}`;
  const folder = recorded(host, id, { env, pid: app });
  if (folder && path.isAbsolute(folder) && fs.existsSync(path.join(folder, '.head')))
    return { host, id, project: folder, found: `프로젝트 ${folder}: ${who} 대화의 작업 폴더` };
  const from = path.resolve(cwd);
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.head', 'config.json')))
      return {
        host,
        id,
        project: dir,
        found: `프로젝트 ${dir}: 실행 폴더 ${from}에서 위로 찾음, 앱 기록에 ${who} 대화의 작업 폴더 없음`,
      };
    if (path.dirname(dir) === dir) break;
  }
  throw new T.TfError(
    'E0',
    `head-context 프로젝트를 찾지 못했습니다: 앱 기록에 ${who} 대화의 작업 폴더가 ${folder ? `있으나(${folder}) .head가 없고` : '없고'}, 실행 폴더 ${from}에서 위로 .head/config.json이 없습니다. 그 대화의 작업 폴더에서 실행하세요.`,
  );
}

// --close, --keep and --member (close: one per member; a checkpoint's members), --option, --item and --ref (an ask's
// choices, its items decided together, its or a member line's grounds) may be given more than once; their values are
// kept as a list then. --off takes no value. Keys may have a hyphen (--check-at).
const MANY = new Set(['close', 'keep', 'member', 'option', 'item', 'ref']);
const FLAGS = new Set(['off']);
function parse(argv) {
  const [action, ...rest] = argv;
  const options = {},
    words = [];
  for (let i = 0; i < rest.length; i++) {
    const m = /^--([a-z][a-z-]*)$/.exec(rest[i]);
    if (m && FLAGS.has(m[1])) options[m[1]] = true;
    else if (m) {
      const value = rest[i + 1] ?? '';
      options[m[1]] = MANY.has(m[1]) && Object.hasOwn(options, m[1]) ? [options[m[1]], value].flat() : value;
      i++;
    } else words.push(rest[i]);
  }
  return { action, options, words };
}
const listOf = (value) => (value === undefined ? [] : [value].flat().map((v) => String(v ?? '').trim()));
const connected = (project, host, id) => {
  const store = sessions(project, { host });
  const bound = store.connection(id);
  return bound?.session && store.names().includes(bound.session) ? bound : null;
};
// ②-0 4: the TF a management action works on. Closed: E5 only; none: E16; not its manager: E4.
function mine(ctx, who, { managerOnly = true } = {}) {
  const b = T.belonging(ctx.tfs, who.host, who.id);
  if (!b) T.E.E16();
  if (b.tf.status !== 'open') T.E.E5(b.tf);
  if (managerOnly && b.role !== 'manager') T.E.E4();
  return b;
}
const permissionOf = (value) => {
  if (value === undefined || value === '') return undefined;
  if (value !== 'full' && value !== 'project') throw new T.TfError('E0', 'permission은 full 또는 project입니다.');
  return value;
};
const optionalLine = (value, label) => (value === undefined ? undefined : line(String(value), label));
// Codex's own sandbox on this computer: whether a shell command runs under it (10 seconds).
function sandboxWorks(project) {
  const bin = binOf(project, 'codex');
  if (!bin) return false;
  const r = spawnSync(bin, ['sandbox', '--', 'true'], {
    cwd: project,
    timeout: 10000,
    stdio: 'ignore',
    windowsHide: true,
  });
  return r.status === 0;
}
// An address as the conversation list gives it, as {host, id}.
function target(project, address) {
  const m = /^(claude|codex|antigravity):([A-Za-z0-9_-]+)$/.exec(address || '');
  if (m) return { host: m[1], id: m[2] };
  if (typeof address === 'string' && address.startsWith('uds:')) {
    const id = sessionIdForSocket(address.slice(4));
    if (!id) T.E.E8(address);
    return { host: 'claude', id };
  }
  T.E.E7();
}
const addressOf = (who) => `${who.host}:${who.id}`;
// What runs outside this process; a test replaces it.
export const deps = { startNew, startWith, closeWith, heldNow };

// 0.10.4 remove: which member, and with --close or --keep what becomes of its conversation. One member, one choice.
function removal(o) {
  const close = Object.hasOwn(o, 'close'),
    keep = Object.hasOwn(o, 'keep');
  const named = listOf(close ? o.close : keep ? o.keep : undefined);
  if (named.length > 1) T.E.E30();
  const role = named[0] || String(o.role ?? '').trim();
  if (close && keep) T.E.E32(role);
  if (!role || (named[0] && given(o.role) && String(o.role).trim() !== named[0])) T.E.E30();
  return { role, left: close ? 'closed' : keep ? 'kept' : null };
}
const given = (value) => value !== undefined && String(value).trim() !== '';
// Close a member's conversation the way the one holding it can (0.10.4). Never forced: a turn running, or an app or
// terminal holding it that the project's closer does not close, is told and nothing is closed.
//   1. a command-line turn of ours runs on it (its turn lock, or the spawn's while it starts): not closed.
//   2. the project names a closer for its app (.head/config.json tf_close.<host>, e.g. mobile chat): it closes
//      the conversation it holds (it refuses one running a turn), or says it does not hold it.
//   3. another process holds it (a terminal, a desktop app): not closed — this script does not stop them.
//   4. nothing holds it (a command-line conversation between turns): no process to close.
// {closed:true, how} | {closed:false, why}.
export function closeConversation(project, tf, member) {
  if (T.running(project, member)) return { closed: false, why: '명령줄 턴을 돌고 있습니다(그 턴이 끝난 뒤 다시 하세요)' };
  if (!member.id) return { closed: true, how: '아직 대화가 뜨지 않아 닫을 것이 없음' };
  const command = tfCloseCommand(project, member.host);
  if (command) {
    const key = randomUUID();
    const file = T.writeCloseRequest(project, key, {
      op: 'close',
      project,
      tf: tf.name,
      role: member.role,
      host: member.host,
      id: member.id,
    });
    let r;
    try {
      r = deps.closeWith(project, command, file);
    } finally {
      fs.rmSync(file, { force: true });
    }
    if (r.error) return { closed: false, why: r.error.message };
    if (r.answer.closed) return { closed: true, how: '이 프로젝트의 닫기 명령으로 닫음' };
  }
  if (deps.heldNow(project, member.host, member.id))
    return {
      closed: false,
      why: '다른 곳(터미널·앱)이 이 대화를 쥐고 있어 이 스크립트가 닫지 못합니다(그 앱에서 닫은 뒤 다시 하세요)',
    };
  return { closed: true, how: '도는 프로세스가 없음' };
}

export const actions = {
  promote(who, o) {
    const bound = connected(who.project, who.host, who.id);
    if (!bound) T.E.E24(who.found);
    const name = validName(o.name);
    const title = optionalLine(o.title, 'title');
    const goal = optionalLine(o.goal, 'goal');
    const permission = permissionOf(o.permission);
    const tf = T.withTf(who.project, (ctx) => T.promote(ctx, { name, title, goal, permission, ...who }).tf);
    // The instructions and the radar (now seen), the same as the start hook gives.
    const radar = T.startRadar(who.project, tf, who);
    let text = `${T.managerText(who.project, tf, { pluginRoot: PLUGIN_ROOT })}\n\n${radar}\n\n현황판: ${T.boardFile(who.project, tf.name)}`;
    if (who.host === 'codex' && tf.permission === 'project' && !sandboxWorks(who.project)) text += `\n\n${T.W1}`;
    return text;
  },
  join(who, o) {
    const role = o.role === undefined ? undefined : T.checkRole(o.role);
    if (!connected(who.project, who.host, who.id)) T.E.E24(who.found);
    const name = validName(o.name);
    const { tf, member } = T.withTf(who.project, (ctx) => {
      const tf = ctx.get(name);
      if (!tf) T.E.E26(name);
      if (tf.status !== 'open') T.E.E5(tf);
      for (const other of ctx.tfs.filter((t) => t.status === 'open' && t.name !== name)) {
        const w = T.roleOf(other, who.host, who.id);
        if (w) T.E.E2(other, w);
      }
      const place = placeOf(who.project, who.host, who.id);
      const member = T.seat(ctx, tf, { role, host: who.host, id: who.id, place, how: 'joined' });
      return { tf, member };
    });
    return `${T.memberText(who.project, tf, member, { pluginRoot: PLUGIN_ROOT })}\n\n관리자 주소: ${addressOf(tf.manager)}\n이 주소로 관리자에게 '${member.role}'로 들어왔다고 알리세요.`;
  },
  close(who, o) {
    T.withTf(who.project, (ctx) => mine(ctx, who));
    const reason = optionalLine(o.reason, 'reason');
    const all = o.all === undefined ? null : String(o.all).trim();
    if (all !== null && !Object.hasOwn(T.LEFT, all)) T.E.E34();
    const closing = listOf(o.close),
      keeping = listOf(o.keep);
    // The choice for each member with a conversation, named or by --all; none left out (E31), none twice (E32), none unknown (E11).
    const { tf, members, left } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      const members = T.current(tf);
      const roles = new Set(members.map((m) => m.role));
      const left = {};
      for (const [list, value] of [
        [closing, 'closed'],
        [keeping, 'kept'],
      ])
        for (const role of list.map((r) => T.roleName(tf, r))) {
          if (!roles.has(role)) T.E.E11(role);
          if (left[role] && left[role] !== value) T.E.E32(role);
          left[role] = value;
        }
      for (const m of members) if (!left[m.role] && all) left[m.role] = T.LEFT[all];
      const open = members.filter((m) => !T.vacant(m) && !left[m.role]).map((m) => m.role);
      if (open.length) T.E.E31(open);
      return { tf, members, left };
    });
    const workers = members.filter((m) => !T.vacant(m));
    const toClose = workers.filter((m) => left[m.role] === 'closed');
    // A turn running on one to close: nothing is closed and the TF stays open.
    for (const m of toClose)
      if (T.running(who.project, m))
        T.E.E33(m.role, '명령줄 턴을 돌고 있습니다', 'TF를 닫지 않았습니다(아무 대화도 닫지 않음). 그 턴이 끝난 뒤 다시 하세요.');
    const closed = [],
      failed = [];
    for (const m of toClose) {
      const r = closeConversation(who.project, tf, m);
      (r.closed ? closed : failed).push({ member: m, ...r });
    }
    const done = T.withTf(who.project, (ctx) => {
      const again = mine(ctx, who).tf;
      if (failed.length) {
        // The ones closed are off the roster (their conversations are gone); the rest and the TF stay.
        for (const c of closed)
          if (T.current(again).some((m) => m.role === c.member.role))
            T.removeMember(ctx, again, c.member.role, reason || 'TF 닫기', 'closed');
        return null;
      }
      T.close(ctx, again, reason);
      return again;
    });
    if (!done) {
      const f = failed[0];
      const gone = closed.length ? `대화를 닫은 ${closed.map((c) => `'${c.member.role}'`).join(', ')}은 명단에서 풀었고, ` : '';
      T.E.E33(
        f.member.role,
        f.why,
        `${failed.length > 1 ? `(닫지 못한 구성원 ${failed.length}: ${failed.map((x) => `'${x.member.role}'`).join(', ')}) ` : ''}${gone}나머지 구성원과 TF는 그대로 열려 있습니다. 그 대화가 쉴 때 다시 close 하거나 --keep으로 남기세요.`,
      );
    }
    const kept = workers.filter((m) => left[m.role] === 'kept');
    const lines = [
      `관리 TF '${done.title}'을 닫았습니다. 구성원은 모두 명단에서 풀렸고 현황판은 닫힘으로 남습니다.`,
      ...T.leftOpen(who.project, members),
      ...(closed.length ? [`대화를 닫은 구성원: ${closed.map((c) => `'${c.member.role}'(${c.how})`).join(', ')}. 닫은 대화에는 안내를 보내지 않습니다.`] : []),
      ...(kept.length
        ? [
            `대화를 남긴 구성원(스스로 도는 대화로 돌아감): ${kept.map((m) => `'${m.role}'`).join(', ')}. 아래 안내를 각 주소로 보내세요.`,
            T.releasedText(done),
            ...kept.filter((m) => m.id).map((m) => `주소: ${addressOf(m)}`),
          ]
        : []),
      `현황판: ${T.boardFile(who.project, done.name)}`,
    ];
    return lines.join('\n');
  },
  add(who, o) {
    T.withTf(who.project, (ctx) => mine(ctx, who));
    const role = o.role === undefined ? undefined : T.checkRole(o.role);
    const to = target(who.project, o.conversation);
    const store = sessions(who.project, { host: to.host });
    const bound = store.connection(to.id);
    if (!bound) T.E.E8(o.conversation);
    if (!bound.session || !store.names().includes(bound.session)) T.E.E25();
    const { tf, member } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      if (to.host === who.host && to.id === who.id) T.E.E9();
      for (const other of ctx.tfs.filter((t) => t.status === 'open' && t.name !== tf.name))
        if (T.roleOf(other, to.host, to.id)) T.E.E10(other);
      const place = placeOf(who.project, to.host, to.id);
      const member = T.seat(ctx, tf, { role, host: to.host, id: to.id, place, how: 'bound', move: true });
      return { tf, member };
    });
    return `${T.memberText(who.project, tf, member, { pluginRoot: PLUGIN_ROOT })}\n\n주소: ${addressOf(member)}\n이 주소로 위 안내를 보내세요.`;
  },
  remove(who, o) {
    const { tf: was } = T.withTf(who.project, (ctx) => mine(ctx, who));
    const reason = optionalLine(o.reason, 'reason');
    const { role: named, left } = removal(o);
    const role = T.roleName(was, named);
    // A line with no conversation has nothing to close or keep. One to close stays on the roster until it is closed.
    const { tf, member, gone } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      const member = T.current(tf).find((m) => m.role === role);
      if (!member) T.E.E11(role);
      const vacant = T.vacant(member);
      if (!vacant && !left) T.E.E30();
      const gone = vacant || left === 'kept';
      if (gone) T.removeMember(ctx, tf, role, reason, vacant ? null : left);
      return { tf, member, gone };
    });
    const open = T.leftOpen(who.project, [member])
      .map((l) => `\n${l}`)
      .join('');
    if (T.vacant(member)) return `'${role}'을 명단에서 뺐습니다.${open}`;
    if (gone) {
      const note = `'${role}'을 명단에서만 풀었습니다. 대화는 그대로 두었고 스스로 도는 대화로 돌아갑니다.${open}`;
      const text = T.releasedText(was);
      return member.id ? `${note}\n\n${text}\n\n주소: ${addressOf(member)}\n이 주소로 위 안내를 보내세요.` : `${note}\n\n${text}`;
    }
    const r = closeConversation(who.project, tf, member);
    if (!r.closed)
      T.E.E33(
        role,
        r.why,
        `명단은 그대로입니다(풀지 않음). 그 대화가 쉴 때 다시 remove --close 하거나, 대화를 두고 풀려면 remove --keep '${role}'.`,
      );
    T.withTf(who.project, (ctx) => {
      const again = mine(ctx, who).tf;
      if (T.current(again).some((m) => m.role === role)) T.removeMember(ctx, again, role, reason, 'closed');
    });
    return `'${role}'을 명단에서 풀고 그 대화를 닫았습니다(${r.how}). 닫은 대화에는 풀림 안내를 보내지 않습니다.${open}`;
  },
  // A new track (--session and --branch), or a new conversation for one there already (--role alone).
  spawn(who, o) {
    T.withTf(who.project, (ctx) => mine(ctx, who));
    if (guide(who.project, { host: who.host })) T.E.E12();
    const prompt = o.prompt;
    if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 100000) T.E.E14();
    // 0.10.5: the model and reasoning effort the manager chose, passed on as given; none: the app's default.
    const model = T.choiceOf(o.model, '--model'),
      effort = T.choiceOf(o.effort, '--effort');
    const chosen = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
    const resume = !given(o.session) && !given(o.branch);
    if (resume ? !given(o.role) : !given(o.session) || !given(o.branch)) T.E.E47();
    const store = sessions(who.project, { host: who.host });
    const track = resume ? null : { session: String(o.session), branch: validName(String(o.branch).trim()) };
    if (track && !store.names().includes(track.session)) T.E.E13(track.session);
    const slot = randomUUID(),
      seat = { host: who.host, id: who.host === 'claude' ? randomUUID() : null, slot, ...chosen };
    const { tf, member, undo } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      return resume
        ? { tf, ...T.reseat(ctx, tf, String(o.role), seat) }
        : { tf, member: T.reserve(ctx, tf, { ...seat, ...track, role: o.role }), undo: (ctx, tf) => T.unreserve(ctx, tf, slot) };
    });
    const { role, session, branch } = member;
    const onTf = (fn) =>
      T.withTf(who.project, (ctx) => {
        const again = ctx.get(tf.name);
        if (again) fn(ctx, again);
      });
    // Its work branch is open before the conversation starts there.
    let opened;
    try {
      opened = store.openTrack({ session, branch, goal: o.goal, parent: o.parent });
    } catch (error) {
      onTf(undo);
      T.E.E15(error.message);
    }
    // The project may start members its own way (an environment holding the conversations, e.g. mobile chat):
    // its starter gets the request with where and how the conversation starts. Without one: the app's command line.
    const command = tfSpawnCommand(who.project, who.host),
      file = T.requestFile(who.project, slot);
    let error, answer;
    try {
      T.writeRequest(who.project, slot, {
        tf: tf.name,
        role,
        host: who.host,
        id: seat.id,
        session,
        prompt,
        permission: tf.permission,
        ...chosen,
        ...(command
          ? {
              project: who.project,
              slot,
              env: T.memberEnv(tf.name, slot, session),
              start: T.memberStart(tf.name, slot, session),
            }
          : {}),
      });
      if (command) ({ error, answer } = deps.startWith(who.project, command, file));
      else error = deps.startNew(who.project, slot);
    } catch (e) {
      error = e;
    }
    if (command || error) fs.rmSync(file, { force: true });
    if (error) {
      onTf((ctx, again) => T.spawnFailed(ctx, again, { slot, role, why: error.message }));
      T.E.E15(error.message, true);
    }
    const unused = [given(o.goal) ? '--goal' : '', given(o.parent) ? '--parent' : ''].filter(Boolean);
    const note =
      opened.existed && unused.length
        ? ` 작업 브랜치 '${session}/${branch}'은 이미 있어 ${unused.join('·')}를 쓰지 않았습니다.`
        : '';
    const asked = T.modelLine(chosen);
    if (command) {
      // The model the starter says it started on. A starter from before 0.10.5 says none: it took no model, so the
      // conversation runs on its app's default and the line says nothing of a model.
      const got = {
        ...(model && typeof answer?.model === 'string' && answer.model ? { model: answer.model } : {}),
        ...(effort && typeof answer?.effort === 'string' && answer.effort ? { effort: answer.effort } : {}),
      };
      const started = typeof answer?.conversationId === 'string' ? answer.conversationId : seat.id;
      onTf((ctx, again) => T.started(ctx, again, { slot, host: who.host, id: started }, got));
      const ignored = [model && !got.model ? '--model' : '', effort && !got.effort ? '--effort' : ''].filter(Boolean);
      const on = T.modelLine(got);
      return `띄웠습니다: '${role}'(이 프로젝트의 띄우기 명령${on ? `, ${on}` : ''}). 대화가 시작되면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.${ignored.length ? ` 이 프로젝트의 띄우기 명령이 ${ignored.join('·')}를 받지 않아(0.10.5 전의 띄우기 명령) 그 앱의 기본으로 떴습니다.` : ''}${note}`;
    }
    return `띄우는 중: '${role}'${asked ? `(${asked})` : ''}. 첫 턴이 끝나면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.${asked ? ' 그 앱이 이 이름을 모르면 첫 턴이 실패해 줄이 막힘으로 남고 이 대화로 까닭이 옵니다.' : ''}${note}`;
  },
  board(who, o) {
    const { did, tf, saw } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      const saw = T.sawAll(who.project, tf, who);
      return { did: T.boardLine(ctx, tf, o.part, o), tf, saw };
    });
    if (did === 'same') return '바뀐 것이 없습니다.';
    // The answer counts the TF: a manager that had seen everything before this change has seen it now too. Otherwise
    // what it had not seen comes in the next turn's radar.
    if (saw) T.seeTf(who.project, tf, who);
    return T.radarAck(tf, o.part);
  },
  // 0.10.4: the marked things still waiting on the person, in every open TF of this project (or one), for whoever tells
  // the person of them (the secretary in an environment that has one). Any conversation of the project may read them.
  marks(who, o) {
    const name = given(o.name) ? validName(String(o.name).trim()) : null;
    const tfs = T.allTfs(who.project).filter((t) => !name || t.name === name);
    if (name && !tfs.length) T.E.E26(name);
    const list = T.marks(tfs);
    if (!list.length) return '필수 확인 표시가 붙은 기다리는 일이 없습니다.';
    return list
      .map(
        (m) =>
          `- ${m.tf}/${m.kind === 'ask' ? `정할 것 ${m.ref}` : `구성원 ${m.ref}`} · '${m.tfTitle}'의 ${m.title} · ${T.markLine(m.must, m.since)} · 관리자 대화 ${m.manager} · 알렸음 남기기: told --name ${m.tf} ${m.kind === 'ask' ? '--key' : '--role'} ${JSON.stringify(m.ref)}`,
      )
      .join('\n');
  },
  // 0.10.4: the person was told of a marked thing (once): kept on the mark. Any conversation of the project may say so.
  told(who, o) {
    const name = validName(String(o.name ?? '').trim());
    const r = T.withTf(who.project, (ctx) => {
      const tf = ctx.get(name);
      if (!tf) T.E.E26(name);
      if (tf.status !== 'open') T.E.E5(tf);
      return T.told(ctx, tf, o);
    });
    return r.same ? `이미 알렸습니다(${r.at}): ${r.label}. 다시 알리지 않습니다.` : `알렸음을 남겼습니다(${r.at}): ${r.label}.`;
  },
  // status: the whole TF; --key K or --role R: that one ask or member line, whole. The manager reading the whole TF
  // has seen it (its next turn gets no radar for it); one line is not the whole.
  status(who, o) {
    const b = T.belonging(T.allTfs(who.project), who.host, who.id);
    if (!b) T.E.E16();
    if (given(o.key) || given(o.role)) return T.statusItem(who.project, b.tf, o);
    const text = T.statusText(who.project, b.tf);
    if (b.role === 'manager' && b.tf.status === 'open') T.seeTf(who.project, b.tf, who);
    return text;
  },
  address(who, o, words) {
    const asked = String(words[0] ?? o.role ?? '').trim();
    const b = T.withTf(who.project, (ctx) => mine(ctx, who, { managerOnly: false }));
    if (asked === T.MANAGER) return addressOf(b.tf.manager);
    if (b.role !== 'manager') T.E.E17();
    const role = T.roleName(b.tf, asked);
    const member = T.current(b.tf).find((m) => m.role === role);
    if (!member) T.E.E11(role);
    if (T.vacant(member)) T.E.E60(role);
    if (!member.id) T.E.E18(role);
    return addressOf(member);
  },
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const { action, options, words } = parse(process.argv.slice(2));
    if (!Object.hasOwn(actions, action || ''))
      throw new T.TfError('E0', `동작은 ${Object.keys(actions).join('·')} 중 하나입니다.`);
    const who = caller();
    console.log(actions[action](who, options, words));
  } catch (error) {
    process.stderr.write(`${String(error.message).replace(/[\r\n]+/g, ' ')}\n`);
    process.exitCode = 1;
  }
}
