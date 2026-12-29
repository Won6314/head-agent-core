import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { runStart } from './hook-run.mjs';
import { sessions } from '../core/sessions.mjs';
import { callTool } from '../core/mcp.mjs';
import { CORE_SOURCE, SURVEY_SOURCE, firstRun, guide, refreshCore } from '../core/project.mjs';
const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = () => fs.mkdtempSync(path.join(root, 'first-run-'));
const core = fs.readFileSync(CORE_SOURCE, 'utf8');
const tool = (dir, args) => callTool(sessions(dir), 'setup', args, undefined, dir);
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const hook = (dir, { id = 'c1', source = 'startup', session } = {}) =>
  runStart(
    { session_id: id, source, cwd: dir },
    { env: { CLAUDE_PROJECT_DIR: dir, HEAD_CONTEXT_SESSION: session || '' } },
  ).text;
// An unconnected conversation gets one line first; the first-run guide follows it.
const guidePart = (s) => s.replace('이 대화는 아직 작업 세션에 연결되지 않았습니다.', '').trim();
const mcp = (dir, args) => {
  const r = spawnSync(process.execPath, [path.resolve('scripts/mcp.mjs')], {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    input:
      [
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'setup', arguments: args } },
      ]
        .map((m) => JSON.stringify(m))
        .join('\n') + '\n',
    encoding: 'utf8',
  });
  return r.stdout
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
};

test('unconnected program starts omit both notices; person starts keep both', () => {
  for (const entrypoint of ['', 'cli', 'claude-desktop', 'sdk-cli', 'sdk-ts', 'sdk-py']) {
    for (const person of ['', '0', '1']) {
      const dir = fresh();
      for (const source of ['startup', 'clear']) {
        const { parts } = runStart(
          { session_id: 'c1', source, cwd: dir },
          {
            env: {
              CLAUDE_PROJECT_DIR: dir,
              CLAUDE_CODE_ENTRYPOINT: entrypoint,
              HEAD_CONTEXT_PERSON: person,
            },
          },
        );
        if (entrypoint.startsWith('sdk-') && person !== '1') {
          assert.equal(parts.session, '', `${entrypoint}/${person}/${source}`);
        } else {
          assert.match(parts.session, /이 대화는 아직 작업 세션에 연결되지 않았습니다/);
          assert.match(parts.session, /# 프로젝트 첫 실행[\s\S]*초기설정 해도 될까요/);
        }
      }
    }
  }
});

test('fresh project: start hook asks setup on startup/clear only, setup writes the core copy, leaves CLAUDE.md alone and returns the core', () => {
  const dir = fresh();
  assert.match(hook(dir), /초기설정 해도 될까요/);
  assert.match(hook(dir, { source: 'clear' }), /초기설정 해도 될까요/);
  assert.equal(guidePart(hook(dir, { source: 'resume' })), '');
  assert.doesNotMatch(hook(dir, { source: 'compact' }), /# 프로젝트 첫 실행|초기설정 해도 될까요/);
  assert.equal(fs.existsSync(path.join(dir, 'CLAUDE.md')), false);
  const out = tool(dir, { action: 'setup' });
  assert.ok(out.includes(core.trimEnd()));
  assert.match(out, /\(HEAD Core 1\/1 — 초기설정이 돌려준 코어\)$/);
  assert.match(out, /새로 만들었습니다/);
  assert.equal(read(dir, '.head/core.md'), core);
  assert.equal(fs.existsSync(path.join(dir, 'CLAUDE.md')), false);
  assert.deepEqual(firstRun(dir), { setup: 'done', survey: null, method: null });
  tool(dir, { action: 'never_ask', step: 'method' });
  assert.equal(guidePart(hook(dir)), '');
  assert.equal(guide(dir), '');
  tool(dir, { action: 'setup' });
  assert.equal(fs.existsSync(path.join(dir, 'CLAUDE.md')), false);
});
test('setup keeps an existing CLAUDE.md untouched and other config keys', () => {
  const dir = fresh();
  fs.mkdirSync(path.join(dir, '.head'));
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ sessions_dir: 'sessions' }));
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Mine\n\nkeep this');
  assert.doesNotMatch(tool(dir, { action: 'setup' }), /CLAUDE\.md/);
  assert.equal(read(dir, 'CLAUDE.md'), '# Mine\n\nkeep this');
  assert.deepEqual(JSON.parse(read(dir, '.head/config.json')), {
    sessions_dir: 'sessions',
    first_run: { setup: 'done' },
  });
});
test('declining: never_ask stops the question; not recording asks again next start', () => {
  const dir = fresh();
  assert.match(hook(dir), /다시는 묻지 않을까요/);
  assert.match(hook(dir, { id: 'c2' }), /초기설정 해도 될까요/);
  assert.match(tool(dir, { action: 'never_ask', step: 'setup' }), /다시 묻지 않습니다/);
  assert.deepEqual(firstRun(dir), { setup: 'never_ask', survey: null, method: null });
  assert.equal(guidePart(hook(dir, { id: 'c3' })), '');
  assert.equal(fs.existsSync(path.join(dir, 'CLAUDE.md')), false);
  assert.equal(fs.existsSync(path.join(dir, '.head/core.md')), false);
  assert.throws(() => tool(dir, { action: 'never_ask' }), /step/);
  assert.throws(() => tool(dir, { action: 'bogus' }), /유효하지 않은 인자: action/);
});
test('start refreshes .head/core.md from the plugin only after setup', () => {
  const dir = fresh();
  hook(dir);
  assert.equal(fs.existsSync(path.join(dir, '.head/core.md')), false);
  assert.equal(refreshCore(dir), false);
  tool(dir, { action: 'setup' });
  fs.writeFileSync(path.join(dir, '.head/core.md'), 'OLD CORE');
  hook(dir, { source: 'resume' });
  assert.equal(read(dir, '.head/core.md'), core);
  assert.equal(refreshCore(dir), false);
});
test('survey is asked only after setup and only when the plugin carries its procedure', () => {
  const dir = fresh();
  tool(dir, { action: 'setup' });
  tool(dir, { action: 'never_ask', step: 'method' });
  assert.equal(fs.existsSync(SURVEY_SOURCE), false);
  assert.equal(guidePart(hook(dir)), '');
  fs.writeFileSync(SURVEY_SOURCE, 'SURVEY PROCEDURE');
  try {
    assert.match(hook(dir), /프로젝트 조사해볼까요/);
    const other = fresh();
    assert.match(hook(other), /초기설정 해도 될까요/);
    assert.doesNotMatch(hook(other), /프로젝트 조사/);
    // the add-on (one yes or no) is asked before the survey (a long procedure)
    assert.match(
      tool(other, { action: 'setup' }),
      /이어서 "방법론 애드온\(head-method\)도 켤까요\?[^\n]* 그 답을 받은 뒤 "프로젝트 조사해볼까요\?"/,
    );
    assert.match(hook(other), /방법론 애드온\(head-method\)도 켤까요\?[\s\S]*프로젝트 조사해볼까요/);
    tool(other, { action: 'method_on' });
    assert.doesNotMatch(hook(other), /방법론 애드온/);
    tool(dir, { action: 'survey_done' });
    assert.deepEqual(firstRun(dir), { setup: 'done', survey: 'done', method: 'never_ask' });
    assert.equal(guidePart(hook(dir)), '');
    tool(other, { action: 'never_ask', step: 'survey' });
    assert.equal(guidePart(hook(other)), '');
  } finally {
    fs.rmSync(SURVEY_SOURCE, { force: true });
  }
});
test('guide rides with the work session part, also when the work context is over the cap', () => {
  const dir = fresh(),
    s = sessions(dir);
  s.create({ name: 'demo', context: 'FIRST RUN DIRECTION', conversation_id: 'seed' });
  const small = hook(dir, { id: 'small', session: 'demo' });
  assert.match(small, /FIRST RUN DIRECTION/);
  assert.match(small, /초기설정 해도 될까요/);
  s.branch({ action: 'create', branch: 'big', goal: 'big', problem: 'P', ...COURSE, conversation_id: 'seed' });
  for (let i = 0; i < 5; i++)
    s.save({
      branch: 'big',
      files: [],
      summary: 'BIG-' + i,
      history: '긴 본문 '.repeat(800),
      next: '더',
      conversation_id: 'seed',
    });
  // The conversation on the branch with the big records is the one whose context runs over the cap.
  const { parts } = runStart(
    { session_id: 'seed', source: 'startup', cwd: dir },
    { env: { CLAUDE_PROJECT_DIR: dir, HEAD_CONTEXT_SESSION: 'demo' } },
  );
  assert.match(parts.session, /FIRST RUN DIRECTION[\s\S]*이 대화의 작업 브랜치: big[\s\S]*초기설정 해도 될까요/);
  assert.match(parts.context, /## 이 작업 브랜치의 최근 기록: big/);
  assert.ok(parts.context.length <= 9000);
  assert.equal(parts.recent, '');
});
test('setup turns the built-in fork on in the project settings, keeping what is there', () => {
  const settings = (dir) => JSON.parse(read(dir, '.claude/settings.json'));
  const one = fresh();
  assert.match(
    tool(one, { action: 'setup' }),
    /env\.CLAUDE_CODE_FORK_SUBAGENT="1"\(기본 포크 켜기\): 새로 만들었습니다/,
  );
  const market = {
      'head-agent-core': { source: { source: 'github', repo: 'Won6314/head-agent-core' }, autoUpdate: true },
    },
    plugins = { 'head-context@head-agent-core': true };
  assert.deepEqual(settings(one), {
    env: { CLAUDE_CODE_FORK_SUBAGENT: '1' },
    extraKnownMarketplaces: market,
    enabledPlugins: plugins,
  });
  assert.match(
    tool(one, { action: 'setup' }),
    /마켓 head-agent-core\(GitHub Won6314\/head-agent-core, 자동 업데이트\)와 enabledPlugins\."head-context@head-agent-core": 마켓은 이미 있어 그대로 두었습니다, 플러그인 켜기는 이미 있어\(true\) 그대로 두었습니다/,
  );
  assert.match(tool(one, { action: 'setup' }), /기본 포크 켜기\): 이미 있어 그대로 두었습니다/);
  const two = fresh();
  fs.mkdirSync(path.join(two, '.claude'));
  fs.writeFileSync(
    path.join(two, '.claude/settings.json'),
    JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, env: { OTHER: 'x' } }),
  );
  assert.match(tool(two, { action: 'setup' }), /기존 설정에 env 한 줄을 더했습니다/);
  assert.deepEqual(settings(two), {
    permissions: { allow: ['Bash(ls)'] },
    env: { OTHER: 'x', CLAUDE_CODE_FORK_SUBAGENT: '1' },
    extraKnownMarketplaces: market,
    enabledPlugins: plugins,
  });
  const three = fresh();
  fs.mkdirSync(path.join(three, '.claude'));
  fs.writeFileSync(
    path.join(three, '.claude/settings.json'),
    JSON.stringify({ env: { CLAUDE_CODE_FORK_SUBAGENT: '0' } }),
  );
  assert.match(tool(three, { action: 'setup' }), /이미 다른 값\("0"\)이 있어 그대로/);
  assert.deepEqual(settings(three), {
    env: { CLAUDE_CODE_FORK_SUBAGENT: '0' },
    extraKnownMarketplaces: market,
    enabledPlugins: plugins,
  });
  // A project that already names the marketplace (another source) or turned the plugin off keeps that.
  const five = fresh();
  fs.mkdirSync(path.join(five, '.claude'));
  fs.writeFileSync(
    path.join(five, '.claude/settings.json'),
    JSON.stringify({
      extraKnownMarketplaces: { 'head-agent-core': { source: { source: 'directory', path: '/x' } } },
      enabledPlugins: { 'head-context@head-agent-core': false },
    }),
  );
  assert.match(
    tool(five, { action: 'setup' }),
    /마켓은 이미 있어 그대로 두었습니다, 플러그인 켜기는 이미 있어\(false\) 그대로 두었습니다/,
  );
  assert.deepEqual(settings(five), {
    extraKnownMarketplaces: { 'head-agent-core': { source: { source: 'directory', path: '/x' } } },
    enabledPlugins: { 'head-context@head-agent-core': false },
    env: { CLAUDE_CODE_FORK_SUBAGENT: '1' },
  });
  // `claude plugin marketplace add` leaves the GitHub entry without autoUpdate; setup adds it, an explicit false stays.
  const six = fresh();
  fs.mkdirSync(path.join(six, '.claude'));
  fs.writeFileSync(
    path.join(six, '.claude/settings.json'),
    JSON.stringify({
      extraKnownMarketplaces: { 'head-agent-core': { source: { source: 'github', repo: 'Won6314/head-agent-core' } } },
      enabledPlugins: plugins,
    }),
  );
  assert.match(
    tool(six, { action: 'setup' }),
    /마켓에 자동 업데이트를 더했습니다, 플러그인 켜기는 이미 있어\(true\) 그대로 두었습니다/,
  );
  assert.deepEqual(settings(six), {
    extraKnownMarketplaces: market,
    enabledPlugins: plugins,
    env: { CLAUDE_CODE_FORK_SUBAGENT: '1' },
  });
  const seven = fresh();
  fs.mkdirSync(path.join(seven, '.claude'));
  fs.writeFileSync(
    path.join(seven, '.claude/settings.json'),
    JSON.stringify({
      extraKnownMarketplaces: {
        'head-agent-core': { source: { source: 'github', repo: 'Won6314/head-agent-core' }, autoUpdate: false },
      },
    }),
  );
  assert.match(tool(seven, { action: 'setup' }), /마켓은 이미 있어 그대로 두었습니다/);
  assert.equal(settings(seven).extraKnownMarketplaces['head-agent-core'].autoUpdate, false);
  const four = fresh();
  fs.mkdirSync(path.join(four, '.claude'));
  fs.writeFileSync(path.join(four, '.claude/settings.json'), '{ broken');
  assert.match(
    tool(four, { action: 'setup' }),
    /읽을 수 없는 JSON이라 고치지 않았습니다[^\n]*\n[^\n]*읽을 수 없는 JSON이라 고치지 않았습니다\. 자동 업데이트를 받으려면/,
  );
  assert.equal(read(four, '.claude/settings.json'), '{ broken');
  assert.equal(firstRun(four).setup, 'done');
});
const METHOD_QUESTION =
  '"방법론 애드온(head-method)도 켤까요? 이 플러그인을 만든 사람이 실제 제품을 꾸준히 관리하면서 쓰는 개발·기획 방법론을 스킬 두 개로 담은 거예요."';
const settingsOf = (dir) => JSON.parse(read(dir, '.claude/settings.json'));
const writeSettings = (dir, text) => {
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude/settings.json'), text);
};
test('method add-on: asked right after setup in the approved words; yes on Claude Code adds one enabledPlugins line', () => {
  const dir = fresh();
  assert.doesNotMatch(hook(dir), /방법론 애드온/);
  const out = tool(dir, { action: 'setup' });
  assert.ok(out.includes(`이어서 ${METHOD_QUESTION}를 물으세요. 예면 setup(action=method_on)`));
  const before = settingsOf(dir);
  const on = tool(dir, { action: 'method_on' });
  assert.match(on, /enabledPlugins\."head-method@head-agent-core": 더했습니다\. 다음 대화부터 켜집니다/);
  assert.deepEqual(settingsOf(dir), {
    ...before,
    enabledPlugins: { 'head-context@head-agent-core': true, 'head-method@head-agent-core': true },
  });
  assert.deepEqual(firstRun(dir), { setup: 'done', survey: null, method: 'done' });
  assert.equal(guidePart(hook(dir)), '');
  assert.doesNotMatch(tool(dir, { action: 'setup' }), /방법론 애드온/);
});
test('method add-on: a project set up before this step is asked once on the next fresh start', () => {
  const dir = fresh();
  fs.mkdirSync(path.join(dir, '.head'));
  fs.writeFileSync(path.join(dir, '.head/config.json'), JSON.stringify({ first_run: { setup: 'done' } }));
  for (const source of ['startup', 'clear']) assert.ok(hook(dir, { source }).includes(METHOD_QUESTION), source);
  for (const source of ['resume', 'compact']) assert.doesNotMatch(hook(dir, { source }), /방법론 애드온/, source);
  for (const host of ['codex', 'antigravity']) assert.ok(guide(dir, { host }).includes(METHOD_QUESTION), host);
  const never = fresh();
  fs.mkdirSync(path.join(never, '.head'));
  fs.writeFileSync(path.join(never, '.head/config.json'), JSON.stringify({ first_run: { setup: 'never_ask' } }));
  assert.equal(guide(never), '');
});
test('method add-on: no then not recording asks again; never_ask stops it and leaves the settings alone', () => {
  const dir = fresh();
  tool(dir, { action: 'setup' });
  const settings = read(dir, '.claude/settings.json');
  assert.match(
    hook(dir),
    /방법론 애드온[\s\S]*아니오면 "다시는 묻지 않을까요\?"를 물어 예일 때만 setup\(action=never_ask, step=method\)/,
  );
  assert.ok(hook(dir, { id: 'c2' }).includes(METHOD_QUESTION));
  assert.match(
    tool(dir, { action: 'never_ask', step: 'method' }),
    /방법론 애드온을 다시 묻지 않습니다\. 기록: \.head\/config\.json first_run\.method=never_ask/,
  );
  assert.deepEqual(firstRun(dir), { setup: 'done', survey: null, method: 'never_ask' });
  assert.equal(guidePart(hook(dir, { id: 'c3' })), '');
  assert.equal(read(dir, '.claude/settings.json'), settings);
});
test('method add-on on Claude Code keeps a value already set and leaves a settings file it cannot read', () => {
  const kept = fresh();
  writeSettings(
    kept,
    JSON.stringify({ permissions: { allow: ['x'] }, enabledPlugins: { 'head-method@head-agent-core': false } }),
  );
  assert.match(
    tool(kept, { action: 'method_on' }),
    /"head-method@head-agent-core": 이미 있어\(false\) 그대로 두었습니다/,
  );
  assert.deepEqual(settingsOf(kept), {
    permissions: { allow: ['x'] },
    enabledPlugins: { 'head-method@head-agent-core': false },
  });
  assert.equal(firstRun(kept).method, 'done');
  for (const [text, why] of [
    [
      '{ broken',
      /읽을 수 없는 JSON이라 고치지 않았습니다\. 켜려면 enabledPlugins\."head-method@head-agent-core": true를 직접/,
    ],
    ['[1]', /JSON 객체가 아니라 고치지 않았습니다\. 켜려면/],
    ['{"enabledPlugins": []}', /enabledPlugins가 객체가 아니라 고치지 않았습니다\. 켜려면/],
  ]) {
    const dir = fresh();
    writeSettings(dir, text);
    assert.match(tool(dir, { action: 'method_on' }), why);
    assert.equal(read(dir, '.claude/settings.json'), text);
    assert.equal(firstRun(dir).method, 'done');
  }
});
test('method add-on on Codex and Antigravity: settings unchanged, the install command comes back, the step is done', () => {
  for (const [host, app, command] of [
    ['codex', 'Codex', 'codex plugin add head-method@head-agent-core'],
    [
      'antigravity',
      'Antigravity',
      'agy plugin install https://github.com/Won6314/head-agent-core/tree/main/packages/method',
    ],
  ]) {
    const dir = fresh();
    callTool(sessions(dir), 'setup', { action: 'setup' }, undefined, dir, false, host);
    const settings = read(dir, '.claude/settings.json');
    const out = callTool(sessions(dir), 'setup', { action: 'method_on' }, undefined, dir, false, host);
    assert.ok(
      out.includes(`${app} 설정은 바꾸지 않았습니다. 사용자에게 이 설치 명령을 알려 주세요: \`${command}\``),
      host,
    );
    assert.equal(read(dir, '.claude/settings.json'), settings);
    assert.equal(firstRun(dir).method, 'done');
  }
});
test('real MCP process lists setup and runs it in CLAUDE_PROJECT_DIR', () => {
  const dir = fresh(),
    [list, call] = mcp(dir, { action: 'setup' });
  // skills the model loads (start-job, and research since 0.9.19); none for the user to type
  assert.deepEqual(fs.readdirSync(path.resolve('skills')).sort(), ['research', 'start-job', 'tf-manager']);
  for (const name of ['start-job', 'research'])
    assert.doesNotMatch(
      fs.readFileSync(path.resolve(`skills/${name}/SKILL.md`), 'utf8'),
      /disable-model-invocation|argument-hint/,
    );
  const def = list.result.tools.find((t) => t.name === 'setup');
  assert.ok(def);
  assert.deepEqual(def.inputSchema.properties.action.enum, ['setup', 'never_ask', 'survey_done', 'method_on']);
  assert.deepEqual(def.inputSchema.properties.step.enum, ['setup', 'survey', 'method']);
  assert.equal('conversation_id' in def.inputSchema.properties, false);
  assert.equal(call.result.isError, undefined);
  assert.ok(call.result.content[0].text.includes(core.trimEnd()));
  assert.equal(fs.existsSync(path.join(dir, 'CLAUDE.md')), false);
});
