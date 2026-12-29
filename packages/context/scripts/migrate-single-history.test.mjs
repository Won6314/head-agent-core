import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sessions } from '../core/sessions.mjs';
import { withGraph, checkpointId } from '../core/graph.mjs';
import { matchShort } from '../core/map-view.mjs';
import { branchBlocks, parseHistory } from '../core/history.mjs';
import { branchHeader } from '../core/branch-format.mjs';
import { convert, compare } from '../core/single-history.mjs';
// Records in the layout of 0.10.13 and before, written out here, taken into one history.md by the
// command itself.
const root = process.env.HEAD_CONTEXT_TEST_ROOT;
const SCRIPT = fileURLToPath(new URL('./migrate-single-history.mjs', import.meta.url));
const at = (minute) => new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();
const rec = (minute, summary, { head = '', body = `${summary} 본문`, next = '' } = {}) =>
  `\n\n## ${at(minute)}\n\n요약: ${summary}\n${head}\n${body}\n${next ? `\n다음: ${next}\n` : ''}\n`;
const index = (minute, name, summary) =>
  `\n\n## ${at(minute)}\n\n요약: ${summary}\n이름표: ${name} · 본문: work/${name}/history.md\n\n\n`;
const head = (name, minute, { parent = 'main', anchor = null, status = '열림', recap = '', label = name } = {}) =>
  `<!-- head-context branch:1 -->\n# ${name}\n\n이름표: ${label}\n시작: ${at(minute)}\n갈래: demo/${parent === 'main' ? '메인' : parent}@${anchor === null ? '없음' : at(anchor)}\n갈래-ID: ${anchor === null ? '' : checkpointId('demo', parent, at(anchor))}\n상태: ${status}\n${recap ? `\n## 지금까지 요약\n\n${recap}\n` : ''}`;
const project = (files) => {
  const dir = fs.mkdtempSync(path.join(root, 'convert-')),
    folder = path.join(dir, '.head/sessions/demo');
  const put = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  };
  put('context.md', '# demo\n\n방향');
  for (const [name, text] of Object.entries(files)) put(name, text);
  return { dir, folder, put, read: (name = 'history.md') => fs.readFileSync(path.join(folder, name), 'utf8') };
};
const run = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, dir, ...args], { encoding: 'utf8' });
// Every file under a folder with its bytes.
const snapshot = (dir) =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name))
      .sort()
      .map((f) => [path.relative(dir, f), fs.readFileSync(f, 'utf8')]),
  );
const points = (dir, id) =>
  withGraph(dir, (g) =>
    g.db
      .prepare("SELECT dst FROM edges WHERE src=? AND kind='points' ORDER BY dst")
      .all(id)
      .map((e) => path.relative(path.join(dir, '.head/sessions/demo'), e.dst.slice(5))),
  );
// The cases measured on real records: index lines, one without its branch, fork points on index
// lines, a branch under a branch, merge and abandon entries, doubled and literal ../../, a repeated time.
const cases = () => ({
  'history.md':
    '<!-- restore-ids -->\n' +
    rec(0, '메인 시작') +
    index(2, 'A', 'A 첫') +
    index(4, 'gone', '고아 줄') +
    index(5, 'A', 'A 둘') +
    index(7, 'B', 'B 하나') +
    rec(8, 'A 둘', { head: '상태: 끝남\n브랜치: A\n기록: work/A/history.md\n', body: 'A 정리' }) +
    rec(9, 'C 일', { head: '상태: 중단\n브랜치: C\n기록: work/C/history.md\n이유: 그만둠\n', body: '중단했습니다.' }),
  'work/A/history.md':
    head('A', 1, { anchor: 0, status: '끝남', recap: 'A 정리', label: '옛 이름표' }) +
    rec(2, 'A 첫', {
      head: '대화: claude:x\n',
      body: '[a](../../work/2026-11/a.md) 와 `[b](../../work/2026-11/a.md)` 와 `../../` 와 [c](../../../../work/none.md) [d](../2026-11/a.md) [e](../none.md)',
      next: '이어서',
    }) +
    rec(5, 'A 둘') +
    rec(5, 'A 둘 같은 시각'),
  'work/B/history.md': head('B', 6, { parent: 'A', anchor: 5 }) + rec(7, 'B 하나', { next: 'B 다음' }),
  'work/C/history.md': head('C', 6, { anchor: 5, status: '중단' }) + rec(6, 'C 일'),
  'work/D/history.md': head('D', 3, { anchor: 2, status: '멈춤' }),
  'work/2026-11/a.md': 'a',
});

test('converts one to one: records, short IDs, declarations, fork points, links, merges; the originals are backed up', () => {
  const { dir, folder, read } = project(cases());
  const before = snapshot(folder);
  const old = withGraph(dir, (g) => ({
    short: [...g.shortIds('demo')],
    errors: g.errors,
    merges: g.db.prepare("SELECT src,dst FROM edges WHERE kind='merge' ORDER BY src").all(),
  }));
  assert.deepEqual(old.errors, []);
  const dry = run(dir, '--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(
    dry.stdout,
    /- demo: 작업 브랜치 4개 · 남긴 기록 9 · 뺀 중복 줄 3 · 고아 줄\(남김\) 1 · 옮긴 갈래 2 · 되돌린 링크 4 · 검증 통과/,
  );
  assert.deepEqual(snapshot(folder), before);
  assert.equal(fs.existsSync(path.join(dir, '.head/backup')), false);
  const real = run(dir);
  assert.equal(real.status, 0, real.stderr);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'work')), ['2026-11']);
  const [backup] = fs.readdirSync(path.join(dir, '.head/backup'));
  assert.match(backup, /^single-history-\d{8}T\d+Z$/);
  const saved = snapshot(path.join(dir, '.head/backup', backup, 'demo'));
  assert.deepEqual(
    Object.keys(saved),
    ['history.md', ...'ABCD'].map((n) => (n.length > 1 ? n : `work/${n}/history.md`)),
  );
  for (const [name, text] of Object.entries(saved)) assert.equal(text, before[name]);
  const text = read();
  assert.ok(text.startsWith('<!-- restore-ids -->\n'));
  assert.ok(
    text.includes(
      '[a](work/2026-11/a.md) 와 `[b](work/2026-11/a.md)` 와 `../../` 와 [c](../../work/none.md) [d](work/2026-11/a.md) [e](../none.md)',
    ),
    text,
  );
  assert.deepEqual(
    parseHistory(text).map((e) => `${e.stem} ${e.summary}`),
    [
      'main 메인 시작',
      'A A 첫',
      'main 고아 줄',
      'A A 둘',
      'A A 둘 같은 시각',
      'C C 일',
      'B B 하나',
      'main A 둘',
      'main C 일',
    ],
  );
  const heads = Object.fromEntries(branchBlocks(text).map((b) => [b.name, branchHeader(b.body)]));
  assert.deepEqual(
    [heads.A.label, heads.A.status, heads.A.recap, heads.D.status],
    ['옛 이름표', '끝남', 'A 정리', '멈춤'],
  );
  // Fork points on index lines moved to the main record kept before them: the time and the ID.
  assert.deepEqual([heads.C.anchor, heads.C.anchor_id], [at(4), checkpointId('demo', 'main', at(4))]);
  assert.deepEqual([heads.D.anchor, heads.D.anchor_id], [at(0), checkpointId('demo', 'main', at(0))]);
  assert.deepEqual([heads.B.parent, heads.B.anchor], ['A', at(5)]);
  withGraph(dir, (g) => {
    assert.deepEqual(g.errors, []);
    const ids = g.checkpoints('demo').map((r) => r.id);
    for (const [id, short] of old.short)
      if (ids.includes(id)) assert.deepEqual(matchShort(ids, short), [id]);
      else assert.match(id, /^demo\/main@/);
    assert.deepEqual(g.db.prepare("SELECT src,dst FROM edges WHERE kind='merge' ORDER BY src").all(), old.merges);
  });
  // Again: nothing to do, nothing changed.
  const done = snapshot(dir);
  const again = run(dir);
  assert.deepEqual([again.status, again.stdout.includes('할 일 0건')], [0, true]);
  assert.deepEqual(snapshot(dir), done);
});

test('stopped after history.md was replaced: running it again finishes; a branch file that says something else stops it', () => {
  const { dir, folder, put, read } = project(cases());
  const originals = cases();
  assert.equal(run(dir).status, 0);
  const converted = read();
  const restore = () => {
    for (const name of ['A', 'B', 'C', 'D']) put(`work/${name}/history.md`, originals[`work/${name}/history.md`]);
  };
  restore();
  assert.throws(
    () => sessions(dir).load({ name: 'demo', branch: 'A', conversation_id: 'c' }),
    /옛 기록 형식입니다\(work\/<작업 브랜치>\/history\.md 4개\)/,
  );
  const again = run(dir);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /이미 옮겨진 옛 파일 4개/);
  assert.equal(read(), converted);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'work')), ['2026-11']);
  const backups = fs.readdirSync(path.join(dir, '.head/backup')).sort();
  assert.equal(backups.length, 2);
  assert.ok(fs.existsSync(path.join(dir, '.head/backup', backups[1], 'demo/work/A/history.md')));
  // One record more, another start, another parent: refused, and nothing changes.
  for (const change of [
    (t) => t + rec(30, '더 있는 기록'),
    (t) => t.replace(/시작: .*/, `시작: ${at(59)}`),
    (t) => t.replace(/갈래: .*/, '갈래: demo/B@없음'),
  ]) {
    put('work/A/history.md', change(originals['work/A/history.md']));
    const before = snapshot(folder);
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /작업 브랜치 'A'이 history\.md와 work\/A\/history\.md에 서로 다르게 있습니다/);
    assert.deepEqual(snapshot(folder), before);
  }
});

test('an index built while a conversion was stopped is right again once the branch files are gone', () => {
  const { dir, folder, put } = project(cases());
  assert.equal(run(dir).status, 0);
  put('work/A/history.md', cases()['work/A/history.md']);
  withGraph(dir, () => {}); // both hold A's records now
  fs.rmSync(path.join(folder, 'work/A'), { recursive: true }); // removed, and stopped before the index was reset
  assert.deepEqual(
    withGraph(dir, (g) => [g.errors, g.own('demo', 'A').length, g.header('demo', 'A').status]),
    [[], 3, '끝남'],
  );
});

test('branches an older plugin opened after a conversion are taken in, with the ones under them', () => {
  const { dir, put, read } = project({
    'history.md': rec(0, '메인') + rec(1, '메인 둘'),
    'work/X/history.md': head('X', 2, { anchor: 1 }) + rec(3, 'X 하나'),
  });
  assert.equal(run(dir).status, 0);
  // The older plugin reads every record as main's, so C forks at X's record; D and E are under C.
  put('history.md', read() + index(5, 'C', 'C 하나') + index(7, 'D', 'D 하나'));
  put('work/C/history.md', head('C', 4, { anchor: 3 }) + rec(5, 'C 하나'));
  put('work/D/history.md', head('D', 6, { parent: 'C', anchor: 5 }) + rec(7, 'D 하나'));
  put('work/E/history.md', head('E', 8, { parent: 'D', anchor: 7 }) + rec(9, 'E 하나'));
  const r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /보정한 갈래\(변환 뒤 옛 판이 연 브랜치\) 1개, 풀린 오류 3건/);
  assert.match(r.stdout, /보정: 갈래 체크포인트 없음: C ← main@/);
  assert.match(r.stdout, /보정: 브랜치 부모를 찾지 못했습니다: C\n[\s\S]*보정: 브랜치 부모를 찾지 못했습니다: D\n/);
  withGraph(dir, (g) => {
    assert.deepEqual(g.errors, []);
    assert.equal(g.header('demo', 'C').anchor_id, checkpointId('demo', 'main', at(1)));
    assert.deepEqual(
      g.lineage('demo', 'E').map((x) => g.detail(x).summary),
      ['메인', '메인 둘', 'C 하나', 'D 하나', 'E 하나'],
    );
  });
  // With no main record before it, there is no fork point.
  const bare = project({
    'history.md': `${head('X', 0)}${rec(1, 'X').replace('Z\n', 'Z · 작업 브랜치: X\n')}`,
    'work/C/history.md': head('C', 2, { anchor: 1 }) + rec(3, 'C'),
  });
  assert.equal(run(bare.dir).status, 0);
  const c = branchBlocks(bare.read()).find((b) => b.name === 'C').body;
  assert.match(c, /갈래: demo\/메인@없음\n갈래-ID: \n/);
});

test('a branch folder with other files stays with them, and its records point at the same files; other errors refuse everything', () => {
  const { dir, folder, put } = project({
    'history.md': rec(0, '메인'),
    'work/B/history.md':
      head('B', 1, { anchor: 0 }) +
      rec(2, 'B', { body: '`notes.md` [a](../../../../work/2026-11/a.md) [b](../../work/2026-11/a.md)' }),
    'work/B/notes.md': 'n',
    'work/2026-11/a.md': 'a',
  });
  const id = checkpointId('demo', 'B', at(2)),
    before = points(dir, id);
  assert.deepEqual(before, ['work/2026-11/a.md', 'work/B/notes.md']);
  const r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /다른 파일이 있어 남긴 폴더:\n- [^\n]+\/work\/B: notes\.md/);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'work/B')), ['notes.md']);
  assert.deepEqual(points(dir, id), before);
  // A second session whose fork point is nowhere: neither session is touched.
  put('work/K/history.md', head('K', 3) + rec(4, 'K'));
  const bad = path.join(dir, '.head/sessions/bad');
  fs.mkdirSync(path.join(bad, 'work/L'), { recursive: true });
  fs.writeFileSync(path.join(bad, 'context.md'), 'bad');
  fs.writeFileSync(path.join(bad, 'work/L/history.md'), head('L', 1, { anchor: 40 }) + rec(2, 'L'));
  const all = snapshot(path.join(dir, '.head/sessions'));
  const refused = run(dir);
  assert.equal(refused.status, 1);
  assert.match(
    refused.stderr,
    /검증 실패: bad — 오류 2건 \(예: 변환 전: 갈래 체크포인트 없음: L ← [^\n]+아무것도 바꾸지 않았습니다\./,
  );
  assert.deepEqual(snapshot(path.join(dir, '.head/sessions')), all);
  for (const args of [['relative/path'], [], [dir, '--apply']]) {
    const usage = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    assert.deepEqual([usage.status, /사용법/.test(usage.stderr)], [1, true]);
  }
});

test('compare sees a difference in anything it promises', () => {
  const { dir, read } = project(cases());
  const topics = path.join(dir, '.head/sessions'),
    main = read(),
    branches = ['A', 'B', 'C', 'D'].map((name) => ({ name, text: read(`work/${name}/history.md`) })),
    converted = convert({ session: 'demo', dir: path.join(topics, 'demo'), main, branches });
  const items = (edit) =>
    compare({ topics, session: 'demo', main, converted: { ...converted, text: edit(converted.text) } }).failures.map(
      (f) => f.item,
    );
  assert.deepEqual(
    items((t) => t),
    [],
  );
  for (const [edit, item] of [
    [(t) => t.replace('B 하나 본문', '다른 본문'), '내용(본문)'],
    [(t) => t.replace('요약: B 하나', '요약: 다름'), '내용(요약)'],
    [(t) => t.replace('다음: B 다음', '다음: 다름'), '내용(next)'],
    [(t) => t.replace('대화: claude:x', '대화: claude:y'), '내용(conversation)'],
    [
      (t) => t.replace('[a](work/2026-11/a.md)', '[a](none.md)').replaceAll('](work/2026-11/a.md)', '](none.md)'),
      'points 간선',
    ],
    [(t) => t.replace('기록: work/A/history.md', '기록: work/Z/history.md'), 'merge 간선'],
    [(t) => t.replace('이름표: 옛 이름표', '이름표: 새'), '작업 브랜치(label)'],
    [(t) => t.replace('상태: 멈춤', '상태: 열림'), '작업 브랜치(status)'],
    [(t) => t.replace(`${at(7)} · 작업 브랜치: B`, `${at(7)}`), '기록 ID와 순서'],
    [(t) => t.replace(/갈래: demo\/메인@.*\n갈래-ID: .*/, '갈래: demo/메인@없음\n갈래-ID: '), '계보'],
    [(t) => t.replace(/갈래-ID: demo\/A@.*/, '갈래-ID: demo/A@none'), '오류'],
  ])
    assert.ok(items(edit).includes(item), `${item}: ${items(edit)}`);
});

test('a session not converted yet is read as before and refuses every write with the command to run; the rest goes on', () => {
  const { dir, folder } = project(cases());
  const s = sessions(dir),
    c = { conversation_id: 'c' };
  assert.match(s.load({ name: 'demo', branch: 'B', ...c }), /이 대화의 작업 브랜치: B\n[\s\S]*다음: B 다음/);
  assert.match(s.inspect({ action: 'recent', count: 0, ...c }), /A 첫[\s\S]*B 하나/);
  assert.match(s.list(), /demo/);
  const before = snapshot(folder);
  for (const write of [
    () => s.save({ branch: null, summary: 'x', history: 'y', files: [], ...c }),
    () => s.save({ branch: 'new', summary: 'x', history: 'y', next: 'n', files: [], ...c }),
    () => s.branch({ action: 'create', branch: 'new', goal: 'new', problem: 'P', ...COURSE, ...c }),
    () => s.branch({ action: 'attach', branch: 'B', ...c }),
    () => s.branch({ action: 'abandon', reason: 'r', ...c }),
    () => s.load({ branch: 'A', ...c }),
  ])
    assert.throws(write, (error) => {
      assert.match(error.message, /^작업 세션 'demo'은 옛 기록 형식입니다\(work\/<작업 브랜치>\/history\.md 4개\)/);
      assert.ok(
        error.message.includes(`미리 보기: node "${SCRIPT}" "${dir}" --dry-run\n변환: node "${SCRIPT}" "${dir}"`),
      );
      return true;
    });
  assert.deepEqual(snapshot(folder), before);
  assert.equal(s.connection('c').branch, 'B');
  s.todo({ action: 'add', text: '할 일', due: '2099-01-05', kind: 'needs_decision', ...c });
  assert.equal(run(dir).status, 0);
  assert.match(
    s.save({ branch: 'B', summary: '이어서', history: 'y', next: 'n', files: [], ...c }),
    /'B'에 기록했습니다/,
  );
  // An index line whose branch is elsewhere stays when a branch of that name is opened.
  s.branch({ action: 'create', branch: 'gone', goal: 'gone', problem: 'P', ...COURSE, ...c });
  s.save({ branch: 'gone', summary: '새 일', history: 'y', next: 'n', files: [], ...c });
  assert.match(s.inspect({ action: 'map', limit: 0, ...c }), / 고아 줄/);
});

test('guards against body marker truncation, quoted index lines, and altered leftover branch files on rerun', () => {
  // 4-1: a legacy branch file with a second BRANCH_MARKER line inside a body is refused, never truncated.
  const embedded = project({
    'history.md': rec(0, '시작'),
    'work/A/history.md': head('A', 1) + rec(2, 'A 첫', { body: '앞\n<!-- head-context branch:1 -->\n뒤', next: '계속' }),
  });
  const r1 = run(embedded.dir);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /표지 줄/);

  // 4-2: a main record quoting an indented index line or carrying body prose is kept whole.
  const quoted = project({
    'history.md':
      rec(0, '인용 기록', { body: '예시:\n    이름표: A · 본문: work/A/history.md\n본문 유지', next: '다음 유지' }) +
      index(2, 'A', 'A 첫'),
    'work/A/history.md': head('A', 1, { anchor: 0 }) + rec(2, 'A 첫', { next: 'A 다음' }),
  });
  assert.equal(run(quoted.dir).status, 0);
  const entries = parseHistory(quoted.read());
  assert.equal(entries.length, 2);
  assert.match(entries[0].body, /이름표: A · 본문: work\/A\/history\.md[\s\S]*본문 유지/);
  assert.equal(entries[0].next, '다음 유지');

  // 4-3: a leftover legacy branch file whose status or body was modified after a mid-run stop is refused, not deleted.
  const altered = project(cases());
  assert.equal(run(altered.dir).status, 0);
  altered.put('work/B/history.md', head('B', 6, { parent: 'A', anchor: 5, status: '중단' }) + rec(7, 'B 하나', { body: '바뀐 본문' }));
  const r3 = run(altered.dir);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /서로 다르게 있습니다/);
  assert.equal(fs.existsSync(path.join(altered.folder, 'work/B/history.md')), true);
});
