// Claude Code side of messages to Codex, Antigravity and Claude conversations by their list
// address. The model keeps its own SendMessage; a message addressed codex:<thread id>,
// antigravity:<id> or claude:<id> (the addresses conversations and the TF script give) goes
// through the plugin's relay instead of a Claude inbox, and the send answers as delivered. A
// claude:<id> conversation that ran in a terminal and has ended gets it by one command-line turn.
// Everything else goes on as the host sends it.
// The module has no Node of its own: the relay script does the work (scripts/relay.mjs).
const PEER = /^(codex|antigravity|claude):/;
const appName = (to) =>
  String(to).startsWith('antigravity:') ? 'Antigravity' : String(to).startsWith('claude:') ? 'Claude' : 'Codex';
export function register(on) {
  on('session.send', async ($, e, next) => {
    if (typeof e.to !== 'string' || !PEER.test(e.to)) return next(e);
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
