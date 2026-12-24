import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessions } from '../../core/sessions.mjs';
import { HOOK_BUDGET, UNCONNECTED, resumePart } from '../../core/recovery.mjs';
import { locations, takeNotices } from '../../core/storage.mjs';
import { brokenNotice, handoffInboxDir, migrateInbox, previousInboxChain, takeChain } from '../../core/inbox.mjs';
import { ancestry, copiedFrom } from './recovery.mjs';
import { isCopy } from '../../core/instruction.mjs';
import { hostInfo, ownerOf } from './process.mjs';
import { recentPart } from './recent.mjs';
import { recentFromHost } from '../recent-any.mjs';
import { claudeSaves } from './saves.mjs';
import { compactInstruction } from './compact.mjs';
import { SUBAGENT_NOTICE } from '../../core/mcp.mjs';
import { hookOutput } from '../../core/protocol.mjs';
import { runtimeProblem } from '../../core/platform.mjs';
import { guide, refreshCore, coreParts, migrateImport, claudeImports, CORE_MARK } from '../../core/project.mjs';
import { activeTfSeats, attachVacant, hookText, radarTurn, boardTurn, retryClosers, slotPlace } from '../../core/tf.mjs';
import { readStart } from '../../core/start.mjs';
import { startReport, endReport, pruneReports, autoCompactOff, backgroundTasks } from '../../core/self-report.mjs';
import { beginTurn, endTurn, endWiki, startWiki, markSeen } from '../../core/turn-tail.mjs';

// PreToolUse fills the host fields of the head-context tools: the conversation, and
// for a task running inside it (fork, subagent) its agent id (writes are refused there).
// SubagentStart tells such a task once that it reads records but does not write them. PreCompact turns the
// host's summary into one pointer line, for a conversation that works in a work session only (any other
// keeps the host's summary). SessionStart runs once per part,
// because the host caps each hook output separately (about 10,000 characters each,
// measured on 2.1.303) and runs them side by side in no fixed order:
//   session — the work session, context.md whole, this conversation's work branch. It
//     gives the conversation its place and must always arrive. On resume the conversation holds what it was
//     given: it gets what changed since then and where its work stands (core/recovery.mjs resumePart). At every start
//     but a fork it indexes the open wiki and says what is wrong with it (core/turn-tail.mjs startWiki).
//   pins    — the fixed documents of the place (core/context-file.mjs), run as `pins <i> <n>`: part i of n, each
//     process cutting them the same way. Not on resume or fork.
//   memory  — the short permanent memory (core/memory.mjs): the work session's layer and the
//     project's, within this conversation's memory scope (the HEAD_CONTEXT_MEMORY variable and
//     what its connection or the conversation it takes over holds). An output of its own, so it
//     never shares a cap with the session part. None when there is no item, on resume or fork,
//     and for an unconnected conversation run by a program (claude -p).
//   context — open work branches, to-dos, the record map, this branch's newest saves;
//     over the cap it is cut down (fewer saves, shorter bodies, a shorter map).
//   recent  — after a compact or /clear, or at the start of a conversation that goes on from another (its start
//     file's previous), when it works in a work session only: the last exchanges as they were said, whichever app
//     the replaced conversation ran in (hosts/recent-any.mjs).
//   core    — the core instructions, run as `core <i> <n>`: part i of n (one output holds
//     about 10,000 characters). Not on resume or fork: the conversation already holds it.
//     A project set up by 0.7 imported the core from CLAUDE.md; the core parts take that
//     line out (migrateImport) before giving the core. A conversation begun under 0.7 held
//     the core through that import only, and on resume the host swaps in the CLAUDE.md as
//     it is now: such a conversation (its records carry no core from this hook) gets it once.
//   tf      — on start, /clear, compact and resume: a managed TF's manager gets its instructions, a
//     member its short notice (core/tf.mjs hookParts). A conversation that replaced one in the TF
//     (continued, /clear, its start file's previous) takes over its place; a spawned one fills its slot
//     (HEAD_CONTEXT_TF_SLOT, or the tf_slot of its start file) and starts on that line's work branch. A person's new
//     conversation started on the branch of a track without one takes it (core/tf.mjs attachVacant).
//   tf-radar — at the same starts, a manager's radar (unmarked; it marks it seen, so the first turn gets
//     none): an output of its own, so the instructions never share a cap with it. It takes over a
//     replaced manager's place too (whichever of the two runs first), but fills no slot (a slot is a
//     member's).
// The start file (core/start.mjs) is read by every part that needs it at a startup or /clear and left where it is
// (the parts run in no fixed order); a bad one is told once, by the session part.
// UserPromptSubmit (`inbox`) gives the messages still waiting for the conversations this one replaced, of any app
// (core/inbox.mjs takeChain), within an output of its own: what does not fit waits for the next prompt. This
// conversation's own inbox is not read here (core/app-turn.mjs gives it).
// UserPromptSubmit (`radar`) runs on every prompt of every conversation: a managed TF's manager gets the TF's
// radar when it changed since it last saw it (core/tf.mjs radarTurn); anything else gets nothing. A failure is
// one line on stderr and the prompt goes on (exit code 0, no output). Before the radar it marks the turn started in
// the conversation's report (core/self-report.mjs startReport; its owner: the registry row's process).
// After the radar it says so when the context grew much since the last save or notice, and what was wrong with the open
// wiki when the last turn ended (core/turn-tail.mjs beginTurn).
// Stop, StopFailure and Interrupt (`turn-end`) bring that count up to date (endTurn), then write how the turn ended
// to the report (endReport: ok with the answer's status line, error, interrupted), then draw a member's board again
// (boardTurn), then index the open wiki (endWiki), then, for a managed TF's member whose track ended or rests, start
// what closes its conversation once this turn is over (core/tf.mjs retryClosers; a manager's prompt starts it again
// for the ones left); they output nothing. A conversation run by a program (claude -p) keeps no count: it saves nothing. The
// session part of a new start or /clear removes reports not changed for 30 days (pruneReports). A task inside the
// conversation (agent_id) writes none.
// Each of these fails on its own: one line on stderr, the rest of the hook goes on.
// Every tool of this server but setup (a project's, not a conversation's).
const TOOL = /^mcp__plugin_head-context_session__(?!setup$)/;
// Whether a conversation's records already carry the core this hook gives (its first part's line).
const heldCore = (transcript) => {
  try {
    return !transcript || fs.readFileSync(transcript, 'utf8').includes(CORE_MARK);
  } catch {
    return true;
  }
};
const part = process.argv[2];
// What was set right on the way (a broken record moved aside) goes with the output.
const out = (event, text, tail = '') => {
  text = [text, ...takeNotices(), tail].filter(Boolean).join('\n\n');
  if (text) console.log(hookOutput(event, { additionalContext: text }));
};
let event = null;
// A conversation a program runs (claude -p) that its starter did not mark as a person's.
const copy = isCopy(process.env.CLAUDE_CODE_ENTRYPOINT) && process.env.HEAD_CONTEXT_PERSON !== '1';
const fit = (text, budget, shorter) => (text.length > budget ? shorter() : text);
const TURN_END = { Stop: 'ok', StopFailure: 'error', Interrupt: 'interrupted' };
const told = (fn) => {
  try {
    fn();
  } catch (error) {
    console.error(`head-context: ${error.message}`);
  }
};
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const project = process.env.CLAUDE_PROJECT_DIR || input.cwd;
  event = input.hook_event_name;
  const source = input.source || 'startup';
  const self = { host: 'claude', id: input.session_id };
  let store = null;
  // The start file as this start's parts share it: {request, problem}, read once and only at a startup or /clear.
  let started = null;
  const loadStart = () => {
    if (started) return started;
    started = { request: null, problem: '' };
    if (event === 'SessionStart' && (source === 'startup' || source === 'clear'))
      try {
        started.request = readStart(project, input.session_id, 'claude');
      } catch (error) {
        started.problem = `head-context: 시작 파일을 쓰지 못했습니다: ${error.message}`;
      }
    return started;
  };
  // The conversation a start file names as replaced, as {host, id}, or null.
  const replacedOf = (request) =>
    request?.previous ? { host: request.previous_host || 'claude', id: request.previous } : null;
  // The same at a prompt, when the start hook may have recorded nothing (a conversation without a place).
  const replacedAtPrompt = () => {
    try {
      return replacedOf(readStart(project, input.session_id, 'claude'));
    } catch {
      return null; // a bad start file is told by the session part
    }
  };
  // The conversations this one goes on from, nearest first: the one its start file names, then the host's records.
  const allOrigins = () => {
    const replaced = replacedOf(loadStart().request);
    return [
      ...(replaced ? [{ conversation_id: replaced.id, host: replaced.host, kind: 'clear' }] : []),
      ...ancestry(project, input),
    ];
  };
  // A spawned member's place in its TF: its variable, or the start file its starter wrote.
  const slotOf = () => process.env.HEAD_CONTEXT_TF_SLOT || loadStart().request?.tf_slot;
  const where = () => {
    const bound = store.connection(input.session_id),
      slot = slotOf(),
      track = slot && !bound?.session ? slotPlace(project, { ...self, slot }) : null;
    return {
      conversation_id: input.session_id,
      session_name: track?.session || process.env.HEAD_CONTEXT_SESSION || loadStart().request?.session,
      session_branch: track?.branch || loadStart().request?.branch,
      origins: bound ? [] : allOrigins(),
    };
  };
  // This conversation and the ones it goes on from, for what they saved.
  const startsOf = ({ origins }) => [
    { id: input.session_id, host: 'claude', transcript: input.transcript_path },
    ...origins
      .filter((l) => l.kind === 'continued' || l.kind === 'clear')
      .map((l) => ({ id: l.conversation_id, host: l.host || 'claude' })),
  ];
  if (event === 'UserPromptSubmit') {
    if (part === 'inbox' && !input.agent_id) {
      told(() => {
        const replaced = replacedAtPrompt();
        const ownHandoff = {
          host: 'claude',
          id: input.session_id,
          dir: handoffInboxDir(project, 'claude', input.session_id),
        };
        const targets = [
          ownHandoff,
          ...previousInboxChain(project, self, replaced ? [replaced] : [], {
            includeSelf: false,
            exclude: activeTfSeats(project),
          }),
        ];
        const waiting = takeChain(project, targets, { strict: false, budget: HOOK_BUDGET });
        const given = [...waiting.texts, brokenNotice(waiting.broken), ...takeNotices()].filter(Boolean).join('\n\n');
        // Given first, then removed from the inboxes.
        if (given) fs.writeSync(1, `${hookOutput('UserPromptSubmit', { additionalContext: given })}\n`);
        waiting.done();
      });
    } else if (part === 'radar' && !input.agent_id) {
      told(() => {
        const row = ownerOf(input.session_id);
        startReport(project, {
          host: 'claude',
          id: input.session_id,
          text: input.prompt,
          owner: row ? { pid: row.pid, start: row.procStart } : {},
          autoCompactOff: autoCompactOff(),
          // The conversation this one replaced, as its start hook recorded it, or as its start file says.
          previous:
            sessions(project, { host: 'claude' }).connection(input.session_id)?.cleared ?? replacedAtPrompt(),
        });
      });
      let grown = '',
        wiki = '';
      if (!copy)
        told(() => {
          const turn = beginTurn(project, {
            ...self,
            transcript: input.transcript_path,
            text: input.prompt,
            openWiki: () => sessions(project, { host: 'claude' }).openWiki(self.id),
          });
          wiki = turn.notice;
          if (turn.grown)
            grown = sessions(project, { host: 'claude' }).growthNotice({ conversation_id: self.id, grown: turn.grown });
        });
      let radar = '';
      told(() => {
        radar = radarTurn(project, self);
      });
      out('UserPromptSubmit', [radar, grown, wiki].filter(Boolean).join('\n\n'));
      await retryClosers(project, self);
    }
  } else if (Object.hasOwn(TURN_END, event ?? '')) {
    if (part === 'turn-end' && !input.agent_id) {
      let end = null;
      if (!copy)
        told(() => {
          end = endTurn(project, { ...self, transcript: input.transcript_path });
        });
      told(() =>
        endReport(project, {
          ...self,
          ...end,
          outcome: TURN_END[event],
          autoCompactOff: autoCompactOff(),
          background: backgroundTasks(input.background_tasks),
          ...(event === 'Stop' ? { text: input.last_assistant_message } : {}),
        }),
      );
      told(() => boardTurn(project, self));
      if (!copy) told(() => endWiki(project, self, sessions(project, { host: 'claude' }).openWiki(self.id)));
      await retryClosers(project, self, { own: true });
    }
  } else if (event === 'PreToolUse' && TOOL.test(input.tool_name || '')) {
    const { agent_id: _ignored, ...rest } = input.tool_input || {};
    const updatedInput = {
      ...rest,
      conversation_id: input.session_id,
      ...(input.agent_id ? { agent_id: input.agent_id } : {}),
    };
    console.log(hookOutput('PreToolUse', { updatedInput }));
  } else if (event === 'SubagentStart') {
    // A task inside this conversation (a fork or a subagent): one notice, nothing else.
    out('SubagentStart', SUBAGENT_NOTICE);
  } else if (event === 'PreCompact') {
    // The one-line summary leans on the work context put back after the compact: only a conversation
    // that works in a work session gets it. An older Node cannot read the work session, and a failure
    // here outputs nothing: either way the host keeps its own summary.
    if (!runtimeProblem()) {
      store = sessions(project, { host: 'claude', hostInfo });
      if (store.locate(where())) process.stdout.write(compactInstruction());
    }
  } else if (event === 'SessionStart' && !input.agent_id && part !== 'core' && part !== 'recent' && runtimeProblem()) {
    // An older Node cannot read the work session: one line says why. The core and the recent
    // exchanges need no node:sqlite and still go in.
    if (part === 'session') out('SessionStart', runtimeProblem());
  } else if (event === 'SessionStart' && !input.agent_id) {
    store = sessions(project, { host: 'claude', hostInfo });
    const quiet = source === 'resume' || source === 'fork'; // the conversation already holds its context
    // A new conversation that goes on from another (a client's /clear or a handoff): restored as after a /clear.
    const handedOver = () => source === 'startup' && Boolean(loadStart().request?.previous);
    if (part === 'session') {
      if (source === 'startup' || source === 'clear') told(() => pruneReports(project));
      const { request, problem: startProblem } = loadStart();
      const info = {
        transcript_path: input.transcript_path,
        memory: request?.memory,
        ...(input.session_title ? { title: input.session_title } : {}),
      };
      // A conversation run by a program (claude -p): who started it, so a list shows it under
      // that conversation. Named by the starter, or read from the copied records.
      const entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT;
      if (entrypoint) info.entrypoint = entrypoint;
      // A headless conversation its starter marked as a person's is not a copy.
      const person = process.env.HEAD_CONTEXT_PERSON === '1';
      if (person) info.person = true;
      // The app that holds this conversation (mobile chat): never run from the command line.
      const client = process.env.HEAD_CONTEXT_CLIENT || '';
      if (client) info.client = client;
      if (copy) {
        const parent =
          process.env.HEAD_CONTEXT_PARENT ||
          (input.transcript_path ? copiedFrom(input.transcript_path, input.session_id) : null);
        if (parent && parent !== input.session_id) info.parent = parent;
      }
      const w = where();
      if (source === 'startup' || source === 'clear') {
        const clearRefs = w.origins
          .filter((l) => l.kind === 'clear' || l.kind === 'continued')
          .map((l) => ({ host: l.host || 'claude', id: l.conversation_id }));
        if (clearRefs.length)
          told(() =>
            migrateInbox(
              project,
              self,
              clearRefs,
              handoffInboxDir(project, 'claude', input.session_id),
              activeTfSeats(project),
            ),
          );
      }
      const place = store.start({ ...w, info });
      if (!place && (person || client))
        store.note(input.session_id, { ...(person && { person: true }), entrypoint, ...(client && { client }) });
      // First run: refresh the project copy of the core (applies next start, since CLAUDE.md
      // is read before this hook), and on a fresh start add the short setup/survey guide.
      let first = '';
      try {
        refreshCore(project);
        if ((place || !copy) && (source === 'startup' || source === 'clear')) first = guide(project);
      } catch (error) {
        console.error(`head-context: ${error.message}`);
      }
      let head = '',
        seen = null,
        check = '';
      if (place && !copy && source !== 'fork')
        told(() => {
          check = startWiki(project, self, store.openWiki(self.id));
        });
      if (!place) head = copy ? '' : UNCONNECTED;
      else if (!quiet) {
        const { head: text, contextFile } = store.parts(place);
        const tail = `\n…(context.md 뒷부분 생략 — 전문: ${contextFile})`,
          room = HOOK_BUDGET - first.length - check.length - 4 - (startProblem ? startProblem.length + 2 : 0);
        head = fit(
          text,
          room,
          () => text.replace('## context.md (전체)', '## context.md (일부)').slice(0, Math.max(0, room - tail.length)) + tail,
        );
        seen = { context: store.contextSeen(place.session) };
      } else if (source === 'resume') ({ text: head, seen } = resumePart(project, place, { ...self, check }));
      out('SessionStart', [startProblem, head, quiet ? '' : check, first].filter(Boolean).join('\n\n'));
      if (seen && !copy) told(() => markSeen(project, self, seen));
    } else if (part === 'pins' && !quiet) {
      const place = store.locate(where());
      if (place) {
        const { parts, seen } = store.fixed(place);
        const index = Number(process.argv[3]) || 1;
        out('SessionStart', parts[index - 1] || '');
        // One of the parts says what went in: each of them cuts the documents the same way.
        if (index === 1 && !copy) told(() => markSeen(project, self, seen));
      }
    } else if (part === 'memory' && !quiet) {
      const place = store.locate(where());
      if (place || !copy)
        out(
          'SessionStart',
          store.memoryPart({
            conversation_id: input.session_id,
            session: place?.session,
            request: loadStart().request,
            origins: allOrigins(),
          }),
        );
    } else if (part === 'context' && !quiet) {
      const w = where(),
        place = store.locate(w);
      if (place) {
        // Cut down in order to fit; the open branches, the to-dos and the last next stay.
        out('SessionStart', store.parts(place, { budget: HOOK_BUDGET, conversation_id: input.session_id }).context);
      }
    } else if (part === 'core' && (!quiet || (source === 'resume' && !heldCore(input.transcript_path)))) {
      const index = Number(process.argv[3]) || 1,
        count = Number(process.argv[4]) || 1;
      // Every part takes the 0.7 line out (the same result whichever runs first), then gives
      // its part unless the line is still there (it could not be taken out): the host reads
      // CLAUDE.md after the start hooks (2.1.311), so the core arrives once either way.
      try {
        migrateImport(project);
      } catch (error) {
        if (error.code !== 'ENOENT') console.error(`head-context: ${error.message}`);
      }
      if (!claudeImports(project)) out('SessionStart', coreParts(project, count, HOOK_BUDGET)[index - 1] || '');
    } else if (part === 'recovery' && (source === 'compact' || source === 'clear' || handedOver())) {
      if (!copy) {
        const w = where();
        const place = store.locate(w);
        const starts = startsOf(w);
        const dir = input.transcript_path ? path.dirname(input.transcript_path) : null;
        const read = (id, transcript, host) =>
          host === 'claude' ? claudeSaves(transcript || (dir ? path.join(dir, `${id}.jsonl`) : null), id) : [];
        out('SessionStart', store.recovery({ place, source: source === 'compact' ? source : 'clear', starts, read }));
      }
    } else if ((part === 'tf' || part === 'tf-radar') && ['startup', 'clear', 'compact', 'resume'].includes(source)) {
      const previous = () =>
        allOrigins()
          .filter((l) => l.kind === 'continued' || l.kind === 'clear')
          .map((l) => ({ host: l.host || 'claude', id: l.conversation_id }));
      const radar = part === 'tf-radar';
      // The radar is a manager's, whose place is no slot.
      const slot = radar ? null : slotOf();
      // A person's new conversation started on the work branch of a track that has none: it takes that track.
      if (!radar && source === 'startup' && !slot && !copy && process.env.AGENT_TASK_WORKER !== '1' && !runtimeProblem())
        told(() => {
          if (!allOrigins().length) attachVacant(project, { ...self, place: () => store.locate(where()) });
        });
      const text = hookText(project, {
        host: 'claude',
        id: input.session_id,
        previous,
        slot,
        pluginRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
        text: !radar,
        radar,
      });
      if (text) out('SessionStart', text);
    } else if (part === 'recent' && (source === 'compact' || source === 'clear' || handedOver())) {
      // Only a conversation that works in a work session gets its exchanges back. An older Node
      // cannot tell, and a failure to tell puts them in: the summary may already be the pointer line.
      let placed = true;
      if (!runtimeProblem())
        try {
          placed = Boolean(store.locate(where()));
        } catch (error) {
          console.error(`head-context: ${error.message}`);
        }
      if (placed) {
        const options = { timeZone: locations(project).timezone, budget: HOOK_BUDGET };
        let text = '';
        if (source === 'compact') {
          if (input.transcript_path) text = recentPart(input.transcript_path, options);
        } else {
          // The exchanges are in the conversation this one replaced: the start file's, else the one /clear left.
          const id = ancestry(project, input).find((link) => link.kind === 'clear')?.conversation_id;
          const before = replacedOf(loadStart().request) || (id ? { host: 'claude', id } : null);
          if (before)
            text = recentFromHost(
              project,
              {
                ...before,
                fallbackTranscript: input.transcript_path
                  ? path.join(path.dirname(input.transcript_path), `${before.id}.jsonl`)
                  : null,
              },
              options,
            );
        }
        out('SessionStart', text);
      }
    }
  }
} catch (error) {
  console.error(`head-context: ${error.message}`);
  // Hook failures never block a conversation; one that would have added to it says so instead.
  if (event === 'SessionStart' || event === 'SubagentStart')
    out(event, `head-context: 이 훅(${part || event})이 작업 맥락을 넣지 못했습니다: ${error.message}`);
}
