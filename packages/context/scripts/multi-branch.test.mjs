import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sessions } from '../core/sessions.mjs';
import { withGraph } from '../core/graph.mjs';
import { parseHistory, branchBlocks } from '../core/history.mjs';
import { branchHeader } from '../core/branch-format.mjs';
import { HOOK_BUDGET } from '../core/recovery.mjs';
import { callTool } from '../core/mcp.mjs';
import { runHook, runStart } from './hook-run.mjs';
// One conversation over many work branches, through the tools as a model calls them.
const root = process.env.HEAD_CONTEXT_TEST_ROOT;
const setup = () => {
  const dir = fs.mkdtempSync(path.join(root, 'multi-'));
  let time = Date.parse('2026-12-01T00:00:00.000Z');
  const s = sessions(dir, { now: () => (time += 60000) });
  const call = (name, args, id = 'c') => callTool(s, name, args, id, dir);
  call('create', { name: 'demo', context: '# demo\n\n방향' });
  const save = (branch, summary, extra = {}, id = 'c') =>
    call(
      'save',
      {
        branch,
        summary,
        history: `${summary} 본문`,
        files: [],
        ...(branch === null || extra.recap ? {} : { next: `${summary} 다음` }),
        ...extra,
      },
      id,
    );
  const open = (branch, goal = branch, id = 'c') =>
    call('branch', { action: 'create', branch, goal, problem: 'P', ...COURSE }, id);
  const text = () => fs.readFileSync(path.join(dir, '.head/sessions/demo/history.md'), 'utf8');
  const header = (name) => branchHeader(branchBlocks(text()).find((b) => b.name === name).body);
  return { dir, s, call, open, save, text, header, at: (id = 'c') => s.connection(id).branch };
};
const trailPart = (text) => /## 이 대화가 거쳐 온 작업 브랜치[\s\S]*?(?=\n\n|$)/.exec(text)?.[0] || '';

test('a save moves and closes, a name not declared is refused: a chain of branches merges upward into the nearest open one, and the conversation follows', () => {
  const { dir, call, open, save, text, header, at } = setup();
  save(null, '시작');
  const start = text();
  assert.throws(
    () => save('A', 'A1'),
    /작업 브랜치 'A'이 없어 기록하지 않았습니다\. 작업 브랜치는 선언으로만 열립니다\. branch\(action: "create", branch: "A"/,
  );
  assert.equal(text(), start);
  assert.match(
    open('A', '로그인 오류를 없앤다'),
    /^작업 브랜치 'A'을 열었습니다\(상위: 메인\)\. 이 대화는 이제 여기에 있습니다\.\n\n/,
  );
  assert.match(save('A', 'A1'), /^작업 세션 'demo': 작업 브랜치 'A'에 기록했습니다\.\n요약: A1\n다음: A1 다음$/);
  assert.match(open('B'), /^작업 브랜치 'B'을 열었습니다\(상위: A\)/);
  save('B', 'B1');
  open('C');
  save('C', 'C1');
  assert.deepEqual([header('A').parent, header('B').parent, header('C').parent], ['main', 'A', 'B']);
  assert.deepEqual([header('A').label, header('B').label], ['로그인 오류를 없앤다', 'B']);
  assert.equal(at(), 'C');
  assert.equal(
    save('C', 'C끝', { recap: 'C 결론' }),
    "작업 세션 'demo': 작업 브랜치 'C'에 기록했습니다.\n요약: C끝\n다음이 없어 작업 브랜치를 닫아 작업 브랜치 'B'에 합쳤습니다. 이 대화는 이제 작업 브랜치 'B'에 있습니다.\nB의 다음: B1 다음\n\n이 작업 브랜치의 목표: B",
  );
  assert.equal(at(), 'B');
  // A closes while its child B is open: A goes into main, B stays open and later skips over A.
  assert.match(save('A', 'A끝', { recap: 'A 결론' }), /닫아 메인에 합쳤습니다/);
  assert.equal(header('B').status, '열림');
  assert.match(save('B', 'B끝', { recap: 'B 결론' }), /닫아 메인에 합쳤습니다\. 이 대화는 이제 메인에 있습니다\.$/);
  assert.equal(at(), null);
  const merges = parseHistory(text()).filter((e) => e.branch);
  assert.deepEqual(
    merges.map((e) => [e.branch, e.stem, e.record]),
    [
      ['C', 'B', ''],
      ['A', 'main', ''],
      ['B', 'main', ''],
    ],
  );
  const edges = withGraph(dir, (g) => g.db.prepare("SELECT src,dst FROM edges WHERE kind='merge' ORDER BY src").all());
  assert.deepEqual(
    edges.map((e) => [e.src, e.dst.split('@')[0]]),
    [
      ['stem:demo/A', 'demo/main'],
      ['stem:demo/B', 'demo/main'],
      ['stem:demo/C', 'demo/B'],
    ],
  );
  // The map draws C into B's column, and asking for C keeps its whole line.
  const map = call('read', { action: 'map', branch: 'C', limit: 0 });
  assert.match(
    map,
    /\n\| \| \* [0-9a-f]{5} [^\n]+ Merge branch 'C'\n\| \| \|\\\n\| \| \| \* [0-9a-f]{5} [^\n]+ C끝 \(C\)\n/,
  );
  for (const summary of ['A1', 'B1', 'C1', '시작']) assert.match(map, new RegExp(` ${summary}`));
  // A closed branch opens again with a record.
  assert.match(save('A', 'A다시'), /닫힌 작업 브랜치 'A'을 다시 열어 기록했습니다/);
  assert.equal(header('A').status, '열림');
  // Dropping a branch goes back up too; only the branch it is on moves the conversation.
  open('E');
  save('E', 'E1');
  assert.match(
    call('branch', { action: 'abandon', reason: '필요 없음' }),
    /'E'을 중단하고 작업 브랜치 'A'에 중단 기록/,
  );
  assert.equal(at(), 'A');
  assert.equal(parseHistory(text()).at(-1).stem, 'A');
  const before = text();
  assert.throws(() => save('E', 'x'), /'E'은 중단한 작업 브랜치입니다/);
  assert.equal(text(), before);
  assert.equal(fs.existsSync(path.join(dir, '.head/sessions/demo/work')), false);
});

test('save contract: branch and files are required, null alone is main, and nothing is written on a refusal', () => {
  const { dir, s, call, open, save, text, at } = setup();
  save(null, '메인');
  const before = text();
  const base = { summary: 'x', history: 'y' };
  const refuse = (args, re) => {
    assert.throws(() => call('save', args), re);
    assert.equal(text(), before);
    assert.equal(at(), null);
  };
  refuse({ ...base, files: [] }, /^Error: 필수 인자: branch\. [\s\S]*branch: null입니다\. 기록하지 않았습니다\.$/);
  refuse({ ...base, branch: null }, /^Error: 필수 인자: files\. [\s\S]*없을 때만 \[\]입니다/);
  refuse({ ...base, branch: 3, files: [] }, /유효하지 않은 인자: branch/);
  refuse({ ...base, branch: null, files: null }, /유효하지 않은 인자: files/);
  refuse({ ...base, branch: ' ', files: [] }, /비어 있을 수 없습니다/);
  refuse({ ...base, branch: 'null', files: [] }, /문자열 'null'은 작업 브랜치 이름으로/);
  for (const name of ['main', '메인']) refuse({ ...base, branch: name, files: [] }, /메인은 작업 브랜치가 아닙니다/);
  refuse({ ...base, branch: 'a/b', files: [] }, /경로 구분자/);
  refuse({ ...base, branch: 'N', files: [] }, /recap으로 주세요/);
  refuse({ ...base, branch: 'N', next: 'n', recap: 'r', files: [] }, /recap을 받지 않습니다/);
  refuse({ ...base, branch: null, recap: 'r', files: [] }, /메인 기록에는 recap/);
  refuse(
    { ...base, branch: 'N', next: 'n', goal: '한 줄', files: [] },
    /^Error: save는 goal을 받지 않습니다\. 기록하지 않았습니다\./,
  );
  refuse({ ...base, branch: 'N', recap: '상태: 열림', files: [] }, /예약 줄/);
  const marker = '<!-- head-context branch:1 -->';
  refuse({ ...base, history: `a\n${marker}\n# Z`, branch: null, files: [] }, /표지 줄/);
  refuse({ ...base, branch: 'N', recap: `a\n${marker}`, files: [] }, /표지 줄/);
  // A month is an ordinary name now that a branch makes no folder.
  open('2026-12');
  save('2026-12', 'month');
  assert.equal(at(), '2026-12');
  // create: the same names, and a parent given by name must be open.
  const create = (args) => () => call('branch', { action: 'create', goal: 'G', problem: 'P', ...COURSE, ...args });
  assert.throws(create({ goal: '두\n줄', branch: 'K' }), /goal는 비어 있지 않은 한 줄/);
  assert.throws(create({ branch: ' ' }), /이름\(branch\)이 필요합니다/);
  assert.throws(create({ branch: 'null' }), /문자열 'null'은 작업 브랜치 이름으로/);
  assert.throws(create({ branch: 'K', parent: 'null' }), /부모 작업 브랜치 이름으로 쓸 수 없습니다/);
  assert.throws(create({ branch: 'K', parent: 'none' }), /부모 작업 브랜치가 없습니다/);
  open('P');
  save('P', 'P', { recap: 'P 결론' });
  assert.throws(create({ branch: 'K', parent: 'P' }), /부모 작업 브랜치 'P'은 닫혀 있습니다\(상태: 끝남\)/);
  create({ branch: 'K', parent: 'main', goal: '나란한 일' })();
  assert.deepEqual(
    withGraph(dir, (g) => ['label', 'parent'].map((k) => g.header('demo', 'K')[k])),
    ['나란한 일', 'main'],
  );
  assert.equal(s.connection('c').branch, 'K');
});

test('a repeated save writes nothing; a changed recap, or the same close after reopening, does', () => {
  const { call, open, save, text, header, at } = setup();
  open('A');
  save('A', 'A1');
  open('B');
  save('B', 'B1');
  let before = text();
  assert.match(
    save('B', 'B1'),
    /같은 기록이 이미 있어\([^)]+\) 새로 쓰지 않았습니다\. 이 대화의 자리: 작업 브랜치 'B'\.$/,
  );
  assert.equal(text(), before);
  save('B', 'B끝', { recap: '정리 1' });
  before = text();
  assert.match(save('B', 'B끝', { recap: '정리 1' }), /이 대화의 자리: 작업 브랜치 'A'/);
  assert.equal(text(), before);
  assert.equal(at(), 'A');
  // A different recap closes it again with the new one.
  save('B', 'B끝', { recap: '정리 2' });
  assert.deepEqual([header('B').status, header('B').recap], ['끝남', '정리 2']);
  call('load', { branch: 'B' });
  assert.equal(header('B').status, '열림');
  save('B', 'B끝', { recap: '정리 2' });
  assert.equal(header('B').status, '끝남');
  // The same open save on a closed branch opens it again.
  save('A', 'A1');
  call('branch', { action: 'attach', branch: 'A' });
  save('A', 'A끝', { recap: 'r' });
  save('A', '되돌아옴');
  save('A', 'A끝', { recap: 'r' });
  save('A', '되돌아옴');
  assert.equal(header('A').status, '열림');
  save(null, '메인');
  before = text();
  save(null, '메인');
  assert.equal(text(), before);
  // Another conversation saying the same thing is another record.
  call('load', { name: 'demo' }, 'd');
  save(null, '메인', {}, 'd');
  assert.notEqual(text(), before);
});

test("places: a conversation left on a closed branch goes on at the nearest open one above; the way it went is what its records say, and an older plugin's moves are dropped", () => {
  const { dir, s, call, open, save, at } = setup();
  open('A');
  save('A', 'A1');
  open('B');
  save('B', 'B1');
  call('load', { name: 'demo', branch: 'B' }, 'd');
  save('B', 'B끝', { recap: 'r' });
  assert.match(call('read', { action: 'recent', branch: 'A', count: 1 }, 'd'), /A1|B끝/);
  open('D', 'D', 'd');
  save('D', 'D1', {}, 'd');
  assert.equal(
    withGraph(dir, (g) => g.header('demo', 'D').parent),
    'A',
  );
  const kept = (id) => ['moves', 'seeded', 'via'].filter((key) => key in s.connection(id));
  assert.deepEqual([kept('c'), kept('d')], [[], []]);
  // An older plugin left moves on the connection: the next bind takes them out, the rest stays.
  const file = path.join(dir, '.head/state/conversations/claude-c.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ ...s.connection('c'), branch: 'D', title: 'kept', moves: [{ session: 'demo', branch: 'D' }] }),
  );
  save('A', 'A2');
  assert.deepEqual(kept('c'), []);
  assert.equal(s.connection('c').title, 'kept');
  // Being on D without a record there is no place it went through.
  assert.match(trailPart(call('load', {})), /이동: A → B → A\n/);
  call('load', { branch: 'D' });
  assert.match(trailPart(call('load', { branch: 'A' })), /이동: A → B → A\n/);
  open('F');
  save('F', 'F1');
  assert.match(trailPart(call('load', {})), /이동: A → B → A → F\n/);
  assert.equal(at(), 'F');
});

test('twelve and more branches: one line each at load, start, /clear and compaction, within the hook budget', () => {
  const { dir, call, open, save, s } = setup();
  open('A', '로그인 오류를 없앤다');
  save('A', 'A1');
  open('B', '토큰 갱신');
  save('B', 'B1');
  save('B', 'B끝', { recap: 'B 결론: 캐시가 원인\n둘째 줄' });
  save('A', 'A끝', { recap: 'A 결론' });
  open('D');
  save('D', 'D1');
  open('E');
  save('E', 'E1');
  call('branch', { action: 'abandon', reason: '필요 없음' });
  for (const name of 'FGHIJKLMN') {
    open(name);
    save(name, `${name}1`, { history: '긴 본문 '.repeat(300) });
    save(name, `${name}끝`, { recap: `${name} 결론 ${'설명 '.repeat(200)}` });
  }
  save('D', 'D2', { history: '긴 본문 '.repeat(2000) });
  const trail = trailPart(call('load', {}));
  assert.match(trail, /^## 이 대화가 거쳐 온 작업 브랜치 \(13개\)\n이동: A → B → A → 메인 → D → E → D → F → /);
  assert.match(
    trail,
    /\n- A — 로그인 오류를 없앤다 · 끝남 · 결론: A 결론\n  - B — 토큰 갱신 · 끝남 · 결론: B 결론: 캐시가 원인\n- D · 지금 여기 · 다음: D2 다음\n  - E · 중단 · 이유: 필요 없음\n/,
  );
  assert.ok(trail.split('\n').every((l) => Array.from(l).length <= 441));
  assert.doesNotMatch(trail, /둘째 줄/);
  const env = { CLAUDE_PROJECT_DIR: dir };
  const input = (source) => ({ hook_event_name: 'SessionStart', session_id: 'c', source, cwd: dir });
  for (const source of ['startup', 'compact']) {
    const { context } = runStart(input(source), { env }).parts;
    assert.ok(context.length <= HOOK_BUDGET, `${source} ${context.length}`);
    assert.ok(trailPart(context).includes('- D · 지금 여기'), context);
  }
  const recovery = JSON.parse(runHook(input('compact'), { env, part: 'recovery' })).hookSpecificOutput
    .additionalContext;
  assert.match(recovery, /거쳐 온 다른 작업 브랜치의 기록 \d+개는 뺐다/);
  assert.doesNotMatch(recovery, / F끝/);
  // After a /clear the new conversation takes the place over, not the way: it has no record yet.
  const taken = s.start({ conversation_id: 'n', origins: [{ conversation_id: 'c', kind: 'clear' }] });
  assert.deepEqual([taken.session, taken.stem], ['demo', 'D']);
  assert.deepEqual([s.connection('n').session, s.connection('n').branch], ['demo', 'D']);
  for (const who of [{ conversation_id: 'n' }, { starts: [{ id: 'n' }, { id: 'c' }] }])
    assert.equal(trailPart(s.parts({ session: 'demo', stem: 'D' }, who).context), '');
  assert.ok(trailPart(s.parts({ session: 'demo', stem: 'D' }, { conversation_id: 'c' }).context).includes('(13개)'));
  // Asked for the branch it is on, the map also keeps the closed ones it went through.
  const map = call('read', { action: 'map', branch: 'D', limit: 0 });
  assert.match(map, / B1/);
  assert.match(map, /Merge branch 'B'/);
  assert.doesNotMatch(call('read', { action: 'map', name: 'demo', branch: 'D', limit: 0 }, 'stranger'), / B1/);
  // Forty long ones still fit.
  const long = '긴 문장 '.repeat(60).trim();
  for (let i = 0; i < 28; i++) {
    open(`작업-브랜치-긴-이름-${i}`, long);
    save(`작업-브랜치-긴-이름-${i}`, `요약 ${i} ${long}`, { next: long, history: long });
  }
  const place = { session: 'demo', stem: s.connection('c').branch };
  const { context } = s.parts(place, { budget: HOOK_BUDGET, conversation_id: 'c' });
  assert.ok(context.length <= HOOK_BUDGET, String(context.length));
  assert.match(trailPart(context), /이동: \(앞 \d+번\) … → /);
  assert.match(trailPart(context), /\(외 \d+개 — read map, branch: <이름>\)$/);
});
