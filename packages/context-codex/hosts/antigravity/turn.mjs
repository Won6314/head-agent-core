import { antigravityAlive } from './process.mjs';

// Antigravity for the command-line turn (core/app-turn.mjs). A conversation run from a terminal is
// one its presence says ran in a terminal agy or `agy -p` (presence run, process.mjs runOf); ACP,
// remote agents and a presence without run (written before run existed) are an app's.
export const isTerminal = (presence) => presence?.run === 'terminal' || presence?.run === 'print';
export const ended = (presence) => !antigravityAlive(presence);
const skip = (full) => (full ? ['--dangerously-skip-permissions'] : []);
// model, effort (0.10.5): a TF member's chosen model and reasoning effort, on its first turn and every resumed one.
const chosen = ({ model, effort }) => [...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])];
export const newArgs = ({ prompt, permission, model, effort }) => [
  '-p',
  prompt,
  '--output-format',
  'json',
  ...skip(permission !== 'project'),
  ...chosen({ model, effort }),
];
export const resumeArgs = ({ id, message, full, model, effort }) => [
  '-p',
  message,
  '--conversation',
  id,
  '--output-format',
  'json',
  ...skip(full),
  ...chosen({ model, effort }),
];
// `agy -p --output-format json`: {conversation_id, status, response, denied_actions, ...}. A denied
// tool still reports SUCCESS with an empty response.
export function parse(stdout, stderr, code) {
  let answer = null;
  const text = String(stdout || '').trim();
  try {
    answer = JSON.parse(text);
  } catch {
    for (const l of text.split('\n').reverse())
      try {
        answer = JSON.parse(l);
        break;
      } catch {
        /* not the answer */
      }
  }
  const error = (stderr || '').trim().split('\n').filter(Boolean).pop() || `종료 코드 ${code}`;
  if (!answer || typeof answer !== 'object') return { id: null, ok: false, error };
  const id = answer.conversation_id || null;
  if (code !== 0 || answer.status !== 'SUCCESS')
    return { id, ok: false, error: String(answer.error || answer.status || error) };
  const denied = Array.isArray(answer.denied_actions) && answer.denied_actions.length > 0;
  const empty = !String(answer.response || '').trim();
  return {
    id,
    ok: true,
    denied: denied || empty,
    error: denied ? `권한 거절: ${JSON.stringify(answer.denied_actions)}` : empty ? '빈 응답' : null,
  };
}
