import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessions } from '../../core/sessions.mjs';
import { activeWiki } from '../../core/wiki.mjs';
import { coreParts, guide, personPart, refreshCore } from '../../core/project.mjs';
import { instructionsFor, SUBAGENT_NOTICE } from '../../core/mcp.mjs';
import { UNCONNECTED, HOOK_BUDGET, resumePart } from '../../core/recovery.mjs';
import { formatPreviousRef, locations, takeNotices } from '../../core/storage.mjs';
import { runtimeProblem, processOf } from '../../core/platform.mjs';
import { compactInstruction } from '../claude/compact.mjs';
import { register, registered, replacedChain } from './register.mjs';
import { writePresence, dropPresence, readPresence } from './threads.mjs';
import { parentOf, rootOf } from './subagent.mjs';
import { inboxDir, migrateInbox, previousInboxChain, takeChain } from '../../core/inbox.mjs';
import { steps, checkpointOf, recentPart, agySaves } from './transcript.mjs';
import { recentFromHost } from '../recent-any.mjs';
import { takeStart } from './start.mjs';
import { claimAsk, appData } from './wake-key.mjs';
import { clearedFrom } from './cleared.mjs';
import { safeRoot, registerCommand } from './wake-command.mjs';
import { runOf, agyOwner } from './process.mjs';
import { activeTfSeats, attachVacant, comingBack, comingBackText, hookParts, radarTurn, boardTurn, retryClosers, slotPlace } from '../../core/tf.mjs';
import { startReport, endReport, pruneReports, reportOwner, maintenanceInput } from '../../core/self-report.mjs';
import { endTurn, endWiki, startWiki, markSeen, readFixedState } from '../../core/turn-tail.mjs';

const hookOutput = (parts) => ({
  injectSteps: parts.filter(Boolean).map((text) => ({ systemMessage: { systemMessage: text } })),
});

// A terminal agy (not ACP, not print mode, not remote agents) can be woken only after it hands
// its LS address and CSRF token to a command the model runs. Ask once per agy process.
const terminalAgy = (argv) => runOf(argv) === 'terminal';
const WAKE_ASK = (
  command,
) => `head-context 깨우기 등록: 이 agy 프로세스는 아직 등록되지 않아, 다른 대화가 보낸 메시지로 이 대화를 깨울 수 없습니다. 사용자 물음에 답하기 전에 run_command로 아래 명령을 글자 그대로 한 번만 실행하세요. 인자를 붙이거나 따옴표·경로를 고치지 마세요. 출력은 한 줄이며 사용자에게 따로 설명하지 않아도 됩니다. 실행하지 못했거나 거절되면 다시 시도하지 말고 사용자 물음에 답하세요.
${command}`;

const told = (fn) => {
  try {
    fn();
  } catch (error) {
    console.error(`head-context: ${error.message}`);
  }
};
// The conversation's report (core/self-report.mjs): the first invocation of a turn (PreInvocation, invocationNum 0)
// marks it started, Stop writes how it ended (after the context size, core/turn-tail.mjs endTurn, and before a
// member's board, core/tf.mjs boardTurn; the open wiki is indexed last, endWiki), and a new start removes reports not changed for 30 days. A subagent
// (parent) writes none.
// Stop's reason: NO_TOOL_CALL ended the turn (its answer's status line read), USER_CANCELED interrupted it, anything
// else is an error. /compact and mobile chat's restore-only inputs are maintenance turns that keep the last report.
const STOP_OUTCOME = { NO_TOOL_CALL: 'ok', USER_CANCELED: 'interrupted' };
const maintenance = (said) => (typeof said === 'string' && said.trim() === '/compact') || maintenanceInput(said);
// Whether the first call of a turn is of a conversation this agy process has not run before: session/load tells no
// hook, so another process than its last turn's (its report's owner) means it was opened again. Not known (false)
// when no agy is found above the hook or the report cannot be read. The turn right after its SessionStart (begun)
// is the same start.
function reopened(project, id, previous) {
  const now = agyOwner();
  if (!now.pid || previous?.begun) return false;
  let last;
  try {
    last = reportOwner(project, { host: 'antigravity', id });
  } catch {
    return false; // startReport tells what is wrong with the file
  }
  return !last || last.pid !== now.pid || String(last.start ?? '') !== String(now.start ?? '');
}
// The invocation that compacts: the input is /compact and no compaction (CHECKPOINT) followed the last user input
// yet. A turn a terminal wake opens after a compaction leaves the last input as it was, with the CHECKPOINT after it.
// When the transcript cannot be read, an input of /compact counts as compacting (the inbox waits a call).
const compacting = (said, rows) =>
  typeof said === 'string' &&
  said.trim() === '/compact' &&
  !rows.slice(rows.findLastIndex((r) => r?.type === 'USER_INPUT') + 1).some((r) => r?.type === 'CHECKPOINT');
// This turn's answer: the last non-empty planner response after the last user input (the whole transcript when
// it has none); null when there is none.
function answerOf(rows) {
  const from = rows.findLastIndex((r) => r?.type === 'USER_INPUT');
  const row = rows
    .slice(from + 1)
    .findLast((r) => r?.type === 'PLANNER_RESPONSE' && typeof r.content === 'string' && r.content.trim() !== '');
  return row ? row.content : null;
}
// The wiki open at a place, indexed: what is wrong with it (core/turn-tail.mjs startWiki). It fails on its own.
function wikiCheck(project, id, { session, stem }) {
  let text = '';
  told(() => {
    text = startWiki(project, { host: 'antigravity', id }, activeWiki(project, session, stem));
  });
  return text;
}
// The fixed documents of the conversation's place that it was not given yet (core/context-file.mjs fixedBundle), or
// null: after a load or create in the middle of it, whose answer leaves them out (core/sessions.mjs withFixed).
// A missing receipt after pruning is not a request. A repeated load of the same place keeps its receipt
// (withFixed clears pins on a move), so acknowledge that request without repeating the documents.
function unseenFixed(project, id) {
  const { pendingFixed, seen } = readFixedState(project, { host: 'antigravity', id });
  if (!pendingFixed) return null;
  if (seen?.pins) return { parts: [], seen: {} };
  const store = sessions(project, { host: 'antigravity' });
  const place = store.locate({ conversation_id: id, session_name: process.env.HEAD_CONTEXT_SESSION, origins: [] });
  if (!place) return null;
  return store.fixed(place);
}
// The conversation this one is a subagent of, or null. What agy says now (rootOf) comes before what was registered:
// a subagent once registered as a person's conversation is put right. The messages are read once, at the first.
const parentIn = (input, previous) =>
  rootOf(input) ?? (previous && 'parent' in previous ? previous.parent : parentOf(input));
// Stop is told apart from everything else the hook does: no presence, no inbox, no registration, no output.
async function stopTurn(input) {
  const { conversationId: id, cwd: project } = input;
  let own = false;
  told(() => {
    const previous = registered(id);
    if (parentIn(input, previous)) return;
    const reason = input.terminationReason;
    const outcome = Object.hasOwn(STOP_OUTCOME, reason ?? '') ? STOP_OUTCOME[reason] : 'error';
    const self = { host: 'antigravity', id };
    own = true;
    let end = null;
    told(() => {
      end = endTurn(project, { ...self, transcript: input.transcriptPath });
    });
    // What the app says of the end itself comes before what its transcript says.
    const given = typeof input.error === 'string' ? input.error : input.error?.message;
    endReport(project, {
      ...self,
      ...end,
      ...(given ? { error: { at: Infinity, text: given } } : {}),
      outcome,
      text: outcome === 'ok' ? answerOf(steps(input.transcriptPath)) : null,
      maintenanceHint: maintenance(input.lastUserInput),
    });
    told(() => boardTurn(project, self));
    told(() => endWiki(project, self, sessions(project, { host: 'antigravity' }).openWiki(id)));
  });
  // What closes a managed TF's member's conversation once this turn is over (core/tf.mjs retryClosers).
  if (own) await retryClosers(project, { host: 'antigravity', id }, { own: true });
}

export async function runHook() {
  let waiting;
  let ask = '';
  let presence;
  // What the conversation has seen once the output is out (core/turn-tail.mjs markSeen).
  let seen = null;
  // The conversation a /clear left or a client handed over, and its app (SessionStart only); kept in this
  // conversation's record as `replaces`.
  let cleared = null,
    clearedHost = 'antigravity';
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    const { conversationId: id, cwd: project, transcriptPath: transcript, hookEventName: event } = input;
    if (!['SessionStart', 'PreInvocation', 'Stop'].includes(event)) return;
    if (event === 'Stop') return stopTurn(input);
    const previous = registered(id);
    const start = event === 'SessionStart';
    const parent = parentIn(input, start ? null : previous);
    const rows = steps(transcript),
      checkpoint = checkpointOf(rows);
    const restore = !start && checkpoint !== null && checkpoint !== previous?.checkpoint;
    const parts = [];
    let person = false; // the project's person instructions are in this output
    if (parent) {
      dropPresence(project, id);
      if (start || restore) parts.push(SUBAGENT_NOTICE);
    } else {
      // Register even on resume; session/load has no SessionStart. None of the context is repeated
      // unless a new CHECKPOINT actually appeared: a resumed conversation gets what changed since.
      const resumed =
        event === 'PreInvocation' && input.invocationNum === 0 && !restore && reopened(project, id, previous);
      // One being brought back to a track is told only that: its place is not settled yet.
      const back = comingBack(project, { host: 'antigravity', id });
      presence = writePresence(project, {
        conversation_id: id,
        transcript_path: transcript,
        said: input.lastUserInput,
      });
      if (start) told(() => pruneReports(project));
      // The project's instructions for a person's conversation: at a start, after a compaction, and once in a
      // conversation that never got them (opened before the setting). A worker's conversation gets none.
      if (process.env.AGENT_TASK_WORKER !== '1' && (start || restore || !previous?.person))
        try {
          const text = personPart(project, 'antigravity');
          parts.push(text);
          person = Boolean(text);
        } catch (error) {
          console.error(`head-context: ${error.message}`);
          parts.push(`head-context: 사람 대화용 지침을 넣지 못했습니다: ${error.message}`);
        }
      if (resumed && back) parts.push(comingBackText(back));
      else if (resumed && !runtimeProblem())
        try {
          const place = sessions(project, { host: 'antigravity' }).locate({
            conversation_id: id,
            session_name: process.env.HEAD_CONTEXT_SESSION,
            origins: [],
          });
          if (place) {
            const block = resumePart(project, place, { host: 'antigravity', id, check: wikiCheck(project, id, place) });
            parts.push(block.text);
            seen = block.seen;
          }
        } catch (error) {
          console.error(`head-context: ${error.message}`);
          parts.push(`head-context: 재개 블록을 넣지 못했습니다: ${error.message}`);
        }
      if (!start && !restore && !resumed && !back && process.env.AGENT_TASK_WORKER !== '1' && !runtimeProblem())
        told(() => {
          const fixed = unseenFixed(project, id);
          if (!fixed) return;
          parts.push(...fixed.parts);
          seen = fixed.seen;
        });
      if (start || restore) {
        refreshCore(project);
        parts.push(...coreParts(project));
        if (start) parts.push(instructionsFor('antigravity'));
        const problem = runtimeProblem();
        let recovery = '',
          clearedRecent = '',
          place = null,
          request = null;
        const slotOf = () => process.env.HEAD_CONTEXT_TF_SLOT || request?.tf_slot;
        if (problem) parts.push(problem);
        else {
          const store = sessions(project, { host: 'antigravity' });
          request = start ? takeStart(project, id) : null;
          // A start file that names the conversation it replaces (mobile chat's /clear) says so
          // outright. Otherwise history.jsonl, shared by every agy on this machine: the /clear
          // line counts only when the conversation it left ran in this same agy process.
          cleared = request?.previous || null;
          clearedHost = request?.previous_host || 'antigravity';
          if (!request)
            try {
              const left = start && !request ? clearedFrom(id) : null,
                owner = left ? readPresence(project, left) : null;
              if (owner?.pid && owner.pid === presence.pid && owner.start === presence.start) cleared = left;
            } catch (error) {
              console.error(`head-context: ${error.message}`);
            }
          if (request?.session) {
            if (!store.names().includes(request.session)) throw new Error(`작업 세션 '${request.session}'이 없습니다.`);
            // The place of the conversation it replaces comes first (as for a Claude /clear);
            // the branch places a conversation that has none to take over.
            const inherited = cleared && store.connection(cleared, clearedHost)?.session;
            if (request.branch !== undefined && !(inherited && store.names().includes(inherited)))
              store.load({ name: request.session, branch: request.branch, conversation_id: id });
          }
          // A spawned member starts on its line's work branch.
          const track =
            slotOf() && !store.connection(id)?.session
              ? slotPlace(project, { host: 'antigravity', id, slot: slotOf() })
              : null;
          const where = {
            conversation_id: id,
            session_name: track?.session || process.env.HEAD_CONTEXT_SESSION || request?.session,
            session_branch: track?.branch || request?.branch,
            origins: cleared ? [{ conversation_id: cleared, host: clearedHost, kind: 'clear' }] : [],
          };
          if (start && cleared)
            told(() =>
              migrateInbox(
                project,
                { host: 'antigravity', id },
                [{ host: clearedHost, id: cleared }],
                inboxDir(project, 'antigravity', id),
                activeTfSeats(project),
              ),
            );
          place = start
            ? store.start({
                ...where,
                info: { transcript_path: transcript, entrypoint: 'antigravity-acp', memory: request?.memory },
              })
            : store.locate(where);
          // The short permanent memory, a step of its own; within the memory scope the connection keeps
          // (a restore reads no start file). It fails on its own: one line in its place.
          let memory = '';
          try {
            memory = store.memoryPart({
              conversation_id: id,
              session: place?.session,
              request,
              origins: where.origins,
            });
          } catch (error) {
            console.error(`head-context: ${error.message}`);
            memory = `head-context: 기억을 넣지 못했습니다: ${error.message}`;
          }
          const starts = [
            { id, host: 'antigravity', transcript },
            ...(cleared ? [{ id: cleared, host: clearedHost }] : []),
          ];
          if (back) parts.push(memory);
          else if (place) {
            const content = store.parts(place, { budget: HOOK_BUDGET, conversation_id: id });
            const check = wikiCheck(project, id, place);
            let fixed = '';
            seen = store.placeSeen(place);
            try {
              const bundle = store.fixed(place);
              fixed = bundle.parts.join('\n\n');
              Object.assign(seen, bundle.seen);
            } catch (error) {
              console.error(`head-context: ${error.message}`);
              fixed = `head-context: 고정 문서를 넣지 못했습니다: ${error.message}`;
            }
            parts.push(content.head, fixed, check, memory, content.context);
          } else parts.push(UNCONNECTED, memory);
          const defaultTranscript = (cid) =>
            path.join(appData(), 'brain', cid, '.system_generated', 'logs', 'transcript_full.jsonl');
          const read = (cid, file, host) =>
            host === 'antigravity' ? agySaves(cid === id ? rows : steps(file || defaultTranscript(cid))) : [];
          // The recovery block and map fail on their own: the rest of this output still goes in.
          try {
            if (restore)
              recovery = store.recovery({
                place,
                source: 'compact',
                starts: [{ id, host: 'antigravity', transcript }],
                read,
              });
            else if (cleared && place) recovery = store.recovery({ place, source: 'clear', starts, read });
            if (cleared && place)
              clearedRecent = recentFromHost(
                project,
                { host: clearedHost, id: cleared },
                { timeZone: locations(project).timezone },
              );
          } catch (error) {
            console.error(`head-context: ${error.message}`);
            recovery = `head-context: 복원 블록과 이 대화가 남긴 기록 지도를 넣지 못했습니다: ${error.message}`;
          }
        }
        if (start) parts.push(guide(project, { host: 'antigravity' }));
        if (recovery) parts.push(recovery);
        if (clearedRecent) parts.push(clearedRecent);
        // A managed TF's manager gets its instructions and its radar (two steps; the radar unmarked, now
        // seen), a member its notice; the conversation a /clear left hands its TF place over, a spawned
        // one fills its slot (the variable, or its start file's tf_slot). A person's new conversation started on the
        // work branch of a track that has none takes that track.
        const slot = slotOf();
        if (start && !slot && !cleared && process.env.AGENT_TASK_WORKER !== '1')
          told(() => attachVacant(project, { host: 'antigravity', id, place: () => place }));
        try {
          parts.push(
            ...hookParts(project, {
              host: 'antigravity',
              id,
              previous: cleared ? [{ host: clearedHost, id: cleared }] : [],
              slot,
              pluginRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
            }),
          );
        } catch (error) {
          console.error(`head-context: ${error.message}`);
          parts.push(`head-context: 이 훅(tf)이 관리 TF 안내를 넣지 못했습니다: ${error.message}`);
        }
        // The exchanges come back to a conversation that works in a work session (an older Node cannot tell).
        if (restore && (problem || place))
          parts.push(recentPart(rows, transcript, { timeZone: locations(project).timezone, beforeCheckpoint: true }));
      }
    }
    if (event === 'PreInvocation') {
      if (!parent && input.invocationNum === 0)
        told(() =>
          startReport(project, {
            host: 'antigravity',
            id,
            text: input.lastUserInput,
            // The turn runs in the nearest agy (a pps worker), not the presence's front.
            owner: agyOwner(),
            // The conversation a /clear left: this record's, or the one its start recorded.
            previous:
              previous?.replaces ?? sessions(project, { host: 'antigravity' }).connection(id)?.cleared,
          }),
        );
      // The one-line summary only for a conversation that works in a work session; any other, or a
      // failure to tell, keeps the host's summary (and the inbox and wake below still go on).
      if (!parent && input.lastUserInput?.trim() === '/compact' && !runtimeProblem()) {
        try {
          const store = sessions(project, { host: 'antigravity' });
          if (store.locate({ conversation_id: id, session_name: process.env.HEAD_CONTEXT_SESSION, origins: [] }))
            parts.push(compactInstruction());
        } catch (error) {
          console.error(`head-context: ${error.message}`);
        }
      }
      if (!parent && input.lastUserInput?.trim() !== '/compact') {
        try {
          const root = process.env.PLUGIN_ROOT;
          if (
            safeRoot(root) &&
            presence?.pid &&
            presence?.start &&
            terminalAgy(processOf(presence.pid)?.argv) &&
            claimAsk({ pid: presence.pid, start: presence.start })
          )
            parts.push(WAKE_ASK(registerCommand(root)));
        } catch (error) {
          console.error(`head-context: 깨우기 등록 요청을 넣지 못했습니다(${error.code || error.name}).`);
        }
      }
      // A wake during a running turn reaches a later invocation, not zero.
      // Claim/ack makes each inbox message appear only once across invocations. The compacting invocation takes
      // nothing: the messages wait for the next one. The inboxes of the conversations this one replaced go too.
      if (!compacting(input.lastUserInput, rows)) {
        const targets = previousInboxChain(project, { host: 'antigravity', id }, replacedChain(id), {
          includeSelf: true,
          exclude: activeTfSeats(project),
        });
        waiting = takeChain(project, targets, { strict: true });
        parts.push(...waiting.texts);
        if (waiting.broken.length)
          parts.push(`head-context: 읽을 수 없는 메시지를 따로 두었습니다: ${waiting.broken.join(', ')}`);
      }
      // The notices for the conversation's work branch, and after the radar its goal again, that the context grew much
      // since the last save or notice and what was wrong with the open wiki (core/sessions.mjs turnStart).
      let turn = { front: [], rest: [] };
      if (!parent && input.invocationNum === 0)
        told(() => {
          turn = sessions(project, { host: 'antigravity' }).turnStart({
            conversation_id: id,
            transcript,
            text: input.lastUserInput,
            restarted: seen !== null,
          });
        });
      parts.push(...turn.front);
      // A managed TF's manager: the radar when the TF changed since it last saw it (core/tf.mjs radarTurn). Not on
      // an invocation that put its start text back (restore: that text holds the TF and marks it seen), nor /compact.
      if (!parent && !start && !restore && input.lastUserInput?.trim() !== '/compact')
        try {
          parts.push(radarTurn(project, { host: 'antigravity', id }));
        } catch (error) {
          console.error(`head-context: ${error.message}`);
        }
      parts.push(...turn.rest);
    }
    parts.push(...takeNotices());
    if (parts.some(Boolean)) fs.writeSync(1, `${JSON.stringify(hookOutput(parts))}\n`);
    // Output is delivered before ack/checkpoint advancement. If the process dies
    // between them recovery may repeat once, but does not silently drop the data.
    waiting?.done();
    const replaces = cleared ? formatPreviousRef(clearedHost, cleared, 'antigravity') : previous?.replaces;
    register(id, {
      cwd: project,
      checkpoint: start || restore ? checkpoint : (previous?.checkpoint ?? null),
      parent: parent ?? null,
      ...(start ? { begun: true } : {}),
      ...(person ? { person } : {}),
      ...(replaces ? { replaces } : {}),
    });
    // A managed TF's manager's turn: the conversations of its members left to close are tried again.
    if (event === 'PreInvocation' && !parent && input.invocationNum === 0)
      await retryClosers(project, { host: 'antigravity', id });
    if (seen && !parent) told(() => markSeen(project, { host: 'antigravity', id }, seen, { pendingFixed: false }));
  } catch (error) {
    console.error(`head-context: ${error.message}`);
    fs.writeSync(
      1,
      `${JSON.stringify(hookOutput([`head-context: 작업 맥락을 넣지 못했습니다: ${error.message}`, ...takeNotices()]))}\n`,
    );
  }
}
