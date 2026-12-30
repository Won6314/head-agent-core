import { serve } from '../../core/mcp.mjs';
import { registered, callerOf } from './register.mjs';
import { antigravityLive } from './threads.mjs';
import { antigravityPeer } from './peer.mjs';
import { sessionIdForSocket } from '../claude/process.mjs';
import { resolveMovedAddress, movedSend, movedText } from '../../core/tf.mjs';

export function serveAntigravity({ peers = [] } = {}) {
  return serve({
    host: 'antigravity',
    projectOf: (request) => registered(callerOf(request).conversation)?.cwd || null,
    conversationOf: (request) => callerOf(request).conversation,
    agentOf: (request) => callerOf(request).agent,
    options: (dir) => ({
      live: (known) => antigravityLive(dir, known),
      peers: peers.map((p) => ({ host: p.host, live: (known) => p.live(dir, known) })),
    }),
    tools: [
      {
        definition: {
          name: 'send',
          description:
            '다른 대화에 보냅니다. threadId는 conversations의 보낼 곳 그대로. Antigravity의 delivery는 started(그 대화를 쥔 ACP client가 깨우기를 맡았거나, 깨우기 등록을 마친 터미널 대화를 바로 깨움; 일하는 중이면 다음 단계에서 받음), queued(다음 입력 때 받음; 깨우는 client가 없는 ACP 대화·등록 안 된 터미널 대화·화면에서 떠난 대화·데스크톱 앱·깨우기 실패 포함)입니다. started는 처리가 끝났다는 확인이 아닙니다. 받는 대화가 터미널에서 돌다 끝나 있으면 그 앱 명령줄로 한 턴 이어 돌려 넣고 resumed(이어 돌림을 띄움; 넣지 못하면 이 대화로 알림과 원문이 옴)로 답합니다.',
          inputSchema: {
            type: 'object',
            properties: { threadId: { type: 'string' }, prompt: { type: 'string' } },
            required: ['threadId', 'prompt'],
            additionalProperties: false,
          },
        },
        async call({ project, args, conversation_id }) {
          const { threadId, prompt } = args;
          if (typeof threadId !== 'string' || typeof prompt !== 'string' || !prompt.trim())
            throw new Error('threadId와 비어 있지 않은 prompt가 필요합니다.');
          const rawTarget = threadId.trim(),
            from = `antigravity:${conversation_id}`;
          // An address whose TF place another conversation took over is sent to at the new one; of a track that has none
          // now, to its manager.
          const claudeId = rawTarget.startsWith('uds:') ? sessionIdForSocket(rawTarget.slice(4)) : null;
          const moved = resolveMovedAddress(project, claudeId ? `claude:${claudeId}` : rawTarget, { from });
          const target = moved.redirected ? moved.to : rawTarget;
          if (target === from) throw new Error('이 대화 자신에게는 보낼 수 없습니다.');
          const peer = [antigravityPeer, ...peers].find((p) => p.accepts?.(target));
          if (!peer) throw new Error(`보낼 곳을 알 수 없습니다: ${target}`);
          return JSON.stringify({
            threadId: target,
            delivery: await movedSend(moved, () => peer.send(target, movedText(moved, prompt), { project, from })),
            ...(moved.redirected ? { redirected_from: rawTarget, note: moved.note } : {}),
          });
        },
      },
    ],
  });
}
