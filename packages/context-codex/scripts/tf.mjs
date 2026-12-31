// The managed TF script (관리 TF). A conversation runs it from its app's shell, in the project:
//   node <plugin>/scripts/tf.mjs <action> [--key value]
//   promote --name N [--title T] [--goal G] [--permission full|project]
//   join --name N [--role R]
//   close (--close R | --keep R)… [--all close|keep] [--reason R]
//   add --conversation ADDR [--role R] [--output O] --words W --unknown U --exclusions X   (a line there already, or a branch
//         whose contract goes on, takes none of the four)
//   add --conversation ADDR --with-tf (--expects LINE [--role R] | --withdraw)   (asks the manager of another open TF to come below this
//         one with it, not closed (영입); called again, a new request, or once it is below, LINE anew; --withdraw: the request taken back)
//   accept --name TF --doing LINE [--whole-tf] · decline --name TF --reason X   (the manager asked: its TF goes below that one, or not;
//         accept again: LINE anew. --whole-tf: its branch covers the whole TF though it has an end)
//   wait --for T   (a member: rest until then) · wait --role R [--for T]   (the manager: a member's conversation put to sleep; closed
//         where its app has no sleep)
//   vacate --role R [--discard]   (its conversation closed to make way for another; --discard: whatever it left unsaved or
//         running)
//   remove --close R --end 끝남|흡수됨|그만둠 --reason X [--into TRACK_OR_WORK] [--discard]   (the track ended in the manager's name,
//         its conversation closed, the line off; --role R for one with no conversation; no --end when its branch is closed)
//   remove --keep R [--reason X]   (only the line off)
//   spawn --session S --branch B (--goal G | --ongoing D) --problem X --output O --words W --unknown U --exclusions X
//         [--constraints C] [--role R] [--parent P] --prompt T [--model M] [--effort E]   (a new track; a branch there already
//         needs no --goal to --problem, and no --output when its document has one)
//   spawn --role R --prompt T [--model M] [--effort E]   (a new conversation for one there already)
//   contract --role R [--output O] [--words W] [--unknown U] [--exclusions X] | --agree N | --disagree WHAT |
//            --answer N --text T | --reopen WHAT   (alone: both sides and the merged one; the four: this side, before the other is in)
//   board --part P … · status [--key K | --role R]
//   address <R|관리자>   (R: a line's name, its <session>/<branch>, or a work branch no other line has)
//   recall (--conversation ADDR | --role R | --track ID) --why X [--prompt T] [--force] [--branch NEW] [--output O --words W --unknown U
//          --exclusions X]   (an old conversation back on its track; --branch: for a branch that was dropped; the four: as with
//          spawn, when its branch had ended; --force: one that a new conversation replaced)
//   history [--name N] [--role R | --conversation ADDR | --track ID] [--all]   (what happened to the tracks of a TF, open or
//         closed; any conversation of the project)
//   history-fill [--name N] [--dry-run]   (what was before there was a history put in it, of every TF or one)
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
import { guide, tfRestCommand, tfResumeCommand, tfSpawnCommand } from '../core/project.mjs';
import { line, locations, optionalRead, validName } from '../core/storage.mjs';
import { registry, registryOf, sessionIdForSocket } from '../hosts/claude/process.mjs';
import { registered as codexRegistered } from '../hosts/codex/register.mjs';
import { registered as agyRegistered } from '../hosts/antigravity/register.mjs';
import { AGY as AGY_NAME } from '../hosts/antigravity/process.mjs';
import { appData } from '../hosts/antigravity/wake-key.mjs';
import * as T from '../core/tf.mjs';
import { crashedSince, firstMessage, knewUntil, recalled, startsAgain, takenBy } from '../core/tf-recall.mjs';
import { ON, askStates, stateName, wakesByTurn } from '../core/conversation-state.mjs';
import { FIELDS } from '../core/contract.mjs';
import { backgroundOf, backgroundUnknown } from '../core/self-report.mjs';
import { closedLast } from '../core/tf-history.mjs';
import { aimOf, docFile, readCourse } from '../core/branch-doc.mjs';
import { ABANDONED, isOpen as branchOpen, openAt, withBelow } from '../core/lifecycle.mjs';
import { onTrack, placeOf, sessionFacts, trackFacts } from '../core/tf-track.mjs';
import {
  binOf,
  startNew,
  startWith,
  closeWith,
  restWith,
  resumeWith,
  resumeConversation,
  sendTo,
  heldNow,
  closeConversation,
  closeLine,
  finishLeaving,
  startClosers,
} from '../core/app-turn.mjs';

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
// choices, its items decided together, its or a member line's grounds), --settles, --unknown and --target (what an ask
// settles, what is not known, what is approved by looking at it), --words, --unknown and --exclusions (of a contract) may
// be given more than once; their values are
// kept as a list then. --off, --discard, --force, --dry-run, --with-tf, --withdraw, --whole-tf and --all of history take no value. Keys may have a hyphen (--check-at).
const MANY = new Set(['close', 'keep', 'member', 'option', 'item', 'ref', 'settles', 'unknown', 'target', 'words', 'exclusions']);
const FLAGS = new Set(['off', 'discard', 'force', 'dry-run', 'with-tf', 'withdraw', 'whole-tf']);
// --all is a choice with close, and nothing else with history.
const isFlag = (action, name) => FLAGS.has(name) || (action === 'history' && name === 'all');
function parse(argv) {
  const [action, ...rest] = argv;
  const options = {},
    words = [];
  for (let i = 0; i < rest.length; i++) {
    const m = /^--([a-z][a-z-]*)$/.exec(rest[i]);
    if (m && isFlag(action, m[1])) options[m[1]] = true;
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
// Who makes a change, for the history of the tracks.
const managerBy = (who) => ({ who: 'manager', address: addressOf(who) });
const memberBy = (who) => ({ who: 'member', address: addressOf(who) });
// ②-0 4: the TF a management action works on, the one this conversation manages: {tf, seat: its place as a member of
// another, or null}. None: E69 when it left the track that TF is below, E4 for a member only, E5 for a closed one, else
// E16 (more: what E4 and E16 say after it).
function mine(ctx, who, more) {
  ctx.by = managerBy(who);
  T.reclaim(ctx, who);
  const { manages, member, waits, closed } = T.seatsOf(ctx.tfs, who.host, who.id);
  if (manages) return { tf: manages, seat: member };
  if (waits) {
    const above = T.lineAbove(ctx.tfs, waits);
    if (above?.member) T.E.E69(waits, above);
  }
  if (member) T.E.E4(more);
  if (closed) T.E.E5(closed);
  return T.E.E16(more);
}
const PROMOTE_FIRST = ' 하청을 주려면 먼저 promote로 이 대화의 관리 TF를 여세요. 구성원도 열 수 있습니다.';
// What a conversation put on a line is told: its place as a member, and when a TF below that track came to it with the
// line, the manager's text too.
function seatedText(who, tf, member, more = {}) {
  const { manages } = T.seatsOf(T.allTfs(who.project), member.host, member.id),
    text = [T.memberText(who.project, tf, member, { pluginRoot: PLUGIN_ROOT, ...more })];
  if (manages) text.push(T.managerText(who.project, manages, { pluginRoot: PLUGIN_ROOT }));
  return text.join('\n\n');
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
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export const deps = { startNew, startWith, closeWith, restWith, resumeWith, heldNow, startClosers, sendTo, pause, sleep };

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
// The side of the one who subcontracts, as the options give it; several values of one field are its lines.
const draftOf = (o) =>
  Object.fromEntries(
    FIELDS.filter((key) => o[key] !== undefined).map((key) => {
      const values = [o[key]].flat().map((v) => String(v ?? '').trim()).filter(Boolean);
      return [key, values.length > 1 ? values.map((v) => `- ${v}`).join('\n') : values[0] || ''];
    }),
  );
// The board is drawn with the roster; a contract written after that is drawn once more.
const redraw = (who, name) =>
  T.quietly(() =>
    T.withTf(who.project, (ctx) => {
      const tf = ctx.get(name);
      if (tf) ctx.render(tf);
    }),
  );
// The contract of a line just made, written once the roster has it (checkSeat's plan); the line goes again when that
// fails.
function sealSeat(who, store, { tf, member, undo }, { plan, draft }) {
  try {
    store.seatContract({ session: member.session, branch: member.branch, plan, by: addressOf(who), ...draft });
  } catch (error) {
    T.withTf(who.project, (ctx) => {
      const again = ctx.get(tf.name);
      if (again) undo(ctx, again);
    });
    throw new T.TfError('E0', `계약을 쓰지 못해 묶지 않았습니다(명단은 되돌렸습니다): ${error.message}`);
  }
  redraw(who, tf.name);
}
// The output a member's own track is to reach: of its last merged contract, else what its document says.
function upperOutput(project, member) {
  const { state, text } = T.contractOf(project, member) || {};
  const doc = readCourse(text ?? T.trackDocument(project, member));
  return state?.last?.output || (doc.old?.output ? '' : doc.output) || '';
}
const contractCommand = (role, rest = '') =>
  `node ${path.join(PLUGIN_ROOT, 'scripts', 'tf.mjs')} contract --role ${/\s/.test(role) ? JSON.stringify(role) : role}${rest}`;
const DRAFT_UNUSED = (keys, role) =>
  ` ${keys.map((key) => `--${key}`).join('·')}은 쓰지 않았습니다. 있던 계약에서 이어 가며, 맡긴 쪽의 글을 고치려면 contract --role ${role}입니다.`;
// A TF below a line that was let go with its conversation kept: what the manager is told (own: what it does with the asks of
// that TF it has on its board), and what that conversation is.
const onItsOwn = (lower, own) => `관리 TF '${lower.title}'는 안건과 구성원을 둔 채 독립 TF로 돌아갔습니다. ${own}`;
const ownAgain = (lower) => `이 대화의 관리 TF '${lower.title}'는 다시 독립 TF입니다. 정할 것은 이 대화가 사용자에게 직접 올립니다.`;
// The line of a conversation closed meanwhile, if it is still there.
function removeLine(ctx, tf, was, reason, left, how, into) {
  const member = T.seated(tf).find((m) => m.host === was.host && m.id === was.id && m.role === was.role);
  if (member) T.removeMember(ctx, tf, member, reason, left, { how, into });
}
// wait --role and vacate (close): refused with nothing changed when its conversation has work not saved or something
// running; else the line rests, its conversation asleep, or (close, or an app without sleep) closed at once, so a new one can
// be spawned right after. One that rests and sleeps stays as it is; only what it waits for is written again. One that was turned
// on since is put to sleep again; whether it was cannot always be told, then the command that does it says.
// --discard: closed whatever it left undone; the line, and a TF below it, stay for the next one.
function restMember(who, o, { close = false } = {}) {
  const { tf } = T.withTf(who.project, (ctx) => mine(ctx, who));
  const role = T.roleName(tf, String(o.role)),
    member = T.current(tf).find((m) => m.role === role);
  if (!member) T.E.E11(role);
  if (T.vacant(member)) T.E.E60(role);
  if (member.slot && (!close || T.starting(who.project, member))) T.E.E18(role);
  if (member.slot) {
    dropStopped(who, tf, member, o, '갈아 끼움');
    return `띄우다 멈춘 '${role}'의 자리를 비웠습니다. 이어 가려면 spawn --role ${role} --prompt <첫 지시>입니다.`;
  }
  if (!member.branch) T.E.E53(role);
  if (T.running(who.project, member)) T.E.E61(role);
  // One that died is in the history as that before it is closed: brought back later, it is told that its turn was cut off.
  if (close) T.askTf(who.project, tf);
  const what = given(o.for) ? line(String(o.for), 'for') : undefined;
  const rests = !close && T.isResting(member) && !T.restOver(who.project, member),
    { state, answered, source } = rests ? askStates(who.project, [member]).get(addressOf(member)) : {},
    told = answered || source === 'local';
  if (rests && told && !['on', 'asleep'].includes(state) && tfRestCommand(who.project, member.host))
    throw new T.TfError('E0', `'${role}'의 대화는 지금 ${stateName(state)}입니다. 쉬게 할 대화가 없어 바꾸지 않았습니다.`);
  // With no date to look again it is one to look at before long.
  const dated = close || trackFacts(who.project, member).todo?.due ? '' : '\n다시 볼 날짜가 없어 3일 뒤 "내보낼지 볼 것"에 뜹니다. 오래 기다릴 일이면 todo add에 due를 주세요.';
  const asleepText = `'${role}'은 이미 휴면입니다.${what ? ` 기다리는 것: ${what}.` : ''}${dated}`;
  if (rests && (state === 'asleep' || !tfRestCommand(who.project, member.host))) {
    if (what)
      T.withTf(who.project, (ctx) => {
        const { tf } = mine(ctx, who),
          m = T.current(tf).find((m) => m.track_id === member.track_id && T.isResting(m));
        if (!m) T.E.E11(role);
        m.waiting = { ...m.waiting, for: what };
        ctx.save(tf);
      });
    return asleepText;
  }
  const lower = T.belowTrack(who.project, member);
  if (o.discard) {
    const r = closeConversation(who.project, tf.name, member, deps);
    if (!r.closed) T.E.E33(role, r.why, '명단은 그대로입니다(떼지 않음).', r.unsure);
    if (!T.withTf(who.project, (ctx) => T.discardTrack(ctx, mine(ctx, who).tf, member, what))) T.E.E11(role);
    return `'${role}'의 대화를 닫고 줄에서 뗐습니다(${r.how}). 저장하지 않은 일이 있었으면 버려졌습니다. 줄${lower ? `과 아래 관리 TF '${lower.title}'` : ''}은 남아 있고 다음 대화가 이어받습니다: spawn --role ${role} --prompt <첫 지시>.`;
  }
  if (lower && T.busy(lower).length) T.E.E68(lower, T.busy(lower), role);
  const place = placeOf(who.project, member.host, member.id);
  if (place && place.session !== member.session) T.E.E64(role, `${place.session}/${place.branch || '메인'}`);
  const d = T.closeDecision(who.project, T.resting(member, what));
  if (d.act === 'hold') {
    if (d.kind === 'work') T.E.E56(d.at, role);
    if (d.kind === 'unknown') T.E.E57(role);
    if (d.kind === 'background') T.E.E62(role, d.names);
    if (d.kind === 'background-unknown') T.E.E63(role, d.cause);
    T.E.E33(role, d.why, '줄은 그대로입니다.');
  }
  const key = T.withTf(who.project, (ctx) => T.waitTrack(ctx, mine(ctx, who).tf, member, what, { close }));
  if (!key) T.E.E11(role);
  const r = closeLine(who.project, tf.name, key, { by: deps, who: managerBy(who) });
  if (!r.done && r.rest) T.E.E87(role, r);
  if (!r.done)
    T.E.E33(role, r.why, '쉬기로는 적어 두었고 관리자의 다음 턴에 다시 닫습니다. 지금 이어 갈 수는 없습니다.', r.unsure);
  if (r.act === 'rest' && r.already && rests) return asleepText;
  if (r.act === 'rest') return `'${role}'을 휴면으로 두었습니다. 말을 보내면 켜집니다.${dated}`;
  if (r.act === 'cancel') T.E.E33(role, '그사이 다시 일하고 있습니다', '줄은 진행으로 두었습니다.');
  if (r.act === 'release') return `'${role}'의 브랜치가 닫혀 있어 줄을 명단에서 뺐습니다. 그 대화는 다른 곳에서 일해 그대로 두었습니다.`;
  if (r.act === 'finish') return `'${role}'의 대화는 다른 관리 TF의 관리자라 그대로 두고 줄에서만 뗐습니다.`;
  const stays = T.allTfs(who.project).some((t) => t.name === tf.name && T.seated(t).some((m) => m.role === role));
  if (!stays) return `'${role}'의 브랜치가 닫혀 있어 대화를 닫고 줄도 명단에서 뺐습니다.`;
  return `'${role}'의 대화를 닫았습니다${r.how ? `(${r.how})` : ''}. 이어 가려면 spawn --role ${role} --prompt <첫 지시>입니다.${dated}`;
}

// The line of a start or a recall that stopped before it was done, emptied: a conversation it had is closed first.
function dropStopped(who, tf, member, o, how) {
  // One that was only being started has done nothing.
  const what = member.id && T.recalling(member) && !o.discard ? undone(who.project, member) : '';
  if (what && how === '내보냄') T.E.E82(member.role, what);
  if (what) T.E.E33(member.role, what, '줄은 그대로입니다. 버려도 되면 --discard를 붙여 다시 부르세요.');
  const r = member.id ? closeConversation(who.project, tf.name, member, deps) : { closed: true };
  if (!r.closed) T.E.E33(member.role, r.why, '명단은 그대로입니다.', r.unsure);
  const line = T.withTf(who.project, (ctx) => T.dropStopped(ctx, mine(ctx, who).tf, member, how));
  if (!line) T.E.E11(member.role);
  return line;
}

const ENDS = ['끝남', '흡수됨', '그만둠'];
// What keeps a conversation from being closed with its track: what it did and did not save, or runs; '' for nothing.
function undone(project, member) {
  const closing = member.closing?.kind === 'end' ? member.closing : null,
    { at, worked } = T.unsaved(project, member, closing);
  if (at === null) return '저장한 기록이 없습니다';
  if (worked === null) return '저장하지 않은 일이 있는지 읽지 못했습니다';
  if (worked) return `마지막 저장(${new Date(at).toISOString()}) 뒤에 저장하지 않은 일이 있습니다`;
  const names = backgroundOf(project, member);
  if (names === null) return `백그라운드 일이 도는지 알 수 없습니다(${backgroundUnknown(project, member)})`;
  return names.length ? `백그라운드 일이 돌고 있습니다: ${names.join(', ')}` : '';
}
// remove --close: a track taken out though it has not ended. Everything is checked before anything is written; then what is
// to be done goes on the line, the branch is ended in the manager's name, and the line takes the way of one that ended
// (core/app-turn.mjs closeLine). Cut off anywhere, the manager's next turn goes on with it.
function takeOut(who, tf, member, o) {
  const { project } = who,
    // Before anything is looked at: what its conversation saves after this is no longer of the work to be ended.
    at = new Date().toISOString(),
    { role, branch } = member,
    facts = branch ? T.trackNow(project, member) : null,
    ended = Boolean(facts?.closed),
    into = optionalLine(given(o.into) ? o.into : undefined, 'into'),
    end = given(o.end) ? String(o.end).trim() : undefined;
  if (facts?.error) throw new T.TfError('E0', `작업 세션 기록을 읽지 못해 내보내지 않았습니다: ${facts.error}`);
  const said = end === undefined ? ended && into === undefined : ENDS.includes(end) && Boolean(into) === (end === '흡수됨');
  if (!said || (!ended && !o.reason)) T.E.E81(role);
  if (member.id && T.running(project, member)) T.E.E61(role);
  if (!ended && end !== '그만둠' && facts?.overdue) T.E.E83(role, facts.overdue, member);
  const what = member.id && !member.slot && !o.discard ? undone(project, member) : '';
  if (what) T.E.E82(role, what);
  if (member.slot) member = dropStopped(who, tf, member, o, '내보냄');
  else if (member.id) T.askTf(project, tf); // one that died is in the history as that first
  const by = managerBy(who),
    // Said again of one that could not be closed: what was said of it before stays.
    was = member.leaving || {},
    leaving = {
      at,
      ...(end ? { end, into } : { end: was.end || facts.closed, into: was.into }),
      reason: o.reason || was.reason,
      by: by.address,
      discard: Boolean(o.discard),
    };
  if (!branch) return letGo(who, tf, member, leaving);
  const key = T.withTf(project, (ctx) => T.takeOut(ctx, mine(ctx, who).tf, member, leaving));
  if (!key) T.E.E11(role);
  try {
    finishLeaving(project, { ...member, leaving });
  } catch (error) {
    // Ended all the same, when only what follows the writing failed.
    const over = T.trackNow(project, member).closed;
    if (!over)
      T.withTf(project, (ctx) => {
        const again = ctx.get(tf.name);
        if (again) T.keepOn(ctx, again, key);
      });
    if (!over && error instanceof T.TfError) throw error;
    if (!over) throw new T.TfError('E0', `'${role}'을 내보내지 못했습니다: ${error.message}. 명단과 브랜치는 그대로입니다.`);
  }
  // Another runner may have the line, on its way to closing it: its end is waited for, a few seconds.
  let r = closeLine(project, tf.name, key, { by: deps, who: by });
  for (let left = CLOSING_WAIT; r.busy && left > 0; left -= 250) {
    deps.sleep(250);
    r = closeLine(project, tf.name, key, { by: deps, who: by });
  }
  return takenOut(who, tf, member, leaving, r);
}
const CLOSING_WAIT = 6000;
const endText = ({ end, into }) => (into ? `${end}: ${into}` : end);
// The branches still open below a track's own.
function openUnder(project, { session, branch }) {
  const { headers = new Map() } = sessionFacts(project, session),
    all = [...headers].map(([name, { parent, status }]) => ({ name, parent, status })),
    line = withBelow(all, [branch]);
  return all.filter((b) => b.name !== branch && line.has(b.name) && branchOpen(b.status)).map((b) => b.name);
}
// What came of it, read again from the roster and the branch.
function takenOut(who, tf, member, leaving, r) {
  const { project } = who,
    { role } = member,
    tfs = T.allTfs(project),
    line = T.seated(tfs.find((t) => t.name === tf.name)).find((m) => m.track_id === member.track_id),
    facts = T.trackNow(project, member),
    place = `${member.session}/${member.branch}`,
    below = facts.closed ? openUnder(project, member) : [],
    left = below.length ? [`\n아래에 열린 브랜치가 있습니다: ${below.join(', ')}. 이어 맡기거나 끝내세요.`] : [];
  if (line && facts.closed === '')
    return `'${role}'을 내보내지 못했습니다. 그사이 구성원이 저장해 브랜치 '${place}'가 다시 열려 있습니다. 줄은 명단에 그대로이고 대화${line.id ? '도 닫지 않았습니다' : '는 닫았습니다'}.`;
  if (line && r.busy) return `'${role}'의 브랜치 '${place}'는 끝났고 대화를 닫는 중입니다. 끝나면 줄이 빠집니다.${left.join('')}`;
  if (line)
    return `'${role}'의 브랜치 '${place}'는 끝났으나 ${T.notClosed(r.unsure)}: ${r.why || line.closing?.why || line.leaving?.why}. 줄은 "닫거나 쉬게 하지 못한 대화"에 남고 관리자의 다음 턴에 다시 닫습니다.${left.join('')}`;
  const closed = r.act === 'close' || !member.id || Boolean(closedLast(project, addressOf(member))),
    after = [
      ...(facts.closed && facts.open ? [`작업 todo ${facts.open}건은 백로그로 갔습니다.`] : []),
      `다시 볼 때: history --role ${/\s/.test(role) ? JSON.stringify(role) : role}`,
      ...left,
    ].join(' ');
  if (closed)
    return `'${role}'을 내보냈습니다(${endText(leaving)}). 브랜치 '${place}'를 끝냈고 ${member.id ? `대화를 닫았습니다(${r.how || '이미 닫힘'})` : '대화는 없었습니다'}. ${after}`;
  return `'${role}'을 명단에서 뺐습니다. 대화는 닫지 않았습니다: ${whyKept(tfs, member)}. 브랜치 '${place}'는 ${facts.closed ? '끝났습니다' : '열려 있습니다'}. ${after}${releasedWith(project, tf, member)}`;
}
// What a conversation let go but not closed is to be sent, and where.
const releasedWith = (project, tf, member) =>
  `\n\n${[T.releasedText(tf), T.releasedNote(project, member)].filter(Boolean).join('\n')}\n\n주소: ${addressOf(member)}\n이 주소로 위 안내를 보내세요.`;
const whyKept = (tfs, { host, id }) => {
  const { manages } = T.seatsOf(tfs, host, id);
  return manages ? `관리 TF '${manages.title}'를 관리하고 있습니다` : '내보내기를 부른 뒤에 저장한 일이 있습니다';
};
// The same for a line from before tracks, which has no branch to end: its conversation closed, then the line off.
function letGo(who, tf, member, { end, into, reason }) {
  const { role } = member,
    tfs = T.allTfs(who.project),
    kept = Boolean(member.id && T.seatsOf(tfs, member.host, member.id).manages),
    r = member.id && !kept ? closeConversation(who.project, tf.name, member, deps) : null,
    left = kept ? 'kept' : r ? 'closed' : null;
  if (r && !r.closed) T.E.E33(role, r.why, '명단은 그대로입니다.', r.unsure);
  T.withTf(who.project, (ctx) => removeLine(ctx, mine(ctx, who).tf, member, reason, left, end, into));
  const after = `다시 볼 때: history --role ${/\s/.test(role) ? JSON.stringify(role) : role}`;
  if (kept) return `'${role}'을 명단에서 뺐습니다. 대화는 닫지 않았습니다: ${whyKept(tfs, member)}. ${after}${releasedWith(who.project, tf, member)}`;
  return `'${role}'을 내보냈습니다(${endText({ end, into })}). ${r ? `대화를 닫았습니다(${r.how})` : '대화는 없었습니다'}. ${after}`;
}

// The state of a conversation asked to come back, or why it cannot: {fact} or {said: nothing is to be turned on}. own: the line it
// is on already. {untold: true}: it is on there, and its first message has not gone.
function recallable({ project }, own, ref, { force, spawn }) {
  const at = `${ref.host}:${ref.id}`,
    there = own && !own.slot,
    works = !own && T.running(project, ref) ? placeOf(project, ref.host, ref.id) || {} : null;
  if (works)
    T.E.E85(`그 대화는 지금 다른 일을 하고 있습니다(${works.session ? `${works.session}/${works.at || works.branch}` : '작업 브랜치 모름'}). 떠 있는 대화를 묶으려면 add입니다.`);
  const fact = there && T.running(project, own) ? ON : askStates(project, [ref]).get(at),
    { state, resumable, why, moved_to: to } = fact;
  if (there && (state === 'on' || state === 'asleep') && T.untoldOf(own)) return { untold: true };
  if (there && (state === 'on' || state === 'asleep'))
    return { said: `'${own.role}'의 대화는 이미 ${stateName(state)}입니다. 켤 것이 없어 바꾸지 않았습니다. 이 주소로 말을 보내세요: ${at}` };
  if (resumable === false) T.E.E85(`다시 켤 수 없습니다${why ? `(${why})` : ''}. 기록에서 이으세요: ${spawn}`);
  if (state === 'moved' && !force)
    T.E.E85(`새 대화로 넘어갔습니다${to ? `: ${to.host}:${to.id}(${stateName(to.state)})` : ''}. 그 대화를 먼저 쓰세요. 옛 대화가 꼭 필요하면 --force.`);
  if (fact.source === 'command' && !fact.answered) T.E.E85('상태를 묻지 못했습니다. 잠시 뒤 다시 하세요.');
  if (!tfResumeCommand(project, ref.host) && !wakesByTurn(project, ref.host, ref.id))
    T.E.E85('이 프로젝트에는 대화를 다시 켜는 명령(tf_resume)이 없습니다.');
  return { fact };
}
// Of one whose work branch is not known, or is not there: what to do instead.
const noTrack = (at, session) =>
  `이 대화가 일한 작업 브랜치를 알 수 없어 앉힐 트랙이 없습니다. history --conversation ${at}로 맡았던 일을 보고 새 대화에 맡기세요: spawn --session ${session || '<세션>'} --branch <브랜치> --prompt <첫 지시>.`;
// Where it goes and what is to be declared there: {line (null: a new one), target: {session, branch}, fresh (a track subcontracted
// again), wanted (the declaration of a new branch), was: the track it was on, ended}. A branch that was dropped is not opened
// again: its goal and problem go on under a new name, below the same open branch.
function recallTarget({ project }, tf, found, own, o) {
  const { session, branch } = found,
    was = { session, branch },
    { headers, error } = sessionFacts(project, session);
  if (error) T.E.E85(`작업 세션 기록을 읽지 못했습니다: ${error}`);
  const header = headers.get(branch),
    dropped = header?.status === ABANDONED && !(own && !own.slot);
  if (!header) T.E.E85(noTrack(addressOf(found.ref), session));
  // Said again of one that has the branch it was given already.
  if (given(o.branch) && !dropped && String(o.branch).trim() !== own?.branch) T.E.E85('--branch는 중단한 브랜치의 대화를 부를 때만 줍니다.');
  if (dropped && !own && !given(o.branch)) T.E.E85('중단한 브랜치는 다시 열리지 않습니다. --branch <새 이름>을 주세요.');
  const target = own ? { session: own.session, branch: own.branch } : { session, branch: dropped ? validName(String(o.branch).trim()) : branch },
    line = own || T.current(tf).find((m) => m.session === target.session && m.branch === target.branch) || null,
    opened = headers.has(target.branch);
  if (dropped && !own && opened) T.E.E85(`작업 브랜치 '${session}/${target.branch}'이 이미 있습니다. --branch에 다른 이름을 주세요.`);
  const text = dropped && !opened ? optionalRead(docFile(path.join(locations(project).topics, session), branch)) : '';
  return {
    line,
    target,
    was,
    fresh: !line || (Boolean(line.slot) && line.how === T.RECALLED) || (!own && !branchOpen(header.status)),
    wanted: dropped && !opened ? { ...aimOf(text, header), parent: openAt(header.parent, (stem) => headers.get(stem)) } : {},
    ended: !dropped && !branchOpen(header.status),
  };
}

// What it is to do: what was given before, and what is given now after it; the same said again is not added.
const prompted = (was, more) => (was && more?.trim() && !`\n${was}`.endsWith(`\n${more.trim()}`) ? `${was.trim()}\n${more.trim()}` : was || more?.trim());

// The first message of a conversation brought back, made of what its line keeps for it (untold) and sent; the line keeps that until
// it has gone, so that a recall cut off before it is made good by calling it again. Returns the answer. again: it was brought back
// before; prompt: one more than was given then; notes: what the answer says besides.
async function tellFirst(who, name, member, { again = false, prompt, notes = '' }) {
  const { project } = who,
    at = addressOf(member),
    tf = T.allTfs(project).find((t) => t.name === name),
    { of: _of, ...kept } = T.untoldOf(member),
    text = firstMessage(project, tf, { member, ...kept, prompt: prompted(kept.prompt, prompt), place: seatedText(who, tf, member, { goesOn: false }) });
  let failed;
  for (const wait of [0, 2000, 2000]) {
    if (wait) await deps.pause(wait);
    try {
      await deps.sendTo(project, at, text, { from: addressOf(who) });
      failed = null;
      break;
    } catch (error) {
      failed = error;
    }
  }
  const { role } = member,
    merge = kept.begun ? ' 합친 글에 옛 값이 섞이기 쉬우니 읽고 합의하세요.' : '',
    did = again ? `'${role}'의 ${at}는 이미 불러온 대화입니다.` : `'${role}'에 ${at}를 불러왔습니다.${notes}`;
  if (failed)
    return `${did} 첫 메시지는 닿지 않았습니다: ${failed.message}\n같은 recall을 다시 부르면 다시 보냅니다. 아니면 아래 글을 이 주소로 직접 보내세요.${merge}\n\n주소: ${at}\n\n${text}`;
  T.withTf(project, (ctx) => {
    const now = ctx.get(name);
    if (now) T.toldOf(ctx, now, member);
  });
  return `${did} ${again ? '전하지 못했던 ' : ''}첫 메시지를 보냈고, 그 대화가 이해한 것을 답한 뒤 일을 시작합니다. 관리자의 답을 기다리지 않으니, 다르면 곧바로 바로잡으세요.${merge}`;
}

// ── Taking in an open TF (영입): asked for by the manager above, answered by its own ──
const SCRIPT = `node ${path.join(PLUGIN_ROOT, 'scripts', 'tf.mjs')}`;
const quoted = (name) => (/\s/.test(name) ? JSON.stringify(name) : name);
const paragraphs = (...parts) => parts.filter(Boolean).join('\n\n');
const sendThis = (address, text) => [`주소: ${address}\n이 주소로 아래 글을 보내세요.`, text];
// '' while it is shown whole at a start.
const lengthNote = (text) => {
  const n = [...text].length;
  return n > T.PAIR_SHOWN
    ? `적은 줄이 ${n}자입니다. 시작 글에는 ${T.PAIR_SHOWN}자까지만 보이니 줄여서 같은 명령을 다시 부르세요.`
    : '';
};
// Said when a line of a TF that is below already is written again. upper, lower: whose each of the two is, to the one who called; other: the
// address of the other manager.
const lineChanged = (member, { upper, lower } = {}, other = '', note = '') =>
  member.adopted
    ? paragraphs(
        `이미 트랙 '${member.role}' 아래에 있습니다. 자기 줄을 바꿨습니다.`,
        `${upper}: ${member.adopted.expects}\n${lower}: ${member.adopted.doing}`,
        `바꾼 줄을 상대 관리자에게 알리세요: ${other}`,
        note,
      )
    : `이미 트랙 '${member.role}' 아래에 있습니다. 구성원이 연 TF라 적어 두는 줄이 없습니다.`;
// add --with-tf: a request kept in this TF, and what to send; that TF is not touched. to: the conversation that manages it.
function requestTf(who, o, to, role) {
  const at = addressOf(to);
  if (at === addressOf(who)) T.E.E9();
  if (o.withdraw) {
    const { lower, address } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who),
        lower = T.seatsOf(ctx.tfs, to.host, to.id).manages;
      if (!lower || !T.requestsOf(ctx.tfs, tf).some((r) => r.tf === lower.name)) T.E.E97();
      T.setRequest(ctx, tf, lower.name);
      return { lower, address: addressOf(T.managerNow(ctx.tfs, lower)) };
    });
    return `관리 TF '${lower.title}'에 남긴 영입 요청을 거뒀습니다. 요청하는 글을 이미 보냈으면 거뒀다고 알리세요: ${address}`;
  }
  const expects = T.oneLineOf(o.expects);
  if (!expects) T.E.E46('expects');
  const { state, moved_to } = askStates(who.project, [to]).get(at);
  if (state === 'moved') T.E.E94({ to: moved_to });
  const { tf, lower, member, again, address } = T.withTf(who.project, (ctx) => {
    const { tf } = mine(ctx, who),
      { lower, member } = T.adoptable(ctx, tf, to),
      again = T.requestsOf(ctx.tfs, tf).some((r) => r.tf === lower.name);
    if (member?.adopted) {
      member.adopted.expects = expects;
      ctx.save(tf);
    } else if (!member) {
      const name = role === undefined ? {} : { role: T.trackRole(tf, { role }) };
      T.setRequest(ctx, tf, lower.name, { tf: lower.name, expects, by: addressOf(who), at: new Date().toISOString(), ...name });
    }
    return { tf, lower, member, again, address: addressOf(T.managerNow(ctx.tfs, lower)) };
  });
  const unused = FIELDS.filter((key) => given(o[key])),
    notes = paragraphs(
      unused.length ? `${unused.map((key) => `--${key}`).join('·')}은 쓰지 않았습니다. 영입할 때는 계약을 맺지 않습니다.` : '',
      lengthNote(expects),
    );
  if (member) return lineChanged(member, { upper: '이 대화의 줄', lower: '아래 관리자의 줄' }, address, notes);
  return paragraphs(
    `관리 TF '${lower.title}'(${lower.name})에 영입을 요청했습니다.${again ? ' 앞의 요청은 이것으로 바뀌었습니다.' : ''} 수락하기 전에는 그 TF에서 달라지는 것이 없습니다. 답이 없으면 status에 남고, 거두려면 --withdraw로 부릅니다.`,
    ...sendThis(
      address,
      [
        `[관리 TF '${tf.title}'의 영입 요청] 이 대화가 관리하는 TF '${lower.title}'를 닫지 않고 '${tf.title}'의 트랙 아래로 영입하려 합니다.`,
        '- 수락하면 이 대화는 그 TF의 구성원이 되어, 결과와 사용자가 정할 것을 그 관리자에게 올립니다. 이 TF의 이름, 구성원, 안건, 현황판은 그대로이고 하던 일도 계속합니다.',
        '- 위 관리자가 왜 영입하고 무엇을 기대하는지 한 줄을 적어 두었고, 수락하며 자기 줄을 적으면 보입니다.',
        `- 수락: \`${SCRIPT} accept --name ${quoted(tf.name)} --doing <이 TF가 실제로 무엇을 하고 어디까지 왔는지 한 줄>\``,
        `- 거절: \`${SCRIPT} decline --name ${quoted(tf.name)} --reason <까닭>\``,
      ].join('\n'),
    ),
    notes,
  );
}
// The TF this conversation manages, the one of that name, and the request of that one to it (null: none stands).
function asked(ctx, who, name) {
  const { tf: lower } = mine(ctx, who),
    upper = ctx.get(name);
  if (!upper) T.E.E26(name);
  if (upper.status !== 'open') T.E.E5(upper);
  return {
    lower,
    upper,
    manager: addressOf(T.managerNow(ctx.tfs, upper)),
    request: T.requestsOf(ctx.tfs, upper).find((r) => r.tf === lower.name) || null,
  };
}

export const actions = {
  // The TF this conversation manages goes below the one that asked for it.
  accept(who, o) {
    const name = validName(String(o.name ?? '').trim()),
      doing = T.oneLineOf(o.doing);
    if (!doing) T.E.E46('doing');
    if (!connected(who.project, who.host, who.id)) T.E.E24(who.found);
    const place = () =>
      T.withTf(who.project, (ctx) => {
        const { lower, upper, manager, request } = asked(ctx, who, name),
          above = T.lineAbove(ctx.tfs, lower),
          there = above?.tf === upper ? above.member : null;
        if (there?.adopted) {
          there.adopted.doing = doing;
          ctx.save(upper);
        }
        if (there) return { lower, upper, manager, member: there, again: true };
        if (!request) T.E.E97(upper, manager);
        T.adoptable(ctx, upper, who);
        const at = placeOf(who.project, who.host, who.id);
        return { lower, upper, manager, member: T.adopt(ctx, upper, lower, { ...who, place: at, request, doing, wholeTf: Boolean(o['whole-tf']) }) };
      });
    let done;
    try {
      done = place();
    } catch (error) {
      if (error instanceof T.TfError) throw error;
      throw new T.TfError('E0', `수락을 끝내지 못했습니다: ${error.message}. status로 확인하고 같은 accept를 다시 부르세요.`);
    }
    const { upper, manager, member, again } = done,
      { role, adopted } = member,
      note = lengthNote(doing);
    if (again && !adopted) return lineChanged(member);
    const tfs = T.allTfs(who.project),
      lower = tfs.find((t) => t.name === done.lower.name),
      asks = (lower.asks || []).length;
    return paragraphs(
      again
        ? lineChanged(member, { upper: '위 관리자의 줄', lower: '이 대화의 줄' }, manager, note)
        : paragraphs(
            `관리 TF '${lower.title}'가 관리 TF '${upper.title}'의 트랙 '${role}' 아래로 영입되었습니다. 이름, 구성원, 안건, 현황판은 그대로입니다.`,
            `위 관리자의 줄: ${adopted.expects}\n이 대화의 줄: ${adopted.doing}\n두 줄이 다르면 그대로 두고 일을 맡을 때 맞추거나, 위 관리자에게 말하세요.`,
          ),
      `${T.memberText(who.project, upper, member, { pluginRoot: PLUGIN_ROOT })}\n- 관리하던 TF '${lower.title}'는 이 트랙 아래에 그대로 있다. 안건은 그 현황판에 두고 관리자에게도 올린다. 답이 내려오면 answer로 내린다.`,
      ...sendThis(
        manager,
        [
          `[관리 TF '${lower.title}'의 답] 영입을 수락했습니다. 이제 '${upper.title}'의 트랙 '${role}'입니다.`,
          `- 위 관리자의 줄: ${adopted.expects}`,
          `- 이 TF의 줄: ${adopted.doing}`,
          '- 두 줄이 다르면 그대로 두고 일을 맡길 때 맞추세요.',
          asks
            ? `- 열린 안건 ${asks}개는 \`${SCRIPT} status --role ${quoted(role)}\`로 읽고, 자기 말로 묶어 '${upper.title}'의 현황판에 올리세요. 필수 확인 표시는 다시 달지 않습니다.`
            : '- 열린 안건은 없습니다.',
          `- 무엇을 영입했는지 ${T.lineAbove(tfs, tfs.find((t) => t.name === upper.name)) ? '위의 관리자' : '사용자'}에게 한 줄로 알리세요.`,
        ].join('\n'),
      ),
      again ? '' : note,
    );
  },
  decline(who, o) {
    const name = validName(String(o.name ?? '').trim()),
      reason = T.oneLineOf(o.reason);
    if (!reason) T.E.E46('reason');
    const { lower, upper, manager } = T.withTf(who.project, (ctx) => {
      const found = asked(ctx, who, name);
      if (!found.request) T.E.E97(found.upper, found.manager);
      T.setRequest(ctx, found.upper, found.lower.name);
      return found;
    });
    return paragraphs(
      '영입 요청을 거절했습니다. 두 TF는 그대로입니다.',
      ...sendThis(
        manager,
        `[관리 TF '${lower.title}'의 답] '${upper.title}'의 영입 요청을 거절합니다. 까닭: ${reason}\n사용자가 영입하라고 한 일이면 이 까닭을 사용자에게 올려 물으세요.`,
      ),
    );
  },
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
    const name = validName(o.name),
      store = sessions(who.project, { host: who.host });
    let plan;
    const placed = T.withTf(who.project, (ctx) => {
      ctx.by = memberBy(who);
      const tf = ctx.get(name);
      if (!tf) T.E.E26(name);
      if (tf.status !== 'open') T.E.E5(tf);
      const other = T.otherSeat(ctx.tfs, tf, who.host, who.id),
        left = other?.tf === tf && !T.managerOf(ctx.tfs, tf) && T.lineAbove(ctx.tfs, tf);
      if (left?.member) T.E.E69(tf, left);
      if (other)
        T.E.E2(
          other.tf,
          other.member,
          true,
          other.member || other.tf === tf
            ? ''
            : ` 이 TF를 통째로 '${tf.title}' 아래로 넣으려면 그 TF의 관리자(${addressOf(T.managerNow(ctx.tfs, tf))})에게 영입을 요청해 달라고 하세요: add --conversation ${addressOf(who)} --with-tf --expects <…>`,
        );
      const place = placeOf(who.project, who.host, who.id);
      const onNew = (track) => {
        T.requireAgreed(who.project, ctx.tfs, tf, { joining: true });
        plan = store.checkSeat({ ...track, join: true });
      };
      return { tf, ...T.seat(ctx, tf, { role, host: who.host, id: who.id, place, how: 'joined', onNew }) };
    });
    const { tf, member, fresh } = placed;
    if (fresh) sealSeat(who, store, placed, { plan });
    const blanks = store.contractOf(member)?.state.blanks || [],
      asked = blanks.length
        ? ` 관리자는 자기 계약을 적어야 합니다. 이 명령도 함께 보내세요: ${contractCommand(member.role, blanks.map((key) => ` --${key} <…>`).join(''))}`
        : '';
    return `${seatedText(who, tf, member)}\n\n관리자 주소: ${addressOf(T.managerNow(T.allTfs(who.project), tf))}\n이 주소로 관리자에게 '${member.role}'로 들어왔다고 알리세요.${asked}`;
  },
  close(who, o) {
    T.withTf(who.project, (ctx) => mine(ctx, who));
    const reason = optionalLine(o.reason, 'reason');
    const all = o.all === undefined ? null : String(o.all).trim();
    if (all !== null && !Object.hasOwn(T.LEFT, all)) T.E.E34();
    const closing = listOf(o.close),
      keeping = listOf(o.keep);
    // The choice for each member with a conversation, named or by --all; none left out (E31), none twice (E32), none unknown (E11).
    const { tf, members, left, lowers } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      const members = T.current(tf);
      const lowers = new Map();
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
      // One being closed already needs no choice; one to be put to sleep does.
      const closes = (m) => m.closing && !T.toRest(who.project, m);
      for (const m of members) if (!left[m.role] && !closes(m) && all) left[m.role] = T.LEFT[all];
      const open = members.filter((m) => !T.vacant(m) && !closes(m) && !left[m.role]).map((m) => m.role);
      if (open.length) T.E.E31(open);
      for (const m of members) {
        const lower = T.below(ctx.tfs, m);
        if (!lower) continue;
        if (T.vacant(m) || left[m.role] !== 'kept') T.E.E67(lower, 'TF를 닫지', T.closeBelow(m));
        if (m.slot) T.E.E18(m.role);
        lowers.set(m.role, lower);
      }
      return { tf, members, left, lowers };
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
      const r = closeConversation(who.project, tf.name, m, deps);
      (r.closed ? closed : failed).push({ member: m, ...r });
    }
    const done = T.withTf(who.project, (ctx) => {
      const again = mine(ctx, who).tf;
      if (failed.length) {
        // The ones closed are off the roster (their conversations are gone); the rest and the TF stay.
        for (const c of closed) removeLine(ctx, again, c.member, reason || 'TF 닫기', 'closed', 'TF 닫음');
        return null;
      }
      return again;
    });
    if (!done) {
      const f = failed[0];
      const gone = closed.length ? `대화를 닫은 ${closed.map((c) => `'${c.member.role}'`).join(', ')}은 명단에서 풀었고, ` : '';
      T.E.E33(
        f.member.role,
        f.why,
        `${failed.length > 1 ? `(닫힌 것을 확인하지 못한 구성원 ${failed.length}: ${failed.map((x) => `'${x.member.role}'`).join(', ')}) ` : ''}${gone}나머지 구성원과 TF는 그대로 열려 있습니다. 그 대화가 쉴 때 다시 close 하거나 --keep으로 남기세요.`,
        f.unsure,
      );
    }
    // The ones being closed get one more try; the TF closes whatever comes of it.
    const unclosed = T.pendingClosers(who.project, who).flatMap(({ tf: name, key }) => {
      const m = T.seated(tf).find((x) => x.closing?.key === key);
      const r = m && (m.closing.kind === 'end' || !left[m.role]) ? closeLine(who.project, name, key, { by: deps, who: managerBy(who) }) : { done: true };
      return r.done ? [] : [{ member: m, why: r.why, unsure: r.unsure }];
    });
    T.withTf(who.project, (ctx) => T.close(ctx, mine(ctx, who).tf, reason, (m) => (m.id && m.closing?.kind !== 'end' && left[m.role]) || null));
    const kept = workers.filter((m) => left[m.role] === 'kept');
    const onlyTo = (m) => [lowers.has(m.role) && ownAgain(lowers.get(m.role)), T.releasedNote(who.project, m)].filter(Boolean).join(' ');
    const lines = [
      `관리 TF '${done.title}'을 닫았습니다. 구성원은 모두 명단에서 풀렸고 현황판은 닫힘으로 남습니다.`,
      ...T.leftOpen(who.project, members),
      ...(closed.length ? [`대화를 닫은 구성원: ${closed.map((c) => `'${c.member.role}'(${c.how})`).join(', ')}. 닫은 대화에는 안내를 보내지 않습니다.`] : []),
      ...unclosed.map((u) => `${u.unsure ? '닫혔는지 확인하지 못한' : '닫지 못한'} 대화: '${u.member.role}'(${addressOf(u.member)}) — ${u.why}. 명단에서는 빠졌습니다.`),
      ...(kept.length
        ? [
            `대화를 남긴 구성원(스스로 도는 대화로 돌아감): ${kept.map((m) => `'${m.role}'`).join(', ')}. 아래 안내를 각 주소로 보내세요.`,
            T.releasedText(done),
            ...kept
              .filter((m) => m.id)
              .flatMap((m) => [`주소: ${addressOf(m)}`, onlyTo(m) && `이 주소에만 덧붙일 글: ${onlyTo(m)}`])
              .filter(Boolean),
          ]
        : []),
      ...[...lowers.values()].map((lower) => onItsOwn(lower, '이 현황판에 있던 그 TF의 안건은 그 대화에 알리세요.')),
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
    if (o['with-tf'] || o.withdraw) return requestTf(who, o, to, role);
    const draft = draftOf(o);
    let plan,
      reopened = '';
    const placed = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      if (to.host === who.host && to.id === who.id) T.E.E9();
      const other = T.otherSeat(ctx.tfs, tf, to.host, to.id);
      if (other) T.E.E10(other.tf, !other.member && other.tf !== tf);
      const place = placeOf(who.project, to.host, to.id);
      const onNew = (track) => {
        reopened = T.requireAgreed(who.project, ctx.tfs, tf);
        plan = store.checkSeat({ ...track, ...draft });
      };
      return { tf, ...T.seat(ctx, tf, { role, host: to.host, id: to.id, place, how: 'bound', move: true, onNew }) };
    });
    const { tf, member, fresh } = placed;
    if (fresh) sealSeat(who, store, placed, { plan, draft });
    const begun = fresh && plan.kind === 'new',
      unused = begun ? [] : FIELDS.filter((key) => given(draft[key])),
      contract = store.contractOf(member),
      after = [
        begun && plan.from
          ? `문서에 적힌 아웃풋을 맡긴 쪽의 글로 삼았습니다: ${plan.output}\n뜻과 다르면 맡은 쪽이 글을 내기 전에 contract --role ${member.role} --output으로 고치세요.`
          : '',
        fresh && contract && contract.state.stage !== 'agreed'
          ? '그 대화가 이 판 전부터 떠 있었으면 다시 연 뒤에 자기 글을 낼 수 있습니다.'
          : '',
        unused.length
          ? contract
            ? DRAFT_UNUSED(unused, member.role).trim()
            : `${unused.map((key) => `--${key}`).join('·')}은 쓰지 않았습니다. 이미 있는 줄이고 계약이 없습니다.`
          : '',
        reopened,
      ].filter(Boolean);
    return [`${seatedText(who, tf, member)}\n\n주소: ${addressOf(member)}\n이 주소로 위 안내를 보내세요.`, ...after].join('\n\n');
  },
  // --keep: only the line goes. --close (or a line with no conversation): the track is taken out.
  remove(who, o) {
    const reason = optionalLine(o.reason, 'reason');
    const { tf, member, left, saw, lower } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who),
        { role: named, left } = removal(o);
      const member = T.namedLine(tf, named);
      if (!member) T.E.E11(named);
      const vacant = T.vacant(member);
      if (!vacant && !left) T.E.E30();
      const lower = T.below(ctx.tfs, member);
      if (left === 'kept' && !vacant) {
        if (lower && member.slot) T.E.E18(member.role);
      } else {
        if (T.starting(who.project, member)) T.E.E18(member.role);
        if (lower) T.E.E67(lower, vacant ? '줄을 빼지' : '닫지', T.closeBelow(member));
      }
      const saw = T.sawAll(who.project, tf, who);
      if (left === 'kept') T.removeMember(ctx, tf, member, reason, vacant ? null : left);
      return { tf, member, left, saw, lower };
    });
    if (left !== 'kept') {
      const said = takeOut(who, tf, member, { ...o, reason });
      // What the manager just did is nothing new to it.
      const now = T.allTfs(who.project).find((t) => t.name === tf.name);
      if (saw && now) T.seeTf(who.project, now, who);
      return said;
    }
    const role = member.role;
    const open = T.leftOpen(who.project, [member])
      .map((l) => `\n${l}`)
      .join('');
    if (T.vacant(member)) return `'${role}'을 명단에서 뺐습니다.${open}`;
    const own = lower ? `\n${onItsOwn(lower, '이 현황판에 올려 둔 그 TF의 안건은 answer --text "돌려줌"으로 내리고 그 대화에 알리세요.')}` : '';
    const note = `'${role}'을 명단에서만 풀었습니다. 대화는 그대로 두었고 스스로 도는 대화로 돌아갑니다.${open}${own}`;
    const text = [T.releasedText(tf), lower && ownAgain(lower), T.releasedNote(who.project, member)].filter(Boolean).join('\n');
    return member.id ? `${note}\n\n${text}\n\n주소: ${addressOf(member)}\n이 주소로 위 안내를 보내세요.` : `${note}\n\n${text}`;
  },
  // A member rests until something comes, or the manager lets a member's conversation go: the line stays, 기다림.
  wait(who, o) {
    if (given(o.role)) {
      if (o.discard) T.E.E88(String(o.role).trim());
      return restMember(who, o);
    }
    const seat = T.seatsOf(T.allTfs(who.project), who.host, who.id).member;
    if (!seat) T.withTf(who.project, (ctx) => mine(ctx, who));
    if (!seat) throw new T.TfError('E0', '관리자는 쉬게 할 줄을 --role로 줍니다: wait --role <줄> [--for <기다리는 것>].');
    const { tf, member } = seat;
    if (!given(o.for)) T.E.E46('for');
    const what = line(String(o.for), 'for');
    if (!member.branch) T.E.E53(member.role);
    const lower = T.belowTrack(who.project, member);
    if (lower && T.busy(lower).length) T.E.E68(lower, T.busy(lower));
    const facts = sessionFacts(who.project, member.session),
      place = placeOf(who.project, who.host, who.id),
      track = trackFacts(who.project, member);
    if (track.error || place?.error)
      throw new T.TfError('E0', `작업 세션 기록을 읽지 못해 쉬지 않았습니다: ${track.error || place.error}`);
    // The TF below waits with this track: its earliest date is to be one of this track's.
    const dated = (lower ? T.current(lower) : [])
        .map(({ role, session, branch }) => ({ role, session, branch, ...(branch && trackFacts(who.project, { session, branch }).todo) }))
        .filter(({ due }) => due)
        .sort((a, b) => a.due.localeCompare(b.due)),
      [first] = dated;
    if (first && !(track.todo.due && track.todo.due <= first.due)) T.E.E71(lower, first, dated.filter((l) => l.overdue));
    if (!onTrack(facts.headers, place, member))
      T.E.E54(place ? `${place.session}/${place.branch || '메인'}` : '작업 세션 없음', member);
    if (track.last?.conversation !== addressOf(who) || !track.next) T.E.E55(member);
    const { at, worked } = T.unsaved(who.project, member);
    if (worked === null) T.E.E57();
    if (worked) T.E.E56(new Date(at).toISOString());
    if (!track.todo.due) T.E.E58(member);
    if (track.todo.overdue) T.E.E59(member, track.todo.overdue);
    const key = T.withTf(who.project, (ctx) => {
      ctx.by = memberBy(who);
      return T.waitTrack(ctx, ctx.get(tf.name), member, what);
    });
    if (!key) T.E.E16();
    return `쉬기로 적었습니다: '${member.role}', 기다리는 것: ${what}, 가장 이른 기한 ${track.todo.due}. 이 턴이 끝나면 휴면이 되고, 말이 오면 켜져 이어 갑니다. 휴면이 없는 앱이면 닫힙니다. 다른 일을 더 하면 쉬지 않습니다.`;
  },
  // A member's conversation closed so that another one can take its track.
  vacate(who, o) {
    if (!given(o.role)) T.E.E46('role');
    return restMember(who, o, { close: true });
  },
  // A new track (--session and --branch), or a new conversation for one there already (--role alone).
  spawn(who, o) {
    const { tf: into, seat: own } = T.withTf(who.project, (ctx) => mine(ctx, who, PROMOTE_FIRST));
    if (guide(who.project, { host: who.host })) T.E.E12();
    const prompt = o.prompt;
    if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 100000) T.E.E14();
    // 0.10.5: the model and reasoning effort the manager chose, passed on as given; none: the app's default.
    const model = T.choiceOf(o.model, '--model'),
      effort = T.choiceOf(o.effort, '--effort');
    const chosen = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
    const resume = !given(o.session) && !given(o.branch);
    if (resume ? !given(o.role) : !given(o.session) || !given(o.branch)) T.E.E47();
    if (Object.hasOwn(o, 'input')) T.E.E73();
    const reopened = resume ? '' : T.requireAgreed(who.project, T.allTfs(who.project), into);
    const store = sessions(who.project, { host: who.host });
    const track = resume ? null : { session: String(o.session), branch: validName(String(o.branch).trim()) };
    if (track && !store.names().includes(track.session)) T.E.E13(track.session);
    // The work branch of a new track and its contract are decided, and its goal checked, before anything is written.
    const draft = draftOf(o),
      drafted = FIELDS.filter((key) => given(draft[key])),
      fields = ['goal', 'ongoing', 'problem', 'constraints', 'parent'].filter((key) => given(o[key])),
      wanted = Object.fromEntries((resume ? [] : fields).map((key) => [key, String(o[key])]));
    // A member's new branch in the session of its own track goes under that track, unless it says where.
    const line = own?.member;
    if (track && line?.branch && !given(o.parent) && line.session === track.session) {
      const { headers } = sessionFacts(who.project, track.session);
      if (headers && !headers.has(track.branch)) wanted.parent = line.branch;
    }
    let plan;
    if (track)
      try {
        plan = store.checkTrack({ ...track, ...wanted, ...draft });
      } catch (error) {
        throw new T.TfError(
          'E0',
          `선언이 되지 않아 띄우지 않았습니다(명단과 작업 브랜치는 그대로입니다): ${error.message}`,
        );
      }
    if (plan?.contract.empty.length) T.E.E79(plan.contract.empty, '띄우지');
    const slot = randomUUID(),
      place = { host: who.host, id: who.host === 'claude' ? randomUUID() : null, slot, ...chosen };
    const { tf, member, undo } = T.withTf(who.project, (ctx) => {
      const { tf } = mine(ctx, who);
      return resume
        ? { tf, ...T.reseat(ctx, tf, String(o.role), place) }
        : { tf, member: T.reserve(ctx, tf, { ...place, ...track, role: o.role }), undo: (ctx, tf) => T.unreserve(ctx, tf, slot) };
    });
    const { role, session, branch } = member;
    const onTf = (fn) =>
      T.withTf(who.project, (ctx) => {
        const again = ctx.get(tf.name);
        if (again) fn(ctx, again);
      });
    // Its work branch is open before the conversation starts there.
    try {
      store.openTrack({ session, branch, ...wanted, ...(resume ? {} : draft), plan, prompt, by: addressOf(who) });
    } catch (error) {
      onTf(undo);
      T.E.E15(error.message);
    }
    redraw(who, tf.name);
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
        id: place.id,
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
    // A goal given for a branch there already is the one it has (checkTrack).
    const unused = fields.filter((key) => resume || (plan.mode === 'use' && key !== 'goal' && key !== 'ongoing'));
    // What the contract the branch has already is left as it is: the draft given now is not used.
    const goesOn = resume ? Boolean(store.contractOf(member)) : plan.contract.kind === 'goOn';
    if (resume && !goesOn) unused.push(...drafted);
    const note = [
      unused.length
        ? ` 작업 브랜치 '${session}/${branch}'은 이미 있어 ${unused.map((key) => `--${key}`).join('·')}를 쓰지 않았습니다.`
        : '',
      goesOn && drafted.length ? DRAFT_UNUSED(drafted, role) : '',
      reopened && ` ${reopened}`,
    ].join('');
    const asked = T.modelLine(chosen);
    if (command) {
      // The model the starter says it started on. A starter from before 0.10.5 says none: it took no model, so the
      // conversation runs on its app's default and the line says nothing of a model.
      const got = {
        ...(model && typeof answer?.model === 'string' && answer.model ? { model: answer.model } : {}),
        ...(effort && typeof answer?.effort === 'string' && answer.effort ? { effort: answer.effort } : {}),
      };
      const started = typeof answer?.conversationId === 'string' ? answer.conversationId : place.id;
      onTf((ctx, again) => T.started(ctx, again, { slot, host: who.host, id: started }, got));
      const ignored = [model && !got.model ? '--model' : '', effort && !got.effort ? '--effort' : ''].filter(Boolean);
      const on = T.modelLine(got);
      return `띄웠습니다: '${role}'(이 프로젝트의 띄우기 명령${on ? `, ${on}` : ''}). 대화가 시작되면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.${ignored.length ? ` 이 프로젝트의 띄우기 명령이 ${ignored.join('·')}를 받지 않아(0.10.5 전의 띄우기 명령) 그 앱의 기본으로 떴습니다.` : ''}${note}`;
    }
    return `띄우는 중: '${role}'${asked ? `(${asked})` : ''}. 첫 턴이 끝나면 현황판 줄에 대화가 붙고 그 대화가 관리자에게 보고합니다.${asked ? ' 그 앱이 이 이름을 모르면 첫 턴이 실패해 줄이 막힘으로 남고 이 대화로 까닭이 옵니다.' : ''}${note}`;
  },
  // The contract of a track, for the one who subcontracted it: whoever manages the TF now.
  contract(who, o) {
    const { tf, seat: own } = T.withTf(who.project, (ctx) => mine(ctx, who));
    const named = String(o.role ?? '').trim(),
      member = named && T.namedLine(tf, named);
    if (!member) T.E.E11(named);
    const { role } = member,
      draft = draftOf(o),
      drafted = Object.keys(draft).length > 0,
      acts = [...(drafted ? ['correct'] : []), ...['agree', 'disagree', 'answer', 'reopen'].filter((key) => Object.hasOwn(o, key))],
      [act = 'read'] = acts;
    if (acts.length > 1) T.E.E78('한 번에 한 가지만 합니다: 글 고치기, --agree, --disagree, --answer, --reopen 가운데 하나.');
    if (!member.branch) T.E.E75(role);
    const need = (flag, value) => (given(value) ? String(value).trim() : T.E.E46(flag)),
      number = (flag) => {
        const n = Number(need(flag, o[flag]));
        return Number.isInteger(n) ? n : T.E.E78(`--${flag}에는 번호를 줍니다.`);
      };
    const more = {
      read: () => ({ upper: own?.member.branch ? upperOutput(who.project, own.member) : '' }),
      correct: () => {
        for (const key of Object.keys(draft)) need(key, draft[key]);
        return draft;
      },
      agree: () => ({ n: number('agree') }),
      disagree: () => ({ text: need('disagree', o.disagree) }),
      answer: () => ({ n: number('answer'), text: need('text', o.text) }),
      reopen: () => ({ text: need('reopen', o.reopen) }),
    }[act]();
    const said = sessions(who.project, { host: who.host }).contract({
      session: member.session,
      branch: member.branch,
      role,
      act,
      by: addressOf(who),
      ...more,
    });
    if (act === 'read') return said;
    redraw(who, tf.name);
    const to = T.vacant(member)
      ? `지금 대화가 없습니다. 이어 가려면 spawn --role ${role} --prompt <첫 지시>입니다.`
      : member.id
        ? `주소: ${addressOf(member)}\n이 주소로 알리세요.`
        : `아직 띄우는 중입니다. 첫 턴이 끝나면 address ${role}로 주소를 받아 알리세요.`;
    return `${said}\n\n${to}`;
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
    const tfs = T.allTfs(who.project);
    if (name && !tfs.some((t) => t.name === name)) T.E.E26(name);
    const list = T.marks(tfs, name);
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
    // The roster as the work branches are now; a manager's reading tries again to close what is left to close.
    T.quietly(() => T.syncTracks(who.project));
    let { manages, member, closed } = T.seatsNow(who.project, who);
    if (!manages && !member && !closed) manages = T.withTf(who.project, (ctx) => mine(ctx, who)).tf;
    let tf = manages || member?.tf || closed;
    if (tf.status === 'open' && !given(o.key)) tf = T.askTf(who.project, tf);
    if (manages) deps.startClosers(who.project, T.pendingClosers(who.project, who));
    if (given(o.key) || given(o.role)) return T.statusItem(who.project, tf, o);
    const text = T.statusText(who.project, tf, manages && member);
    if (manages) T.seeTf(who.project, tf, who);
    return text;
  },
  // A conversation of before back on its track: its place first, then it is turned on, then what it is to do is subcontracted again
  // when the track had ended, and then it is told what changed. What fails before the last puts the roster and its connection
  // back as they were.
  async recall(who, o) {
    const { project } = who,
      { tf } = T.withTf(project, (ctx) => mine(ctx, who)),
      picks = ['conversation', 'role', 'track'].filter((key) => Object.hasOwn(o, key));
    if (picks.length !== 1) throw new T.TfError('E0', '--conversation, --role, --track 가운데 하나를 줍니다.');
    for (const key of [...picks, 'why']) if (!given(o[key])) T.E.E46(key);
    const why = line(String(o.why), 'why'),
      { prompt } = o;
    if (prompt !== undefined && (!prompt.trim() || Buffer.byteLength(prompt) > 100000)) T.E.E14();
    const picked = String(o[picks[0]]).trim(),
      found = recalled(project, tf, { [picks[0]]: picked, ...(o.conversation && { ref: target(project, picked) }) }),
      { ref } = found,
      at = addressOf(ref);
    if (at === addressOf(who)) T.E.E9();
    const tfs = T.allTfs(project),
      other = T.otherSeat(tfs, tfs.find((t) => t.name === tf.name), ref.host, ref.id);
    if (other) T.E.E10(other.tf);
    const own = T.seated(tf).find((m) => addressOf(m) === at) || null;
    if (own && T.closingKey(own)) T.E.E85(T.CLOSING_NOW);
    if (own && T.starting(project, own)) T.E.E18(own.role);
    if (!found.branch) T.E.E85(noTrack(at, found.session));
    const { fact, said, untold } = recallable(who, own, ref, { force: Boolean(o.force), spawn: T.spawnAfter(found.line?.role, found, { on: Boolean(own && !own.slot), lost: true }) });
    if (said) return said;
    if (untold) return tellFirst(who, tf.name, own, { again: true, ...(prompt && { prompt }) });
    const to = recallTarget(who, tf, found, own, o),
      busy = takenBy(project, tf, to.target, ref);
    if (busy) T.E.E86(busy.line, busy.state);
    // One never told of the time before still knows no more than it did then, and is to be told all it was to be then.
    const kept = own && T.untoldOf(own),
      since = kept ? kept.since : knewUntil(project, ref, to.was.session),
      store = sessions(project, { host: who.host }),
      draft = draftOf(o),
      drafted = FIELDS.filter((key) => given(draft[key])),
      reopened = to.fresh ? T.requireAgreed(project, tfs, tf) : '';
    let plan = null;
    if (to.fresh)
      try {
        plan = store.checkTrack({ ...to.target, ...to.wanted, ...draft });
      } catch (error) {
        T.E.E85(error.message);
      }
    if (plan?.contract.empty.length) T.E.E79(plan.contract.empty, '불러오지');
    let begun = plan?.contract.kind === 'new' || Boolean(kept?.begun);
    const fresh = plan?.contract.kind === 'new',
      slot = randomUUID(),
      onTf = (fn) =>
        T.withTf(project, (ctx) => {
          ctx.by = managerBy(who);
          const again = ctx.get(tf.name);
          return again && fn(ctx, again);
        });
    const { member, undo } = T.withTf(project, (ctx) => {
      const { tf } = mine(ctx, who),
        other = T.otherSeat(ctx.tfs, tf, ref.host, ref.id);
      if (other) T.E.E10(other.tf);
      return T.bringBack(ctx, tf, { ...ref, slot, track_id: to.line?.track_id, ...to.target, role: found.role });
    });
    const { role } = member;
    let unplace = () => {},
      woken = false,
      seat;
    // Its connection first: a TF that sees the line without it would take it for one that works elsewhere.
    const back = () => {
      unplace();
      onTf(undo);
    };
    try {
      unplace = store.placeAt({ ...to.target, ...ref });
      const r = resumeConversation(project, tf.name, { ...ref, role }, { force: Boolean(o.force) }, deps);
      if (r?.error?.unsure)
        throw new Error(`켜졌는지 확인하지 못했습니다: ${r.error.message}${r.asked.state === 'unknown' ? '' : `(지금 상태: ${stateName(r.asked.state)})`}`);
      if (r?.error) throw new Error(`켜지 못했습니다: ${r.error.message}`);
      woken = r?.answer.resumed === true && !r.answer.already && fact.state !== 'on';
      if (to.fresh) store.openTrack({ ...to.target, ...to.wanted, ...draft, plan, prompt, by: addressOf(who), ...(to.was.branch !== to.target.branch && { before: to.was.branch }) });
      const again = startsAgain(store.contractOf(to.target), since);
      begun ||= Boolean(again);
      const told = {
        since,
        prompt: prompted(kept?.prompt, prompt),
        was: kept?.was || to.was,
        begun,
        ended: to.ended || Boolean(kept?.ended || again?.at),
        crashed: fact.state === 'crashed' || Boolean(kept?.crashed) || crashedSince(project, tf, ref, since),
      };
      seat = onTf((ctx, again) => T.broughtBack(ctx, again, { slot, ...ref, why, told }));
      if (!seat) throw new Error('그사이 줄이 바뀌었습니다');
    } catch (error) {
      const shut = woken ? closeConversation(project, tf.name, { ...ref, role }, deps) : null;
      back();
      T.E.E85(
        `${String(error.message).replace(/\.$/, '')}. 명단은 되돌렸습니다.${shut && !shut.closed ? ` 켠 ${T.notClosed(shut.unsure)}: ${shut.why}.` : ''}`,
      );
    }
    const notes = [
      fresh ? ' 계약을 새로 맺습니다.' : '',
      !fresh && drafted.length
        ? store.contractOf(seat)
          ? DRAFT_UNUSED(drafted, role)
          : ` ${drafted.map((key) => `--${key}`).join('·')}은 쓰지 않았습니다. 이미 있는 줄이고 계약이 없습니다.`
        : '',
      reopened && ` ${reopened}`,
    ].join('');
    return tellFirst(who, tf.name, seat, { notes });
  },
  // What happened to the tracks of a TF: of the one named, else of the one this conversation manages or is a member of. Any
  // conversation of the project may read it.
  history(who, o) {
    const tfs = T.allTfs(who.project),
      { manages, member, closed } = T.seatsOf(tfs, who.host, who.id),
      name = given(o.name) ? validName(String(o.name).trim()) : null,
      tf = name ? tfs.find((t) => t.name === name) : manages || member?.tf || closed;
    if (name && !tf) T.E.E26(name);
    if (!tf)
      throw new T.TfError(
        'E0',
        `어느 관리 TF의 이력인지 --name으로 주세요: ${tfs.map((t) => t.name).join(', ') || '(이 프로젝트에 관리 TF가 없습니다)'}.`,
      );
    const picks = ['role', 'conversation', 'track'].filter((key) => Object.hasOwn(o, key));
    if (picks.length > 1) throw new T.TfError('E0', '--role, --conversation, --track 가운데 하나만 줍니다.');
    for (const key of picks) if (!given(o[key])) T.E.E46(key);
    const conversation = given(o.conversation) ? addressOf(target(who.project, String(o.conversation).trim())) : undefined;
    const text = (key) => (given(o[key]) ? String(o[key]).trim() : undefined);
    return T.historyText(who.project, tf, { role: text('role'), track: text('track'), conversation, all: Boolean(o.all) });
  },
  'history-fill'(who, o) {
    const name = given(o.name) ? validName(String(o.name).trim()) : undefined;
    if (name && !T.allTfs(who.project).some((t) => t.name === name)) T.E.E26(name);
    return T.fillText(who.project, { name, dry: Boolean(o['dry-run']) });
  },
  address(who, o, words) {
    const asked = String(words[0] ?? o.role ?? '').trim();
    const tfs = T.allTfs(who.project),
      seats = T.seatsOf(tfs, who.host, who.id);
    if (asked === T.MANAGER && seats.member) return addressOf(T.managerNow(tfs, seats.member.tf));
    if (seats.member && !seats.manages && !seats.waits) T.E.E17();
    const { tf } = T.withTf(who.project, (ctx) => mine(ctx, who));
    if (asked === T.MANAGER) return addressOf(who);
    const member = T.namedLine(tf, asked);
    if (!member) T.E.E11(asked);
    if (T.vacant(member)) T.E.E60(member.role);
    if (!member.id) T.E.E18(member.role);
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
    console.log(await actions[action](who, options, words));
  } catch (error) {
    process.stderr.write(`${String(error.message).replace(/[\r\n]+/g, ' ')}\n`);
    process.exitCode = 1;
  }
}
