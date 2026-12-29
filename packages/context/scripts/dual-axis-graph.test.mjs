import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sessions } from '../core/sessions.mjs';
import { withGraph, memoryGraph, checkpointId, shortConversations, MAP_CHARS } from '../core/graph.mjs';
import { branchText } from '../core/branch-format.mjs';
import { entry } from '../core/storage.mjs';
import { callTool, DEFINITIONS } from '../core/mcp.mjs';
// Two axes over the same records: the branches of a session (next, fork, merge) and the
// conversations across every session (conv_next), and the two ways to read them.
const root = process.env.HEAD_CONTEXT_TEST_ROOT || process.env.HOME;
const INDEX = '.head/index-v7.sqlite';
const at = (minute) => new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();
const fresh = (prefix) => fs.mkdtempSync(path.join(root, prefix));
const historyOf = (dir, session) => path.join(dir, '.head/sessions', session, 'history.md');
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const session = (dir, name, text) => {
  put(path.join(dir, '.head/sessions', name, 'context.md'), `# ${name}\n\n방향`);
  if (text !== undefined) put(historyOf(dir, name), text);
};
const rec = (minute, stem, talk, extra = {}) =>
  entry({
    timestamp: at(minute),
    summary: `r${minute}`,
    history: `본문 ${minute}`,
    stem,
    ...(talk ? { conversation: talk } : {}),
    ...extra,
  });
const declare = (session, name, minute, parent = 'main', goal = name) =>
  `\n\n${branchText({ name, label: goal, session, parent, started: at(minute) })}`;
const convEdges = (g) =>
  g.db
    .prepare("SELECT src,dst FROM edges WHERE kind='conv_next' ORDER BY src,dst")
    .all()
    .map((e) => [e.src, e.dst]);
const capture = (g) => ({
  nodes: g.db.prepare("SELECT * FROM nodes WHERE kind<>'file' ORDER BY id").all(),
  edges: g.db.prepare('SELECT * FROM edges ORDER BY src,dst,kind').all(),
  conv: convEdges(g),
  reindexed: g.reindexed.length,
});
const plan = (g, sql, ...args) =>
  g.db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...args)
    .map((r) => r.detail);
// The records and rows a view says it shows and leaves out.
const counts = (text, title, row) => {
  const part = text.slice(text.indexOf(title)).split('\n\n')[0].split('\n');
  const last = /^\((?:외|그 앞) (\d+)[개건]/.exec(part.at(-1));
  return { heading: part[0], shown: part.filter((l) => l.startsWith(row)).length, omitted: last ? Number(last[1]) : 0 };
};

test('conv_next: every incremental edit equals a fresh index, with exactly the pairs expected', async (t) => {
  const dir = fresh('dual-');
  const X = 'claude:x',
    Y = 'codex:y';
  const s1 = [
      [1, 'A', X],
      [3, 'A', X],
      [5, 'main', Y],
      [7, 'main', ''],
    ],
    s2 = [
      [2, 'B', X],
      [4, 'B', Y],
    ];
  session(dir, 'S1');
  session(dir, 'S2');
  put(path.join(dir, '.head/sessions/S1/doc.md'), 'doc');
  const text = (name, stem, rows) =>
    declare(name, stem, 0) + rows.map(([m, s, talk]) => rec(m, s, talk, { files: m === 1 ? ['doc.md'] : [] })).join('');
  const write = () => {
    put(historyOf(dir, 'S1'), text('S1', 'A', s1));
    put(historyOf(dir, 'S2'), text('S2', 'B', s2));
  };
  const id = (name, stem, minute) => checkpointId(name, stem, at(minute));
  const both = [historyOf(dir, 'S1'), historyOf(dir, 'S2')];
  const check = (name, edit, expected) =>
    t.test(name, () => {
      edit();
      const incremental = withGraph(
        dir,
        capture,
        both.filter((f) => fs.existsSync(f)),
      );
      assert.deepEqual(withGraph(dir, capture).reindexed, 0);
      fs.unlinkSync(path.join(dir, INDEX));
      const { reindexed: _i, ...a } = incremental;
      const { reindexed: _f, ...b } = withGraph(dir, capture);
      assert.deepEqual(a, b);
      assert.deepEqual(a.conv, [...expected].sort());
      // No edge joins two conversations, or a record that names none.
      const talk = new Map(a.nodes.map((n) => [n.id, n.conversation]));
      assert.ok(a.conv.every(([src, dst]) => talk.get(src) && talk.get(src) === talk.get(dst)));
      assert.ok(a.nodes.every((n) => n.kind === 'checkpoint' || n.conversation === ''));
    });
  write();
  withGraph(dir, () => {});
  const [a1, b2, a3, b4, m5] = [
    id('S1', 'A', 1),
    id('S2', 'B', 2),
    id('S1', 'A', 3),
    id('S2', 'B', 4),
    id('S1', 'main', 5),
  ];
  const drop = (rows, minute) =>
    rows.splice(
      rows.findIndex((r) => r[0] === minute),
      1,
    );
  await check('S1/A → S2/B → S1/A', write, [
    [a1, b2],
    [b2, a3],
    [b4, m5],
  ]);
  await check(
    'the middle record of the other session deleted',
    () => {
      drop(s2, 2);
      write();
    },
    [
      [a1, a3],
      [b4, m5],
    ],
  );
  await check(
    'put back',
    () => {
      s2.unshift([2, 'B', X]);
      write();
    },
    [
      [a1, b2],
      [b2, a3],
      [b4, m5],
    ],
  );
  await check(
    'handed from x to y',
    () => {
      s1[1][2] = Y;
      write();
    },
    [
      [a1, b2],
      [a3, b4],
      [b4, m5],
    ],
  );
  await check(
    'the 대화: line taken out',
    () => {
      s2[1][2] = '';
      write();
    },
    [
      [a1, b2],
      [a3, m5],
    ],
  );
  await check(
    'a 대화: line given to a record that had none',
    () => {
      s1[3][2] = X;
      write();
    },
    [
      [a1, b2],
      [b2, id('S1', 'main', 7)],
      [a3, m5],
    ],
  );
  await check(
    'the time of a record moved past the others',
    () => {
      s2[0][0] = 9;
      write();
    },
    [
      [a1, id('S1', 'main', 7)],
      [id('S1', 'main', 7), id('S2', 'B', 9)],
      [a3, m5],
    ],
  );
  await check('a whole file gone', () => fs.unlinkSync(historyOf(dir, 'S2')), [
    [a1, id('S1', 'main', 7)],
    [a3, m5],
  ]);
});

test('conv_next: ties go by session, branch and place in the file; the same order in memory and in the trail', () => {
  const dir = fresh('ties-');
  const X = 'claude:x';
  const one = declare('나', 'A', 0) + rec(1, 'A', X) + rec(1, 'A', X) + rec(1, 'main', X),
    two = rec(1, 'main', X);
  session(dir, '나', one);
  session(dir, '가', two);
  const expected = [
    checkpointId('가', 'main', at(1)),
    checkpointId('나', 'A', at(1)),
    checkpointId('나', 'A', at(1), 2),
    checkpointId('나', 'main', at(1)),
  ];
  const { ids, disk } = withGraph(dir, (g) => ({ ids: g.byConversation(X).map((r) => r.id), disk: convEdges(g) }));
  assert.deepEqual(ids, expected);
  // convEdges is in the order of src, which differs from the order of the chain.
  assert.deepEqual(new Map(disk), new Map(expected.slice(1).map((dst, i) => [expected[i], dst])));
  assert.equal(disk.length, 3);
  const topics = path.join(dir, '.head/sessions');
  const g = memoryGraph(
    topics,
    [
      ['나', one],
      ['가', two],
    ].map(([name, text]) => ({
      file: historyOf(dir, name),
      session: name,
      stem: 'main',
      kind: 'history',
      dir: path.join(topics, name),
      text,
    })),
  );
  try {
    assert.deepEqual(convEdges(g), disk);
  } finally {
    g.db.close();
  }
});

test('query plans: a conversation is found and joined again by index, never by a scan', () => {
  const dir = fresh('plan-');
  session(dir, 'S', declare('S', 'A', 0) + rec(1, 'A', 'claude:x') + rec(2, 'A', 'claude:x'));
  withGraph(dir, (g) => {
    const asked = [],
      prepare = g.db.prepare.bind(g.db);
    g.db.prepare = (sql) => (asked.push(sql), prepare(sql));
    g.byConversation('claude:x');
    g.byConversation('claude:x', { session: 'S' });
    g.conversations([{ conversations: new Set(['claude:x']) }]);
    g.conversations([{ conversations: new Set() }]);
    g.db.prepare = prepare;
    // one, one of a session, and the join: a delete, a select, an insert. Nothing changed: no SQL.
    assert.equal(asked.length, 5);
    const [whole, within, remove] = asked;
    assert.doesNotMatch(asked.join('\n'), /instr\(/);
    for (const [sql, args] of [
      [whole, ['claude:x']],
      [within, ['claude:x', 'S']],
    ])
      assert.match(
        plan(g, sql, ...args).join('\n'),
        /^SEARCH nodes USING INDEX nodes_conversation \(conversation=\? AND kind=\?\)$/,
      );
    const joined = plan(g, remove, 'claude:x').join('\n');
    assert.match(joined, /SEARCH edges USING COVERING INDEX edges_kind \(kind=\? AND src=\?\)/);
    assert.match(joined, /SEARCH nodes USING .*INDEX nodes_conversation/);
    assert.match(
      plan(g, "DELETE FROM edges WHERE kind='conv_next' AND src=?", 'x').join('\n'),
      /SEARCH edges USING .*INDEX edges_kind \(kind=\? AND src=\?\)/,
    );
    assert.match(
      plan(g, "DELETE FROM edges WHERE dst=? AND kind='conv_next'", 'x').join('\n'),
      /SEARCH edges USING .*INDEX edges_destination \(dst=\? AND kind=\?\)/,
    );
  });
});

// Two sessions through the tools: conversation a on A, B and main of one and on main of two; ab beside it.
const project = () => {
  const dir = fresh('views-');
  let time = Date.UTC(2026, 10, 1);
  const s = sessions(dir, { now: () => (time += 60000) });
  const call = (name, args, id) => callTool(s, name, args, id, dir);
  const save = (id, branch, summary, extra = {}) =>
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
  const read = (args, id) => call('read', { branch: null, ...args }, id);
  call('create', { name: 'one', context: '# one\n\n방향' }, 'a');
  call('create', { name: 'two', context: '# two\n\n방향' }, 'ab');
  const open = (id, branch, goal = branch) => call('branch', { action: 'create', branch, goal, problem: 'P', ...COURSE }, id);
  return { dir, s, call, open, save, read };
};

test('read conversation: this one exactly, another by ID or its beginning, over every session or one', () => {
  const { dir, open, save, read, call } = project();
  save('ab', null, 'ab메인');
  // Before its first save, this conversation is not another one its ID begins.
  for (const args of [{}, { id: 'current' }, { id: '' }, { name: 'two' }])
    assert.equal(read({ action: 'conversation', ...args }, 'a'), '# 대화: claude:a\n(저장한 기록 없음)');
  assert.throws(() => read({ action: 'conversation' }), /이 대화의 ID를 알 수 없습니다/);
  open('a', 'A', 'A 목표');
  save('a', 'A', 'A1');
  open('a', 'B');
  save('a', 'B', 'B1');
  save('a', 'B', 'B끝', { recap: 'B 결론' });
  call('load', { name: 'two' }, 'a');
  save('a', null, 'two메인');
  const view = read({ action: 'conversation' }, 'a');
  assert.match(
    view,
    /^# 대화: claude:a\n기록 5건 · 거친 자리 3곳 · 작업 세션: one, two\n이동: one\/A\(1\) → one\/B\(2\) → one\/A\(1\) → two\/메인\(1\)\n\n## 거친 작업 브랜치 \(2개\)\n- one\/A \(열림\) · 목표: A 목표 · 다음: A1 다음\n- one\/B \(끝남\) · 목표: B · 결론: B 결론\n\n## 기록 \(최신이 위, 전체 5건 중 5건\)\n- two\/[0-9a-f]{5} \d\d-\d\d \d\d:\d\d main · two메인\n- one\/[0-9a-f]{5} [^\n]+ A · Merge branch 'B'\n/,
  );
  // An ID a line shows opens that record.
  const shown = /- (two\/[0-9a-f]{5}) /.exec(view)[1];
  assert.match(read({ action: 'entry', id: shown }), /two메인 본문/);
  for (const id of ['a', 'claude:a']) assert.equal(read({ action: 'conversation', id }), view);
  assert.match(read({ action: 'conversation', id: 'claude:ab' }), /^# 대화: claude:ab\n기록 1건/);
  const one = read({ action: 'conversation', name: 'one', limit: 1 }, 'a');
  assert.match(one, /\n이동: A\(1\) → B\(2\) → A\(1\)\n/);
  assert.match(one, /전체 4건 중 1건\)\n[^\n]+\n\(그 앞 3건 — limit=0으로 전체 조회\)$/);
  assert.throws(() => read({ action: 'conversation', name: '없음' }, 'a'), /세션 '없음'이 없습니다/);
  // An unconnected conversation reads another one, and its own (nothing yet).
  assert.match(read({ action: 'conversation', id: 'ab' }, 'stranger'), /^# 대화: claude:ab\n/);
  assert.match(read({ action: 'conversation' }, 'stranger'), /^# 대화: claude:stranger\n\(저장한 기록 없음\)$/);
  // Beginnings.
  fs.appendFileSync(
    historyOf(dir, 'two'),
    Array.from({ length: 12 }, (_, i) => rec(100 + i, 'main', `codex:zz${String.fromCharCode(97 + i)}`)).join('') +
      rec(120, 'main', 'codex:unique-id'),
  );
  assert.match(read({ action: 'conversation', id: 'uni' }), /^# 대화: codex:unique-id\n/);
  assert.match(read({ action: 'conversation', id: 'codex:u' }), /^# 대화: codex:unique-id\n/);
  assert.throws(
    () => read({ action: 'conversation', id: 'zz' }),
    (e) => /겹칩니다\(12개\)/.test(e.message) && e.message.match(/codex:zz/g).length === 10 && /외 2개/.test(e.message),
  );
  for (const id of ['nope', 'claude:zz', 'nique'])
    assert.throws(() => read({ action: 'conversation', id }), new RegExp(`대화 ID '${id}'의 기록이 없습니다\\.`));
});

test('read branch: a branch or main with who worked on it, and refusals', () => {
  const { dir, open, save, read, call } = project();
  open('a', 'A', 'A 목표');
  save('a', 'A', 'A1');
  call('load', { name: 'one', branch: 'A' }, 'ab');
  save('ab', 'A', 'A2');
  save('a', 'A', 'A3');
  call('branch', { action: 'create', branch: 'empty', goal: 'empty', problem: 'P', ...COURSE, parent: 'main' }, 'a');
  // Another conversation, on main, drops the empty branch: the entry is main's and its own.
  call('load', { name: 'one', branch: 'main' }, 'ab');
  call('branch', { action: 'abandon', branch: 'empty', reason: '필요 없음' }, 'ab');
  fs.appendFileSync(historyOf(dir, 'one'), rec(500, 'main', ''));
  assert.match(
    read({ action: 'branch', branch: 'A' }, 'a'),
    /^# 작업 브랜치: one \/ A\n상태: 열림 · 상위: 메인 · 목표: A 목표\n기록 3건 · 참여 대화 2개\n\n## 참여 대화 \(최초 참여 순, 2개\)\n- claude:a · 2건 \([^)]+ ~ [^)]+\)\n- claude:ab · 1건 \([^)]+\) · 다른 자리 1곳\n\n## 기록 \(최신이 위, 전체 3건 중 3건\)\n- [0-9a-f]{5} [^\n]+ \[claude:a\] · A3\n- [0-9a-f]{5} [^\n]+ \[claude:ab\] · A2\n- [0-9a-f]{5} [^\n]+ \[claude:a\] · A1$/,
  );
  assert.match(
    read({ action: 'branch', branch: 'empty' }, 'a'),
    /^# 작업 브랜치: one \/ empty\n상태: 중단 · [^\n]+\n기록 0건 · 참여 대화 0개\n\n## 참여 대화 \(최초 참여 순, 0개\)\n\n## 기록 \(최신이 위, 전체 0건 중 0건\)$/,
  );
  const main = read({ action: 'branch', branch: 'main', name: 'one' });
  assert.match(main, /^# 작업 브랜치: one \/ 메인\n상태: 메인\n기록 2건 · 참여 대화 1개 · 대화 미기록 1건\n/);
  assert.match(main, / \[미기록\] · r500\n- [0-9a-f]{5} [^\n]+ \[claude:ab\] · Abandon branch 'empty': 필요 없음$/);
  assert.equal(read({ action: 'branch', branch: '메인', name: 'one' }), main);
  const limited = read({ action: 'branch', branch: 'A', limit: 1 }, 'a');
  assert.match(limited, /\n\(외 1개 — limit=0으로 전체 조회\)\n/);
  assert.match(limited, /전체 3건 중 1건\)\n[^\n]+ A3\n\(그 앞 2건 — limit=0으로 전체 조회\)$/);
  save('a', 'A', 'A끝', { recap: '첫 줄 결론\n둘째 줄' });
  assert.match(read({ action: 'branch', branch: 'A' }, 'a'), /\n상태: 끝남 [^\n]+\n정리: 첫 줄 결론\n기록 4건/);
  assert.match(read({ action: 'branch', branch: 'main', name: 'one' }), /\[claude:a\] · Merge branch 'A'\n/);
  for (const args of [{ branch: 'A' }, {}])
    assert.throws(() => read({ action: 'branch', ...args }, 'stranger'), /작업 세션 이름이 필요합니다/);
  assert.throws(() => read({ action: 'branch', branch: '없음' }, 'a'), /작업 브랜치 '없음'이 작업 세션 'one'에 없습니다\. 세션 전체를 보려면 branch: null입니다\./);
  for (const args of [{ name: 'one' }, { branch: 'A' }, { branch: 'main' }, { name: 'one', branch: 'A' }])
    assert.throws(
      () => read({ action: 'branch', all: true, ...args }, 'a'),
      /^Error: branch 조회에서 all: true는 name·branch와 함께 쓸 수 없습니다\.$/,
    );
  assert.throws(() => read({ action: 'branch', all: 'yes' }, 'a'), /유효하지 않은 인자: all/);
});

test('read branch without a branch: one session, or the whole project without a connection', () => {
  const { dir, open, save, read } = project();
  session(dir, 'none');
  open('a', 'A');
  save('a', 'A', 'A1');
  open('a', 'B');
  save('a', 'B', 'B1');
  save('a', 'B', 'B끝', { recap: 'r' });
  save('ab', null, 'two1');
  fs.appendFileSync(
    historyOf(dir, 'two'),
    declare('two', '멈춘일', 0).replace('상태: 열림', '상태: 멈춤') + rec(900, '멈춘일', 'claude:a'),
  );
  assert.match(
    read({ action: 'branch' }, 'a'),
    /^# 브랜치·대화 현황: one\n작업 브랜치 2개\(열림 1\) · 기록 4건 · 참여 대화 1개\n\n## 작업 브랜치 \(최근 활동 순, 3개 중 3개\)\n- A \(열림\) · 기록 2건 · 대화 1개 · 마지막 [^\n]+\n- B \(끝남\) · 기록 2건 · 대화 1개 · 마지막 [^\n]+\n- main \(메인\) · 기록 0건 · 대화 0개 · 마지막 없음\n\n## 참여 대화 \(최근 활동 순, 1개 중 1개\)\n- claude:a · 기록 4건 · 자리 2곳 \(A, B\) · 마지막 [^\n]+$/,
  );
  assert.equal(read({ action: 'branch', name: 'one', all: false }, 'stranger'), read({ action: 'branch' }, 'a'));
  for (const id of ['stranger', undefined, 'a'])
    assert.match(
      read({ action: 'branch', all: true }, id),
      /^# 전체 세션 브랜치·대화 현황\n작업 세션 3개 · 작업 브랜치 3개\(열림 2\) · 기록 6건 · 고유 대화 2개\n\n## 작업 세션 \(최근 활동 순, 3개 중 3개\)\n- two · 브랜치 1\(열림 1\) · 기록 2건 · 대화 2개 · 마지막 [^\n]+\n- one · 브랜치 2\(열림 1\) · 기록 4건 · 대화 1개 · 마지막 [^\n]+\n- none · 브랜치 0\(열림 0\) · 기록 0건 · 대화 0개 · 마지막 없음\n\n## 최근 활동 대화 \(2개 중 2개\)\n- claude:a · 기록 5건 · 자리 3곳 \(one, two\) · 마지막 [^\n]+\n- claude:ab · 기록 1건 · 자리 1곳 \(two\) · 마지막 [^\n]+$/,
    );
  assert.match(
    read({ action: 'branch', all: true, limit: 1 }),
    /3개 중 1개\)\n- two [^\n]+\n\(외 2개 — limit=0으로 전체 조회\)\n\n## 최근 활동 대화 \(2개 중 1개\)\n[^\n]+\n\(외 1개 — limit=0으로 전체 조회\)$/,
  );
});

test('every view stays within MAP_CHARS, says what it left out, and shown + left out is all', () => {
  const dir = fresh('long-');
  const long = '긴요약😀'.repeat(200);
  const N = 900;
  // Many conversations, branches and sessions with long names, and one conversation over all of them.
  const name = (kind, i) => `${kind}${'가'.repeat(50)}${i}`;
  let text = '';
  for (let i = 0; i < N; i++) {
    const stem = name('b', i);
    text +=
      declare('S', stem, i, 'main', long) +
      rec(i, stem, 'claude:one', { summary: long }) +
      rec(N + i, 'main', `codex:${'c'.repeat(60)}${i}`, { summary: long });
  }
  session(dir, 'S', text);
  for (let i = 0; i < 400; i++) session(dir, name('s', i), rec(i, 'main', 'claude:one'));
  const s = sessions(dir);
  const read = (args) => s.inspect({ limit: 0, ...args });
  // One conversion of the text into counts per section: [title, start of a row, all].
  const total = N + 400;
  for (const [args, parts] of [
    [{ action: 'conversation', id: 'claude:one' }, [['## 기록', '- ', total]]],
    [{ action: 'conversation', id: 'claude:one', limit: 1000 }, [['## 기록', '- ', total]]],
    [
      { action: 'branch', name: 'S', branch: 'main' },
      [
        ['## 참여 대화', '- ', N],
        ['## 기록', '- ', N],
      ],
    ],
    [
      { action: 'branch', name: 'S' },
      [
        ['## 작업 브랜치', '- ', N + 1],
        ['## 참여 대화', '- ', N + 1],
      ],
    ],
    [
      { action: 'branch', all: true },
      [
        ['## 작업 세션', '- ', 401],
        ['## 최근 활동 대화', '- ', N + 1],
      ],
    ],
  ]) {
    const out = read(args);
    assert.ok(out.length <= MAP_CHARS, `${JSON.stringify(args)} ${out.length}`);
    assert.ok(out.length > MAP_CHARS * 0.9, `${JSON.stringify(args)} ${out.length}`);
    assert.match(out, /글자 한도 30,000자에서 잘랐습니다\)/);
    assert.ok(out.split('\n').every((l) => l.length <= (l.startsWith('이동: ') ? 440 : 300)));
    assert.ok(out.isWellFormed());
    for (const [title, row, all] of parts) {
      const c = counts(out, title, row);
      assert.equal(c.shown + c.omitted, all, `${JSON.stringify(args)} ${title} ${JSON.stringify(c)}`);
      const said = / 중 (\d+)[건개]\)$/.exec(c.heading);
      if (said) assert.equal(Number(said[1]), c.shown);
    }
  }
  const talk = read({ action: 'conversation', id: 'claude:one', limit: 5 });
  assert.match(talk, /\n이동: \(앞 \d+번\) … → /);
  const branches = counts(talk, '## 거친 작업 브랜치', '- ');
  assert.deepEqual([branches.shown, branches.omitted], [30, N - 30]);
  assert.ok(read({ action: 'branch', name: 'S', branch: name('b', 1) }).length < 2000);
});

// A session still in the layout of 0.10.13: index lines on main for the saves of a branch.
const legacy = () => {
  const dir = fresh('old-');
  const stub = (minute, name, talk = '') =>
    `\n\n## ${at(minute)}\n\n요약: r${minute}\n${talk ? `대화: ${talk}\n` : ''}이름표: ${name} · 본문: work/${name}/history.md\n\n\n`;
  session(
    dir,
    'demo',
    rec(1, 'main', 'claude:x') + stub(2, 'A', 'claude:x') + stub(3, 'gone') + stub(4, 'A') + rec(5, 'main', 'claude:x'),
  );
  put(
    path.join(dir, '.head/sessions/demo/work/A/history.md'),
    declare('demo', 'A', 1).trimStart() + [2, 4].map((m) => rec(m, 'main', m === 2 ? 'claude:x' : 'claude:y')).join(''),
  );
  return dir;
};

test('a session not converted: its index lines are left out of every count, one without its branch stays; converting changes nothing', () => {
  const dir = legacy(),
    s = sessions(dir);
  const views = () =>
    [
      { action: 'conversation', id: 'claude:x' },
      { action: 'branch', name: 'demo', branch: 'main' },
      { action: 'branch', name: 'demo', branch: 'A' },
      { action: 'branch', name: 'demo' },
      { action: 'branch', all: true },
    ].map((args) => s.inspect({ limit: 0, ...args }));
  const talks = () =>
    withGraph(dir, (g) => {
      const visible = new Set(g.visible('demo').map((r) => r.id));
      const rows = g.db.prepare("SELECT id,conversation FROM nodes WHERE kind='checkpoint' ORDER BY id").all();
      // What is left out is on no conversation's chain.
      const chained = new Set(convEdges(g).flat());
      assert.ok(rows.every((r) => visible.has(r.id) || !chained.has(r.id)));
      return {
        rows: rows.filter((r) => visible.has(r.id)).map((r) => [r.id, r.conversation]),
        edges: convEdges(g),
        hidden: rows.length - visible.size,
      };
    });
  const before = views(),
    old = talks();
  assert.equal(old.hidden, 2);
  assert.deepEqual(
    old.edges,
    [
      [checkpointId('demo', 'main', at(1)), checkpointId('demo', 'A', at(2))],
      [checkpointId('demo', 'A', at(2)), checkpointId('demo', 'main', at(5))],
    ].sort(),
  );
  assert.match(before[0], /\n이동: 메인\(1\) → A\(1\) → 메인\(1\)\n/);
  assert.match(before[1], /기록 3건 · 참여 대화 1개 · 대화 미기록 1건/);
  assert.match(before[1], /\[미기록\] · r3\n/);
  assert.match(before[3], /작업 브랜치 1개\(열림 1\) · 기록 5건 · 참여 대화 2개/);
  const script = fileURLToPath(new URL('./migrate-single-history.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(fs.existsSync(path.join(dir, INDEX)), false); // built again by the next read
  assert.deepEqual(talks(), { ...old, hidden: 0 });
  assert.deepEqual(views(), before);
});

test('moves: no step writes it, and a connection that has it loses it at the next one', () => {
  const { dir, s, call, open, save } = project();
  open('a', 'A');
  const file = path.join(dir, '.head/state/conversations/claude-a.json');
  const steps = [
    () => call('load', { name: 'one' }, 'a'),
    () => save('a', 'A', 'A1'),
    () => call('branch', { action: 'create', branch: 'B', goal: 'B', problem: 'P', ...COURSE }, 'a'),
    () => save('a', 'B', 'B1'),
    () => call('branch', { action: 'abandon', reason: 'r' }, 'a'),
    () => save('a', 'A', 'A끝', { recap: 'r' }),
    () => call('load', { branch: 'A' }, 'a'),
    () => save('a', null, '메인'),
    () => s.start({ conversation_id: 'a' }),
  ];
  for (const [i, step] of steps.entries())
    for (const old of [false, true]) {
      if (old)
        fs.writeFileSync(
          file,
          JSON.stringify({
            ...s.connection('a'),
            memory: 'session',
            moves: [{ session: 'one', branch: null, seeded: true }],
          }),
        );
      // The second run of a step that cannot be repeated is the load that puts the place right.
      if (old && [2, 4].includes(i)) call('load', {}, 'a');
      else step();
      const now = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const key of ['moves', 'seeded', 'via']) assert.equal(key in now, false, `step ${i} ${key}`);
      if (old) assert.equal(now.memory, 'session');
      assert.ok(now.session === 'one' && 'branch' in now && now.bound_at);
    }
});

test('read branch: the conversation a record line names opens as that one, whatever others begin with', () => {
  const { dir, read } = project();
  const uuids = ['01234567-aaaa-4000-8000-000000000001', '01234567-aaaa-4000-8000-000000000002'];
  const talks = ['codex:abcdefgh', 'codex:abcdefghij', 'claude:abcdefgh-other', ...uuids.map((id) => `claude:${id}`)];
  fs.appendFileSync(historyOf(dir, 'one'), talks.map((talk, i) => rec(100 + i, 'main', talk)).join(''));
  // One that only another session has counts too.
  fs.appendFileSync(historyOf(dir, 'two'), rec(200, 'main', 'claude:abcdefgh-otter'));
  const view = read({ action: 'branch', name: 'one', branch: 'main' });
  const named = [...view.matchAll(/ \[([^\]]+)\] · r(\d+)$/gm)].map((m) => [talks[m[2] - 100], m[1]]);
  assert.equal(named.length, talks.length);
  for (const [talk, shown] of named)
    assert.equal(read({ action: 'conversation', id: shown }).split('\n')[0], `# 대화: ${talk}`, shown);
  const shown = new Map(named);
  assert.equal(shown.get('codex:abcdefgh'), 'codex:abcdefgh');
  assert.equal(shown.get('codex:abcdefghij'), 'codex:abcdefghi');
  assert.equal(shown.get('claude:abcdefgh-other'), 'claude:abcdefgh-oth');
  assert.deepEqual(
    [...shortConversations(['claude:12345678-only', 'codex:12345678-only', 'claude:x'])],
    [
      ['claude:12345678-only', 'claude:12345678'],
      ['claude:x', 'claude:x'],
      ['codex:12345678-only', 'codex:12345678'],
    ],
  );
  // The whole key is looked up by index, without listing every conversation.
  withGraph(dir, (g) => {
    const asked = [],
      prepare = g.db.prepare.bind(g.db);
    g.db.prepare = (sql) => (asked.push(sql), prepare(sql));
    assert.equal(g.resolveConversation('codex:abcdefgh'), 'codex:abcdefgh');
    g.db.prepare = prepare;
    assert.equal(asked.length, 1);
    assert.match(
      plan(g, asked[0], 'codex:abcdefgh').join('\n'),
      /^SEARCH nodes USING COVERING INDEX nodes_conversation \(conversation=\? AND kind=\?\)$/,
    );
  });
});

test('read conversation: 20,000 moves are drawn from the last ones back, at once', () => {
  const dir = fresh('moves-');
  const stems = ['가', '나'].map((c) => c.repeat(55)),
    N = 20000;
  session(
    dir,
    'S',
    stems.map((stem) => declare('S', stem, 0)).join('') +
      Array.from({ length: N }, (_, i) => rec(i, stems[i % 2], 'claude:x')).join(''),
  );
  withGraph(dir, (g) => {
    const started = performance.now(),
      view = g.conversationView('claude:x', { limit: 1 }),
      took = performance.now() - started;
    assert.ok(took < 1000, `${took}ms`);
    const line = view.split('\n').find((l) => l.startsWith('이동: '));
    assert.ok(line.length <= 440 && line.length > 340, String(line.length));
    const [, left, moves] = /^이동: \(앞 (\d+)번\) … → (.+)$/.exec(line);
    const shown = moves.split(' → ');
    assert.equal(Number(left) + shown.length, N);
    assert.deepEqual(
      shown,
      shown.map((_, i) => `${stems[(Number(left) + i) % 2]}(1)`),
    );
  });
});

test('an index line without its branch file is a record of its conversation; one with it is not, as files come and go', () => {
  const dir = fresh('orphan-');
  const X = 'claude:x';
  const stub = (minute, name) =>
    `\n\n## ${at(minute)}\n\n요약: r${minute}\n대화: ${X}\n이름표: ${name} · 본문: work/${name}/history.md\n\n\n`;
  session(dir, 'demo', rec(1, 'main', X) + stub(2, 'A') + stub(3, 'missing') + rec(4, 'main', X));
  const file = (name) => path.join(dir, '.head/sessions/demo/work', name, 'history.md');
  const own = (name, minute, talk) => declare('demo', name, 1).trimStart() + rec(minute, 'main', talk);
  const id = (stem, minute) => checkpointId('demo', stem, at(minute));
  const check = (expected) => {
    const seen = withGraph(dir, (g) => {
      const ids = g.byConversation(X).map((r) => r.id);
      assert.deepEqual(
        g.byConversation(X, { session: 'demo' }).map((r) => r.id),
        ids,
      );
      return { ids, ...capture(g) };
    });
    assert.deepEqual(seen.ids, expected);
    assert.deepEqual(seen.conv, expected.slice(1).map((dst, i) => [expected[i], dst]).sort());
    fs.unlinkSync(path.join(dir, INDEX));
    const { ids: _, reindexed: _i, ...incremental } = seen;
    const { reindexed: _f, ...whole } = withGraph(dir, capture);
    assert.deepEqual(incremental, whole);
  };
  put(file('A'), own('A', 2, X));
  check([id('main', 1), id('A', 2), id('main', 3), id('main', 4)]);
  const s = sessions(dir);
  const main = s.inspect({ action: 'branch', name: 'demo', branch: 'main' });
  assert.match(main, /\n기록 3건 · 참여 대화 1개\n/);
  assert.match(main, / \[claude:x\] · r3\n/);
  assert.doesNotMatch(main, /미기록| · r2\n/);
  // The place an index line is at is not another place of the conversation.
  assert.match(main, / · 다른 자리 1곳\n/);
  // The files change, the lines on main do not; the branch's own record names another conversation.
  put(file('missing'), own('missing', 3, 'codex:y'));
  check([id('main', 1), id('A', 2), id('main', 4)]);
  fs.rmSync(path.dirname(file('missing')), { recursive: true });
  check([id('main', 1), id('A', 2), id('main', 3), id('main', 4)]);
  fs.rmSync(path.dirname(file('A')), { recursive: true });
  check([1, 2, 3, 4].map((minute) => id('main', minute)));
});

test('read branch: only the moves may pass 300 characters', () => {
  const { dir, read } = project();
  const parent = '부'.repeat(180);
  fs.appendFileSync(
    historyOf(dir, 'one'),
    declare('one', parent, 0) + declare('one', 'child', 1, parent, '목'.repeat(120)) + rec(2, 'child', 'claude:a'),
  );
  const line = read({ action: 'branch', name: 'one', branch: 'child' })
    .split('\n')
    .find((l) => l.startsWith('상태: '));
  assert.ok(line.length <= 300, String(line.length));
  assert.match(line, /^상태: 열림 · 상위: 부{180} · 목표: 목+…$/);
});

test('read: all is only for branch; the limit of 0 says where it ends', () => {
  const { read } = project();
  for (const action of ['conversation', 'map', 'recent', 'find', 'overview'])
    assert.throws(() => read({ action, all: true }, 'a'), /^Error: all은 branch 조회에서만 씁니다\.$/);
  assert.match(read({ action: 'conversation', all: false }, 'a'), /^# 대화: claude:a\n/);
  const { description } = DEFINITIONS.find((t) => t.name === 'read');
  assert.ok(description.length <= 4096);
  assert.ok(description.endsWith('0 is all (for map, conversation, and branch, up to the 30,000-character limit).'));
});
