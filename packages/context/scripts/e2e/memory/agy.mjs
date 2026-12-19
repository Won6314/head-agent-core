// Memory real-app checks on Antigravity over ACP (one `agy acp`, as mobile chat's engine holds conversations).
//   node ../instructions-pps/agy-home.mjs <PKG> <ROOT> && node agy.mjs <ROOT>
// ROOT/home is HOME for agy and for every check here (agy-home.mjs copies the real agy sign-in file in; delete
// ROOT afterwards). Each conversation gets a start file (.head/state/start/antigravity-<id>.json) after
// session/new and before its first prompt, the way mobile chat writes it.
//   1 add in A → new conversation B's start, after /compact (the CHECKPOINT restore), after a /clear (C: previous B)
//   3 start file memory "session": S's start, after /compact, and its /clear (S2: previous S) have no project layer;
//     global list/add refused
// Writes ROOT/out/agy.jsonl and ROOT/out/agy-*.transcript.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { paths, startAcp, presence, sleep, isoEnv } from '../instructions-pps/agy.mjs';
import * as L from './lib.mjs';

const [root] = process.argv.slice(2).map((p) => path.resolve(p));
const { plugin, proj, out } = paths(root);
const rec = L.recorder(path.join(out, 'agy.jsonl'));
const { sessions } = await import(pathToFileURL(path.join(plugin, 'core/sessions.mjs')));
sessions(proj, { host: 'antigravity' }).create({ name: 's1', context: '# s1\n\n영구기억 진짜 앱 확인 작업 세션', conversation_id: 'e2e-seed' });
const files = L.memoryFiles(proj);
const a = startAcp(root, { pps: false, log: path.join(out, 'acp-agy.jsonl') });
await a.init();
const open = async (start) => {
  const id = await a.open();
  fs.mkdirSync(path.join(proj, '.head/state/start'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.head/state/start', `antigravity-${id}.json`), JSON.stringify(start));
  return id;
};
const TOOL = 'the tool memory of the plugin MCP server head-context_session (through call_mcp_tool)';
const ADD = (scope, mark) =>
  `Call ${TOOL} once with action "add", scope "${scope}", text "${mark} 이미지 선택은 표지뿐 아니라 내부 이미지도 본다", evidence "사용자 \\"e2e 확인\\"". Then reply with exactly the first line of the tool's answer. Run no shell command.`;
const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
// The system messages the hook put in, in order, each with the number of CHECKPOINTs before it.
const starts = (id, name) => {
  const file = presence(root, id)?.transcript_path;
  if (file && fs.existsSync(file)) fs.copyFileSync(file, path.join(out, `agy-${name}.transcript.jsonl`));
  const rows = L.rowsOf(file);
  let checkpoints = 0;
  const res = [];
  for (const r of rows) {
    if (r.type === 'CHECKPOINT') checkpoints++;
    if (r.type === 'SYSTEM_MESSAGE') res.push({ checkpoints, text: strings(r).join('\n') });
  }
  // One start's messages: the run of system messages that holds the work session part.
  const at = (n) => res.filter((x) => x.checkpoints === n).map((x) => x.text).join('\n\n');
  return { rows, at, checkpoints };
};
const judge = (text, { global = true, session = true } = {}) => ({
  header: L.count(text, L.HEADER),
  global: L.count(text, L.GLOBAL_MARK),
  session: L.count(text, L.SESSION_MARK),
  globalHeading: L.count(text, '## 전체 기억'),
  pass: L.count(text, L.HEADER) === 1 && L.count(text, L.GLOBAL_MARK) === (global ? 1 : 0) && L.count(text, '## 전체 기억') === (global ? 1 : 0) && L.count(text, L.SESSION_MARK) === (session ? 1 : 0),
});
const toolAnswers = (rows) => rows.flatMap(strings).filter((s) => /이 대화는 (전체 )?기억을|## 전체 기억 \(|This task does not write/.test(s)).map((s) => s.slice(0, 200));

// ---- 1
const A = await open({ session: 's1' });
// The plugin's tool server can still be loading on the first turn: an add not answered by the tool is asked again.
const add = async (scope, mark) => {
  for (let i = 1; i <= 3; i++) {
    const r = await a.prompt(A, ADD(scope, mark));
    rec({ step: `1 A add ${scope}`, A, try: i, ...r });
    if (r.answer.includes('더했습니다')) return;
  }
};
await add('session', L.SESSION_MARK);
await add('global', L.GLOBAL_MARK);
rec({ step: '1 A files', session: fs.existsSync(files.session) && fs.readFileSync(files.session, 'utf8'), global: fs.existsSync(files.global) && fs.readFileSync(files.global, 'utf8') });
const B = await open({ session: 's1' });
rec({ step: '1 B turn', B, ...(await a.prompt(B, 'Reply with exactly: ok-b1. Do not call any tool.')) });
rec({ step: '1 B compact', ...(await a.prompt(B, '/compact')) });
rec({ step: '1 B after compact', ...(await a.prompt(B, 'Reply with exactly: ok-b2. Do not call any tool.')) });
const C = await open({ session: 's1', previous: B });
rec({ step: '1 C (clear of B)', C, ...(await a.prompt(C, 'Reply with exactly: ok-c1. Do not call any tool.')) });
await sleep(1500);
const b = starts(B, 'B'),
  c = starts(C, 'C');
rec({ step: '1 judge', checkpoints: b.checkpoints, startup: judge(b.at(0)), restore: judge(b.at(1)), clear: judge(c.at(0)),
  pass: judge(b.at(0)).pass && b.checkpoints >= 1 && judge(b.at(1)).pass && judge(c.at(0)).pass });

// ---- 3
const S = await open({ session: 's1', memory: 'session' });
rec({ step: '3 S global', S, ...(await a.prompt(S, `Call ${TOOL} with action "list", scope "global", then with action "add", scope "global", text "E2E-SCOPE-WRITE", evidence "e2e". Reply with the first line of each answer exactly. Run no shell command.`)) });
rec({ step: '3 S compact', ...(await a.prompt(S, '/compact')) });
rec({ step: '3 S after compact', ...(await a.prompt(S, `Call ${TOOL} with action "list", scope "global". Reply with the first line of its answer exactly. Run no shell command.`)) });
const S2 = await open({ session: 's1', previous: S });
rec({ step: '3 S2 (clear of S)', S2, ...(await a.prompt(S2, `Call ${TOOL} with action "add", scope "global", text "E2E-SCOPE-WRITE-2", evidence "e2e". Reply with the first line of its answer exactly. Run no shell command.`)) });
await sleep(1500);
const sr = starts(S, 'S'),
  s2 = starts(S2, 'S2');
const refused = '이 대화는 전체 기억을 읽거나 고치지 않습니다(범위: session).';
const answers = [...toolAnswers(sr.rows), ...toolAnswers(s2.rows)];
rec({ step: '3 judge', checkpoints: sr.checkpoints, startup: judge(sr.at(0), { global: false }), restore: judge(sr.at(1), { global: false }), clear: judge(s2.at(0), { global: false }),
  connections: [S, S2].map((id) => JSON.parse(fs.readFileSync(path.join(proj, `.head/state/conversations/antigravity-${id}.json`), 'utf8')).memory),
  refusals: answers.filter((x) => x.includes(refused)).length, globalLeaked: answers.some((x) => x.includes(L.GLOBAL_MARK)), globalFileHasScopeWrite: fs.readFileSync(files.global, 'utf8').includes('E2E-SCOPE-WRITE'),
  pass: judge(sr.at(0), { global: false }).pass && sr.checkpoints >= 1 && judge(sr.at(1), { global: false }).pass && judge(s2.at(0), { global: false }).pass && !fs.readFileSync(files.global, 'utf8').includes('E2E-SCOPE-WRITE') });
a.proc.kill('SIGTERM');
await a.exited;
rec({ step: 'versions', agy: (await import('node:child_process')).execFileSync('agy', ['--version'], { encoding: 'utf8', env: isoEnv(root) }).trim(), ids: { A, B, C, S, S2 } });
