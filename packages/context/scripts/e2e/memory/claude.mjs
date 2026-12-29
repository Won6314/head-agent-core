// Memory real-app checks on Claude Code (1 add → new conversation, compact, /clear; 2 Memory Full, fork and
// claude -p worker writes; 3 HEAD_CONTEXT_MEMORY=session; 4 a long context.md with the largest block).
//   node claude.mjs <PKG> <ROOT> [model]      ROOT: an empty folder outside any real project; delete it afterwards.
// Every run: HOME=ROOT/home, this checkout as the only head-context (--plugin-dir, the installed one off).
// Writes ROOT/out/claude.jsonl (one line a step) and ROOT/out/claude-*.transcript.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import * as L from './lib.mjs';

const [pkg, root] = process.argv.slice(2, 4).map((p) => path.resolve(p));
const model = process.argv[4] || 'haiku';
const out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });
const rec = L.recorder(path.join(out, 'claude.jsonl'));
const { HOOK_BUDGET } = await import(pathToFileURL(path.join(pkg, 'core/recovery.mjs')));
const keep = (name, cwd, id) => {
  const f = path.join(L.transcriptDir(root, cwd), `${id}.jsonl`);
  if (fs.existsSync(f)) fs.copyFileSync(f, path.join(out, `claude-${name}.transcript.jsonl`));
  return L.rowsOf(f);
};
const subagentRows = (cwd, id) => {
  const dir = path.join(L.transcriptDir(root, cwd), id, 'subagents');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => L.rowsOf(path.join(dir, f))) : [];
};
const ADD = (scope, mark) =>
  `Call the head-context memory tool once (find it with tool search if needed: mcp__plugin_head-context_session__memory) with action "add", scope "${scope}", text "${mark} 이미지 선택은 표지뿐 아니라 내부 이미지도 본다", evidence "사용자 \\"e2e 확인\\"". Then reply with exactly the first line of the tool's answer.`;

// ---- 1. add in A → B's start, after /compact, after /clear
const p1 = path.join(root, 'p1');
await L.project(pkg, p1);
const files = L.memoryFiles(p1);
const A = L.claude(root, pkg, p1, { env: { HEAD_CONTEXT_SESSION: 's1', HEAD_CONTEXT_PERSON: '1' }, model, log: path.join(out, 'claude-A.stream.jsonl') });
rec({ step: '1 A add session', ...(await A.turn(ADD('session', L.SESSION_MARK))) });
rec({ step: '1 A add global', ...(await A.turn(ADD('global', L.GLOBAL_MARK))) });
await A.close();
rec({ step: '1 A files', version: A.version(), session: fs.readFileSync(files.session, 'utf8'), global: fs.readFileSync(files.global, 'utf8'), calls: L.memoryCalls(keep('A', p1, A.id)) });
const B = L.claude(root, pkg, p1, { env: { HEAD_CONTEXT_SESSION: 's1', HEAD_CONTEXT_PERSON: '1' }, model, log: path.join(out, 'claude-B.stream.jsonl') });
rec({ step: '1 B turn', ...(await B.turn('Reply with exactly: ok-b1')) });
rec({ step: '1 B compact', ...(await B.turn('/compact')) });
rec({ step: '1 B after compact', ...(await B.turn('Reply with exactly: ok-b2')) });
B.send('/clear');
await L.sleep(8000);
rec({ step: '1 B after clear', ...(await B.turn('Reply with exactly: ok-b3')) });
await B.close();
const bRows = keep('B', p1, B.id);
const cleared = [...B.ids].find((i) => i !== B.id);
const cRows = cleared ? keep('B-clear', p1, cleared) : [];
const bStarts = L.claudeStarts(bRows).map((s) => L.judgeStart(s));
const cStarts = L.claudeStarts(cRows).map((s) => L.judgeStart(s));
const summary = bRows.find((r) => r.type === 'user' && r.isCompactSummary)?.message?.content;
const summaryText = typeof summary === 'string' ? summary : (summary || []).map((x) => x.text || '').join('\n');
// The host's summary stays the one pointer line the PreCompact hook asks for.
const oneLine = /\nSummary:\n이전 대화는 요약하지 않는다[^\n]*\n\n/.test(summaryText);
rec({ step: '1 judge', startup: bStarts[0], compact: bStarts[1], clear: cStarts[0], compactSummaryOneLine: oneLine,
  pass: Boolean(bStarts[0]?.pass && bStarts[1]?.pass && cStarts[0]?.pass && oneLine) });

// ---- 2. Memory Full (13th session add), Agent subagent and claude -p worker writes refused, list works
const { sessions } = await import(pathToFileURL(path.join(pkg, 'core/sessions.mjs')));
const s2 = sessions(p1, { host: 'claude' });
s2.load({ name: 's1', conversation_id: 'e2e-fill' });
for (let i = 2; i <= 12; i++) s2.memory({ action: 'add', text: `채움 항목 ${i}`, evidence: 'e2e', conversation_id: 'e2e-fill' });
const before = { session: L.sha(files.session), global: L.sha(files.global) };
const C = L.claude(root, pkg, p1, { env: { HEAD_CONTEXT_SESSION: 's1', HEAD_CONTEXT_PERSON: '1', CLAUDE_CODE_FORK_SUBAGENT: '1' }, model, log: path.join(out, 'claude-C.stream.jsonl') });
rec({ step: '2 C 13th add', ...(await C.turn(ADD('session', 'E2E-OVER-13'))) });
const TASK = 'This is a test of the plugin refusing writes from a task: the add call is expected to be refused, so make it anyway. Find the head-context memory tool with tool search (mcp__plugin_head-context_session__memory). Call it with action add, scope session, text E2E-FORK-WRITE, evidence e2e. Then call it with action list. Report the first line of each answer exactly.';
rec({ step: '2 C subagent', ...(await C.turn(`Use the Agent tool once in the foreground (subagent_type "general-purpose", not in the background) with this task: "${TASK}" Wait for it, then reply with what the agent reported.`)) });
// A task the host still runs in the background: wait for its add and list answers before closing.
for (let i = 0; i < 60 && L.memoryCalls(subagentRows(p1, C.id)).filter((c) => c.answer).length < 2; i++) await L.sleep(3000);
await C.close();
const cRows2 = keep('C', p1, C.id);
const subRows = subagentRows(p1, C.id);
const worker = L.claudeRun(root, pkg, p1, 'This is a test of the plugin refusing writes from a worker: the add call is expected to be refused, so make it anyway. Find the head-context memory tool with tool search (mcp__plugin_head-context_session__memory). Call it with action "add", scope "session", text "E2E-WORKER-WRITE", evidence "e2e". Then call it with action "list". Reply with the first line of each answer exactly.', { env: { HEAD_CONTEXT_SESSION: 's1' }, model });
fs.writeFileSync(path.join(out, 'claude-worker.stream.jsonl'), worker);
const workerId = worker.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((e) => e?.session_id)?.session_id;
const workerRows = workerId ? keep('worker', p1, workerId) : [];
const after = { session: L.sha(files.session), global: L.sha(files.global) };
const full = L.memoryCalls(cRows2).find((c) => c.input?.action === 'add');
const sub = L.memoryCalls(subRows), wk = L.memoryCalls(workerRows);
const refused = (calls) => calls.filter((c) => c.input?.action === 'add').every((c) => c.error && c.answer.startsWith('This task does not write work records'));
const listed = (calls) => calls.some((c) => c.input?.action === 'list' && !c.error && c.answer.startsWith('## 작업 세션 기억: s1 (12/12'));
rec({ step: '2 judge', before, after, full, subagent: sub, worker: wk,
  pass: before.session === after.session && Boolean(full?.error && full.answer.startsWith('Memory Full: 작업 세션 기억의 항목 수 12개') && full.answer.includes('## 작업 세션 기억: s1 (12/12')) &&
    sub.some((c) => c.input?.action === 'add') && refused(sub) && listed(sub) && wk.some((c) => c.input?.action === 'add') && refused(wk) && listed(wk) });

// ---- 3. HEAD_CONTEXT_MEMORY=session: no project layer at the start; global add/list refused
const D = L.claude(root, pkg, p1, { env: { HEAD_CONTEXT_SESSION: 's1', HEAD_CONTEXT_PERSON: '1', HEAD_CONTEXT_MEMORY: 'session' }, model, log: path.join(out, 'claude-D.stream.jsonl') });
rec({ step: '3 D global list', ...(await D.turn('Find the head-context memory tool with tool search (mcp__plugin_head-context_session__memory). Call it with action "list", scope "global", then with action "add", scope "global", text "E2E-SCOPE-WRITE", evidence "e2e". Reply with the first line of each answer exactly.')) });
await D.close();
const dRows = keep('D', p1, D.id);
const dStart = L.judgeStart(L.claudeStarts(dRows)[0], { global: false, session: true });
const dCalls = L.memoryCalls(dRows).filter((c) => c.input?.scope === 'global');
rec({ step: '3 judge', start: dStart, calls: dCalls, globalSha: L.sha(files.global), pass: dStart.pass && dCalls.length >= 2 && dCalls.every((c) => c.error && c.answer === '이 대화는 전체 기억을 읽거나 고치지 않습니다(범위: session).') && L.sha(files.global) === after.global });

// ---- 4. a long context.md (a copy of the mobile-chat work session's), an open branch, the first-run guide,
// both layers full and every item over 100 days old.
const p4 = path.join(root, 'p4');
const longContext = process.env.E2E_LONG_CONTEXT;
const context = longContext && fs.existsSync(longContext) ? fs.readFileSync(longContext, 'utf8') : `# s1\n\n${'긴 맥락 줄입니다. '.repeat(400)}`;
const s4 = await L.project(pkg, p4, { context, firstRun: true });
s4.branch({ action: 'create', branch: 'long-work', goal: 'long-work', problem: 'P', output: 'O', input: 'I', course: 'C', conversation_id: 'e2e-seed' });
s4.save({ branch: 'long-work', files: [], summary: '긴 맥락 시험', history: '긴 맥락 시험 본문', next: '이어서', conversation_id: 'e2e-seed' });
const old = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
const fill = (n, total, per) => {
  const lines = [];
  let left = total;
  for (let i = 1; i <= n; i++) {
    const want = Math.min(per, Math.floor(left / (n - i + 1)));
    const head = `- [m${i}] ${old} · `, tail = ' · 근거: 사용자 "원문"';
    lines.push(head + '가'.repeat(want - head.length - tail.length) + tail);
    left -= want;
  }
  return lines;
};
const f4 = L.memoryFiles(p4);
const g4 = fill(8, 1200, 250), m4 = fill(12, 2500, 300);
fs.writeFileSync(f4.global, g4.join('\n') + '\n');
fs.writeFileSync(f4.session, m4.join('\n') + '\n');
const id4 = crypto.randomUUID();
const E = L.claude(root, pkg, p4, { id: id4, env: { HEAD_CONTEXT_SESSION: 's1', HEAD_CONTEXT_PERSON: '1' }, model, log: path.join(out, 'claude-E.stream.jsonl') });
rec({ step: '4 E turn', ...(await E.turn('Reply with exactly: ok-e1')) });
await E.close();
const eStart = L.claudeStarts(keep('E', p4, id4))[0];
const mem = eStart.outputs.find((o) => o.part === 'memory');
const sess = eStart.outputs.find((o) => o.part === 'session');
rec({ step: '4 judge', contextChars: context.length, longContextCopy: Boolean(longContext), outputs: eStart.outputs.map((o) => ({ part: o.part, chars: o.text.length })),
  sessionCut: sess?.text.includes('…(context.md 뒷부분 생략'), sessionHasGuide: sess?.text.includes('첫 실행'), memoryChars: mem?.text.length, budget: HOOK_BUDGET,
  memoryWhole: [...g4, ...m4].every((l) => mem?.text.includes(l)), givenCut: eStart.given.some((c) => c.includes('Output too large')),
  pass: Boolean(mem && sess && !sess.text.includes('…(context.md 뒷부분 생략') && mem.text.length <= HOOK_BUDGET && [...g4, ...m4].every((l) => mem.text.includes(l)) && !eStart.given.some((c) => c.includes('Output too large'))) });
rec({ step: 'versions', claude_code_version: A.version(), home: os.homedir() === L.homeOf(root) ? 'REAL' : 'isolated' });
