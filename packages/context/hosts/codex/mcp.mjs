import { serve } from '../../core/mcp.mjs';
import { registered, callerOf } from './register.mjs';
import { remembered } from './trust.mjs';
import { codexLive, readPresence } from './threads.mjs';
import { deliverToCodex } from './deliver.mjs';
import { sessionIdForSocket } from '../claude/process.mjs';
import { resolveMovedAddress, movedSend, movedText } from '../../core/tf.mjs';
import { ID_RE } from '../../core/storage.mjs';
// Codex names the conversation on every tool call (_meta.threadId); its folder is what the
// start hook registered for it. With no register the call stops with why (trust.mjs): a project
// from the environment is not evidence of this conversation's project.
// A task a conversation spawned is never registered itself: its conversation's folder is used.
const projectOf = (request) => registered(callerOf(request).conversation)?.cwd || null;

// send: Codex's own send_message_to_thread reaches Codex conversations only, and it cannot be
// turned off from a plugin; this one reaches the other apps' conversations too (a peer that
// accepts the address). Its arguments are shaped like Codex's own (threadId, prompt). The
// answer comes back as a message to this conversation (codex:<its id>), as a Claude
// conversation's does. An address whose TF place another conversation took over is sent to at the new one, and the
// answer says so (core/tf.mjs resolveMovedAddress).
const lookupOf = (target) => {
  if (target.startsWith('uds:')) {
    const id = sessionIdForSocket(target.slice(4));
    return id ? `claude:${id}` : target;
  }
  return ID_RE.test(target) ? `codex:${target}` : target;
};
const sendTool = (peers) => ({
  definition: {
    name: 'send',
    description:
      '다른 대화에 메시지를 보냅니다. Claude Code·Codex·Antigravity 대화로 갑니다. threadId에는 대화 목록(conversations)의 보낼 곳(claude:<ID>, codex:<ID>, antigravity:<ID>)을 그대로 줍니다. 받는 대화가 쉬고 있으면 깨어나서 읽습니다(Codex 데스크톱 앱 대화는 앱이 그 대화를 들고 있으면 몇 초 안에, 아니면 그 대화를 열 때 받고, 창 안에서 엔진이 도는 Codex 대화는 다음 입력 때 받습니다). Antigravity는 깨우기 등록을 마친 터미널 대화를 바로 깨우고, ACP 대화는 그 대화를 쥔 client가 깨우며, 일하는 중이면 다음 단계에서 받습니다. 깨우는 client가 없는 ACP 대화, 등록 안 된 터미널 대화, 화면에서 떠난 대화, 데스크톱 앱, 깨우기 실패는 다음 입력 때 받습니다. 받는 대화의 답은 이 대화(codex:<이 대화 ID>)로 따로 옵니다. 결과의 delivery는 started(바로 깨움; 처리가 끝났다는 확인은 아님), app-queued(앱 대기열에 넣음), queued(다음 입력 때 받음), sent(Claude 대화로 보냄. 받았다는 확인은 오지 않음)입니다. 받는 대화가 터미널에서 돌다 끝나 있으면 그 앱 명령줄로 한 턴 이어 돌려 넣고 resumed(이어 돌림을 띄움; 넣지 못하면 이 대화로 알림과 원문이 옴)로 답합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: '받는 대화. 대화 목록의 보낼 곳 그대로.' },
        prompt: { type: 'string', description: '보낼 말' },
      },
      required: ['threadId', 'prompt'],
      additionalProperties: false,
    },
  },
  async call({ project, args, conversation_id }) {
    const { threadId, prompt } = args;
    if (typeof threadId !== 'string' || typeof prompt !== 'string' || !threadId.trim())
      throw new Error('threadId와 prompt가 필요합니다.');
    if (!prompt.trim()) throw new Error('prompt가 비어 있습니다.');
    if (!conversation_id) throw new Error('어느 대화가 보내는지 알 수 없습니다. Codex 창을 새로 열어 주세요.');
    const from = `codex:${conversation_id}`,
      fromName = readPresence(project, conversation_id)?.title;
    const rawTarget = threadId.trim();
    const moved = resolveMovedAddress(project, lookupOf(rawTarget), { from });
    const target = moved.redirected ? moved.to : rawTarget;
    const told = moved.redirected ? { redirected_from: rawTarget, note: moved.note } : {};
    const said = movedText(moved, prompt);
    if (target === from) throw new Error('이 대화 자신에게는 보낼 수 없습니다.');
    const peer = peers.find((p) => p.accepts?.(target));
    if (peer)
      return JSON.stringify({
        threadId: target,
        delivery: await movedSend(moved, () => peer.send(target, said, { project, from, fromName })),
        ...told,
      });
    const id = target.startsWith('codex:') ? target.slice(6) : target;
    if (!ID_RE.test(id))
      throw new Error(`보낼 곳을 알 수 없습니다: ${target}. 대화 목록(conversations)의 보낼 곳을 그대로 주세요.`);
    if (id === conversation_id) throw new Error('이 대화 자신에게는 보낼 수 없습니다.');
    const how = await movedSend(moved, () => deliverToCodex(project, id, said, { from, fromName }));
    return JSON.stringify({ threadId: `codex:${id}`, delivery: how, ...told });
  },
});
// The Codex tool server. peers: the other apps whose conversations the list holds beside this
// project's own and send reaches ({ host, live(project, known), accepts, send }); the entry
// (scripts/codex-mcp.mjs) gives them.
export function serveCodex({ peers = [] } = {}) {
  return serve({
    projectOf,
    unknownProject: remembered(),
    host: 'codex',
    conversationOf: (request) => callerOf(request).conversation || request.params?.arguments?.conversation_id,
    agentOf: (request) => callerOf(request).agent,
    options: (dir) => ({
      live: (known) => codexLive(dir, known),
      peers: peers.map((p) => ({ host: p.host, live: (known) => p.live(dir, known) })),
    }),
    tools: [sendTool(peers)],
  });
}
