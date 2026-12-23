import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { decide } from '../lib/readonly-hook.mjs';

const pkg = fileURLToPath(new URL('../', import.meta.url));
const wrapper = path.join(pkg, 'lib/readonly-exec.py');
const cli = path.join(pkg, 'bin/head-cross.mjs');
const token = 'antigravity-oauth-token';
const stripped = ['HEAD_CONTEXT_SESSION', 'HEAD_CONTEXT_TEST_ROOT', 'AGENT_TASK_WORKER',
  'HEAD_SYSTEM_PROMPT_FILE', 'CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PROJECT_DIR'];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cross-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const auth = path.join(root, '.gemini', 'antigravity-cli');
  fs.mkdirSync(auth, { recursive: true });
  fs.writeFileSync(path.join(auth, token), 'test-token');
  fs.writeFileSync(path.join(auth, 'settings.json'), '{}');
  const bin = path.join(root, 'fake.mjs');
  const install = source => fs.writeFileSync(bin, '#!' + process.execPath + '\n' + source, { mode: 0o700 });
  function run(model, extra = [], entry = cli) {
    const env = { ...process.env, HOME: root, TMPDIR: root, HEAD_CROSS_CLAUDE_BIN: bin, HEAD_CROSS_AGY_BIN: bin };
    for (const key of stripped) env[key] = 'inherited';
    const proc = spawnSync(process.execPath, [entry, 'run', '--model', model, '--cwd', root, '--json', ...extra], {
      env, cwd: root, input: 'review', encoding: 'utf8', timeout: 15000,
    });
    assert.ifError(proc.error);
    assert.equal(proc.signal, null, proc.stderr);
    assert.deepEqual(fs.readdirSync(root).filter(file => file.startsWith('head-cross-')), []);
    return { code: proc.status, result: JSON.parse(proc.stdout), stderr: proc.stderr };
  }
  return { root, install, run };
}

test('Codex 모델은 runtime을 명시해도 실행하지 않는다', t => {
  const { run } = fixture(t);
  for (const name of ['gpt-example', 'openai/example']) {
    assert.equal(run(name, ['--runtime', 'claude']).code, 2);
  }
});

test('Claude 읽기 전용 인자, 환경 제거, 객체와 배열의 마지막 결과', t => {
  const { root, install, run } = fixture(t);
  fs.writeFileSync(path.join(root, 'context'), 'facts');
  fs.writeFileSync(path.join(root, 'out'), 'old');
  install(`
    import fs from 'node:fs';
    import assert from 'node:assert/strict';
    for (const key of ${JSON.stringify(stripped)}) assert.equal(process.env[key], undefined);
    assert.deepEqual(process.argv.slice(2), [
      '-p', '--output-format', 'json', '--no-session-persistence', '--setting-sources', 'user',
      '--settings', '{"enabledPlugins":{"head-context@head-agent-core":false}}', '--strict-mcp-config',
      '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands',
      '--tools', 'Read,Grep,Glob,WebSearch,WebFetch', '--dangerously-skip-permissions', '--model', 'opus',
    ]);
    const prompt = fs.readFileSync(0, 'utf8');
    const reply = { type: 'result', result: prompt, usage: { input_tokens: 2 } };
    console.log(JSON.stringify(prompt === 'review' ? reply : [{type:'result',result:'old'}, reply, {}]));
  `);
  const plain = run('opus');
  assert.equal(plain.code, 0, plain.stderr);
  assert.equal(plain.result.answer, 'review');
  const array = run('opus', ['--context', 'context', '--out', 'out']);
  assert.equal(array.code, 0, array.stderr);
  assert.equal(array.result.answer, '<context>\nfacts\n</context>\nreview');
  assert.equal(array.result.usage.input_tokens, 2);
  assert.equal(fs.readFileSync(path.join(root, 'out'), 'utf8'), array.result.answer);
});

test('PreToolUse 거절 훅은 읽기 도구 열 개만 허용한다', () => {
  for (const name of ['read_file', 'view_file', 'grep_search', 'find_by_name', 'list_dir',
    'list_directory', 'view_file_outline', 'view_code_item', 'search_web', 'read_url_content']) {
    assert.deepEqual(decide(name), { decision: 'allow' });
  }
  for (const name of ['run_command', 'write_file', 'edit_file', 'manage_task', 'invoke_subagent',
    'define_subagent', 'manage_subagents', 'send_message', 'schedule', 'ask_question', 'update_steps',
    'run_workflow', 'swarm', 'mcp.read_file', 'read_file_extra', undefined]) {
    assert.deepEqual(decide(name), { decision: 'deny', reason: 'head-cross is read-only' });
  }
});

test('거절 훅 사전 점검 실패 시 시작하지 않는다', t => {
  const { root, install, run } = fixture(t);
  install('console.error("AGY_STARTED");');
  const copy = path.join(root, 'copy');
  for (const name of ['bin', 'lib', 'models.json']) fs.cpSync(path.join(pkg, name), path.join(copy, name), { recursive: true });
  fs.writeFileSync(path.join(copy, 'lib/readonly-hook.mjs'), 'console.log(JSON.stringify({decision:"allow"}))');
  const p = run('gemini-4-neon', [], path.join(copy, 'bin/head-cross.mjs'));
  assert.equal(p.code, 3, p.stderr);
  assert.doesNotMatch(p.stderr, /AGY_STARTED/);
});

test('Landlock ABI 4는 허용 디렉터리와 허용 파일(/dev/null)에서만 쓰기·생성·삭제·이동·길이 변경을 허용한다', t => {
  const { root } = fixture(t);
  const allowed = path.join(root, 'allowed');
  fs.mkdirSync(allowed);
  fs.writeFileSync(path.join(root, 'existing'), 'original');
  const p = spawnSync('python3', [wrapper, allowed, '/dev/null', '--', 'python3', '-c', `
import ctypes, errno, os, pathlib
assert ctypes.CDLL(None).syscall(444, 0, 0, 1) >= 4
file = pathlib.Path("existing")
inside = pathlib.Path("allowed/file")
inside.write_text("allowed")
assert inside.read_text() == "allowed"
pathlib.Path("/dev/null").write_text("discarded")
for change in (lambda: file.write_text("blocked"), lambda: pathlib.Path("new").touch(),
               lambda: file.unlink(), lambda: inside.rename("moved"), lambda: os.truncate(file, 0),
               lambda: pathlib.Path("/dev/zero").write_text("blocked"),
               lambda: pathlib.Path(f"/dev/shm/cross-test-{os.getpid()}").touch()):
    try:
        change()
    except PermissionError as e:
        assert e.errno == errno.EACCES, e
    else:
        raise AssertionError("unexpected write")
inside.unlink()
`], { cwd: root, encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
  assert.equal(fs.readFileSync(path.join(root, 'existing'), 'utf8'), 'original');
  const failed = spawnSync('python3', [wrapper, 'missing', '--', 'python3', '-c', 'exit(0)'], { cwd: root });
  assert.equal(failed.status, 3);
});

// The stand-in runs through the real wrapper and reports observations via stderr only.
function fakeAgy(scenario) {
  return `
    import fs from 'node:fs';
    import path from 'node:path';
    import assert from 'node:assert/strict';
    import { createInterface } from 'node:readline';
    import { spawn } from 'node:child_process';
    const scenario = ${JSON.stringify(scenario)};
    const cwd = process.cwd(), root = path.dirname(cwd), app = path.join(root, 'app-data');
    const mode = f => fs.statSync(f).mode & 0o777;
    assert.equal(mode(root), 0o700);
    assert.equal(process.env.HEAD_CONTEXT_OFF, '1');
    assert.equal(process.env.TMPDIR, path.join(root, 'tmp'));
    for (const key of ${JSON.stringify(stripped)}) assert.equal(process.env[key], undefined);
    const appDataArg = process.argv[process.argv.indexOf('--app-data-dir') + 1];
    if (path.isAbsolute(appDataArg)) {
      console.error('language server failed to start: must not be absolute: ' + appDataArg);
      process.exit(1);
    }
    assert.ok(!path.isAbsolute(appDataArg));
    assert.equal(path.resolve(path.join(process.env.HOME, '.gemini'), appDataArg), app);
    assert.deepEqual(process.argv.slice(2), ['acp', '--app-data-dir', appDataArg, '--include-default-customizations=false']);
    assert.deepEqual(fs.readdirSync(app), ['${token}']);
    assert.equal(mode(path.join(app, '${token}')), 0o600);
    assert.equal(fs.readFileSync(path.join(app, '${token}'), 'utf8'), 'test-token');
    const hooks = '.agents/hooks.json';
    assert.equal(mode(hooks), 0o400);
    assert.equal(JSON.parse(fs.readFileSync(hooks))['head-cross-readonly'].PreToolUse[0].matcher, '*');
    for (const f of [hooks, 'new', path.join(process.env.HOME, 'new')]) {
      assert.throws(() => fs.writeFileSync(f, 'write'), { code: 'EACCES' });
    }
    for (const dir of [app, process.env.TMPDIR]) fs.writeFileSync(path.join(dir, 'new'), 'write');
    const sessionId = scenario === 'invalid' ? '../bad' : '62e4bc91-6677-4aae-9d7e-175aeba2a023';
    const config = [['model', 'gemini-4-neon'], ['thought_level', 'high'], ['mode', 'default']];
    const configOptions = config.map(([id, value]) => ({ id, options: [{ value }] }));
    const send = m => console.log(JSON.stringify({jsonrpc:'2.0', ...m}));
    const update = u => send({method:'session/update',params:{sessionId,update:u}});
    const chunk = text => update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}});
    const kinds = ['read','search','fetch','execute','edit','other'];
    let promptId, seen = 0;
    for await (const line of createInterface({input:process.stdin})) {
      const {id, method, params, result} = JSON.parse(line);
      if (method) console.error(method);
      if (method === 'initialize') {
        assert.equal(params.protocolVersion, 1);
        assert.deepEqual(params.clientCapabilities, {fs:{readTextFile:false, writeTextFile:false},terminal:false});
        send({id,result:{}});
      } else if (method === 'session/new') {
        assert.deepEqual(params, {cwd,mcpServers:[]});
        send({id,result:{sessionId, configOptions}});
      } else if (method === 'session/set_config_option') {
        assert.deepEqual([params.configId, params.value], config.shift());
        send({id,result:{configOptions}});
      } else if (method === 'session/prompt') {
        assert.equal(config.length, 0);
        assert.equal(params.prompt[0].text, '작업 폴더: ' + process.env.HOME + '\\nreview');
        if (scenario === 'signal') {
          process.kill(process.ppid, 'SIGTERM');
          continue;
        }
        if (scenario === 'timeout') {
          process.on('SIGTERM', () => {});
          const sub = spawn(process.execPath, ['-e', 'setInterval(()=>{}, 1000)'], {stdio:'ignore'});
          console.error('pids', process.pid, sub.pid);
          continue;
        }
        promptId = id;
        chunk('before');
        update({sessionUpdate:'tool_call',toolCallId:'t',name:scenario === 'unsafe'?'write_file':'read_file'});
        update({sessionUpdate:'tool_call_update',toolCallId:'t',status:'completed'});
        if (scenario === 'unsafe') continue;
        kinds.forEach((kind,i) => send({id:100+i,method:'session/request_permission',params:{
          toolCall:{kind},options:[{kind:'allow_always',optionId:'all'},{kind:'allow_once',optionId:'one'}]
        }}));
      } else if (method === 'session/close') {
        assert.equal(params.sessionId, sessionId);
        send({id,result:{}});
      } else {
        assert.deepEqual(result.outcome, id < 103 ? {outcome:'selected',optionId:'one'} : {outcome:'cancelled'});
        if (++seen === kinds.length) {
          chunk('after');
          send({id:promptId,result:{stopReason:'end_turn'}});
        }
      }
    }
  `;
}

test('ACP 격리, 설정 순서, 일회성 허용과 마지막 도구 뒤의 답', t => {
  const { install, run } = fixture(t);
  install(fakeAgy('success'));
  const p = run('gemini-4-neon-high');
  assert.equal(p.code, 0, p.stderr);
  assert.equal(p.result.model, 'gemini-4-neon');
  assert.equal(p.result.effort, 'high');
  assert.equal(p.result.answer, 'after');
  assert.match(p.stderr, /session\/close/);
  const bad = run('gemini-4-neon-low');
  assert.equal(bad.code, 2, bad.stderr);
  assert.doesNotMatch(bad.stderr, /session\/prompt/);
});

test('UUID가 아니면 세션 정리 요청을 보내지 않는다', t => {
  const { install, run } = fixture(t);
  install(fakeAgy('invalid'));
  const p = run('gemini-4-neon-high');
  assert.equal(p.code, 4, p.stderr);
  assert.match(p.stderr, /session\/new/);
  assert.doesNotMatch(p.stderr, /session\/(close|set_config_option|prompt)/);
});

test('허용하지 않은 도구의 completed를 받으면 즉시 중단한다', t => {
  const { install, run } = fixture(t);
  install(fakeAgy('unsafe'));
  const p = run('gemini-4-neon-high', ['--timeout', '3']);
  assert.equal(p.code, 4, p.stderr);
  assert.match(p.stderr, /write_file/);
});

test('종료 신호를 받으면 세션을 닫고 임시 폴더를 지운다', t => {
  const { install, run } = fixture(t);
  install(fakeAgy('signal'));
  const p = run('gemini-4-neon-high', ['--timeout', '3']);
  assert.equal(p.code, 4, p.stderr);
  assert.match(p.stderr, /session\/close/);
});

test('시간 초과 시 close 후 SIGTERM을 무시하는 런타임과 자식까지 종료한다', t => {
  const { install, run } = fixture(t);
  install(fakeAgy('timeout'));
  const p = run('gemini-4-neon-high', ['--timeout', '1']);
  assert.equal(p.code, 124, p.stderr);
  assert.match(p.stderr, /session\/close/);
  const [, ...pids] = /pids (\d+) (\d+)/.exec(p.stderr);
  for (const pid of pids) assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' });
});
