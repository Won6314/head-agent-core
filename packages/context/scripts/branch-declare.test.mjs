import { COURSE, DRAFT, beforeContracts } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { sessions } from '../core/sessions.mjs';
import { branchBlocks } from '../core/history.mjs';
import { branchHeader, branchText } from '../core/branch-format.mjs';
import { callTool } from '../core/mcp.mjs';
import { tailFile } from '../core/turn-tail.mjs';
import * as T from '../core/tf.mjs';
import { actions, deps } from './tf.mjs';

const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
function setup(config) {
  const dir = fs.mkdtempSync(path.join(root, 'declare-'));
  if (config) {
    fs.mkdirSync(path.join(dir, '.head'));
    fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify(config(dir)));
  }
  let time = Date.parse('2026-12-01T00:00:00.000Z');
  const s = sessions(dir, { now: () => (time += 60000) });
  const folder = path.join(dir, '.head/sessions/demo'),
    history = path.join(folder, 'history.md');
  s.create({ name: 'demo', context: '# demo\n\n방향', conversation_id: 'c' });
  s.load({ name: 'demo', conversation_id: 'other' });
  const create = (branch, args = {}, id = 'c') =>
    callTool(
      s,
      'branch',
      { action: 'create', branch, ...('ongoing' in args ? {} : { goal: 'G' }), problem: 'P', ...COURSE, ...args },
      id,
      dir,
    );
  const save = (branch, args = { next: 'n' }, id = 'c') =>
    s.save({ branch, summary: '일', history: '본문', files: [], conversation_id: id, ...args });
  const doc = (name) => fs.readFileSync(path.join(folder, 'branches', `${name}.md`), 'utf8');
  const block = (name) => branchBlocks(fs.readFileSync(history, 'utf8')).find((b) => b.name === name).body;
  const header = (name) => branchHeader(block(name));
  // A branch opened by a version whose save opened it: no kind, no document.
  const old = (name, label = '옛 목표') =>
    fs.appendFileSync(
      history,
      `\n\n${branchText({ name, label, session: 'demo', parent: 'main', started: new Date((time += 60000)).toISOString() })}`,
    );
  // Everything a declaration writes, byte for byte.
  const all = () => {
    const docs = path.join(folder, 'branches');
    return [
      fs.existsSync(history) ? fs.readFileSync(history, 'utf8') : null,
      fs.existsSync(docs) ? fs.readdirSync(docs).map((f) => [f, fs.readFileSync(path.join(docs, f), 'utf8')]) : null,
    ];
  };
  const refuse = (run, re) => {
    const before = all();
    assert.throws(run, re);
    assert.deepEqual(all(), before);
  };
  return { dir, s, history, create, save, doc, block, header, old, refuse, all };
}

test('a declaration writes the document and the kind; it is replaced until the first save, and never after', () => {
  const { s, create, save, doc, block, header, refuse } = setup();
  refuse(() => create('A', { ongoing: '맡은 일', goal: 'G' }), /정확히 하나/);
  refuse(() => callTool(s, 'branch', { action: 'create', branch: 'A', problem: 'P', ...COURSE }, 'c'), /정확히 하나/);
  refuse(() => create('A', { goal: '두\n줄' }), /goal는 비어 있지 않은 한 줄/);
  refuse(() => create('A', { ongoing: ' ' }), /ongoing는 비어 있지 않은 글/);
  refuse(() => create('A', { problem: ' ' }), /problem는 비어 있지 않은 글/);
  const said = create('A', { goal: "값 $& 하나를 '정한다'", problem: '첫 줄\n둘째 줄', constraints: ' 지킬 것 ' });
  assert.equal(
    doc('A'),
    "# A\n종류: 목표 있음\n\n## 목표\n값 $& 하나를 '정한다'\n\n## 문제\n첫 줄\n둘째 줄\n\n## 제약\n지킬 것\n\n## 일하는 예상 과정\n**아웃풋**\nO\n**인풋**\nI\n**과정**\nC\n",
  );
  assert.match(
    said,
    /^작업 브랜치 'A'을 열었습니다\(상위: 메인\)\. 이 대화는 이제 여기에 있습니다\.\n\n## 이 대화의 작업 브랜치: A\n문서: [^\n]+\/branches\/A\.md · 선언 \d\d-\d\d \d\d:\d\d · 목표 있음\n\n### 목표\n값 \$& 하나를 '정한다'\n\n### 문제\n첫 줄\n둘째 줄\n\n### 제약\n지킬 것\n\n### 일하는 예상 과정\n\*\*아웃풋\*\*\nO\n\*\*인풋\*\*\nI\n\*\*과정\*\*\nC$/,
  );
  assert.match(block('A'), /^이름표: 값 \$& 하나를 '정한다'\n종류: 목표 있음\n시작: [^\n]+\n갈래: /m);
  // Declared again: another goal, another kind; where it started and what it is under stay.
  const { started, parent } = header('A');
  refuse(() => create('A', { goal: '남의 것' }, 'other'), /이미 있습니다\(이 대화의 자리가 아님\)/);
  assert.match(create('A', { goal: '다른 $1 목표' }), /다시 선언했습니다/);
  assert.match(
    create('A', { ongoing: '계속 살핀다\n- 자세히' }),
    /· 계속 감\n\n### 맡은 일\n계속 살핀다\n- 자세히\n\n### 문제\nP\n\n### 일하는 예상 과정\n/,
  );
  assert.deepEqual(
    [header('A').label, header('A').kind, header('A').started, header('A').declared, header('A').parent],
    ['계속 살핀다', '계속 감', started, '', parent],
  );
  assert.equal(block('A').match(/^(이름표|종류|시작):/gm).length, 3);
  // What a branch below leaves when it closes is no save of this one.
  create('below');
  refuse(() => create('A', { goal: 'G' }, 'other'), /이미 있습니다/);
  save('below', { recap: 'r' });
  refuse(() => create('A', { parent: 'below' }), /상위는 메인입니다/);
  create('A', { goal: '마지막 목표', parent: 'main' });
  save('A');
  for (const id of ['c', 'other'])
    refuse(() => create('A', { goal: '늦은 목표' }, id), /목표는 첫 저장 뒤 바뀌지 않습니다/);
  save('A', { recap: 'r' });
  refuse(() => create('A'), /이미 있고 끝났습니다/);
  create('B');
  s.branch({ action: 'abandon', reason: 'r', conversation_id: 'c' });
  refuse(() => create('B'), /중단한 작업 브랜치입니다/);
});

test('a save on a name not declared writes nothing and says how to declare it; the same save goes in after that', () => {
  const { s, create, save, header, refuse } = setup();
  const same = { summary: 'S', history: 'H', next: 'n', files: [], branch: 'new', conversation_id: 'c' };
  refuse(
    () => s.save(same),
    /'new'이 없어 기록하지 않았습니다\. [\s\S]*branch\(action: "create", branch: "new"[\s\S]*\(지금 이 대화의 자리: 메인\)\.$/,
  );
  refuse(() => save('new', { recap: 'r' }), /'new'이 없어/);
  assert.equal(s.connection('c').branch, null);
  create('new');
  assert.match(s.save(same), /'new'에 기록했습니다/);
  assert.equal(header('new').status, '열림');
});

test('an open branch without a document is saved to, closed and opened again as before; one is given from a conversation on it, and its fields stay', () => {
  const { s, history, create, save, doc, header, old, refuse } = setup();
  old('legacy');
  refuse(() => create('legacy'), /이미 있습니다\. 그 일을 이으려면 attach한 뒤/);
  save('legacy');
  save('legacy', { recap: '첫 정리' });
  s.branch({ action: 'attach', branch: 'legacy', conversation_id: 'c' });
  assert.deepEqual([header('legacy').status, header('legacy').kind], ['열림', '']);
  const records = () => fs.readFileSync(history, 'utf8').split('\n\n## 2').slice(1);
  const before = records();
  refuse(() => create('legacy', { goal: '남의 것' }, 'other'), /이미 있습니다/);
  refuse(() => create('legacy', { parent: 'none' }), /상위는 메인입니다/);
  const started = header('legacy').started;
  assert.match(create('legacy', { goal: '새 목표' }), /'legacy'에 문서를 붙였습니다\./);
  assert.deepEqual(records(), before);
  assert.match(doc('legacy'), /^# legacy\n종류: 목표 있음\n\n## 목표\n새 목표\n/);
  const first = header('legacy');
  assert.deepEqual([first.label, first.kind, first.started, first.recap], ['새 목표', '목표 있음', started, '첫 정리']);
  assert.ok(first.declared > started);
  // The saves from before the document do not settle the goal; the next one does.
  create('legacy', { goal: '고친 목표' });
  const { declared } = header('legacy');
  assert.ok(declared > first.declared);
  save('legacy');
  refuse(() => create('legacy'), /목표는 첫 저장 뒤 바뀌지 않습니다/);
  save('legacy', { recap: 'r' });
  save('legacy', { next: '다시' });
  const last = header('legacy');
  assert.deepEqual([last.status, last.label, last.kind, last.declared], ['열림', '고친 목표', '목표 있음', declared]);
});

test('the check command: a goal sent back writes nothing, no readable answer opens, no lock is held while it runs, and what changed meanwhile refuses', () => {
  // The command does what the file `mode` says and leaves what it was given.
  const script = `
    import fs from 'node:fs';
    import { sessions } from ${JSON.stringify(pathToFileURL(path.resolve('core/sessions.mjs')).href)};
    const input = JSON.parse(fs.readFileSync(0, 'utf8')), mode = fs.readFileSync('mode', 'utf8');
    const lock = fs.existsSync(\`.head/sessions/\${input.session}/history.md.lock\`);
    fs.appendFileSync('asked', JSON.stringify({ ...input, lock }) + '\\n');
    if (mode === 'fail') process.exit(3);
    if (mode === 'race') sessions(process.cwd()).branch({ action: 'create', branch: input.branch, ongoing: 'D', problem: 'P', output: 'O', input: 'I', course: 'C', conversation_id: 'other' });
    console.log({ no: '보는 중\\n{"ok": false, "reason": "끝이 없다"}\\n', bare: '{"ok": false}', broken: '{"ok"' }[mode] || '{"ok": true}');
  `;
  const { dir, s, create, header, refuse, all } = setup((dir) => {
    fs.writeFileSync(path.join(dir, 'check.mjs'), script);
    return { branch_check: [process.execPath, path.join(dir, 'check.mjs')] };
  });
  const mode = (value) => fs.writeFileSync(path.join(dir, 'mode'), value);
  const asked = () =>
    fs
      .readFileSync(path.join(dir, 'asked'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
  mode('no');
  refuse(
    () => create('A', { goal: '흐린 목표' }),
    /^Error: 목표를 되돌려받아 열지 않았습니다\(아무것도 쓰지 않음\): 끝이 없다\n목표를 고쳐 branch create를 다시 부르세요\.$/,
  );
  assert.equal(s.connection('c').branch, null);
  assert.deepEqual(asked(), [{ project: dir, session: 'demo', branch: 'A', goal: '흐린 목표', lock: false }]);
  create('standing', { ongoing: 'D' });
  assert.equal(asked().length, 1);
  mode('bare');
  refuse(() => create('A'), /\(까닭을 받지 못함\)/);
  const said = [],
    was = console.error;
  console.error = (line) => said.push(line);
  try {
    for (const value of ['fail', 'broken']) {
      mode(value);
      assert.match(create(value), /열었습니다/);
    }
  } finally {
    console.error = was;
  }
  assert.equal(said.length, 2);
  mode('race');
  assert.throws(
    () => create('raced'),
    /^Error: 그 사이 브랜치의 상태가 바뀌어 쓰지 않았습니다\. 같은 요청을 다시 하세요\.$/,
  );
  assert.deepEqual([header('raced').kind, header('raced').label], ['계속 감', 'D']);
  assert.equal(s.connection('c').branch, 'broken');
  assert.ok(asked().every((a) => a.lock === false));
  assert.equal(
    all()[1]
      .find(([f]) => f === 'raced.md')[1]
      .includes('## 맡은 일\nD'),
    true,
  );
});

test('spawn: a new track is declared with its document; another goal than the declared one, or one sent back, starts nothing', () => {
  const { dir, s, save, create, doc, header, old, refuse } = setup((dir) => {
    fs.writeFileSync(
      path.join(dir, 'check.mjs'),
      `console.log(JSON.stringify({ ok: !process.env.NO_GOAL, reason: '흐리다' }));`,
    );
    return {
      first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' },
      branch_check: [process.execPath, path.join(dir, 'check.mjs')],
    };
  });
  const who = { host: 'claude', id: 'c', project: dir };
  T.withTf(dir, (ctx) => T.promote(ctx, { name: 'tf1', host: 'claude', id: 'c' }));
  const members = () => T.allTfs(dir)[0].members.map((m) => m.branch);
  const spawn = (branch, o = {}) => actions.spawn(who, { session: 'demo', branch, prompt: '해 줘', ...o });
  const no = (run, re) => {
    const before = members();
    refuse(run, (e) => e.code === 'E0' && /^선언이 되지 않아 띄우지 않았습니다/.test(e.message) && re.test(e.message));
    assert.deepEqual(members(), before);
  };
  const was = deps.startNew;
  deps.startNew = () => null;
  try {
    const plan = { ...DRAFT, words: '"사용자의 말"' },
      three = { words: 'W', unknown: '없음', exclusions: '없음' };
    // Without its side of the contract nothing is started: no line, no branch, no conversation.
    for (const o of [{}, { goal: 'G', problem: 'P' }, { goal: 'G', problem: 'P', output: 'O' }, { ongoing: 'D', problem: 'P', ...plan, words: ' ' }])
      refuse(() => spawn('T', o), (e) => e.code === 'E79');
    assert.deepEqual(members(), []);
    no(() => spawn('T', plan), /정확히 하나/);
    no(() => spawn('T', { goal: 'G', ...plan }), /problem/);
    process.env.NO_GOAL = '1';
    no(() => spawn('T', { goal: 'G', problem: 'P', ...plan }), /되돌려받았습니다: 흐리다/);
    delete process.env.NO_GOAL;
    assert.doesNotMatch(spawn('T', { goal: 'G', problem: 'P', constraints: 'C', ...plan }), /쓰지 않았습니다/);
    refuse(() => spawn('T2', { goal: 'G', problem: 'P', ...plan, input: 'I' }), (e) => e.code === 'E73');
    assert.match(doc('T'), /## 목표\nG\n\n## 문제\nP\n\n## 제약\nC\n\n## 일하는 예상 과정\n\*\*아웃풋\*\*\n\(각자 적는 중\)\n\*\*인풋\*\*\n사용자 말씀:\n\(각자 적는 중\)\n아직 모르는 것:\n\(각자 적는 중\)\n\*\*하지 않을 것\*\*\n\(각자 적는 중\)\n\*\*과정\*\*\n\(아직 쓰지 않음\)\n\n처음 받은 설명: .+\/contracts\/T\/briefing\.md\n$/);
    // A declared branch is taken as it is, opened again when closed; its goal is not replaced.
    create('U', { goal: 'U 목표' });
    save('U', { recap: 'r' });
    no(() => spawn('U', { goal: '다른 목표', problem: 'P' }), /다른 목표로 이미 선언/);
    no(() => spawn('U', { ongoing: 'U 목표', problem: 'P' }), /다른 목표로 이미 선언/);
    assert.match(spawn('U', { goal: 'U 목표', problem: '새 문제', ...three }), /이미 있어 --problem를 쓰지 않았습니다/);
    assert.equal(header('U').status, '열림');
    assert.doesNotMatch(doc('U'), /새 문제/);
    // One without a document gets it, and is not started without.
    old('V');
    old('W');
    spawn('V', { ongoing: '계속 맡는다', problem: 'P', ...plan });
    assert.deepEqual([header('V').kind, header('V').label], ['계속 감', '계속 맡는다']);
    refuse(() => spawn('W'), (e) => e.code === 'E79');
    no(() => spawn('W', plan), /정확히 하나/);
    create('X');
    s.branch({ action: 'abandon', reason: 'r', conversation_id: 'c' });
    no(() => spawn('X', { goal: 'G', problem: 'P', ...plan }), /중단한 작업 브랜치/);
    assert.deepEqual(members(), ['T', 'U', 'V']);
  } finally {
    deps.startNew = was;
    delete process.env.NO_GOAL;
  }
});

test('the expected course: an empty one opens nothing; a track opened for another conversation is not saved on until it writes its course, and that changes nothing else', () => {
  const { dir, s, create, save, doc, header, old, refuse } = setup();
  const course = (branch, args, id = 'c') => callTool(s, 'branch', { action: 'create', branch, ...args }, id, dir);
  for (const aim of [{ goal: 'G' }, { ongoing: 'D' }]) {
    refuse(() => course('A', { ...aim, problem: 'P' }), /빈 칸: 아웃풋\(output\)·인풋\(input\)·과정\(course\)\./);
    refuse(() => create('A', { ...aim, input: ' \n' }), /빈 칸: 인풋\(input\)\./);
  }
  // A track without a contract whose document waits for its course.
  const track = (branch) => {
    const given = { session: 'demo', branch, goal: 'G', problem: 'P', constraints: '지킬 것', ...DRAFT };
    s.openTrack({ ...given, plan: s.checkTrack(given) });
    beforeContracts(dir);
    fs.writeFileSync(
      path.join(dir, `.head/sessions/demo/branches/${branch}.md`),
      `# ${branch}\n종류: 목표 있음\n\n## 목표\nG\n\n## 문제\nP\n\n## 제약\n지킬 것\n\n## 일하는 예상 과정\n**아웃풋**\nO\n**인풋**\nI\n**과정**\n(아직 쓰지 않음)\n`,
    );
    s.branch({ action: 'attach', branch, conversation_id: 'c' });
  };
  track('T');
  for (const args of [{ next: 'n' }, { recap: 'r' }]) refuse(() => save('T', args), /과정이 비어 있어 기록하지 않았습니다/);
  refuse(() => course('T', { input: '더' }), /과정\(course\)만 비어 있습니다/);
  refuse(() => course('T', { course: 'C' }, 'other'), /이 대화의 자리가 아님/);
  // Edited by hand meanwhile, with another line end: every other byte stays.
  const file = path.join(dir, '.head/sessions/demo/branches/T.md');
  const edited = `${doc('T').replaceAll('\n', '\r\n')}\r\n## 덧붙임\r\n끝  `;
  fs.writeFileSync(file, edited);
  const said = course('T', { course: '값 $& 순서', input: ' 더 볼 것 ', constraints: '바뀐 제약' });
  assert.match(said, /^과정을 적었습니다\. constraints은 쓰지 않았습니다/);
  assert.equal(
    doc('T'),
    edited.replace('**과정**\r\n(아직 쓰지 않음)', () => '\r\n더 볼 것\r\n**과정**\r\n값 $& 순서'),
  );
  refuse(() => course('T', { course: '다시' }), /이미 적혀 있어 쓰지 않았습니다. 고치려면 문서를 직접 고치세요: .*T\.md/);
  save('T', { recap: 'r' });
  assert.equal(header('T').status, '끝남');
  // A branch opened without a document, saved on, then given one by its manager.
  old('V');
  save('V');
  track('V');
  refuse(() => save('V'), /과정이 비어 있어/);
  course('V', { course: 'C' });
  save('V');
  // One with no document, and one whose document is from before the course, are saved on as before.
  old('W');
  save('W', { recap: 'r' });
  create('X');
  fs.writeFileSync(path.join(dir, '.head/sessions/demo/branches/X.md'), '# X\n종류: 목표 있음\n\n## 목표\nG\n\n## 문제\nP\n');
  save('X', { recap: 'r' });
  assert.equal(header('X').status, '끝남');
});

test('a broken notice and a count that cannot be read never fail a save; a notice two processes come for goes to one', async () => {
  const { dir, s, history, create, save } = setup();
  const folder = path.join(dir, '.head/state/branch-notice');
  const put = (name, value) => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  create('A');
  put('1.json', '{"session"');
  put('2.json', { session: 'demo', branch: 'A' });
  put('3.json', { session: 'demo', branch: 'A', text: 'T', to: 'c' });
  put('4.json', { session: 'demo', branch: 'A', text: '알림 넷' });
  const count = tailFile(dir, 'claude', 'c');
  fs.rmSync(count);
  fs.mkdirSync(count);
  const said = [],
    was = console.error;
  console.error = (line) => said.push(line);
  try {
    assert.match(save('A'), /'A'에 기록했습니다\.[\s\S]*\n\n알림 넷$/);
  } finally {
    console.error = was;
  }
  assert.equal(said.length, 4);
  assert.match(fs.readFileSync(history, 'utf8'), /요약: 일\n/);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'given')).sort(), [
    '1.json.broken',
    '2.json.broken',
    '3.json.broken',
    '4.json',
  ]);

  s.branch({ action: 'attach', branch: 'A', conversation_id: 'other' });
  fs.rmdirSync(count);
  const names = Array.from({ length: 200 }, (_, i) => `n${String(i).padStart(3, '0')}`);
  for (const text of names) put(`${text}.json`, { session: 'demo', branch: 'A', text });
  const code = `
    import fs from 'node:fs';
    import { sessions } from ${JSON.stringify(pathToFileURL(path.resolve('core/sessions.mjs')).href)};
    const s = sessions(process.cwd());
    fs.writeFileSync('ready-' + process.argv[1], '');
    while (!fs.existsSync('ready-c') || !fs.existsSync('ready-other'));
    console.log(JSON.stringify(s.turnStart({ conversation_id: process.argv[1], text: 'hi' }).front));
  `;
  const got = await Promise.all(
    ['c', 'other'].map(
      (id) =>
        new Promise((resolve, reject) => {
          const child = spawn(process.execPath, ['--input-type=module', '-e', code, id], { cwd: dir });
          let out = '';
          child.stdout.on('data', (d) => (out += d));
          child.on('error', reject);
          child.on('close', () => resolve(JSON.parse(out)));
        }),
    ),
  );
  assert.deepEqual(got.flat().sort(), names);
  const given = (name) => JSON.parse(fs.readFileSync(path.join(folder, 'given', `${name}.json`), 'utf8')).given.to;
  for (const [i, id] of ['c', 'other'].entries()) assert.ok(got[i].every((name) => given(name) === `claude:${id}`));
});
