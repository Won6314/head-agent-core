import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { safeRoot, registerCommand } from '../hosts/antigravity/wake-command.mjs';
import { decide } from '../hosts/antigravity/pretool.mjs';
import { agyOwner } from '../hosts/antigravity/process.mjs';
import { keyDir, keyFile, pruneKeys, writeKey, windowsHoldsLock } from '../hosts/antigravity/wake-key.mjs';
import { WINDOWS_PROCESS_QUERY, parseWindowsProcesses, windowsProcessReader } from '../core/platform.mjs';

// Windows behaviour of the terminal agy wake, checked on any OS through the injected platform
// flag and process runners.
const WIN = { windows: true };
const WIN_ROOT = 'C:\\Profiles\\홍 길동\\.gemini\\antigravity-cli\\plugins\\head-context (1)';
const WIN_COMMAND =
  'node "C:/Profiles/홍 길동/.gemini/antigravity-cli/plugins/head-context (1)/scripts/antigravity-wake-register.mjs"';

test('Windows register command: drive-absolute root written with /', () => {
  assert.equal(registerCommand(WIN_ROOT, WIN), WIN_COMMAND);
  assert.equal(registerCommand(WIN_ROOT.replaceAll('\\', '/'), WIN), WIN_COMMAND);
  for (const root of [WIN_ROOT, 'd:/agy/head-context', 'C:\\', "C:\\it's\\x"]) assert.ok(safeRoot(root, WIN), root);
  const rejected = [
    '\\\\server\\share\\head-context',
    '//server/share/head-context',
    'C:head-context',
    '/head-context',
    '\\head-context',
    'head-context',
    '',
    undefined,
    ...['"', '$', '`', '%', '!', '^', '&', '|', '<', '>', ';', '\r', '\n'].map((c) => `C:\\a${c}b\\head-context`),
  ];
  for (const root of rejected) assert.equal(safeRoot(root, WIN), false, JSON.stringify(root));
});

test('Linux/Mac register command and root rule unchanged', () => {
  const root = '/srv/u/.gemini/antigravity-cli/plugins/head-context';
  const command = `node "${root}/scripts/antigravity-wake-register.mjs"`;
  assert.equal(registerCommand(root), command);
  assert.equal(registerCommand(root, { windows: false }), command);
  assert.ok(safeRoot(root) && safeRoot(root, { windows: false }) && safeRoot("/a'%!^&|<>;b"));
  for (const bad of ['relative', '/a"b', '/a$b', '/a`b', '/a\\b', '/a\rb', '/a\nb', WIN_ROOT, undefined])
    assert.equal(safeRoot(bad), false, JSON.stringify(bad));
});

test('Windows PreToolUse: only the exact command is auto-approved', () => {
  const input = (CommandLine, name = 'run_command') => ({ toolCall: { name, args: { CommandLine } } });
  const env = { PLUGIN_ROOT: WIN_ROOT };
  assert.deepEqual(decide(input(WIN_COMMAND), env, WIN), {
    decision: 'auto_approve',
    reason: 'head-context 깨우기 등록 명령',
  });
  const backslashed = `node "${path.win32.join(WIN_ROOT, 'scripts', 'antigravity-wake-register.mjs')}"`;
  for (const changed of [
    backslashed,
    WIN_COMMAND + ' ',
    ' ' + WIN_COMMAND,
    WIN_COMMAND.replace('C:', 'c:'),
    WIN_COMMAND.replace('node', 'NODE'),
    WIN_COMMAND.replaceAll('"', "'"),
    WIN_COMMAND + ' & calc',
    WIN_COMMAND + '; ls',
  ])
    assert.deepEqual(decide(input(changed), env, WIN), { decision: 'allow' }, changed);
  assert.deepEqual(decide(input(WIN_COMMAND, 'view_file'), env, WIN), { decision: 'allow' });
  const unsafe = 'C:\\a%PATH%\\head-context';
  assert.deepEqual(decide(input(registerCommand(unsafe, WIN)), { PLUGIN_ROOT: unsafe }, WIN), { decision: 'allow' });
  // The Linux/Mac rule rejects a Windows root.
  assert.deepEqual(decide(input(WIN_COMMAND), env), { decision: 'allow' });
});

test('agyOwner: agy executable matched without case on Windows only', () => {
  const table = (argv) => ({ 30: { argv: ['node', 'hook.mjs'], ppid: 20 }, 20: { argv, ppid: 1 } });
  const owner = (argv, options) => {
    const rows = table(argv);
    return agyOwner(
      30,
      (pid) => rows[pid] || null,
      () => '638000000000000000',
      options,
    );
  };
  const found = { pid: 20, start: '638000000000000000' };
  for (const argv of [
    ['C:\\Program Files\\Antigravity\\AGY.EXE'],
    ['C:\\Profiles\\u\\AppData\\Roaming\\npm\\Agy.cmd', 'chat'],
    ['node', 'C:/npm/node_modules/agy/bin/AGY.JS'],
    ['agy.exe'],
  ])
    assert.deepEqual(owner(argv, WIN), found, argv.join(' '));
  assert.deepEqual(owner(['C:\\Program Files\\Antigravity\\AGY.EXE'], { windows: false }), {});
  assert.deepEqual(owner(['/usr/local/bin/AGY']), {});
  assert.deepEqual(owner(['/usr/local/bin/agy']), found);
  assert.deepEqual(owner(['C:\\tools\\agyx.exe'], WIN), {});
});

test('Windows process table: CIM Birth parsed, failed listing not cached', () => {
  assert.match(WINDOWS_PROCESS_QUERY, /Win32_Process/);
  assert.match(WINDOWS_PROCESS_QUERY, /CreationDate\.ToUniversalTime\(\)\.Ticks/);
  assert.match(WINDOWS_PROCESS_QUERY, /'Birth'/);
  const rows = [
    {
      ProcessId: 20,
      ParentProcessId: 4,
      CommandLine: '"C:\\Program Files\\agy\\agy.exe" chat',
      Birth: '639000000000000000',
    },
    { ProcessId: 4, ParentProcessId: 0, CommandLine: null, Birth: null },
  ];
  const table = parseWindowsProcesses(JSON.stringify(rows));
  assert.deepEqual(table.get(20), {
    ppid: 4,
    argv: ['C:\\Program Files\\agy\\agy.exe', 'chat'],
    birth: '639000000000000000',
  });
  assert.deepEqual(table.get(4), { ppid: 0, argv: [], birth: null });
  // ConvertTo-Json writes a single row as an object, not an array.
  assert.equal(parseWindowsProcesses(JSON.stringify(rows[0])).get(20).birth, '639000000000000000');

  let clock = 0;
  const calls = [];
  const answers = [new Error('timeout'), 'not json', JSON.stringify(rows), JSON.stringify([rows[1]])];
  const read = windowsProcessReader(
    (file, args, options) => {
      calls.push({ file, args, options });
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    },
    () => clock,
  );
  assert.equal(read(20), null);
  assert.equal(read(20), null);
  assert.equal(read(20)?.birth, '639000000000000000');
  assert.equal(calls.length, 3);
  clock = 5000;
  assert.equal(read(20)?.birth, '639000000000000000');
  assert.equal(calls.length, 3);
  clock = 5001;
  assert.equal(read(20), null);
  assert.equal(read(4)?.birth, null);
  assert.equal(calls.length, 4);
  assert.equal(calls[0].file, 'powershell.exe');
  assert.deepEqual(calls[0].args, ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PROCESS_QUERY]);
  assert.equal(calls[0].options.windowsHide, true);
});

test('Windows holdsLock: Restart Manager holders decide, any failure is false', () => {
  const file = 'C:\\Profiles\\홍 길동\\$env:X\'"; calc\\.gemini\\antigravity-cli\\presence\\c1.lock';
  const calls = [];
  const runner = (answer) => (command, args, options) => {
    calls.push({ command, args, options });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  assert.equal(windowsHoldsLock(4567, file, runner('120\r\n4567\r\n')), true);
  assert.equal(windowsHoldsLock(4567, file, runner('4567')), true);
  assert.equal(windowsHoldsLock(456, file, runner('120\r\n4567\r\n')), false);
  assert.equal(windowsHoldsLock(45678, file, runner('120\r\n4567\r\n')), false);
  assert.equal(windowsHoldsLock(4567, file, runner('')), false);
  assert.equal(windowsHoldsLock(4567, file, runner(new Error('Add-Type is blocked'))), false);
  assert.equal(
    windowsHoldsLock(4567, file, runner(Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }))),
    false,
  );
  for (const { command, args, options } of calls) {
    assert.equal(command, 'powershell.exe');
    assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-EncodedCommand']);
    assert.equal(options.timeout, 5000);
    assert.equal(options.windowsHide, true);
    assert.equal(options.env.HEAD_CONTEXT_LOCK_PATH, file);
    const script = Buffer.from(args[3], 'base64').toString('utf16le');
    assert.ok(!script.includes(file) && !script.includes('홍 길동'), 'the path is not in the script');
    assert.match(script, /\$env:HEAD_CONTEXT_LOCK_PATH/);
    for (const call of ['RmStartSession', 'RmRegisterResources', 'RmGetList', 'RmEndSession'])
      assert.match(script, new RegExp(call));
    assert.doesNotMatch(script, /RmShutdown|RmRestart|RmAddFilter|RmRemoveFilter/);
  }
});

test('pruneKeys keeps a live key whose start cannot be read now', () => {
  fs.rmSync(keyDir(), { recursive: true, force: true });
  fs.mkdirSync(keyDir(), { recursive: true });
  const keys = {
    unread: { pid: 101, start: 'S101' },
    same: { pid: 102, start: 'S102' },
    other: { pid: 103, start: 'S103' },
    dead: { pid: 104, start: 'S104' },
    noStart: { pid: 105 },
  };
  for (const value of Object.values(keys)) fs.writeFileSync(keyFile(value), JSON.stringify(value));
  const births = { 101: null, 102: 'S102', 103: 'S999', 104: 'S104', 105: 'S105' };
  pruneKeys({ alive: (pid) => pid !== 104, birth: (pid) => births[pid] });
  const kept = Object.entries(keys)
    .filter(([, value]) => fs.existsSync(keyFile(value)))
    .map(([name]) => name);
  assert.deepEqual(kept, ['unread', 'same', 'noStart']);
  fs.rmSync(keyDir(), { recursive: true, force: true });
});

test('writeKey leaves no .tmp when the write fails', (t) => {
  fs.rmSync(keyDir(), { recursive: true, force: true });
  const owner = { pid: 201, start: 'S201' };
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    write(file, '{"pid":'); // part written, then the disk fills
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  });
  assert.throws(() => writeKey(owner, { address: 'localhost:4567', token: 'T' }), { code: 'ENOSPC' });
  t.mock.restoreAll();
  assert.deepEqual(fs.readdirSync(keyDir()), []);
  writeKey(owner, { address: 'localhost:4567', token: 'T' });
  assert.deepEqual(fs.readdirSync(keyDir()), [path.basename(keyFile(owner))]);
  fs.rmSync(keyDir(), { recursive: true, force: true });
});
