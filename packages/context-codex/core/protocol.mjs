// The forms every app wrapper writes the same way, so that one app's conversation reads what
// another's wrote:
//   envelope   — a message from another conversation, as Claude Code's own SendMessage
//                hands it over: <cross-session-message from="…" from-name="…">.
//   hookOutput — what a hook prints to add to a conversation; Claude Code and Codex read the
//                same hookSpecificOutput object.
//   PEER_WAKE_TEXT, AGENT_TASK_HEADS — the inputs an Antigravity ACP client puts in by itself: the line
//                of the turn it opens to wake a resting conversation (the message goes in by the hook),
//                and the first line of an agent-task result. README 「ACP client가 읽고 쓰는 presence·inbox
//                규격」 is the source both this plugin and such a client copy letter for letter.
const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export const envelope = ({ from, fromName, text }) =>
  `<cross-session-message from="${attr(from)}"${fromName ? ` from-name="${attr(fromName)}"` : ''}>\n${text}\n</cross-session-message>`;
export const hookOutput = (event, fields) =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: event, ...fields } });
export const PEER_WAKE_TEXT = '다른 대화에서 메시지가 도착했습니다.';
export const AGENT_TASK_HEADS = ['[quick task 결과]', '[포크 결과]', '[작업 알림]'];
