import './test-env.mjs';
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
      { action: 'create', branch, ...('ongoing' in args ? {} : { goal: 'G' }), problem: 'P', ...args },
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
  refuse(() => callTool(s, 'branch', { action: 'create', branch: 'A', problem: 'P' }, 'c'), /정확히 하나/);
  refuse(() => create('A', { goal: '두\n줄' }), /goal는 비어 있지 않은 한 줄/);
  refuse(() => create('A', { ongoing: ' ' }), /ongoing는 비어 있지 않은 글/);
  refuse(() => create('A', { problem: ' ' }), /problem는 비어 있지 않은 글/);
  const said = create('A', { goal: "값 $& 하나를 '정한다'", problem: '첫 줄\n둘째 줄', constraints: ' 지킬 것 ' });
  assert.equal(
    doc('A'),
    "# A\n종류: 목표 있음\n\n## 목표\n값 $& 하나를 '정한다'\n\n## 문제\n첫 줄\n둘째 줄\n\n## 제약\n지킬 것\n",
  );
  assert.match(
    said,
    /^작업 브랜치 'A'을 열었습니다\(상위: 메인\)\. 이 대화는 이제 여기에 있습니다\.\n\n## 이 대화의 작업 브랜치: A\n문서: [^\n]+\/branches\/A\.md · 선언 \d\d-\d\d \d\d:\d\d · 목표 있음\n\n### 목표\n값 \$& 하나를 '정한다'\n\n### 문제\n첫 줄\n둘째 줄\n\n### 제약\n지킬 것$/,
  );
  assert.match(block('A'), /^이름표: 값 \$& 하나를 '정한다'\n종류: 목표 있음\n시작: [^\n]+\n갈래: /m);
  // Declared again: another goal, another kind; where it started and what it is under stay.
  const { started, parent } = header('A');
  refuse(() => create('A', { goal: '남의 것' }, 'other'), /이미 있습니다\(이 대화의 자리가 아님\)/);
  assert.match(create('A', { goal: '다른 $1 목표' }), /다시 선언했습니다/);
  assert.match(
    create('A', { ongoing: '계속 살핀다\n- 자세히' }),
    /· 계속 감\n\n### 맡은 일\n계속 살핀다\n- 자세히\n\n### 문제\nP$/,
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
    if (mode === 'race') sessions(process.cwd()).branch({ action: 'create', branch: input.branch, ongoing: 'D', problem: 'P', conversation_id: 'other' });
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
    no(() => spawn('T'), /정확히 하나/);
    no(() => spawn('T', { goal: 'G' }), /problem/);
    process.env.NO_GOAL = '1';
    no(() => spawn('T', { goal: 'G', problem: 'P' }), /되돌려받았습니다: 흐리다/);
    delete process.env.NO_GOAL;
    assert.doesNotMatch(spawn('T', { goal: 'G', problem: 'P', constraints: 'C' }), /쓰지 않았습니다/);
    assert.match(doc('T'), /## 목표\nG\n\n## 문제\nP\n\n## 제약\nC\n$/);
    // A declared branch is taken as it is, opened again when closed; its goal is not replaced.
    create('U', { goal: 'U 목표' });
    save('U', { recap: 'r' });
    no(() => spawn('U', { goal: '다른 목표', problem: 'P' }), /다른 목표로 이미 선언/);
    no(() => spawn('U', { ongoing: 'U 목표', problem: 'P' }), /다른 목표로 이미 선언/);
    assert.match(spawn('U', { goal: 'U 목표', problem: '새 문제' }), /이미 있어 --problem를 쓰지 않았습니다/);
    assert.equal(header('U').status, '열림');
    assert.doesNotMatch(doc('U'), /새 문제/);
    // One without a document gets it, or goes on without when no field is given.
    old('V');
    old('W');
    spawn('V', { ongoing: '계속 맡는다', problem: 'P' });
    assert.deepEqual([header('V').kind, header('V').label], ['계속 감', '계속 맡는다']);
    spawn('W');
    assert.deepEqual([header('W').kind, header('W').label], ['', '옛 목표']);
    create('X');
    s.branch({ action: 'abandon', reason: 'r', conversation_id: 'c' });
    no(() => spawn('X', { goal: 'G', problem: 'P' }), /중단한 작업 브랜치/);
    assert.deepEqual(members(), ['T', 'U', 'V', 'W']);
  } finally {
    deps.startNew = was;
    delete process.env.NO_GOAL;
  }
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
