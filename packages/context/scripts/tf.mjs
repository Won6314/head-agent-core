// The managed TF script (관리 TF). A conversation runs it from its app's shell, in the project:
//   node <plugin>/scripts/tf.mjs <action> [--key value]
//   promote --name N [--title T] [--goal G] [--permission full|project]
//   join --name N --role R
//   close [--reason R] · add --role R --conversation ADDR · remove --role R [--reason X]
//   spawn --role R --session S --prompt P · board --part P … · status · address <R|관리자>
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
import { guide, tfSpawnCommand } from '../core/project.mjs';
import { line, validName } from '../core/storage.mjs';
import { registry, registryOf } from '../hosts/claude/process.mjs';
import { registered as codexRegistered } from '../hosts/codex/register.mjs';
import { registered as agyRegistered } from '../hosts/antigravity/register.mjs';
import { appData } from '../hosts/antigravity/wake-key.mjs';
import * as T from '../core/tf.mjs';
import { binOf, startNew, startWith } from '../core/app-turn.mjs';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID = /^[A-Za-z0-9_-]+$/;
const ENV_ID = {
  claude: 'CLAUDE_CODE_SESSION_ID',
  codex: 'CODEX_THREAD_ID',
  antigravity: 'ANTIGRAVITY_CONVERSATION_ID',
};
const AGY = /(?:^|[/\\])agy(?:\.exe|\.cmd|\.js|\.mjs)?$/i;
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

function parse(argv) {
  const [action, ...rest] = argv;
  const options = {},
    words = [];
  for (let i = 0; i < rest.length; i++) {
    const m = /^--([a-z]+)$/.exec(rest[i]);
    if (m) {
      options[m[1]] = rest[i + 1] ?? '';
      i++;
    } else words.push(rest[i]);
  }
  return { action, options, words };
}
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
    const socket = address.slice(4);
    const row = registry().find((r) => r.messagingSocketPath === socket);
    if (!row?.sessionId) T.E.E8(address);
    return { host: 'claude', id: row.sessionId };
  }
  T.E.E7();
}
const addressOf = (who) => `${who.host}:${who.id}`;
// What runs outside this process; a test replaces it.
export const deps = { startNew, startWith };

export const actions = {
  promote(who, o) {
    const bound = connected(who.project, who.host, who.id);
    if (!bound) T.E.E24(who.found);
    const name = validName(o.name);
    const title = optionalLine(o.title, 'title');
    const goal = optionalLine(o.goal, 'goal');
    const permission = permissionOf(o.permission);
    const tf = T.withTf(who.project, (ctx) => T.promote(ctx, { name, title, goal, permission, ...who }).tf);
    let text = `${T.managerText(who.project, tf, { pluginRoot: PLUGIN_ROOT })}\n\n현황판: ${T.boardFile(who.project, tf.name)}`;
    if (who.host === 'codex' && tf.permission === 'project' && !sandboxWorks(who.project)) text += `\n\n${T.W1}`;
    return text;
  },
  join(who, o) {
    const role = T.checkRole(o.role);
    const bound = connected(who.project, who.host, who.id);
    if (!bound) T.E.E24(who.found);
    const name = validName(o.name);
    const { tf, member } = T.withTf(who.project, (ctx) => {
      const tf = ctx.get(name);
      if (!tf) T.E.E26(name);
      if (tf.status !== 'open') T.E.E5(tf);
      for (const other of ctx.tfs.filter((t) => t.status === 'open' && t.name !== name)) {
        const w = T.roleOf(other, who.host, who.id);
        if (w) T.E.E2(other, w);
      }
      const member = T.addMember(ctx, tf, { role, host: who.host, id: who.id, session: bound.session, how: 'joined' });
      return { tf, member };
    });
    return `${T.memberText(who.project, tf, member, { pluginRoot: PLUGIN_ROOT })}\n\n관리자 주소: ${addressOf(tf.manager)}\n이 주소로 관리자에게 '${member.role}'로 들어왔다고 알리세요.`;
  },
  close(who, o) {
    const reason = optionalLine(o.reason, 'reason');
    const tf = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      T.close(ctx, tf, reason);
      return tf;
    });
    return `관리 TF '${tf.title}'을 닫았습니다. 구성원은 명단에서 풀렸고(기록은 남음) 현황판은 닫힘으로 남습니다. 대화는 끄지 않았습니다.\n현황판: ${T.boardFile(who.project, tf.name)}`;
  },
  add(who, o) {
    T.withTf(who.project, (ctx) => mine(ctx, who));
    const role = T.checkRole(o.role);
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
      const member = T.addMember(ctx, tf, { role, host: to.host, id: to.id, session: bound.session, how: 'bound' });
      return { tf, member };
    });
    return `${T.memberText(who.project, tf, member, { pluginRoot: PLUGIN_ROOT })}\n\n주소: ${addressOf(member)}\n이 주소로 위 안내를 보내세요.`;
  },
  remove(who, o) {
    const reason = optionalLine(o.reason, 'reason');
    const { tf, member } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      return { tf, member: T.removeMember(ctx, tf, String(o.role ?? '').trim(), reason) };
    });
    const text = T.releasedText(tf);
    return member.id ? `${text}\n\n주소: ${addressOf(member)}\n이 주소로 위 안내를 보내세요.` : text;
  },
  spawn(who, o) {
    T.withTf(who.project, (ctx) => mine(ctx, who));
    if (guide(who.project, { host: who.host })) T.E.E12();
    const session = String(o.session ?? '');
    if (!session || !sessions(who.project, { host: who.host }).names().includes(session)) T.E.E13(session);
    const role = T.checkRole(o.role);
    const prompt = o.prompt;
    if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 100000) T.E.E14();
    const slot = randomUUID(),
      id = who.host === 'claude' ? randomUUID() : null;
    // The project may start members its own way (an environment holding the conversations, e.g. mobile chat):
    // its starter gets the request with where and how the conversation starts. Without one: the app's command line.
    const command = tfSpawnCommand(who.project, who.host);
    const tf = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      T.reserve(ctx, tf, { role, host: who.host, id, slot, session });
      T.writeRequest(who.project, slot, {
        tf: tf.name,
        role,
        host: who.host,
        id,
        session,
        prompt,
        permission: tf.permission,
        ...(command
          ? {
              project: who.project,
              slot,
              env: T.memberEnv(tf.name, slot, session),
              start: T.memberStart(tf.name, slot, session),
            }
          : {}),
      });
      return tf;
    });
    const error = command
      ? deps.startWith(who.project, command, T.requestFile(who.project, slot))
      : deps.startNew(who.project, slot);
    if (command) fs.rmSync(T.requestFile(who.project, slot), { force: true });
    if (error) {
      T.withTf(who.project, (ctx) => {
        const again = ctx.get(tf.name);
        if (again) T.unreserve(ctx, again, slot);
      });
      fs.rmSync(T.requestFile(who.project, slot), { force: true });
      T.E.E15(error.message);
    }
    if (command)
      return `띄웠습니다: '${role}'(이 프로젝트의 띄우기 명령). 대화가 시작되면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.`;
    return `띄우는 중: '${role}'. 첫 턴이 끝나면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.`;
  },
  board(who, o) {
    const did = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      return T.boardLine(ctx, tf, o.part, o);
    });
    return did === 'same' ? '바뀐 것이 없습니다.' : `현황판을 고쳤습니다(${o.part}).`;
  },
  status(who) {
    const b = T.belonging(T.allTfs(who.project), who.host, who.id);
    if (!b) T.E.E16();
    return T.statusText(who.project, b.tf);
  },
  address(who, o, words) {
    const asked = String(words[0] ?? o.role ?? '').trim();
    const b = T.withTf(who.project, (ctx) => mine(ctx, who, { managerOnly: false }));
    if (asked === T.MANAGER) return addressOf(b.tf.manager);
    if (b.role !== 'manager') T.E.E17();
    const member = T.current(b.tf).find((m) => m.role === asked);
    if (!member) T.E.E11(asked);
    if (!member.id) T.E.E18(asked);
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
