import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { atomicJSON, connectedTranscript, locations, noSymlink, readLoose, validName } from './storage.mjs';
import { tfStateCommand } from './project.mjs';
import { childEnv } from './platform.mjs';
import { heldBy } from './lock.mjs';
import { reportOf } from './self-report.mjs';
import { today } from './todo.mjs';
import { closedLast } from './tf-history.mjs';
import * as claude from '../hosts/claude/turn.mjs';
import * as codex from '../hosts/codex/turn.mjs';
import * as antigravity from '../hosts/antigravity/turn.mjs';
import { readPresence as codexPresence } from '../hosts/codex/threads.mjs';
import { readPresence as agyPresence } from '../hosts/antigravity/threads.mjs';
import { appData } from '../hosts/antigravity/wake-key.mjs';

// The one place that says what state a conversation is in, for the roster, the board, the radar and the sends:
//   fact = {state: 'on' | 'asleep' | 'moved' | 'closed' | 'crashed' | 'unknown', since: ISO | null,
//           moved_to: {host, id, state} | null, closed: {at, by: 'user' | 'manager' | 'tool'} | null,
//           resumable: true | false | null (not known), why: why it is not | null,
//           asked: epoch ms | null, source: 'command' | 'local', answered: whether the environment holding it answered}
// The environment that holds conversations (e.g. mobile chat) says it when the project names its command (.head/config.json
// tf_state.<host>); what it says is shown as it is.
// Another program (mobile chat) loads this file from any copy of the plugin and calls wakesByTurn: importing it does
// nothing by itself, it imports by relative paths only, and never core/tf.mjs, core/app-turn.mjs or the Codex engine.
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'tf.mjs');

// ── A conversation's turns ──
export const turnFile = (project, name) => noSymlink(path.join(locations(project).state, 'turn', name));
// The turn lock of a conversation, and its result lines beside it (core/app-turn.mjs).
export const turnBase = (project, host, id) => turnFile(project, `${host}-${id}`);
// A turn of ours runs on this conversation now (its turn lock has a living owner).
export const turnHeld = (project, host, id) => {
  try {
    return heldBy(turnBase(project, host, id));
  } catch {
    return false;
  }
};
export const isoOf = (ms) => {
  try {
    return ms ? new Date(ms).toISOString() : null;
  } catch {
    return null;
  }
};
// The later of the command-line turn's result line ({since, ended, result: ok|failed|denied, ...}) and the
// conversation's report ({result: ok|failed|interrupted, ended, derived?}). A report's last worked out from the
// physical state (derived) tells how it is now: it counts as the later.
export function lastTurn(project, host, id) {
  if (!id) return null;
  let file = null;
  try {
    const lines = fs
      .readFileSync(turnBase(project, host, id) + '.jsonl', 'utf8')
      .trim()
      .split('\n');
    file = JSON.parse(lines.at(-1));
  } catch {
    file = null;
  }
  const last = reportOf(project, { host, id })?.last;
  const rep = last
    ? {
        result: last.outcome === 'error' ? 'failed' : last.outcome,
        ended: isoOf(last.at),
        ...(last.derived ? { derived: last.derived } : {}),
      }
    : null;
  if (!rep) return file ?? null;
  if (file == null || last.derived) return rep;
  const ended = Date.parse(file.ended);
  return !Number.isFinite(ended) || last.at >= ended ? rep : file;
}

// ── Who holds it ──
const HOSTS = {
  claude: {
    terminal: (project, id) => claude.isTerminal(project, id),
    held: (project, id, ours) => claude.heldNow(id, ours),
    file: (project, id) => claude.transcriptOf(project, id),
  },
  codex: {
    terminal: (project, id) => codex.isTerminal(codexPresence(project, id)),
    held: (project, id) => presenceHeld(codexPresence(project, id), codex),
    seen: (project, id) => codexPresence(project, id)?.at,
    // Where it was written: Codex refuses to resume one it moved to its archive.
    file: (project, id) => codexPresence(project, id)?.transcript_path || connectedTranscript(project, 'codex', id),
  },
  antigravity: {
    terminal: (project, id) => antigravity.isTerminal(agyPresence(project, id)),
    held: (project, id) => presenceHeld(agyPresence(project, id), antigravity),
    seen: (project, id) => agyPresence(project, id)?.at,
    file: (project, id) => path.join(appData(), 'conversations', `${id}.db`),
  },
};
const presenceHeld = (presence, turn) => Boolean(presence) && !turn.ended(presence);
// Whether a process (an app, a terminal, an environment's holder) holds the conversation now. Claude: a living
// registry entry; Codex and Antigravity: its presence says its process runs. ours: the pids of the turns we started.
export const heldElsewhere = (project, host, id, ours) => HOSTS[host].held(project, id, ours);
export const heldNow = (project, host, id) => heldElsewhere(project, host, id, []);
const filed = (project, host, id) => {
  const file = HOSTS[host].file(project, id);
  return Boolean(file) && Boolean(fs.statSync(file, { throwIfNoEntry: false })?.isFile());
};
const quiet = (fn) => {
  try {
    return fn();
  } catch {
    return false;
  }
};
const terminal = (project, host, id) => quiet(() => HOSTS[host].terminal(project, id));
// Whether a conversation that is off takes a message by one command-line turn run for it (core/app-turn.mjs): used at a
// terminal or from the command line only, held by nothing, its file where the app resumes it from. Reads only and never
// throws; what cannot be read is false. It does not look at whether the conversation was closed or replaced.
export const wakesByTurn = (project, host, id) =>
  terminal(project, host, id) && quiet(() => !heldNow(project, host, id) && filed(project, host, id));

// ── What state it is in ──
const NO_FILE = '대화 파일이 없음';
const local = (state, more = {}) => ({
  state,
  since: null,
  moved_to: null,
  closed: null,
  resumable: null,
  why: null,
  asked: null,
  source: 'local',
  answered: false,
  ...more,
});
export const ON = local('on');
// The state as this computer shows it, with nothing asked of the environment that holds conversations.
export function localState(project, host, id) {
  const held = quiet(() => heldNow(project, host, id));
  if (turnHeld(project, host, id) || (host === 'claude' && held)) return ON;
  const end = closedLast(project, `${host}:${id}`);
  // Its app's hook wrote its presence at a start or a prompt since: it was opened again.
  const opened = () => held && Date.parse(quiet(() => HOSTS[host].seen?.(project, id))) > Date.parse(end.at);
  if (end && !(Date.parse(lastTurn(project, host, id)?.ended) > Date.parse(end.at)) && !opened())
    return local('closed', { since: end.at, closed: { at: end.at, by: end.by.who } });
  // Asked after that: the Codex shared engine and an Antigravity front process outlive a closed conversation.
  if (held) return ON;
  if (wakesByTurn(project, host, id))
    return local('asleep', { since: lastTurn(project, host, id)?.ended || null, resumable: true });
  const lost = terminal(project, host, id) && !quiet(() => filed(project, host, id));
  return local('unknown', lost ? { resumable: false, why: NO_FILE } : {});
}

// ── Asked of the environment that holds it ──
// How long an answer is waited for: at a turn and a start of a manager, and by a command or a send.
export const ASK_TURN = 1500;
export const ASK = 5000;
export const keyOf = ({ host, id }) => `${host}:${id}`;
// The request a command of the project gets as its last argument (state/turn/<op>-<key>.json, owner-only).
export function writeOpRequest(project, op, key, request) {
  const file = turnFile(project, `${op}-${key}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(request, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  return file;
}
const saidLast = (text) => String(text || '').trim().split(/\r?\n/).filter(Boolean).pop();
// One question to one command: its states, or an error thrown. Killed when the time is up, whatever it does with a signal.
function askOnce(project, command, conversations, { timeout, late, run }) {
  const file = writeOpRequest(project, 'state', randomUUID(), { op: 'state', project, conversations });
  let r;
  try {
    r = run(command[0], [...command.slice(1), file], {
      cwd: project,
      env: childEnv(),
      encoding: 'utf8',
      timeout,
      killSignal: 'SIGKILL',
      windowsHide: true,
    });
  } finally {
    fs.rmSync(file, { force: true });
  }
  if (r.error) throw r.error.code === 'ETIMEDOUT' ? late() : r.error;
  if (r.status !== 0) throw new Error(saidLast(r.stderr) || `명령이 ${r.signal || r.status}로 끝났습니다`);
  let answer;
  try {
    answer = JSON.parse(saidLast(r.stdout));
  } catch {
    /* told below */
  }
  if (answer?.ok !== true || !Array.isArray(answer.states)) throw new Error('답을 읽지 못했습니다');
  return answer.states;
}
const timeOf = (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);
// One state of an answer as a fact, or null for one that says no state there is.
function answeredFact(said, asked) {
  if (!said || !Object.hasOwn(NAME, said.state)) return null;
  const { state, since, moved_to: to, closed, resumable, why } = said;
  return {
    state,
    since: timeOf(since),
    moved_to: to?.host && to.id ? { host: to.host, id: to.id, state: to.state } : null,
    closed: closed ? { at: timeOf(closed.at), by: Object.hasOwn(BY, closed.by) ? closed.by : null } : null,
    resumable: typeof resumable === 'boolean' ? resumable : null,
    why: why || null,
    asked,
    source: 'command',
    answered: true,
  };
}
// The states of these conversations ([{host, id}]): Map('<host>:<id>' → fact). Every app with the same command is asked in
// one call, all of them within the timeout (ms); one whose app has none is told as this computer shows it. What is not
// answered is unknown, and why goes to stderr. Never asked while a lock is held.
export function askStates(project, conversations, { timeout = ASK, run = spawnSync } = {}) {
  const facts = new Map(),
    calls = new Map(),
    asked = Date.now(),
    late = () => new Error(`${timeout / 1000}초 안에 답이 없습니다`),
    commands = Object.fromEntries([...new Set(conversations.map((c) => c.host))].map((host) => [host, tfStateCommand(project, host)]));
  for (const { host, id } of conversations) {
    const command = commands[host];
    if (!command) {
      facts.set(keyOf({ host, id }), localState(project, host, id));
      continue;
    }
    const call = JSON.stringify(command);
    calls.set(call, [...(calls.get(call) || []), { host, id }]);
  }
  for (const [call, group] of calls) {
    let states = [];
    try {
      const left = asked + timeout - Date.now();
      if (left <= 0) throw late();
      states = askOnce(project, JSON.parse(call), group, { timeout: left, late, run });
    } catch (error) {
      console.error(`head-context: 대화의 상태를 묻지 못했습니다: ${String(error.message).replace(/[\r\n]+/g, ' ')}`);
    }
    for (const who of group) {
      const said = states.find((s) => s?.host === who.host && s.id === who.id);
      facts.set(keyOf(who), answeredFact(said, asked) || local('unknown', { asked, source: 'command' }));
    }
  }
  return facts;
}
const stateOf = (project, host, id, timeout) => askStates(project, [{ host, id }], { timeout }).get(keyOf({ host, id }));

// The last answers for one TF (.head/state/tf-state/<TF>.json, {'<host>:<id>': fact}), for what is drawn while a lock is
// held. A fact not answered keeps the last one that was, as before.
const keptFile = (project, tf) => noSymlink(path.join(locations(project).state, 'tf-state', `${validName(tf)}.json`));
export const keptStates = (project, tf) => quiet(() => readLoose(keptFile(project, tf))) || {};
const answeredLast = (fact) => (fact?.answered ? fact : fact?.before);
// The same with the last answer in the place of none: what a change is told from. A question that failed is no change.
export const heldStates = (kept) => Object.fromEntries(Object.entries(kept).map(([key, fact]) => [key, answeredLast(fact) || fact]));
// Kept anew. Returns whether any of them is another state than before.
export function keepStates(project, tf, facts) {
  const was = keptStates(project, tf),
    keep = (key, fact) => {
      const before = fact.answered ? null : answeredLast(was[key]);
      return before ? { ...fact, before } : fact;
    },
    now = Object.fromEntries([...facts].filter(([, fact]) => fact.source === 'command').map(([key, fact]) => [key, keep(key, fact)])),
    shown = (kept) => JSON.stringify(Object.entries(kept).map(([key, { asked: _asked, before: _before, ...fact }]) => [key, fact]));
  if (!Object.keys(was).length && !Object.keys(now).length) return false;
  atomicJSON(keptFile(project, tf), now);
  return shown(was) !== shown(now);
}
// What a command of the environment just did to one conversation (state: 'on' | 'asleep'), kept as its last answer: what is drawn
// before the next question says so too.
export function keepState(project, tf, who, state) {
  const now = Date.now(),
    fact = { ...local(state), since: state === 'asleep' ? isoOf(now) : null, resumable: true, asked: now, source: 'command', answered: true };
  atomicJSON(keptFile(project, tf), { ...keptStates(project, tf), [keyOf(who)]: fact });
}
// The state now of a conversation whose last answer is `kept` (none: not asked): an answer from before its last turn
// ended is an old one.
export function stateNow(project, host, id, kept) {
  if (!kept) return localState(project, host, id);
  const { ended } = lastTurn(project, host, id) || {};
  if (!(Date.parse(ended) > kept.asked)) return kept;
  if (quiet(() => heldNow(project, host, id))) return ON;
  return wakesByTurn(project, host, id) ? local('asleep', { since: ended, resumable: true }) : kept;
}

// ── What is said of it ──
const NAME = { on: '켜짐', asleep: '휴면', moved: '새 대화로 넘어감', closed: '닫음', crashed: '이상 종료', unknown: '확인 안 됨' };
const BY = { user: '사용자', manager: '관리자', tool: '도구' };
export const stateName = (state) => NAME[state] || NAME.unknown;
export const ago = (iso, now = Date.now()) => {
  const minutes = Math.floor((now - Date.parse(iso)) / 60000);
  if (!(minutes >= 1)) return '1분 안';
  if (minutes < 60) return `${minutes}분`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
  return `${Math.floor(minutes / 1440)}일 ${Math.floor((minutes % 1440) / 60)}시간`;
};
// A time as the month and day of the project ('' for none).
export const dayOf = (project, iso) =>
  Number.isFinite(Date.parse(iso)) ? today(locations(project).timezone, Date.parse(iso)).slice(5) : '';
const inside = (...parts) => (parts.some(Boolean) ? `(${parts.filter(Boolean).join(', ')})` : '');
const closing = (project, { closed, since }) => inside(dayOf(project, closed?.at || since), BY[closed?.by]);
// Why a conversation was closed, as the history of its track says it.
const CLOSED_FOR = { 마감: '일을 마치고 ', 기다림: '기다리려고 ', '갈아 끼움': '새 대화로 바꾸며 ' };
const movedTo = ({ moved_to: to }) => (to ? `${to.host}:${to.id}(${stateName(to.state)})` : '');
const word = (role) => (/\s/.test(role) ? JSON.stringify(role) : role);
// The state as the roster shows it; role: the line it is on.
export function stateText(project, fact, { role }) {
  const { state, since, resumable } = fact;
  const [name, more] = {
    on: () => [''],
    asleep: () => [inside(since && ago(since)), '말을 보내면 켜짐'],
    moved: () => [fact.moved_to ? ` → ${movedTo(fact)}` : ''],
    closed: () => [closing(project, fact)],
    crashed: () => [inside(dayOf(project, since)), `다시 켜기: recall --role ${word(role)}`],
    unknown: () => [''],
  }[state]();
  return [`${stateName(state)}${name}`, resumable === false ? '불러올 수 없음 · 기록으로 잇기' : more].filter(Boolean).join(' · ');
}

// ── A message it cannot take ──
// The fact that keeps a message from being sent to it, or null: asked before one goes where it would wait unread.
export function sendGate(project, host, id, { timeout = ASK } = {}) {
  if (turnHeld(project, host, id)) return null;
  const fact = stateOf(project, host, id, timeout);
  if (fact.state === 'closed' || fact.state === 'moved') return fact;
  if (wakesByTurn(project, host, id)) return null;
  if (fact.state === 'crashed' || fact.resumable === false) return fact;
  return fact.state === 'unknown' && fact.answered && !quiet(() => heldNow(project, host, id)) ? fact : null;
}
// The state of one that a message did not reach.
export const unreached = (project, host, id) => stateOf(project, host, id, ASK);
// The same for one that left no presence (nothing tells how to reach it), as what its sender is told; '' for one whose state
// is not known and that no history has.
export async function refusalUnknown(project, { host, id, from }) {
  if (!project || !id) return '';
  const { trackOfConversation, closedTfOf } = await import('./tf.mjs');
  const fact = unreached(project, host, id);
  if (fact.state === 'unknown' && !trackOfConversation(project, { host, id }) && !closedTfOf(project, { host, id })) return '';
  return refusal(project, { host, id, fact, from });
}
// What the sender (from: its address) of a message that did not go is told: what became of the conversation, and how its
// work goes on.
export async function refusal(project, { host, id, fact, from }) {
  // Not loaded with this module: see the head of the file.
  const { trackOfConversation, closedTfOf, spawnAfter } = await import('./tf.mjs');
  const track = trackOfConversation(project, { host, id }),
    managed = Boolean(track) && from === track.manager,
    closed = track ? '' : closedTfOf(project, { host, id }),
    unknown = closed ? `닫힌 관리 TF '${closed}'의 구성원이던 대화입니다.` : '관리 TF의 이력에 없는 대화입니다.',
    { state, moved_to: to } = fact,
    tf = (rest) => `node ${SCRIPT} ${rest}`;
  const spawn = () =>
    `${spawnAfter(track.role ? word(track.role) : undefined, track, { on: track.on, lost: fact.resumable === false, script: tf('') })}.`;
  const way = () => {
    if (fact.resumable === false) {
      const lost = `다시 켤 수 없습니다${fact.why ? `(${fact.why})` : ''}.`;
      if (!track) return `${lost} ${unknown}`;
      return `${lost} 기록에서 이으세요: ${managed ? spawn() : `그 트랙의 관리자(${track.manager})에게 새 대화를 붙여 달라고 하세요.`}`;
    }
    if (managed)
      return `불러오기: ${tf(`recall --conversation ${host}:${id} --why <까닭>`)}.${state === 'closed' ? ` 새 대화에 맡기기: ${spawn()}` : ''}`;
    if (track) return `불러오기는 관리 TF '${track.title}'의 관리자(${track.manager})가 합니다.`;
    return `${unknown} 그 대화를 쓰던 앱에서 다시 여세요.`;
  };
  const NOT_SENT = '보내지 않았습니다.';
  if (state === 'on' || state === 'asleep')
    return `이 대화는 ${stateName(state)}인데 지금 닿지 않습니다. ${NOT_SENT} 잠시 뒤 다시 보내세요.`;
  if (state === 'moved') {
    const day = dayOf(project, fact.since),
      there = to && (to.state === 'on' || to.state === 'asleep');
    return [
      `이 대화는 ${day ? `${day}에 ` : ''}새 대화로 넘어갔습니다.`,
      to && `보낼 곳: ${movedTo(fact)}.`,
      NOT_SENT,
      !there && way(),
    ]
      .filter(Boolean)
      .join(' ');
  }
  if (state === 'closed') return `이 대화는 ${CLOSED_FOR[closedLast(project, `${host}:${id}`)?.how] || ''}닫았습니다${closing(project, fact)}. ${NOT_SENT} ${way()}`;
  if (state === 'crashed') return `이 대화는 이상으로 꺼졌습니다. ${NOT_SENT} ${way()}${fact.resumable === false ? '' : ' 켠 뒤 말을 보내야 이어집니다.'}`;
  return `이 대화가 떠 있지 않고, 닫은 것인지 꺼진 것인지 알 수 없습니다. ${NOT_SENT} ${way()}`;
}
