import fs from 'node:fs';
import { sessions } from '../../core/sessions.mjs';
import { locations, takeNotices } from '../../core/storage.mjs';
import { readStart } from '../../core/start.mjs';
import { recentFromHost } from '../recent-any.mjs';
import { HOOK_BUDGET, UNCONNECTED, resumePart } from '../../core/recovery.mjs';
import { instructionsFor, SUBAGENT_NOTICE } from '../../core/mcp.mjs';
import { guide, refreshCore, coreParts, personPart } from '../../core/project.mjs';
import { register } from './register.mjs';
import { engineOf } from './mode.mjs';
import { hookOutput } from '../../core/protocol.mjs';
import { runtimeProblem, processStart } from '../../core/platform.mjs';
import { writePresence, readPresence, engineFrom } from './threads.mjs';
import { brokenNotice, inboxDir, migrateInbox, previousInboxChain, takeChain } from '../../core/inbox.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { activeTfSeats, attachVacant, comingBack, hookText, radarTurn, boardTurn, retryClosers, slotPlace } from '../../core/tf.mjs';
import { startReport, endReport, pruneReports } from '../../core/self-report.mjs';
import { endTurn, endWiki, startWiki, markSeen } from '../../core/turn-tail.mjs';

// Codex hooks. Codex says which start it is (source: startup, resume, clear, compact, fork);
// hooks/codex-hooks.json turns its output cap off.
// SessionStart (`start`: one process gives the parts below joined, in this order; a failed part
// is one line in its place and the others still go in. Each part also runs alone by its name):
//   person       — the project's own instructions for a conversation a person opened (core/project.mjs personPart).
//   core         — the core instructions, whole.
//   instructions — what the tool server says about its tools (Codex does not give a
//     server's instructions to the model at the start).
//   session      — registers the conversation's folder for the tool server and, for the
//     project, which engine runs it (presence: the list of conversations and messages to it
//     read it); then the work session part (or the not-connected line) and the first-run guide. On resume,
//     what changed since the conversation was last given it and where its work stands (resumePart). It indexes the
//     open wiki and says what is wrong with it (core/turn-tail.mjs startWiki).
//   pins         — the fixed documents of the place (core/context-file.mjs), joined.
//   memory       — the short permanent memory (core/memory.mjs) within this conversation's memory
//     scope: the HEAD_CONTEXT_MEMORY variable, the start file's memory and the connection's (the session
//     part records the start file's there, so a compaction, which reads no start file, keeps it).
//   context      — the work context.
//   recovery — after a compaction, or at the start of a conversation that replaces another
//     (a start file's previous, of any app: previous_host): what to do first, this conversation's record map, and
//     after a /clear or handoff the last exchanges of the conversation it replaced (hosts/recent-any.mjs).
//   tf       — a managed TF's manager gets its instructions and its radar (unmarked, now seen), a member
//     its short notice (core/tf.mjs hookText), on every start but a fork, resume included. A conversation
//     that replaces one in the TF (a start file's previous) takes over its place; a spawned one
//     fills its slot (HEAD_CONTEXT_TF_SLOT, or the start file's tf_slot) and starts on that line's work branch. A
//     person's new conversation started on the branch of a track without one takes it (core/tf.mjs attachVacant).
// UserPromptSubmit:
//   inbox        — messages other conversations left for this one while it could not be
//     woken (its engine is not the shared one), and those still waiting for the conversations it replaced, of any
//     app (core/inbox.mjs takeChain), given with the prompt; after them, for a managed TF's
//     manager, the TF's radar when it changed since it last saw it (core/tf.mjs radarTurn). A radar that
//     fails is one line on stderr; the messages still go in. Before all that it marks the turn started in the
//     conversation's report (core/self-report.mjs startReport; its owner: the Codex engine among the ancestors).
//     Before the radar go the notices for the conversation's work branch; last, its goal again (every 20 turns and
//     saves), a notice when the context grew much since the last save or notice, and what was wrong with the open wiki
//     when the last turn ended (core/sessions.mjs turnStart).
// Stop:
//   stop         — brings that count up to date (endTurn), then how the turn ended, with the answer's status line,
//     to that report (endReport), then a member's board (boardTurn), then the open wiki is indexed (endWiki), then what closes a
//     member's conversation is started (core/tf.mjs retryClosers; a manager's prompt starts it again); no output.
// The session part of a new start or /clear removes reports not changed for 30 days (pruneReports). A task
// inside the conversation (agent_id) writes none. Each fails on its own: one line on stderr.
// SubagentStart:
//   subagent     — a thread the conversation spawned (spawn_agent, fork or fresh) is a task
//     inside it: one notice. Codex runs no SessionStart there, and its other hooks carry the
//     task's agent_id with the conversation's session_id; the inbox is the conversation's own.
// fork gives nothing and resume only what changed: the conversation already holds the rest. Codex leaves no trace of the
// conversation a /clear replaced, so a /clear typed in Codex starts unconnected; a client that
// opens the new conversation itself (mobile chat) names it in a start file (core/start.mjs),
// which the start reads once (nothing removes it: a part run alone reads it too). After a
// compaction Codex keeps what the user said, so no recent exchanges are added.
const part = process.argv[2];
// What was set right on the way (a broken record moved aside) goes with the output.
const out = (text, event = 'SessionStart', tail = '') => {
  text = [text, ...takeNotices(), tail].filter(Boolean).join('\n\n');
  if (text) console.log(hookOutput(event, { additionalContext: text }));
};
// The SessionStart parts, in the order their texts go in. `start` runs them all in one process
// (what hooks/codex-hooks.json runs); each name alone runs that part (tests, the graph run).
const START_PARTS = ['person', 'core', 'instructions', 'session', 'pins', 'memory', 'context', 'recovery', 'tf'];
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const told = (fn) => {
  try {
    fn();
  } catch (error) {
    console.error(`head-context: ${error.message}`);
  }
};
// The conversation a start file names as replaced, as {host, id}, or null.
const replacedOf = (request) =>
  request?.previous ? { host: request.previous_host || 'codex', id: request.previous } : null;
const failed = (name, error) => `head-context: 이 훅(${name})이 작업 맥락을 넣지 못했습니다: ${error.message}`;
// What the parts of one start share: the input, and the work session store with the start file
// read once (made when a part first needs it; a failure there fails only the parts that need it).
function startState(input) {
  const project = input.cwd || process.env.CLAUDE_PROJECT_DIR;
  const source = input.source || 'startup';
  let shared = null;
  return {
    input,
    project,
    source,
    id: input.session_id,
    quiet: source === 'resume' || source === 'fork',
    // What the conversation has seen once the output is out (core/turn-tail.mjs markSeen).
    seen: {},
    shared() {
      if (!shared)
        try {
          const store = sessions(project, { host: 'codex' });
          // A bad start file is told once (by the session part); the conversation starts without it.
          let request = null,
            startProblem = '';
          if (source === 'startup' || source === 'clear')
            try {
              request = readStart(project, input.session_id, 'codex');
            } catch (error) {
              startProblem = `head-context: 시작 파일을 쓰지 못했습니다: ${error.message}`;
            }
          const before = replacedOf(request);
          // A spawned member starts on its line's work branch.
          const slot = process.env.HEAD_CONTEXT_TF_SLOT || request?.tf_slot,
            track =
              slot && !store.connection(input.session_id)?.session
                ? slotPlace(project, { host: 'codex', id: input.session_id, slot })
                : null;
          const where = {
            conversation_id: input.session_id,
            session_name: track?.session || process.env.HEAD_CONTEXT_SESSION || request?.session,
            session_branch: track?.branch || request?.branch,
            origins: before ? [{ conversation_id: before.id, host: before.host, kind: 'clear' }] : [],
          };
          shared = { value: { store, request, startProblem, where } };
        } catch (error) {
          shared = { error };
        }
      if (shared.error) throw shared.error;
      return shared.value;
    },
  };
}
// One part's text; null when the part puts nothing in (not even what was set right on the way).
function startPart(name, s) {
  const { input, project, source, id, quiet } = s;
  // An older Node cannot read the work session: one line says why (the core and the guide still go in).
  if (!['person', 'core', 'instructions'].includes(name) && runtimeProblem())
    return name === 'session' ? runtimeProblem() : null;
  if (!id || !project) return null;
  if (name === 'person') return quiet || input.agent_id ? null : personPart(project, 'codex') || null;
  if (name === 'core') return quiet ? null : coreParts(project)[0] || '';
  if (name === 'instructions') return quiet ? null : instructionsFor('codex');
  if (name === 'tf') {
    if (source === 'fork' || input.agent_id) return null;
    let start = null;
    if (source === 'startup' || source === 'clear')
      try {
        start = readStart(project, id, 'codex');
      } catch {
        /* a bad start file is told by the session part */
      }
    const slot = process.env.HEAD_CONTEXT_TF_SLOT || start?.tf_slot;
    // A person's new conversation started on the work branch of a track that has none takes that track.
    if (source === 'startup' && !slot && !start?.previous && process.env.AGENT_TASK_WORKER !== '1')
      told(() =>
        attachVacant(project, {
          host: 'codex',
          id,
          place: () => {
            const { store, where } = s.shared();
            return store.locate(where);
          },
        }),
      );
    return (
      hookText(project, {
        host: 'codex',
        id,
        previous: [replacedOf(start)].filter(Boolean),
        slot,
        pluginRoot: PLUGIN_ROOT,
      }) || null
    );
  }
  const { store, request, startProblem, where } = s.shared();
  // One being brought back to a track is told only that (the tf part): its place is not settled yet.
  const back = Boolean(comingBack(project, { host: 'codex', id }));
  if (back && ['pins', 'context', 'recovery'].includes(name)) return null;
  if (name === 'session') {
    if ((source === 'startup' || source === 'clear') && !input.agent_id) told(() => pruneReports(project));
    register({ thread_id: id, cwd: project, transcript_path: input.transcript_path });
    try {
      writePresence(project, {
        thread_id: id,
        cwd: project,
        engine: engineOf(),
        transcript_path: input.transcript_path,
      });
    } catch (error) {
      console.error(`head-context: ${error.message}`);
    }
    if ((source === 'startup' || source === 'clear') && request?.previous)
      told(() =>
        migrateInbox(
          project,
          { host: 'codex', id },
          [{ host: request.previous_host || 'codex', id: request.previous }],
          inboxDir(project, 'codex', id),
          activeTfSeats(project),
        ),
      );
    const place = store.start({ ...where, info: { transcript_path: input.transcript_path, memory: request?.memory } });
    let first = '';
    try {
      refreshCore(project);
      if (source === 'startup' || source === 'clear') first = guide(project, { host: 'codex' });
    } catch (error) {
      console.error(`head-context: ${error.message}`);
    }
    let check = '';
    if (place && source !== 'fork' && !input.agent_id)
      told(() => {
        check = startWiki(project, { host: 'codex', id }, store.openWiki(id));
      });
    if (source === 'resume' && place) {
      const { text, seen } = resumePart(project, place, { host: 'codex', id, check });
      Object.assign(s.seen, seen);
      return text;
    }
    if (quiet) return null;
    const parts = place ? store.parts(place) : null;
    if (place) Object.assign(s.seen, store.placeSeen(place));
    return [startProblem, parts ? parts.head : back ? '' : UNCONNECTED, check, first].filter(Boolean).join('\n\n');
  }
  if (name === 'pins') {
    if (quiet || input.agent_id) return null;
    const place = store.locate(where);
    if (!place) return null;
    const { parts, seen } = store.fixed(place);
    Object.assign(s.seen, seen);
    return parts.join('\n\n') || null;
  }
  if (name === 'recovery') {
    if (source === 'compact' && !input.agent_id)
      return store.recovery({
        place: store.locate(where),
        source: 'compact',
        starts: [{ id, host: 'codex', transcript: input.transcript_path }],
      });
    const before = replacedOf(request);
    if (before && !input.agent_id) {
      const place = store.locate(where);
      if (!place) return null;
      const block = store.recovery({
        place,
        source: 'clear',
        starts: [{ id, host: 'codex', transcript: input.transcript_path }, before],
      });
      return [block, recentFromHost(project, before, { timeZone: locations(project).timezone })]
        .filter(Boolean)
        .join('\n\n');
    }
    return null;
  }
  if (name === 'memory') {
    if (quiet || input.agent_id) return null;
    const place = store.locate(where);
    return store.memoryPart({ conversation_id: id, session: place?.session, request, origins: where.origins }) || null;
  }
  // context
  if (quiet) return null;
  const place = store.locate(where);
  return place ? store.parts(place, { budget: HOOK_BUDGET, conversation_id: id }).context : null;
}
let event = null;
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  event = input.hook_event_name;
  const project = input.cwd || process.env.CLAUDE_PROJECT_DIR,
    id = input.session_id;
  if (input.hook_event_name === 'SubagentStart' && part === 'subagent') out(SUBAGENT_NOTICE, 'SubagentStart');
  else if (input.hook_event_name === 'UserPromptSubmit' && part === 'inbox' && id && project && !input.agent_id) {
    let replaced = null;
    try {
      replaced = replacedOf(readStart(project, id, 'codex'));
    } catch {
      /* a bad start file is told by the session part */
    }
    told(() => {
      const engine = engineOf();
      startReport(project, {
        host: 'codex',
        id,
        text: input.prompt,
        owner: engine.pid ? { pid: engine.pid, start: processStart(engine.pid) } : {},
        // The start file's, or the one the start hook recorded.
        previous: replaced ?? sessions(project, { host: 'codex' }).connection(id)?.cleared,
      });
    });
    // Written again on every prompt. A conversation whose start hook wrote none (hooks
    // trusted after it started, the engine not told at the start) or whose presence is
    // broken gets one here, the way the start hook writes it, and so reaches the list.
    const presence = readPresence(project, id);
    try {
      writePresence(
        project,
        presence
          ? {
              thread_id: id,
              cwd: presence.cwd,
              engine: engineFrom(presence),
              transcript_path: presence.transcript_path,
            }
          : { thread_id: id, cwd: project, engine: engineOf(), transcript_path: input.transcript_path },
      );
    } catch (error) {
      console.error(`head-context: ${error.message}`);
    }
    // Given first, then removed from the inboxes: this conversation's and those of the ones it replaced.
    const targets = previousInboxChain(project, { host: 'codex', id }, replaced ? [replaced] : [], {
      includeSelf: true,
      exclude: activeTfSeats(project),
    });
    const waiting = takeChain(project, targets, { strict: false });
    let radar = '';
    try {
      radar = radarTurn(project, { host: 'codex', id });
    } catch (error) {
      console.error(`head-context: ${error.message}`);
    }
    let turn = { front: [], rest: [] };
    told(() => {
      turn = sessions(project, { host: 'codex' }).turnStart({
        conversation_id: id,
        transcript: input.transcript_path,
        text: input.prompt,
      });
    });
    const given = [...waiting.texts, brokenNotice(waiting.broken), ...turn.front, radar, ...turn.rest, ...takeNotices()]
      .filter(Boolean)
      .join('\n\n');
    if (given) fs.writeSync(1, `${hookOutput('UserPromptSubmit', { additionalContext: given })}\n`);
    waiting.done();
    await retryClosers(project, { host: 'codex', id });
  } else if (input.hook_event_name === 'Stop' && part === 'stop' && id && project && !input.agent_id) {
    let end = null;
    told(() => {
      end = endTurn(project, { host: 'codex', id, transcript: input.transcript_path });
    });
    told(() => endReport(project, { host: 'codex', id, ...end, outcome: 'ok', text: input.last_assistant_message }));
    told(() => boardTurn(project, { host: 'codex', id }));
    told(() => endWiki(project, { host: 'codex', id }, sessions(project, { host: 'codex' }).openWiki(id)));
    await retryClosers(project, { host: 'codex', id }, { own: true });
  } else if (input.hook_event_name === 'SessionStart' && (part === 'start' || START_PARTS.includes(part))) {
    const s = startState(input);
    if (part === 'start') {
      // One process for the whole start: each part in order, a failed one told in its place.
      const texts = START_PARTS.map((name) => {
        try {
          return startPart(name, s);
        } catch (error) {
          console.error(`head-context: ${error.message}`);
          return failed(name, error);
        }
      });
      if (texts.some((t) => t !== null)) out(texts.filter(Boolean).join('\n\n'));
    } else {
      const text = startPart(part, s);
      if (text !== null) out(text);
    }
    if (Object.keys(s.seen).length && !input.agent_id)
      told(() => markSeen(s.project, { host: 'codex', id: s.id }, s.seen));
  }
} catch (error) {
  console.error(`head-context: ${error.message}`);
  // Hook failures never block a conversation; one that would have added to it says so instead.
  if (event === 'SessionStart' || event === 'UserPromptSubmit' || event === 'SubagentStart')
    out(`head-context: 이 훅(${part || event})이 작업 맥락을 넣지 못했습니다: ${error.message}`, event);
}
