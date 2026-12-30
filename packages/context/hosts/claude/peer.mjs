import { liveConversations } from './process.mjs';
import { deliverToClaude, NotThereError } from './deliver.mjs';
import { resumeOrQueue, turnHeld, queueFor } from '../../core/app-turn.mjs';
import { localState, refusal, wakesByTurn } from '../../core/conversation-state.mjs';
// Claude Code as another app sees it: its live conversations of a project, and a message to
// one of them (claude:<conversation id>, or the uds:<socket> address). A send answers 'sent':
// Claude Code gives no receipt. With the project known and a claude:<id> address:
//   - a command-line turn of ours runs on it now: the message waits in its inbox for the next
//     turn ('queued'); the `claude -p` we run has an inbox socket too, but its turn is one prompt;
//   - not running: one closed or replaced is refused; one a command-line turn wakes (core/conversation-state.mjs
//     wakesByTurn) gets it so ('resumed', core/app-turn.mjs); any other is refused, and the refusal says what became
//     of it. resume: false never takes that branch (a runner handing on).
export const claudePeer = {
  host: 'claude',
  live: liveConversations,
  accepts: (target) => target.startsWith('claude:') || target.startsWith('uds:'),
  async send(target, text, { project, from, fromName, resume = true } = {}) {
    const id = /^claude:([A-Za-z0-9_-]+)$/.exec(target)?.[1] || null;
    if (project && id && turnHeld(project, 'claude', id)) {
      queueFor('claude')(project, id, { from, from_name: fromName, text });
      return 'queued';
    }
    try {
      await deliverToClaude(target, text, { from, fromName });
    } catch (error) {
      if (!(error instanceof NotThereError)) throw error;
      if (!project || !id) throw new Error(`받는 Claude 대화가 지금 실행 중이 아닙니다: ${target}`);
      const fact = localState(project, 'claude', id),
        over = fact.state === 'closed' || fact.state === 'moved';
      if (resume && !over && wakesByTurn(project, 'claude', id)) {
        const how = resumeOrQueue(project, 'claude', id, { from, from_name: fromName, text });
        if (how) return how;
      }
      throw new Error(await refusal(project, { host: 'claude', id, fact, from }));
    }
    return 'sent';
  },
};
