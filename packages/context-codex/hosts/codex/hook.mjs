import fs from 'node:fs';
import { sessions } from '../../core/sessions.mjs';
import { locations, takeNotices } from '../../core/storage.mjs';
import { readStart } from '../../core/start.mjs';
import { recentPart } from './recent.mjs';
import { HOOK_BUDGET, UNCONNECTED } from '../../core/recovery.mjs';
import { instructionsFor, SUBAGENT_NOTICE } from '../../core/mcp.mjs';
import { guide, refreshCore, coreParts } from '../../core/project.mjs';
import { register, registered } from './register.mjs';
import { engineOf } from './mode.mjs';
import { hookOutput } from '../../core/protocol.mjs';
import { runtimeProblem } from '../../core/platform.mjs';
import { writePresence, readPresence, engineFrom, take } from './threads.mjs';
import { asMessage } from '../../core/inbox.mjs';

// Codex hooks, one process per part like the Claude hook. Codex says which start it is
// (source: startup, resume, clear, compact, fork); hooks.json turns its output cap off.
// SessionStart:
//   core         — the core instructions, whole.
//   instructions — what the tool server says about its tools (Codex does not give a
//     server's instructions to the model at the start).
//   session      — registers the conversation's folder for the tool server and, for the
//     project, which engine runs it (presence: the list of conversations and messages to it
//     read it); then the work session part (or the not-connected line) and the first-run guide.
//   context      — the work context.
//   recovery — after a compaction, or at the start of a conversation that replaces another
//     (a start file's previous): what to do first, this conversation's record map, and after a
//     /clear the last exchanges of the conversation it replaced.
// UserPromptSubmit:
//   inbox        — messages other conversations left for this one while it could not be
//     woken (its engine is not the shared one), given with the prompt.
// SubagentStart:
//   subagent     — a thread the conversation spawned (spawn_agent, fork or fresh) is a task
//     inside it: one notice. Codex runs no SessionStart there, and its other hooks carry the
//     task's agent_id with the conversation's session_id; the inbox is the conversation's own.
// resume and fork give nothing: the conversation already holds it. Codex leaves no trace of the
// conversation a /clear replaced, so a /clear typed in Codex starts unconnected; a client that
// opens the new conversation itself (mobile chat) names it in a start file (core/start.mjs),
// which every SessionStart part reads (none removes it: they run in any order). After a
// compaction Codex keeps what the user said, so no recent exchanges are added.
const part = process.argv[2];
// What was set right on the way (a broken record moved aside) goes with the output.
const out = (text, event = 'SessionStart', tail = '') => {
  text = [text, ...takeNotices(), tail].filter(Boolean).join('\n\n');
  if (text) console.log(hookOutput(event, { additionalContext: text }));
};
let event = null;
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  event = input.hook_event_name;
  const project = input.cwd || process.env.CLAUDE_PROJECT_DIR;
  const source = input.source || 'startup',
    id = input.session_id;
  const quiet = source === 'resume' || source === 'fork';
  if (input.hook_event_name === 'SubagentStart' && part === 'subagent') out(SUBAGENT_NOTICE, 'SubagentStart');
  else if (input.hook_event_name === 'UserPromptSubmit' && part === 'inbox' && id && project && !input.agent_id) {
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
    // Given first, then removed from the inbox (threads.mjs take).
    const waiting = take(project, id);
    const lost = waiting.broken.length
      ? [
          `head-context: 이 대화로 온 메시지 ${waiting.broken.length}개를 읽을 수 없어 전하지 못하고 따로 두었습니다: ${waiting.broken.join(', ')}`,
        ]
      : [];
    const given = [...waiting.messages.map(asMessage), ...lost, ...takeNotices()].join('\n\n');
    if (given) fs.writeSync(1, `${hookOutput('UserPromptSubmit', { additionalContext: given })}\n`);
    waiting.done();
  } else if (
    input.hook_event_name === 'SessionStart' &&
    part !== 'core' &&
    part !== 'instructions' &&
    runtimeProblem()
  ) {
    // An older Node cannot read the work session: one line says why (the core and the guide still go in).
    if (part === 'session') out(runtimeProblem());
  } else if (input.hook_event_name === 'SessionStart' && id && project) {
    const store = sessions(project, { host: 'codex' });
    // A bad start file is told once (by the session part); the conversation starts without it.
    let request = null,
      startProblem = '';
    if (source === 'startup' || source === 'clear')
      try {
        request = readStart(project, id, 'codex');
      } catch (error) {
        startProblem = `head-context: 시작 파일을 쓰지 못했습니다: ${error.message}`;
      }
    const where = {
      conversation_id: id,
      session_name: process.env.HEAD_CONTEXT_SESSION || request?.session,
      session_branch: request?.branch,
      origins: request?.previous ? [{ conversation_id: request.previous, kind: 'clear' }] : [],
    };
    if (part === 'session') {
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
      const place = store.start({ ...where, info: { transcript_path: input.transcript_path } });
      let first = '';
      try {
        refreshCore(project);
        if (source === 'startup' || source === 'clear') first = guide(project, { host: 'codex' });
      } catch (error) {
        console.error(`head-context: ${error.message}`);
      }
      if (!quiet) {
        const parts = place ? store.parts(place) : null;
        const head = parts ? parts.head : UNCONNECTED;
        out([startProblem, head, first].filter(Boolean).join('\n\n'));
      }
    } else if (part === 'recovery') {
      if (source === 'compact' && !input.agent_id)
        out(
          store.recovery({
            place: store.locate(where),
            source: 'compact',
            starts: [{ id, transcript: input.transcript_path }],
          }),
        );
      else if (request?.previous && !input.agent_id) {
        const place = store.locate(where);
        if (place) {
          const before = request.previous;
          const block = store.recovery({
            place,
            source: 'clear',
            starts: [{ id, transcript: input.transcript_path }, { id: before }],
          });
          const file = store.connection(before)?.transcript_path || registered(before)?.transcript_path || null;
          out([block, recentPart(file, { timeZone: locations(project).timezone })].filter(Boolean).join('\n\n'));
        }
      }
    } else if (quiet) {
      // nothing
    } else if (part === 'core') out(coreParts(project)[0] || '');
    else if (part === 'instructions') out(instructionsFor('codex'));
    else if (part === 'context') {
      const place = store.locate(where);
      if (place) out(store.parts(place, { budget: HOOK_BUDGET }).context);
    }
  }
} catch (error) {
  console.error(`head-context: ${error.message}`);
  // Hook failures never block a conversation; one that would have added to it says so instead.
  if (event === 'SessionStart' || event === 'UserPromptSubmit' || event === 'SubagentStart')
    out(`head-context: 이 훅(${part || event})이 작업 맥락을 넣지 못했습니다: ${error.message}`, event);
}
