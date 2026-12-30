import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { atomicJSON, atomicText, readLoose } from './storage.mjs';
import { tfCloseCommand, tfRestCommand, tfResumeCommand } from './project.mjs';
import { sessions } from './sessions.mjs';
import { hold } from './lock.mjs';
import { askStates, heldElsewhere, heldNow, keepState, turnBase, turnHeld, writeOpRequest } from './conversation-state.mjs';
import { childEnv, isWindows } from './platform.mjs';
import { takeFrom, asMessage, inboxDir, inboxName } from './inbox.mjs';
import {
  allTfs,
  seatsOf,
  managerNow,
  withTf,
  fill,
  spawnFailed,
  seated,
  running,
  syncTracks,
  address,
  closeDecision,
  closingKey,
  keepOn,
  settleClose,
  closerOf,
  closeBase,
  requestFile,
  memberEnv,
  modelLine,
  resolveMovedAddress,
  movedText,
  movedSend,
  PLUGIN_ROOT,
} from './tf.mjs';
import * as claudeTurn from '../hosts/claude/turn.mjs';
import * as codexTurn from '../hosts/codex/turn.mjs';
import * as agyTurn from '../hosts/antigravity/turn.mjs';
import * as codexThreads from '../hosts/codex/threads.mjs';
import * as agyThreads from '../hosts/antigravity/threads.mjs';

// One command-line turn of a conversation, for two things that are not TF-specific:
//   the receive branch — a message to a conversation that ran in a terminal and whose process has
//     ended goes into its inbox, and this runs the app's command line once (`claude -p --resume`,
//     `codex exec resume`, `agy -p --conversation`) to give it (resumeOrQueue → runTurns);
//   a new conversation's first turn — a TF spawn (runNew).
// The work runs detached (scripts/app-turn.mjs); nothing stays running after it. One conversation
// has one turn at a time: its turn lock (state/turn/<host>-<id>.lock, core/lock.mjs hold).
// Apps a person or another app holds (the desktop apps, mobile chat, ACP) are never run here.
const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'app-turn.mjs');
const RESULTS = 500;
// The input of a resumed turn: one head line, then the waiting messages as envelopes (결정 C-1).
// Claude Code 2.1.340 answers a `-p --resume` prompt that begins with the envelope itself, in
// bypassPermissions, with "No messages returned from query"; with this line before it the turn runs.
// The same input goes to every app.
export const TURN_HEAD = '다른 대화에서 온 메시지:';
export const turnInput = (messages) => `${TURN_HEAD}\n${messages.map(asMessage).join('\n\n')}`;
export const ADAPTERS = { claude: claudeTurn, codex: codexTurn, antigravity: agyTurn };
const nowIso = () => new Date().toISOString();
export { childEnv, heldNow, turnHeld };

// The app's command: HEAD_CONTEXT_BIN_<CLAUDE|CODEX|AGY> (tests), then PATH, then (Claude) the
// installer's place, (Codex) the binary the project's newest Codex presence names.
const BIN_ENV = {
  claude: 'HEAD_CONTEXT_BIN_CLAUDE',
  codex: 'HEAD_CONTEXT_BIN_CODEX',
  antigravity: 'HEAD_CONTEXT_BIN_AGY',
};
const BIN_NAME = { claude: 'claude', codex: 'codex', antigravity: 'agy' };
const runnable = (file) => {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (!isWindows) fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};
function onPath(name, env = process.env) {
  const exts = isWindows ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
  for (const dir of String(env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean))
    for (const ext of exts) {
      const file = path.join(dir, name + ext);
      if (runnable(file)) return file;
    }
  return null;
}
export function binOf(project, host, env = process.env) {
  if (env[BIN_ENV[host]]) return env[BIN_ENV[host]];
  const found = onPath(BIN_NAME[host], env);
  if (found) return found;
  if (host === 'claude') {
    const local = path.join(os.homedir(), '.local', 'bin', 'claude');
    return runnable(local) ? local : null;
  }
  if (host === 'codex') {
    const latest = codexThreads
      .presences(project)
      .filter((p) => p.bin)
      .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))[0];
    return latest?.bin || null;
  }
  return null;
}

// The inbox of a conversation: Codex and Antigravity have theirs (hosts/*/threads.mjs); a Claude
// conversation gets the same kind under state/inbox/claude-<id>/, only for turns run here.
function queueClaude(project, id, { from, from_name, text }) {
  const at = new Date().toISOString();
  const file = inboxName(inboxDir(project, 'claude', id), at);
  atomicJSON(file, { from, ...(from_name ? { from_name } : {}), text, at });
  return file;
}
function takeClaude(project, id) {
  const dir = inboxDir(project, 'claude', id);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return { messages: [], broken: [], done() {} };
  }
  return takeFrom(dir, names);
}
export const queueFor = (host) =>
  host === 'claude' ? queueClaude : host === 'codex' ? codexThreads.queue : agyThreads.queue;
export const takeFor = (host) =>
  host === 'claude' ? takeClaude : host === 'codex' ? codexThreads.take : agyThreads.take;
const waiting = (project, host, id) => {
  const dir = inboxDir(project, host, id);
  try {
    return fs.readdirSync(dir).some((f) => f.endsWith('.json'));
  } catch {
    return false;
  }
};
// Where a runner starts: on Linux with a user systemd, in a scope of its own (`systemd-run --user
// --scope`), so it is not in the process group of whoever started it — stopping that conversation's
// unit (a holder restarted) would stop the runner and the turn it runs. Without it (no systemd-run,
// no user manager to reach, another system): started as before. Tried once per process.
let scope;
export function scopePrefix({ platform = process.platform, env = process.env, run = spawnSync } = {}) {
  if (scope !== undefined) return scope;
  scope = null;
  if (platform !== 'linux') return scope;
  const bin = onPath('systemd-run', env);
  if (!bin) return scope;
  const base = [bin, '--user', '--scope', '--quiet', '--collect'];
  const r = run(bin, [...base.slice(1), '--', 'true'], { stdio: 'ignore', timeout: 5000, env });
  if (r.status === 0) scope = base;
  return scope;
}
export const resetScope = () => {
  scope = undefined;
};
// The runner's command: this module's entry with args, in its own scope when there is one.
function runnerCommand(args, what) {
  const own = scopePrefix();
  const command = [...(own ? [...own, `--description=head-context ${what}`, '--'] : []), process.execPath, ENTRY, ...args];
  return [command[0], command.slice(1)];
}
// Run this module's entry on its own, not waited for. false when it could not be started.
function detach(args, project, run = spawn, what = `turn ${args[1]}:${args[2]}`, env = process.env) {
  try {
    const [bin, rest] = runnerCommand(args, what);
    const child = run(bin, rest, {
      detached: true,
      stdio: 'ignore',
      cwd: project,
      env,
      windowsHide: true,
    });
    child.on?.('error', () => {
      /* reported by the turn's own records, not here */
    });
    child.unref?.();
    return true;
  } catch {
    return false;
  }
}
export const startNew = (project, slot, run = spawn) => {
  try {
    const [bin, rest] = runnerCommand(['--new', project, slot], `TF spawn ${slot}`);
    const child = run(bin, rest, {
      detached: true,
      stdio: 'ignore',
      cwd: project,
      windowsHide: true,
    });
    child.on?.('error', () => {});
    child.unref?.();
  } catch (error) {
    return error;
  }
  return null;
};

// A TF member started by the project's own starter (project.mjs tfSpawnCommand): the command with the request
// file last, waited for (up to two minutes). It starts the conversation with the request's env and prompt and
// exits 0, or exits otherwise with its reason as its last line on stderr. {answer} when it started (its last stdout
// line as JSON, null when it is none; 0.10.5: {model?, effort?} the conversation got); else {error}.
export function startWith(project, command, file, run = spawnSync) {
  const r = run(command[0], [...command.slice(1), file], {
    cwd: project,
    env: childEnv(),
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  });
  if (r.error) return { error: r.error };
  if (r.status === 0) {
    const last = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
    let answer = null;
    try {
      answer = last ? JSON.parse(last) : null;
    } catch {
      /* a starter that says nothing readable started it all the same */
    }
    return { answer: answer && typeof answer === 'object' ? answer : null };
  }
  const said = String(r.stderr || '').trim().split(/\r?\n/).filter(Boolean).pop();
  return { error: new Error(said || (r.signal ? `띄우기 명령이 멈췄습니다(${r.signal})` : `띄우기 명령이 ${r.status}로 끝났습니다`)) };
}

// A TF member's conversation closed by the project's own closer (project.mjs tfCloseCommand, 0.10.4): the command
// with the request file last ({op:'close', project, tf, role, host, id, by: 'manager' | 'tool'}), waited for (up to one minute). Exit 0 with
// one JSON line on stdout: {closed:true} it closed the conversation, {held:false} it does not hold it (the caller goes
// on its own way). Otherwise its reason as the last line on stderr (e.g. the conversation is running a turn).
// {answer} or {error}.
export const closeWith = (project, command, file, run = spawnSync) =>
  askWith(project, command, file, { run, timeout: 60000, name: '닫기', known: (a) => a.closed === true || a.held === false });
// Told that a conversation is closed already ({op: 'closed', ...}): {ok:true}.
export const toldClosedWith = (project, command, file, run = spawnSync) =>
  askWith(project, command, file, { run, timeout: 60000, name: '닫음 알림', known: (a) => a.ok === true });
// The same for putting it to sleep (project.mjs tfRestCommand; {op: 'rest', ...}, up to a minute and a half): {rested:true} it
// sleeps now, {supported:false} its app has no sleep, {held:false} it does not hold it.
export const restWith = (project, command, file, run = spawnSync) =>
  askWith(project, command, file, {
    run,
    timeout: 90000,
    name: '휴면',
    known: (a) => a.rested === true || a.supported === false || a.held === false,
  });
// The same for turning it on again (project.mjs tfResumeCommand; {op: 'resume', ..., force?}, up to a hundred seconds): {resumed:true}
// it is on now, {already:true} it was.
export const resumeWith = (project, command, file, run = spawnSync) =>
  askWith(project, command, file, { run, timeout: 100000, name: '다시 켜기', known: (a) => a.resumed === true || a.already === true });
// Whether it did what it was asked is not known (error.unsure) when it got no answer (exit code 2), was stopped or took too long, or
// its answer cannot be read. Any other code is a refusal with its reason.
const NO_ANSWER = 2;
const unsure = (text) => Object.assign(new Error(text), { unsure: true });
function askWith(project, command, file, { run, timeout, name, known }) {
  const r = run(command[0], [...command.slice(1), file], {
    cwd: project,
    env: childEnv(),
    encoding: 'utf8',
    timeout,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
  if (r.error?.code === 'ETIMEDOUT') return { error: unsure(`${name} 명령이 ${timeout / 1000}초 안에 답하지 않았습니다`) };
  if (r.error) return { error: r.error };
  if (r.status !== 0) {
    const said = String(r.stderr || '').trim().split(/\r?\n/).filter(Boolean).pop();
    const why = said || (r.signal ? `${name} 명령이 멈췄습니다(${r.signal})` : `${name} 명령이 ${r.status}로 끝났습니다`);
    return { error: r.signal || r.status === NO_ANSWER ? unsure(why) : new Error(why) };
  }
  const last = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
  try {
    const answer = JSON.parse(last);
    if (answer && known(answer)) return { answer };
  } catch {
    /* told below */
  }
  return { error: unsure(`${name} 명령의 답을 읽지 못했습니다: ${last || '(빈 답)'}`) };
}
// One command of the project asked about a member's conversation, by the request file it is given.
function askAbout(project, tf, { role, host, id }, op, command, ask, more = {}) {
  const file = writeOpRequest(project, op, randomUUID(), { op, project, tf, role, host, id, ...more });
  try {
    return ask(project, command, file);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

// Close a member's conversation the way the one holding it can (0.10.4). Never forced: a turn running, or an app or
// terminal holding it that the project's closer does not close, is told and nothing is closed.
//   1. a command-line turn of ours runs on it (its turn lock, or the spawn's while it starts): not closed.
//   2. the project names a closer for its app (.head/config.json tf_close.<host>, e.g. mobile chat): it closes
//      the conversation it holds (it refuses one running a turn), or says it does not hold it.
//   3. another process holds it (a terminal, a desktop app): not closed — nothing here stops them.
//   4. nothing holds it (a command-line conversation between turns): no process to close.
// The closer keeps what was closed and by whom (who: 'manager', who had it closed, or 'tool', by itself): one closed though
// it does not hold it is told to it once more (op 'closed').
// {closed:true, how} | {closed:false, why, unsure?: whether it was is not known}. by: what a test puts in place of closeWith and heldNow.
export function closeConversation(project, name, member, by = {}, who = 'manager') {
  if (running(project, member)) return { closed: false, why: '명령줄 턴을 돌고 있습니다(그 턴이 끝난 뒤 다시 하세요)' };
  if (!member.id) return { closed: true, how: '아직 대화가 뜨지 않아 닫을 것이 없음' };
  const command = tfCloseCommand(project, member.host);
  const ask = (op, how) => askAbout(project, name, member, op, command, by.closeWith || how, { by: who === 'manager' ? who : 'tool' });
  if (command) {
    const r = ask('close', closeWith);
    if (r.error) return { closed: false, why: r.error.message, unsure: Boolean(r.error.unsure) };
    if (r.answer.closed) return { closed: true, how: '이 프로젝트의 닫기 명령으로 닫음' };
  }
  if ((by.heldNow || heldNow)(project, member.host, member.id))
    return {
      closed: false,
      why: '다른 곳(터미널·앱)이 이 대화를 쥐고 있어 이 스크립트가 닫지 못합니다(그 앱에서 닫은 뒤 다시 하세요)',
    };
  // An older one knows no such request: the conversation is closed all the same.
  const told = command && ask('closed', toldClosedWith);
  if (told?.error) console.error(`head-context: '${member.role}'의 대화가 닫혔다고 알리지 못했습니다: ${told.error.message}`);
  return { closed: true, how: '도는 프로세스가 없음' };
}
// The conversation of a line at rest put to sleep, where the project has a command for it and its app sleeps: {already: whether
// it slept before}; {why} when that failed, and it is left on (unsure: or sleeps, not known); false: it is to be closed.
function putToSleep(project, name, member, by = {}) {
  const command = tfRestCommand(project, member.host);
  if (!command) return false;
  const { error, answer } = askAbout(project, name, member, 'rest', command, by.restWith || restWith);
  if (error) return { why: error.message, unsure: Boolean(error.unsure) };
  if (answer.rested !== true) return false;
  keepState(project, name, member, 'asleep');
  return { already: answer.already === true };
}
// A conversation on a line turned on again by the project's command: {answer} or {error}; null when it names none. force: one
// that another replaced too. With no answer its state is asked once: on, it was turned on (asked: what the state is, when not).
export function resumeConversation(project, name, member, { force = false } = {}, by = {}) {
  const command = tfResumeCommand(project, member.host);
  if (!command) return null;
  const r = askAbout(project, name, member, 'resume', command, by.resumeWith || resumeWith, force ? { force } : {});
  if (r.error?.unsure) {
    const fact = askStates(project, [member]).get(address(member));
    if (fact.state !== 'on') return { ...r, asked: fact };
    r.answer = { resumed: true };
    delete r.error;
  }
  if (!r.error) keepState(project, name, member, 'on');
  return r;
}
// The work branch of a line the manager takes out (core/tf.mjs takeOut), ended in its name; {goesOn: true} and nothing
// written when its conversation saved on it since.
export const finishLeaving = (project, { session, branch, role, host, id, leaving: { at, end, reason, into, by } }) =>
  sessions(project, { host: by.split(':')[0] }).finishTrack({ session, branch, end, reason, into, role, member: address({ host, id }), by, since: at });
// One try at a line being closed (core/tf.mjs closingKey), decided anew. One being taken out whose branch is not ended
// yet has that done first; once it is, a branch opened again is another's work and stays. {done: true, act, how?, already?} when it is over with;
// {done: false, why, held?, rest?, unsure?}: rest, it could not be put to sleep (unsure: whether it was, or was closed, is not known); held, waiting a moment does not help (the reason is on the line already).
function tryClose(project, name, key, by, who) {
  const lineNow = () => {
    syncTracks(project, { tf: name });
    return allTfs(project)
      .filter((tf) => tf.name === name && tf.status === 'open')
      .flatMap(seated)
      .find((m) => closingKey(m) === key);
  };
  let row = lineNow();
  if (!row) return { done: true, act: null };
  if (row.id && running(project, row)) return { done: false, why: '턴을 돌고 있음' };
  if (row.leaving && row.closing?.kind !== 'end') {
    try {
      if (finishLeaving(project, row).goesOn)
        withTf(project, (ctx) => {
          const tf = ctx.get(name);
          if (tf) keepOn(ctx, tf, key);
        });
    } catch (error) {
      return { done: false, why: error.message };
    }
    row = lineNow();
    if (!row) return { done: true, act: 'back' };
    if (!row.closing) return { done: false, why: '작업 세션 기록을 읽지 못함' };
  }
  const decision = closeDecision(project, row);
  const asleep = decision.act === 'close' && row.closing.kind === 'wait' && !row.closing.close && putToSleep(project, name, row, by);
  if (asleep?.why) return { done: false, rest: true, why: asleep.why, unsure: asleep.unsure };
  if (asleep)
    // Its branch ended while it was put to sleep: it is closed after all.
    return settle(project, name, row, { act: 'rest' }, who) === false ? tryClose(project, name, key, by, who) : { done: true, act: 'rest', already: asleep.already };
  const closed = decision.act === 'close' ? closeConversation(project, name, row, by, closerOf(row, who || { who: 'tool' }).who) : null;
  if (closed && !closed.closed) return { done: false, why: closed.why, unsure: closed.unsure };
  settle(project, name, row, decision, who);
  return decision.act === 'hold'
    ? { done: false, held: true, ...decision }
    : { done: true, act: decision.act, how: closed?.how };
}
const settle = (project, name, row, decision, who) =>
  withTf(project, (ctx) => {
    if (who) ctx.by = who;
    const tf = ctx.get(name);
    return tf ? settleClose(ctx, tf, row, decision) : true;
  });
const CLOSE_AFTER = [500, 1000, 2000, 4000, 8000, 15000, 30000];
// Close the conversation of a line being closed, now (after: [0]) or once its turn is over; one runner a line. What
// tryClose last said, or {done: false, busy: true} while another runner has the line; a reason it could not be done is left on the line. who: who has it closed ({who, address}; none: it
// closes by itself), for its history.
export function closeLine(project, name, key, { by, who } = {}) {
  const held = hold(closeBase(project, key));
  if (!held) return { done: false, busy: true, why: '이미 닫는 중' };
  try {
    const r = tryClose(project, name, key, by, who);
    if (!r.done && !r.held) settle(project, name, { closing: { key } }, { act: 'hold', why: r.why, unsure: r.unsure });
    return r;
  } finally {
    held.release();
  }
}
export async function runClose(project, name, key, { after = CLOSE_AFTER } = {}) {
  const held = hold(closeBase(project, key));
  if (!held) return;
  let why = '',
    unsure = false;
  try {
    for (const ms of after) {
      await new Promise((resolve) => setTimeout(resolve, ms));
      try {
        const r = tryClose(project, name, key);
        if (r.done || r.held) return;
        ({ why, unsure } = r);
      } catch (error) {
        why = error.message;
        unsure = false;
      }
    }
    settle(project, name, { closing: { key } }, { act: 'hold', why, unsure });
  } finally {
    held.release();
  }
}
// Runners for lines being closed (core/tf.mjs pendingClosers), not waited for. They carry nothing of the conversation
// that started them: what a conversation still runs is told by its id in a process's environment (hosts/codex/turn.mjs).
export function startClosers(project, lines, run = spawn) {
  for (const { tf, key } of lines) detach(['--close', project, tf, key], project, run, `TF close ${key}`, childEnv());
}

// The receive branch (B-②-2): the message into the conversation's inbox and its turn runner
// started. 'resumed'; null when the runner could not be started (the message is taken back and
// the caller goes on as before).
export function resumeOrQueue(project, host, id, message, { run = spawn } = {}) {
  const file = queueFor(host)(project, id, message);
  if (detach([project, host, id], project, run)) return 'resumed';
  fs.rmSync(file, { force: true });
  return null;
}

// The open TF whose permission and line this conversation's turns run by: the one it is a member of, else the one it
// manages, or null.
function participant(project, host, id) {
  try {
    const { member, manages } = seatsOf(allTfs(project), host, id);
    return member?.tf || manages;
  } catch {
    return null;
  }
}
const drawBoard = (project, name) => {
  try {
    withTf(project, (ctx) => {
      const tf = ctx.get(name);
      if (tf) ctx.render(tf);
    });
  } catch (error) {
    console.error(`head-context: 현황판을 다시 그리지 못했습니다: ${error.message}`);
  }
};

// The turn's line in state/turn/<host>-<id>.jsonl, kept to the last 500.
const appendResult = (project, host, id, row) => appendLine(turnBase(project, host, id) + '.jsonl', row);
function appendLine(file, row) {
  let lines = [];
  try {
    lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  } catch {
    /* the first turn */
  }
  lines.push(JSON.stringify(row));
  atomicText(file, lines.slice(-RESULTS).join('\n') + '\n');
}

const ADDRESS = /^(claude|codex|antigravity):[A-Za-z0-9_-]+$/;
// Send with the plugin's own send of the receiving app (the receive branch included, unless off). A conversation whose
// TF place another took over is sent to at the new address, one whose track has none now to the manager
// (core/tf.mjs resolveMovedAddress).
export async function sendTo(project, address, text, { from = 'head-context', fromName, resume = true } = {}) {
  const moved = resolveMovedAddress(project, address, { from }),
    { redirected, to } = moved;
  if (redirected && to === from) throw new Error('이 대화 자신에게는 보낼 수 없습니다.');
  text = movedText(moved, text);
  return movedSend(moved, () => sendOn(project, to, text, { from, fromName, resume }));
}
async function sendOn(project, to, text, { from, fromName, resume }) {
  const host = to.split(':')[0];
  if (host === 'claude') {
    const { claudePeer } = await import('../hosts/claude/peer.mjs');
    return claudePeer.send(to, text, { project, from, fromName, resume });
  }
  if (host === 'codex') {
    const { deliverToCodex } = await import('../hosts/codex/deliver.mjs');
    return deliverToCodex(project, to.slice(6), text, { from, fromName, resume });
  }
  const { antigravityPeer } = await import('../hosts/antigravity/peer.mjs');
  return antigravityPeer.send(to, text, { project, from, fromName, resume });
}
// B-②-3 e: tell each sender (a conversation address, not head-context) what could not go in.
async function notifySenders(project, host, id, messages, reason) {
  const senders = messages.filter((m) => typeof m.from === 'string' && ADDRESS.test(m.from));
  if (!senders.length) return false;
  let all = true;
  for (const m of senders) {
    const body = `\`${host}:${String(id).slice(0, 8)}\` 대화에 메시지를 넣지 못했습니다: ${reason}.\n전하지 못한 말:\n${m.text}`;
    try {
      await sendTo(project, m.from, body);
    } catch (error) {
      all = false;
      console.error(`head-context: 실패 알림을 보내지 못했습니다(${m.from}): ${error.message}`);
    }
  }
  return all;
}
// Someone else holds the conversation now: what waits goes on the way a message goes when no
// turn is run (the receive branch is not taken again), and the runner stops.
async function handOver(project, host, id) {
  const t = takeFor(host)(project, id);
  for (const m of t.messages) {
    try {
      await sendTo(project, `${host}:${id}`, m.text, { from: m.from, fromName: m.from_name, resume: false });
    } catch (error) {
      await notifySenders(project, host, id, [m], error.message);
    }
  }
  t.done();
}
// One child to its end: {code, stdout, stderr}. No time limit.
function runChild(bin, args, { cwd, env }, started) {
  return new Promise((resolve) => {
    let stdout = '',
      stderr = '';
    let child;
    try {
      child = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      resolve({ code: -1, stdout, stderr: error.message, spawnError: error });
      return;
    }
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (error) =>
      resolve({ code: -1, stdout, stderr: `${stderr}\n${error.message}`, spawnError: error }),
    );
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    started(child);
  });
}
// The model and effort a TF member was started on (0.10.5), for its resumed turns: {} for any other conversation.
function chosenOf(tf, host, id) {
  const m = tf ? seated(tf).find((x) => x.host === host && x.id === id) : null;
  return { ...(m?.model ? { model: m.model } : {}), ...(m?.effort ? { effort: m.effort } : {}) };
}
// The arguments of one resumed turn, keeping what the conversation ran with (결정 C6).
function resumeArgsOf(project, host, id, message, tf) {
  const chosen = chosenOf(tf, host, id);
  if (host === 'claude')
    return claudeTurn.resumeArgs({
      id,
      message,
      mode: claudeTurn.lastPermission(claudeTurn.transcriptOf(project, id)),
      tfProject: tf?.permission === 'project',
      pluginRoot: PLUGIN_ROOT,
      ...chosen,
    });
  if (host === 'codex') {
    const presence = codexThreads.readPresence(project, id);
    return codexTurn.resumeArgs({
      id,
      message,
      full: codexTurn.lastPermission(presence?.transcript_path) === 'full',
      ...chosen,
    });
  }
  return agyTurn.resumeArgs({ id, message, full: tf?.permission === 'full', ...chosen });
}
// A resumed turn keeps the conversation's kind: a person's gets HEAD_CONTEXT_PERSON=1, a copy not.
const resumeEnv = (project, host, id) =>
  childEnv(host === 'claude' && claudeTurn.isPerson(project, id) ? { HEAD_CONTEXT_PERSON: '1' } : {});

// B-②-3: the waiting messages of one conversation, one turn at a time, while no one else holds it.
// held: the turn lock already taken (a spawn's Claude conversation, B-②-4).
export async function runTurns(project, host, id, { held = null } = {}) {
  const base = turnBase(project, host, id);
  const h = held || hold(base);
  if (!h) return;
  const ours = [];
  let tf = participant(project, host, id);
  // Stopped because another holds the conversation: what waits was handed on, no new runner.
  let handed = false;
  try {
    while (true) {
      if (heldElsewhere(project, host, id, ours)) {
        await handOver(project, host, id);
        handed = true;
        break;
      }
      const t = takeFor(host)(project, id);
      if (!t.messages.length) {
        t.done();
        break;
      }
      tf = participant(project, host, id);
      if (tf) drawBoard(project, tf.name);
      const message = turnInput(t.messages);
      const bin = binOf(project, host);
      const since = nowIso();
      let r;
      if (!bin) {
        t.done();
        r = { ok: false, error: `${host} 실행 파일을 찾지 못했습니다` };
      } else {
        const done = await runChild(
          bin,
          resumeArgsOf(project, host, id, message, tf),
          { cwd: project, env: resumeEnv(project, host, id) },
          (child) => {
            if (child.pid) ours.push(child.pid);
            // The message is already in the command line: out of the inbox now, so a long turn
            // never gets it again from the app's own inbox hook.
            t.done();
          },
        );
        if (done.spawnError) t.done();
        r = ADAPTERS[host].parse(done.stdout, done.stderr, done.code);
      }
      let result = !r.ok ? 'failed' : r.denied ? 'denied' : 'ok';
      let notified = false;
      if (host === 'codex' && r.activeWriter) {
        // Codex refused: another writer holds the thread. The words go the way of a message to
        // a held conversation (its engine, or its inbox), without a notice.
        for (const m of t.messages)
          try {
            await sendTo(project, `codex:${id}`, m.text, { from: m.from, fromName: m.from_name, resume: false });
          } catch (error) {
            console.error(`head-context: ${error.message}`);
          }
        r.error = `active writer — 엔진·편지함으로 넘김`;
        handed = true;
      } else if (result !== 'ok') notified = await notifySenders(project, host, id, t.messages, r.error);
      appendResult(project, host, id, {
        since,
        ended: nowIso(),
        result,
        ...(r.error ? { error: r.error } : {}),
        notified,
      });
      // Another writer holds the thread (as step a): the rest waits where it was handed, the runner stops.
      if (handed) break;
    }
  } finally {
    h.release();
  }
  tf = participant(project, host, id);
  if (tf) drawBoard(project, tf.name);
  // A message that came in while the lock was being let go has no runner: start one.
  if (!handed && waiting(project, host, id) && !heldElsewhere(project, host, id, []))
    detach([project, host, id], project);
}

// Why a first turn gave no conversation, from what its command left: the parse's reason (or that no id was
// read), the exit code and the last lines of stdout and stderr (each line cut to its last 300 characters).
const TAIL_LINES = 3,
  TAIL_CHARS = 300;
const tailOf = (text) =>
  String(text || '')
    .trim()
    .split('\n')
    .filter((l) => l.trim())
    .slice(-TAIL_LINES)
    .map((l) => (l.length > TAIL_CHARS ? `…${l.slice(-TAIL_CHARS)}` : l));
function noIdCause(r, done) {
  const what = r.error || '결과에서 대화 ID를 읽지 못했습니다';
  if (!done) return { reason: what };
  const out = tailOf(done.stdout),
    err = tailOf(done.stderr);
  const parts = [`종료 코드 ${done.code}`];
  if (out.length) parts.push(`stdout 끝: ${out.join(' ⏎ ')}`);
  if (err.length) parts.push(`stderr 끝: ${err.join(' ⏎ ')}`);
  return { reason: `${what} (${parts.join(' · ')})`, code: done.code, stdout_tail: out, stderr_tail: err };
}

// B-②-4: the first turn of a conversation a TF spawned. Its request (state/turn/new-<slot>.json)
// is read and removed; the conversation starts in its work session with its TF place (slot).
export async function runNew(project, slot) {
  const file = requestFile(project, slot);
  const request = readLoose(file);
  fs.rmSync(file, { force: true });
  if (!request) return;
  const { tf: name, role, host, session, prompt, permission, model, effort } = request;
  const lockBase =
    host === 'claude' ? turnBase(project, 'claude', request.id) : path.join(path.dirname(file), `new-${slot}`);
  const h = hold(lockBase);
  if (!h) return;
  let id = null;
  let released = false;
  try {
    drawBoard(project, name);
    const env = childEnv({
      ...memberEnv(name, slot, session),
      ...(host === 'claude' ? { HEAD_CONTEXT_PERSON: '1' } : {}),
    });
    const bin = binOf(project, host);
    const since = nowIso();
    let r, done;
    if (!bin) r = { id: null, ok: false, error: `${host} 실행 파일을 찾지 못했습니다` };
    else {
      done = await runChild(
        bin,
        ADAPTERS[host].newArgs({ id: request.id, prompt, permission, pluginRoot: PLUGIN_ROOT, model, effort }),
        { cwd: project, env },
        () => {},
      );
      r = ADAPTERS[host].parse(done.stdout, done.stderr, done.code);
    }
    id = r.id && /^[A-Za-z0-9_-]+$/.test(r.id) ? r.id : null;
    // 0.10.5: a member started on a chosen model whose first turn failed did not start: an app that does not know the
    // name (Claude, Codex) still opens the conversation and fails its first turn. Its line stays as a failed spawn's.
    const refused = Boolean(id && (model || effort) && !r.ok);
    const cause = !id ? noIdCause(r, done) : refused ? { reason: `${modelLine({ model, effort })}로 첫 턴이 실패함: ${r.error}` } : null;
    let manager = null;
    withTf(project, (ctx) => {
      const tf = ctx.get(name);
      if (!tf) return;
      manager = managerNow(ctx.tfs, tf);
      if (id && !refused) fill(ctx, tf, { slot, host, id });
      else {
        if (!spawnFailed(ctx, tf, { slot, role, why: cause.reason })) ctx.render(tf);
      }
    });
    if (id && !refused)
      appendResult(project, host, id, {
        since,
        ended: nowIso(),
        result: !r.ok ? 'failed' : r.denied ? 'denied' : 'ok',
        ...(r.error ? { error: r.error } : {}),
        notified: false,
      });
    else {
      let notified = false;
      if (manager?.id) {
        const body = `\`${host}:${String(request.id || slot).slice(0, 8)}\` 대화에 메시지를 넣지 못했습니다: 띄우기 실패: ${cause.reason}.\n전하지 못한 말:\n${prompt}`;
        try {
          await sendTo(project, `${manager.host}:${manager.id}`, body);
          notified = true;
        } catch (error) {
          console.error(`head-context: 띄우기 실패를 관리자에게 알리지 못했습니다: ${error.message}`);
        }
      }
      // The same, one line where its turns' lines go (Claude: the conversation's; otherwise the spawn's).
      const { reason, ...detail } = cause;
      appendLine(`${lockBase}.jsonl`, { since, ended: nowIso(), result: 'failed', error: `띄우기 실패: ${reason}`, ...detail, slot, notified });
      // Messages sent to the conversation it was to be meanwhile (a Claude member's id is known from the
      // start) wait in its inbox: they go the receive branch's way now — handed to whoever holds it, else
      // a resumed turn, whose failure tells their senders — not left until the next message comes.
      if (host === 'claude' && request.id && waiting(project, host, request.id)) {
        released = true;
        await runTurns(project, host, request.id, { held: h });
      }
      return;
    }
    if (host === 'claude') {
      released = true;
      await runTurns(project, host, id, { held: h });
      return;
    }
  } finally {
    if (!released) h.release();
  }
  drawBoard(project, name);
  await runTurns(project, host, id);
}
