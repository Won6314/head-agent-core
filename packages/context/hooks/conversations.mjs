// Claude Code side of messages to Codex, Antigravity and Claude conversations by their list
// address. The model keeps its own SendMessage; a message addressed codex:<thread id>,
// antigravity:<id> or claude:<id> (the addresses conversations and the TF script give) goes
// through the plugin's relay instead of a Claude inbox, and the send answers as delivered. A
// claude:<id> conversation that ran in a terminal and has ended gets it by one command-line turn.
// A uds:<socket> address (a running Claude conversation in the list) is asked of the relay too: when that
// conversation's managed TF place was taken over by another one, the relay sends it there and its answer stands, a
// failed delivery included (the old conversation never gets it instead). When it did not move ({passthrough}), or
// the relay gave no answer, the host sends it as ever. Everything else goes on as the host sends it.
// The host takes only {isDelivered: true} for a send that worked: that the message went to a new address is in the
// relay's output (note), not told to the model.
// The module has no Node of its own: the relay script does the work (scripts/relay.mjs).
const PEER = /^(codex|antigravity|claude):/;
const SOCKET = /^uds:/;
const appName = (to) =>
  String(to).startsWith('antigravity:') ? 'Antigravity' : /^(claude|uds):/.test(String(to)) ? 'Claude' : 'Codex';
export function register(on) {
  on('session.send', async ($, e, next) => {
    if (typeof e.to !== 'string' || !(PEER.test(e.to) || SOCKET.test(e.to))) return next(e);
    const [project, id] = await Promise.all([$.session.root(), $.session.id()]);
    const run = await $.process.run(['node', `${$.plugin.root}/scripts/relay.mjs`, project, e.to, `claude:${id}`], {
      stdin: e.text,
      timeoutMs: 60000,
    });
    let answer = null;
    try {
      answer = JSON.parse(run.stdout.trim().split('\n').pop() || 'null');
    } catch {
      answer = null;
    }
    if (SOCKET.test(e.to) && typeof answer?.delivered !== 'boolean') return next(e);
    if (answer?.delivered) return { isDelivered: true };
    return {
      isDelivered: false,
      reason:
        answer?.reason ||
        `${appName(e.to)}로 보내지 못했습니다${run.stderr ? `: ${run.stderr.trim().split('\n')[0]}` : ''}`,
    };
  }).catch(($, e, next) =>
    next.called || !PEER.test(String(e.to))
      ? next(e)
      : {
          isDelivered: false,
          reason: `${appName(e.to)}로 보내는 중 플러그인 오류가 났습니다`,
        },
  );
}
