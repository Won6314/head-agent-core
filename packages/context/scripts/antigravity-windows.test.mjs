import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { safeRoot, registerCommand } from '../hosts/antigravity/wake-command.mjs';
import { decide } from '../hosts/antigravity/pretool.mjs';
import { agyOwner, antigravityAlive } from '../hosts/antigravity/process.mjs';
import { wake } from '../hosts/antigravity/wake.mjs';
import {
  keyDir,
  keyFile,
  lockFile,
  pruneKeys,
  writeKey,
  readKey,
  claimAsk,
  askedOwner,
  windowsHoldsLock,
} from '../hosts/antigravity/wake-key.mjs';
import {
  WINDOWS_PROCESS_QUERY,
  parseWindowsProcesses,
  windowsProcessReader,
  windowsAncestors,
} from '../core/platform.mjs';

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
    assert.match(script, /if \(attempt == 8\) throw new Win32Exception\(rc\);/);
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

// PID reuse inside the 5-second Windows listing: a scripted CIM runner answers one listing per
// call ({pid: birth}, or an Error), and the reader built on it stands in for processBirth.
function scriptedListings(answers) {
  const calls = [];
  const read = windowsProcessReader(
    () => {
      calls.push(answers.length);
      const births = answers.shift();
      if (births instanceof Error) throw births;
      return JSON.stringify(
        Object.entries(births).map(([pid, Birth]) => ({
          ProcessId: Number(pid),
          ParentProcessId: 1,
          CommandLine: 'agy',
          Birth,
        })),
      );
    },
    () => 0,
  );
  const birth = (pid, options) => read(pid, options)?.birth ?? null;
  return { read, birth, calls };
}

test('Windows process listing: fresh and refresh read a reused pid anew, a failed new listing is null', () => {
  const { read, calls } = scriptedListings([
    { 20: 'OLD' },
    { 20: 'NEW' },
    new Error('timeout'),
    { 20: 'NEW' },
    { 20: 'NEWER' },
    new Error('timeout'),
    { 20: 'LAST' },
  ]);
  assert.equal(read(20)?.birth, 'OLD');
  assert.equal(read(20)?.birth, 'OLD', 'kept within 5 seconds');
  assert.equal(calls.length, 1);
  assert.equal(read(20, { fresh: true })?.birth, 'NEW');
  assert.equal(calls.length, 2);
  assert.equal(read(20, { fresh: true }), null, 'a failed fresh read does not fall back');
  assert.equal(read(20)?.birth, 'NEW', 'nothing kept after the failure: listed anew');
  assert.equal(calls.length, 4);
  assert.equal(read.refresh(), true);
  assert.equal(read(20)?.birth, 'NEWER');
  assert.equal(calls.length, 5);
  assert.equal(read.refresh(), false);
  assert.equal(calls.length, 6);
  assert.equal(read(20)?.birth, 'LAST', 'a failed refresh keeps nothing');
  assert.equal(calls.length, 7);
});

test('antigravityAlive with fresh does not accept a stale start of a reused pid', () => {
  const pid = process.pid;
  const { read, birth } = scriptedListings([{ [pid]: 'OLD' }, { [pid]: 'NEW' }, new Error('timeout')]);
  read(pid);
  const old = { pid, start: 'OLD' };
  assert.equal(antigravityAlive(old, { birth }), true, 'the kept listing still says OLD');
  assert.equal(antigravityAlive(old, { fresh: true, birth }), false);
  assert.equal(antigravityAlive({ pid, start: 'NEW' }, { birth }), true);
  assert.equal(antigravityAlive({ pid, start: 'NEW' }, { fresh: true, birth }), false, 'unreadable is not alive');
});

test('wake signals only the process generation read anew, before and after holdsLock', async () => {
  fs.rmSync(keyDir(), { recursive: true, force: true });
  const requests = [];
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req);
    requests.push(req.url);
    res.writeHead(200).end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const owner = spawn(process.execPath, [
    '-e',
    "const fs=require('fs');fs.mkdirSync(require('path').dirname(process.argv[1]),{recursive:true});fs.closeSync(fs.openSync(process.argv[1],'a'));fs.openSync(process.argv[1],'r');process.stdout.write('ready');setInterval(()=>{},1000)",
    lockFile('target'),
  ]);
  await once(owner.stdout, 'data');
  const presence = { pid: owner.pid, start: 'OLD' };
  writeKey(presence, { address: `localhost:${server.address().port}`, token: 'T' });
  // seen: the start time each identity check read, in order.
  const run = async (answers, refreshing = true) => {
    const listing = scriptedListings(answers);
    listing.read(owner.pid); // a listing kept from when the pid was OLD
    const seen = [];
    const woken = await wake(presence, 'target', {
      birth: (pid, options) => {
        seen.push(listing.birth(pid, options));
        return seen.at(-1);
      },
      refresh: refreshing ? listing.read.refresh : () => true,
    });
    return { woken, calls: listing.calls.length, seen };
  };
  const at = (...births) => births.map((birth) => (birth instanceof Error ? birth : { [owner.pid]: birth }));
  try {
    // The pid was reused before wake: the check at the beginning already reads NEW.
    assert.deepEqual(await run(at('OLD', 'NEW')), { woken: false, calls: 2, seen: ['NEW'] });
    // Reused while holdsLock ran: the recheck after it reads NEW.
    assert.deepEqual(await run(at('OLD', 'OLD', 'NEW')), { woken: false, calls: 3, seen: ['OLD', 'NEW'] });
    // The listing at the start failing: not signalled, and not asked again.
    assert.deepEqual(await run(at('OLD', new Error('timeout'))), { woken: false, calls: 2, seen: [] });
    // The recheck failing to list is not alive either.
    assert.deepEqual(await run(at('OLD', 'OLD', new Error('timeout'))), {
      woken: false,
      calls: 3,
      seen: ['OLD', null],
    });
    assert.equal(requests.length, 0);
    // The same generation throughout is signalled: one listing at the start, one after holdsLock.
    assert.deepEqual(await run(at('OLD', 'OLD', 'OLD')), { woken: true, calls: 3, seen: ['OLD', 'OLD'] });
    assert.equal(requests.length, 1);
    // Without the refresh, the check at the beginning trusts the kept OLD listing.
    assert.deepEqual(await run(at('OLD', 'NEW'), false), { woken: false, calls: 2, seen: ['OLD', 'NEW'] });
    assert.equal(requests.length, 1);
  } finally {
    owner.kill();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(keyDir(), { recursive: true, force: true });
  }
});

test('pruneKeys reads the listing anew once and keeps the key of a reused pid', () => {
  const prune = (answers, refresh) => {
    fs.rmSync(keyDir(), { recursive: true, force: true });
    fs.mkdirSync(keyDir(), { recursive: true });
    const keys = [
      { pid: 101, start: 'NEW' },
      { pid: 102, start: 'S102' },
    ];
    for (const value of keys) fs.writeFileSync(keyFile(value), JSON.stringify(value));
    const listing = scriptedListings(answers);
    listing.read(101); // kept from before 101 was reused
    pruneKeys({ alive: () => true, birth: listing.birth, refresh: refresh ?? listing.read.refresh });
    const kept = keys.filter((value) => fs.existsSync(keyFile(value))).map((value) => value.pid);
    return { kept, calls: listing.calls.length };
  };
  const reused = { 101: 'NEW', 102: 'S102' };
  assert.deepEqual(prune([{ 101: 'OLD', 102: 'S102' }, reused]), { kept: [101, 102], calls: 2 });
  // The new listing failing: no start is readable, both live keys stay, and nothing is listed again.
  assert.deepEqual(prune([{ 101: 'OLD', 102: 'S102' }, new Error('timeout'), { 101: 'OLD' }]), {
    kept: [101, 102],
    calls: 2,
  });
  assert.deepEqual(
    prune([
      { 101: 'OLD', 102: 'S102' },
      { 101: 'NEW', 102: 'OTHER' },
    ]),
    { kept: [101], calls: 2 },
  );
  // Without the refresh the kept OLD listing would delete the new generation's key.
  assert.deepEqual(
    prune([{ 101: 'OLD', 102: 'S102' }, reused], () => true),
    { kept: [102], calls: 1 },
  );
  // No key to check: nothing is listed.
  fs.rmSync(keyDir(), { recursive: true, force: true });
  fs.mkdirSync(keyDir(), { recursive: true });
  let refreshed = 0;
  pruneKeys({ refresh: () => ++refreshed });
  assert.equal(refreshed, 0);
  fs.rmSync(keyDir(), { recursive: true, force: true });
});

test('Windows ancestors: one PowerShell call, pid through the environment, nearest first with start', () => {
  const calls = [];
  const runner = (answer) => (file, args, options) => {
    calls.push({ file, args, options });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const link = (pid, start = null) => ({ pid, start });
  // The registration shell's start is read; agy (unopenable from the sandbox) is a pid alone.
  assert.deepEqual(windowsAncestors(29568, { run: runner('29568 639319975061278930\r\n28940 -\r\n') }), [
    link(29568, '639319975061278930'),
    link(28940),
  ]);
  const [{ file, args, options }] = calls;
  assert.equal(file, 'powershell.exe');
  assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-EncodedCommand']);
  const script = Buffer.from(args[3], 'base64').toString('utf16le');
  assert.match(script, /OpenProcess\(0x1000, false, pid\)/);
  assert.match(script, /NtQueryInformationProcess\(h, 0, /);
  assert.match(script, /GetProcessTimes\(h, /);
  assert.match(script, /DateTime\.FromFileTimeUtc\(creation\)\.Ticks/);
  assert.match(script, /ticks - ticks % 10/, 'cut to whole microseconds like CIM CreationDate');
  assert.ok(!script.includes('29568') && !/Get-CimInstance|Get-Process/.test(script));
  assert.equal(options.env.HEAD_CONTEXT_PID, '29568');
  assert.equal(options.env.HEAD_CONTEXT_LIMIT, '8');
  assert.equal(options.windowsHide, true);
  assert.ok(options.timeout > 0);
  // A walk that cannot go on stops at the first line that is not a new positive pid with a start or -.
  assert.deepEqual(windowsAncestors(5, { run: runner('5 50\n4 40\n5 50\n3 30\n') }), [link(5, '50'), link(4, '40')]);
  assert.deepEqual(windowsAncestors(5, { run: runner('5 -\nboom\n3 30\n') }), [link(5)]);
  assert.deepEqual(windowsAncestors(5, { run: runner('5 50\n-1 -\n') }), [link(5, '50')]);
  assert.deepEqual(windowsAncestors(5, { run: runner('5\n') }), []);
  assert.deepEqual(windowsAncestors(9, { limit: 2, run: runner('9 -\n8 -\n7 -\n') }), [link(9), link(8)]);
  assert.equal(calls.at(-1).options.env.HEAD_CONTEXT_LIMIT, '2');
  assert.deepEqual(windowsAncestors(5, { run: runner('') }), []);
  assert.deepEqual(windowsAncestors(5, { run: runner(new Error('Add-Type is blocked')) }), []);
});

test('askedOwner: the nearest ancestor with its own request marker is agy', () => {
  fs.rmSync(keyDir(), { recursive: true, force: true });
  const unread = (pid) => ({ pid, start: null });
  assert.deepEqual(askedOwner([unread(29568), unread(28940)]), {}, 'no wake folder');
  const agy = { pid: 28940, start: '639000000000000000' };
  assert.equal(claimAsk(agy), true);
  const chain = [{ pid: 29568, start: '639000000000000010' }, unread(28940), unread(1200)];
  assert.deepEqual(askedOwner(chain), agy);
  // The marker becomes the key: same file, asked_at kept, address and token added.
  writeKey(askedOwner(chain), { address: 'localhost:9669', token: 'T' });
  assert.deepEqual(fs.readdirSync(keyDir()), [path.basename(keyFile(agy))]);
  const key = readKey(agy);
  assert.ok(key.asked_at && key.address === 'localhost:9669' && key.token === 'T');
  assert.deepEqual(askedOwner(chain), agy, 'a registered key still names its agy');
  // agy with its start read (outside the sandbox) counts with the marker of that start only.
  assert.deepEqual(askedOwner([{ pid: 28940, start: agy.start }]), agy);
  assert.deepEqual(askedOwner([{ pid: 28940, start: '639000000000000020' }]), {});
  // A nearer ancestor with a marker of its own start wins.
  const nearer = { pid: 29568, start: '639000000000000010' };
  fs.writeFileSync(keyFile(nearer), JSON.stringify(nearer));
  assert.deepEqual(askedOwner(chain), nearer);
  fs.rmSync(keyFile(nearer));
  // Two markers of the nearest marked pid whose start is unread: not registered, even with a
  // marked pid further up.
  const unreadChain = [unread(29568), unread(28940)];
  fs.writeFileSync(keyFile({ pid: 29568, start: 'A' }), JSON.stringify({ pid: 29568, start: 'A' }));
  fs.writeFileSync(keyFile({ pid: 29568, start: 'B' }), JSON.stringify({ pid: 29568, start: 'B' }));
  assert.deepEqual(askedOwner(unreadChain), {});
  // With its start read, neither of them is that process's marker: agy further up is found.
  assert.deepEqual(askedOwner(chain), agy);
  fs.rmSync(keyFile({ pid: 29568, start: 'A' }));
  fs.rmSync(keyFile({ pid: 29568, start: 'B' }));
  // Files that are not a marker of that pid do not count: another pid inside, a name that is
  // not its start's, broken JSON, no start, a temporary file, a pid that only shares a prefix.
  const name = (pid, tail) => path.join(keyDir(), `${pid}-${tail}`);
  fs.writeFileSync(name(29568, '0000000000000000.json'), JSON.stringify({ pid: 29568, start: 'X' }));
  fs.writeFileSync(keyFile({ pid: 29568, start: 'Y' }), JSON.stringify({ pid: 4, start: 'Y' }));
  fs.writeFileSync(keyFile({ pid: 29568, start: 'Z' }), '{"pid":');
  fs.writeFileSync(keyFile({ pid: 29568, start: '' }), JSON.stringify({ pid: 29568 }));
  fs.writeFileSync(`${keyFile({ pid: 29568, start: 'W' })}.1.x.tmp`, JSON.stringify({ pid: 29568, start: 'W' }));
  fs.writeFileSync(keyFile({ pid: 295680, start: 'V' }), JSON.stringify({ pid: 295680, start: 'V' }));
  assert.deepEqual(askedOwner(unreadChain), agy);
  // No marked pid in the chain, or no chain at all: not registered.
  assert.deepEqual(askedOwner([unread(29568), unread(1200)]), {});
  assert.deepEqual(askedOwner([]), {});
  fs.rmSync(keyDir(), { recursive: true, force: true });
});

test('register: a reused shell pid with an earlier agy marker does not take the current agy key', () => {
  // Review M1 (0e31f4c): agy B exited and left its key; the registration shell now has B's pid.
  // The shell's start is read and differs from B's, so the current agy A further up is chosen.
  fs.rmSync(keyDir(), { recursive: true, force: true });
  fs.mkdirSync(keyDir(), { recursive: true });
  const stale = { pid: 29568, start: '638000000000000000' };
  const current = { pid: 28940, start: '639000000000000000' };
  for (const owner of [stale, current])
    fs.writeFileSync(keyFile(owner), JSON.stringify({ ...owner, asked_at: 'fixture' }));
  const chain = windowsAncestors(29568, { run: () => '29568 639319975061278930\r\n28940 -\r\n' });
  const chosen = askedOwner(chain);
  assert.deepEqual(chosen, current);
  writeKey(chosen, { address: 'localhost:9669', token: 'SYNTHETIC' });
  assert.equal(readKey(current).token, 'SYNTHETIC');
  assert.equal(readKey(current).asked_at, 'fixture');
  assert.equal(readKey(stale).token, undefined);
  fs.rmSync(keyDir(), { recursive: true, force: true });
});
