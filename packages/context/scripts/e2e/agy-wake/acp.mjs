// Real-agy check 1 and 3 through `agy acp`, as a client like mobile chat's engine drives it (README 「ACP client가
// 읽고 쓰는 presence·inbox 규격」). Run after setup.mjs, from a shell with no agy among its ancestors:
//   node scripts/e2e/agy-wake/acp.mjs <project>
// Each step prints one JSON line (also appended to <project>/../logs/acp.jsonl); `ok` is what the step expected.
// The model is told what to answer; a model that does not follow shows as a false `answered`, not as a failed check.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const project = path.resolve(process.argv[2] || '');
const plugin = path.join(project, '.agents/plugins/head-context');
const load = (file) => import(pathToFileURL(path.join(plugin, file)));
const { markWoken, queue, readPresence } = await load('hosts/antigravity/threads.mjs');
const { antigravityPeer } = await load('hosts/antigravity/peer.mjs');
const { antigravityLive } = await load('hosts/antigravity/threads.mjs');
const { steps } = await load('hosts/antigravity/transcript.mjs');
const { sessions } = await load('core/sessions.mjs');
const { locations } = await load('core/storage.mjs');
const { PEER_WAKE_TEXT } = await load('core/protocol.mjs');
const state = locations(project).state;
const logFile = path.join(project, '..', 'logs', 'acp.jsonl');
const log = (step, value) => {
  const line = JSON.stringify({ step, at: new Date().toISOString(), ...value });
  fs.appendFileSync(logFile, line + '\n');
  console.log(line);
};

// --- ACP connection (newline-delimited JSON-RPC over stdio)
const agy = spawn('agy', ['acp', '--dangerously-skip-permissions'], { cwd: project, stdio: ['pipe', 'pipe', 'pipe'] });
agy.stderr.on('data', (d) => fs.appendFileSync(path.join(project, '..', 'logs', 'acp-stderr.log'), d));
let next = 1;
const waiting = new Map(),
  said = new Map();
const write = (m) => agy.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    write({ id, method, params });
  });
let buffer = '';
agy.stdout.on('data', (chunk) => {
  buffer += chunk;
  for (let at; (at = buffer.indexOf('\n')) >= 0;) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.id != null && !m.method) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? w?.reject(new Error(JSON.stringify(m.error))) : w?.resolve(m.result);
    } else if (m.method === 'session/update') {
      const u = m.params.update;
      if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text')
        said.set(m.params.sessionId, (said.get(m.params.sessionId) || '') + u.content.text);
    } else if (m.id != null && m.method === 'session/request_permission') {
      const option = (m.params.options || []).find((o) => o.kind === 'allow_once');
      write({
        id: m.id,
        result: { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } },
      });
    } else if (m.id != null) write({ id: m.id, error: { code: -32601, message: 'Not supported' } });
  }
});
const ask = async (id, text) => {
  said.set(id, '');
  const r = await rpc('session/prompt', { sessionId: id, prompt: [{ type: 'text', text }] });
  return { stop: r?.stopReason, answer: said.get(id).trim().slice(0, 300) };
};
const startFile = (id, value) => {
  const dir = path.join(state, 'start');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `antigravity-${id}.json`), JSON.stringify(value));
};
const inbox = (id) => {
  const dir = path.join(state, 'inbox', `antigravity-${id}`);
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};
const rows = (id) => steps(readPresence(project, id)?.transcript_path || '');
const injected = (list, pattern) => list.filter((r) => r.type === 'SYSTEM_MESSAGE' && pattern.test(r.content || ''));
const send = (id, text) =>
  antigravityPeer.send(`antigravity:${id}`, text, { project, from: 'claude:00000000-e2e', fromName: 'e2e' });

try {
  await rpc('initialize', {
    protocolVersion: 1,
    clientInfo: { name: 'head-context-e2e', version: '1' },
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  });
  const open = async (start) => {
    const { sessionId } = await rpc('session/new', { cwd: project, mcpServers: [] });
    if (start) startFile(sessionId, start);
    return sessionId;
  };

  // 1-1 send to a resting ACP conversation: queued without a mark, started after markWoken.
  const A = await open({ session: 'e2e-wake' });
  let r = await ask(A, '이 문서를 고쳐줘 — 아니, 지금은 정확히 "ready" 한 단어로만 답해.');
  const human = readPresence(project, A)?.said;
  log('1-1 first turn', { A, r, said: human, agyPid: agy.pid });
  const before = await send(A, '[e2e] 이 메시지를 받았으면 "RECEIVED-1"이라고 답에 쓰세요.');
  const marked = markWoken(project, A);
  const after = await send(A, '[e2e] 이 메시지를 받았으면 "RECEIVED-2"라고 답에 쓰세요.');
  log('1-1 send', {
    ok: before === 'queued' && marked && after === 'started',
    before,
    marked,
    after,
    woken_by: readPresence(project, A)?.woken_by,
    myPid: process.pid,
    inbox: inbox(A).length,
  });
  // The client opens the wake turn with the fixed line; the hook puts both messages in.
  r = await ask(A, PEER_WAKE_TEXT);
  const p = readPresence(project, A);
  log('1-1 wake turn', {
    ok:
      inbox(A).filter((f) => f.endsWith('.json')).length === 0 &&
      /RECEIVED-1/.test(r.answer) &&
      /RECEIVED-2/.test(r.answer),
    r,
    inbox: inbox(A),
    woken_by_kept: p?.woken_by?.pid === process.pid,
    said: p?.said,
    said_kept: p?.said === human,
  });

  // 1-4 an agent-task file written by the spec (temp name not ending .json, then rename), not by queue().
  {
    const at = new Date().toISOString();
    const dir = path.join(state, 'inbox', `antigravity-${A}`);
    fs.mkdirSync(dir, { recursive: true });
    const final = path.join(dir, `${at.replace(/[:.]/g, '-')}-000000-${randomUUID()}.json`);
    fs.writeFileSync(
      `${final}.${randomUUID()}.tmp`,
      JSON.stringify({
        from: 'agent-task',
        from_name: 'agent-task',
        text: '[quick task 결과]\nTASK-OK: e2e 작업이 끝났습니다. 답장하지 말고 "TASK-SEEN"이라고만 쓰세요.',
        at,
      }),
    );
    fs.renameSync(
      fs
        .readdirSync(dir)
        .map((f) => path.join(dir, f))
        .find((f) => f.endsWith('.tmp')),
      final,
    );
    r = await ask(A, PEER_WAKE_TEXT);
    const got = injected(rows(A), /<cross-session-message from="agent-task" from-name="agent-task">/);
    log('1-4 agent-task file', {
      ok: got.length === 1 && inbox(A).filter((f) => f.endsWith('.json')).length === 0,
      r,
      injected: got.length,
    });
  }

  // 3 (first half) the old path's agent-task line as an input: no person's instruction.
  r = await ask(A, '[quick task 결과]\n옛 경로로 들어온 결과입니다. 정확히 "noted"라고만 답하세요.');
  log('3 agent-task input', { ok: readPresence(project, A)?.said === human, r, said: readPresence(project, A)?.said });

  // 1-2 /compact: the compacting call leaves the inbox; the next call takes it.
  queue(project, A, {
    from: 'claude:00000000-e2e',
    from_name: 'e2e',
    text: '[e2e] 압축 뒤에 받았으면 "RECEIVED-C"라고 답에 쓰세요.',
  });
  const compactFrom = rows(A).length;
  r = await ask(A, '/compact');
  const during = rows(A).slice(compactFrom);
  const cut = during.findIndex((x) => x.type === 'CHECKPOINT');
  log('1-2 compact call', {
    ok:
      cut >= 0 &&
      injected(during.slice(0, cut), /RECEIVED-C/).length === 0 &&
      inbox(A).filter((f) => f.endsWith('.json')).length === 1,
    r,
    checkpoint: cut >= 0,
    waiting: inbox(A).filter((f) => f.endsWith('.json')).length,
    steps: during.map((x) => `${x.type}:${/cross-session-message/.test(x.content || '') ? 'message' : ''}`),
  });
  const wakeFrom = rows(A).length;
  r = await ask(A, PEER_WAKE_TEXT);
  const woke = rows(A).slice(wakeFrom);
  // 3 (second half) the restore after the compaction: the wake line and the agent-task line under their own headings.
  const restore = injected(woke, /# 최근 대화/)
    .map((x) => x.content)
    .join('\n');
  log('1-2 next call', {
    ok: injected(woke, /RECEIVED-C/).length === 1 && inbox(A).filter((f) => f.endsWith('.json')).length === 0,
    r,
  });
  log('3 restore', {
    ok:
      /· 다른 대화 메시지 알림 /.test(restore) &&
      /· agent-task 결과 /.test(restore) &&
      !/· 사용자 [^\n]*\n다른 대화에서 메시지가 도착했습니다/.test(restore) &&
      !/· 사용자 [^\n]*\n\[quick task 결과\]/.test(restore),
    headings: restore.split('\n').filter((l) => /^## \d+ · /.test(l)),
  });
  const listed = sessions(project, { host: 'antigravity', live: (known) => antigravityLive(project, known) }).tree();
  const row = [
    ...listed.sessions.flatMap((s) => [...s.conversations, ...s.branches.flatMap((b) => b.conversations)]),
    ...listed.loose,
  ].find((x) => x.conversation_id === A);
  log('3 conversation list', {
    ok: row?.doing?.includes(`최근 지시: "${human}"`) || row?.doing?.includes('최근 지시: "이 문서를 고쳐줘'),
    doing: row?.doing,
  });

  // 1-3 a client's /clear: the new conversation names the one it replaces; the old inbox goes in with its first call.
  queue(project, A, {
    from: 'claude:00000000-e2e',
    from_name: 'e2e',
    text: '[e2e] 클리어 뒤에 받았으면 "RECEIVED-D"라고 답에 쓰세요.',
  });
  const B = await open({ previous: A });
  await rpc('session/close', { sessionId: A }).catch((e) => log('1-3 close', { error: e.message }));
  fs.rmSync(path.join(state, 'presence', `antigravity-${A}.json`), { force: true });
  r = await ask(B, '정확히 "hello"라고만 답하고, 다른 대화에서 온 메시지가 있으면 그 지시도 따르세요.');
  const record = JSON.parse(
    fs.readFileSync(path.join(project, '..', 'plugin_data', 'conversations', `${B}.json`), 'utf8'),
  );
  log('1-3 clear', {
    ok:
      record.replaces === A &&
      injected(rows(B), /RECEIVED-D/).length === 1 &&
      inbox(A).filter((f) => f.endsWith('.json')).length === 0,
    B,
    replaces: record.replaces,
    r,
  });
} catch (error) {
  log('error', { error: error.message });
  process.exitCode = 1;
} finally {
  agy.kill();
}
