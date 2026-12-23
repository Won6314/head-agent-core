import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const local = name => fileURLToPath(new URL(name, import.meta.url));
const failure = (exitCode, message) => Object.assign(new Error(message), { exitCode });

function environment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(HEAD_CONTEXT_|AGENT_TASK_)/.test(key)) delete env[key];
  }
  for (const key of ['HEAD_SYSTEM_PROMPT_FILE', 'CLAUDECODE', 'CLAUDE_CODE_SSE_PORT',
    'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PROJECT_DIR']) delete env[key];
  return env;
}

function binary(name, override) {
  if (override) return override.includes('/') ? path.resolve(override) : override;
  const file = path.join(os.homedir(), '.local', 'bin', name);
  try { fs.accessSync(file, fs.constants.X_OK); return file; } catch { return name; }
}

function claude(env, cwd, model) {
  return {
    command: binary('claude', env.HEAD_CROSS_CLAUDE_BIN), cwd, env,
    args: ['-p', '--output-format', 'json', '--no-session-persistence', '--setting-sources', 'user',
      '--settings', '{"enabledPlugins":{"head-context@head-agent-core":false}}',
      '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands',
      '--tools', 'Read,Grep,Glob,WebSearch,WebFetch', '--dangerously-skip-permissions', '--model', model],
  };
}

async function askClaude(child, prompt, result) {
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  const closed = new Promise(resolve => child.once('close', resolve));
  child.stdin.end(prompt);
  const code = await closed;
  let reply;
  for (const line of stdout.trim().split('\n').reverse()) {
    try { reply = JSON.parse(line); break; } catch { /* skip diagnostics */ }
  }
  if (Array.isArray(reply)) reply = reply.findLast(item => item?.type === 'result');
  result.usage = reply?.usage ?? null;
  if (code !== 0 || reply?.is_error || typeof reply?.result !== 'string' || !reply.result.trim()) {
    if (stdout) console.error(stdout);
    throw failure(4, reply?.result || reply?.subtype || `Claude 응답 오류 (종료 코드 ${code})`);
  }
  result.answer = reply.result;
}

async function antigravity(env, root) {
  const cwd = path.join(root, 'cwd');
  const hooks = path.join(cwd, '.agents');
  const app = path.join(root, 'app-data');
  const tmp = path.join(root, 'tmp');
  for (const dir of [cwd, hooks, app, tmp]) fs.mkdirSync(dir, { mode: 0o700 });
  env.HEAD_CONTEXT_OFF = '1';
  env.TMPDIR = tmp;
  const token = 'antigravity-oauth-token';
  const source = path.join(os.homedir(), '.gemini', 'antigravity-cli', token);
  fs.writeFileSync(path.join(app, token), fs.readFileSync(source), { mode: 0o600, flag: 'wx' });

  const hook = local('readonly-hook.mjs');
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const command = [process.execPath, hook].map(quote).join(' ');
  const config = {
    'head-cross-readonly': {
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command, timeout: 10 }] }],
    },
  };
  fs.writeFileSync(path.join(hooks, 'hooks.json'), JSON.stringify(config), { mode: 0o400 });
  const probe = spawnSync(process.execPath, [hook], {
    env, cwd, timeout: 5000, killSignal: 'SIGKILL', encoding: 'utf8',
    input: JSON.stringify({ toolCall: { name: 'write_file' } }),
  });
  if (probe.status !== 0 || JSON.parse(probe.stdout)?.decision !== 'deny') {
    throw failure(3, '읽기 전용 훅 점검 실패');
  }
  const { decide } = await import('./readonly-hook.mjs');
  if (typeof decide !== 'function') throw failure(3, '읽기 전용 도구 목록이 없습니다.');
  // agy refuses an absolute --app-data-dir; it reads a relative one from ~/.gemini.
  const appData = path.relative(path.join(os.homedir(), '.gemini'), app);
  return {
    command: 'python3', cwd, env, decide,
    args: [local('readonly-exec.py'), app, tmp, '/dev/null', '--', binary('agy', env.HEAD_CROSS_AGY_BIN),
      'acp', '--app-data-dir', appData, '--include-default-customizations=false'],
  };
}

function hasValue(options, id, value) {
  return options.find(o => o.id === id)?.options?.some(o => (o.value ?? o.id) === value);
}

function configFor(options, result) {
  if (!hasValue(options, 'model', result.model)) {
    const split = /^(.*)-(low|medium|high|xhigh|max)$/.exec(result.model);
    if (split && hasValue(options, 'model', split[1])) [, result.model, result.effort] = split;
  }
  const config = [['model', result.model], ['thought_level', result.effort], ['mode', 'default']];
  return config.filter(([, value]) => value);
}

function permission({ toolCall, options }) {
  const once = ['read', 'search', 'fetch'].includes(toolCall?.kind)
    && options?.find(o => o.kind === 'allow_once');
  return { outcome: once ? { outcome: 'selected', optionId: once.optionId } : { outcome: 'cancelled' } };
}

function acp(child, { cwd, decide }, abort) {
  const pending = new Map();
  const tools = new Map();
  let seq = 0, sessionId, answer = '', unsafe = false, closing = false;
  const write = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  function rpc(method, params) {
    const id = ++seq;
    const request = Promise.withResolvers();
    pending.set(id, request);
    write({ id, method, params });
    return request.promise;
  }

  function update(event) {
    if (event.sessionUpdate === 'agent_message_chunk') answer += event.content?.text ?? '';
    if (!['tool_call', 'tool_call_update'].includes(event.sessionUpdate)) return;
    if (event.sessionUpdate === 'tool_call') answer = '';
    const name = event.name || event.title || tools.get(event.toolCallId);
    if (name && event.toolCallId) tools.set(event.toolCallId, name);
    if (event.status === 'completed' && decide(name).decision !== 'allow') {
      unsafe = true;
      abort(failure(4, `허용하지 않은 도구 실행 감지 (${name})`));
    }
  }

  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const { id, method, params, error, result } = message ?? {};
    if (!method && pending.has(id)) {
      const request = pending.get(id);
      pending.delete(id);
      if (error) request.reject(failure(error.code === -32000 || !sessionId ? 3 : 4, error.message || 'ACP 오류'));
      else request.resolve(result);
    } else if (closing || unsafe) {
      return;
    } else if (method === 'session/update' && params?.update) {
      update(params.update);
    } else if (method === 'session/request_permission') {
      write({ id, result: permission(params ?? {}) });
    } else if (method && id !== undefined) {
      write({ id, result: { action: 'cancel' } });
    }
  });
  child.once('close', code => {
    const error = failure(code === 3 || !sessionId ? 3 : 4, `Antigravity 종료 (종료 코드 ${code})`);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  });

  async function ask(prompt, result) {
    await rpc('initialize', {
      protocolVersion: 1, clientInfo: { name: 'head-cross', version: '0.1.0' },
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
    const opened = await rpc('session/new', { cwd, mcpServers: [] });
    if (typeof opened?.sessionId !== 'string' ||
        !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(opened.sessionId)) {
      throw failure(4, 'Antigravity 세션 ID가 UUID가 아닙니다.');
    }
    sessionId = opened.sessionId;
    let options = opened.configOptions ?? [];
    for (const [configId, value] of configFor(options, result)) {
      if (!hasValue(options, configId, value)) {
        throw failure(2, `지원하지 않는 ${configId} 값 (${value})`);
      }
      const changed = await rpc('session/set_config_option', { sessionId, configId, value });
      options = changed?.configOptions ?? options;
    }
    const reply = await rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] });
    result.usage = reply?.usage ?? null;
    if (reply?.stopReason !== 'end_turn' || !answer.trim()) {
      console.error(JSON.stringify(reply), answer);
      throw failure(4, 'Antigravity 응답 오류');
    }
    result.answer = answer;
  }

  async function close() {
    closing = true;
    for (const request of pending.values()) request.reject(failure(4, 'ACP 종료'));
    pending.clear();
    if (!sessionId || !child.stdin.writable) return;
    const done = rpc('session/close', { sessionId }).catch(() => {});
    if (!unsafe) await Promise.race([done, delay(500, null, { ref: false })]);
  }
  return { ask, close };
}

async function terminate(pid) {
  if (!pid) return;
  function signal(name) {
    try { process.kill(-pid, name); return true; } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      return false;
    }
  }
  if (!signal('SIGTERM')) return;
  const end = Date.now() + 5000;
  while (Date.now() < end && signal(0)) await delay(25);
  if (signal(0)) signal('SIGKILL');
}

export async function run({ cwd, prompt, timeout }, result) {
  const env = environment();
  const gemini = result.runtime === 'antigravity';
  const stopped = Promise.withResolvers();
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'];
  const interrupt = signal => stopped.reject(failure(4, signal));
  let root, child, session, timer;
  for (const signal of signals) process.on(signal, interrupt);
  try {
    let launch;
    try {
      if (gemini) {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'head-cross-'));
        launch = await Promise.race([antigravity(env, root), stopped.promise]);
      } else launch = claude(env, cwd, result.model);
    } catch (error) {
      throw failure(error.exitCode ?? 3, error.message);
    }
    timer = setTimeout(() => stopped.reject(failure(124, '시간 초과')), timeout);
    child = spawn(launch.command, launch.args, { cwd: launch.cwd, env, detached: true });
    child.once('error', error => stopped.reject(failure(3, error.message)));
    child.stdin.on('error', () => {}); // An early exit closes the pipe. Read the child's exit code.
    child.stderr.pipe(process.stderr, { end: false });
    if (gemini) session = acp(child, launch, stopped.reject);
    const response = gemini
      ? session.ask(`작업 폴더: ${cwd}\n${prompt}`, result)
      : askClaude(child, prompt, result);
    await Promise.race([response, stopped.promise]);
  } finally {
    clearTimeout(timer);
    try {
      await session?.close();
      await terminate(child?.pid);
    } finally {
      if (root) fs.rmSync(root, { recursive: true, force: true });
      for (const signal of signals) process.off(signal, interrupt);
    }
  }
}
