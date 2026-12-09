import './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UNREGISTERED, installOf, trustOf, hookTrust, unregisteredAnswer, remembered } from '../hosts/codex/trust.mjs';

const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();
const fresh = () => fs.mkdtempSync(path.join(root, 'trust-'));
// A stand-in for `codex app-server`: answers on stdio as Codex does, from <CODEX_HOME>/fake.json
// ({ mode, states, market }) — so each case also shows the install's home reached it as CODEX_HOME.
const bin = path.join(fresh(), 'codex');
fs.writeFileSync(
  bin,
  `#!${process.execPath}
const fs = require('node:fs');
let fake;
try { fake = JSON.parse(fs.readFileSync(process.env.CODEX_HOME + '/fake.json', 'utf8')); } catch { process.exit(3); }
if (process.argv[2] !== 'app-server') process.exit(4);
if (fake.mode === 'exit') process.exit(1);
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  for (let at; (at = buffer.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (fake.mode === 'silent') continue;
    if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: { userAgent: 'fake' } }));
    else if (m.method === 'hooks/list') {
      if (fake.mode === 'error') console.log(JSON.stringify({ id: m.id, error: { code: -32601, message: 'unknown method' } }));
      else {
        const hooks = fake.states.map((s, i) => ({ key: 'k' + i, pluginId: 'head-context@' + fake.market, trustStatus: s }));
        hooks.push({ key: 'other', pluginId: 'other@' + fake.market, trustStatus: 'untrusted' });
        console.log(JSON.stringify({ id: m.id, result: { data: [{ cwd: '/', hooks }] } }));
      }
    }
  }
});
`,
);
fs.chmodSync(bin, 0o755);
// A Codex home with this plugin installed under market, and the fake's answer for it.
const install = (fake, market = 'some-market') => {
  const home = fresh();
  fs.writeFileSync(path.join(home, 'fake.json'), JSON.stringify({ market, ...fake }));
  return { home, root: path.join(home, 'plugins', 'cache', market, 'head-context', '0.9.26') };
};

test('Codex trust: the install home and market come from the plugin folder; outside Codex cache there is none', () => {
  assert.deepEqual(installOf('/h/.codex/plugins/cache/mk/head-context/0.9.26'), { home: '/h/.codex', market: 'mk' });
  for (const root of ['/src/packages/context', '/h/.codex/plugins/cache/mk/other/0.1', '/tmp/x/packages/context-codex'])
    assert.equal(installOf(root), null);
});

test('Codex trust: state rules — any modified, all untrusted, all trusted; none or a mix decides nothing', () => {
  const of = (...states) =>
    trustOf({ data: [{ hooks: states.map((s) => ({ pluginId: 'head-context@m', trustStatus: s })) }] }, 'm');
  assert.equal(of('trusted', 'modified', 'untrusted'), 'modified');
  assert.equal(of('untrusted', 'untrusted'), 'untrusted');
  assert.equal(of('trusted', 'trusted'), 'trusted');
  assert.equal(of('trusted', 'untrusted'), null);
  assert.equal(of(), null);
  assert.equal(
    trustOf({ data: [{ hooks: [{ pluginId: 'head-context@other', trustStatus: 'modified' }] }] }, 'm'),
    null,
  );
  assert.equal(trustOf(undefined, 'm'), null);
});

test('Codex trust: each state Codex reports gives its own answer', async () => {
  for (const [states, want] of [
    [['modified', 'modified', 'modified', 'modified', 'modified', 'modified', 'untrusted'], UNREGISTERED.modified],
    [Array(7).fill('untrusted'), UNREGISTERED.untrusted],
    [Array(7).fill('trusted'), UNREGISTERED.trusted],
  ]) {
    const { root } = install({ mode: 'answer', states });
    assert.equal(await unregisteredAnswer({ root, bin, env: {} }), want);
  }
  assert.match(UNREGISTERED.modified, /업데이트되어 훅을 한 번 다시 신뢰해야 합니다/);
  assert.match(UNREGISTERED.untrusted, /설치한 뒤 한 번 신뢰해야 동작합니다/);
  assert.match(UNREGISTERED.trusted, /새 대화를 열어 달라고/);
});

test('Codex trust: no binary, an early exit, no answer, an error answer, no hooks of this plugin — the data folder guess', async () => {
  const cases = [
    { fake: { mode: 'answer', states: ['trusted'] }, bin: path.join(fresh(), 'missing-codex') },
    { fake: { mode: 'exit', states: [] }, bin },
    { fake: { mode: 'silent', states: [] }, bin },
    { fake: { mode: 'error', states: [] }, bin },
    { fake: { mode: 'answer', states: [] }, bin },
    { fake: { mode: 'answer', states: ['trusted', 'untrusted'] }, bin },
  ];
  for (const c of cases) {
    const { home, root } = install(c.fake);
    const data = path.join(home, 'plugins', 'data', 'head-context-some-market');
    const started = Date.now();
    assert.equal(
      await hookTrust({ home, market: 'some-market', bin: c.bin, timeoutMs: 500 }),
      null,
      JSON.stringify(c.fake),
    );
    assert.ok(Date.now() - started < 3000);
    assert.equal(await unregisteredAnswer({ root, bin: c.bin, env: {} }), UNREGISTERED.unknown(false));
    fs.mkdirSync(path.join(data, 'threads'), { recursive: true });
    fs.writeFileSync(path.join(data, 'threads', 'other.json'), '{}');
    assert.equal(await unregisteredAnswer({ root, bin: c.bin, env: {} }), UNREGISTERED.unknown(true));
  }
});

test('Codex trust: run outside a Codex install (source, test, graph run), Codex is not asked', async () => {
  let asked = 0;
  const ask = async () => (asked++, 'modified');
  const data = fresh();
  assert.equal(
    await unregisteredAnswer({ root: '/src/packages/context', env: { HEAD_CONTEXT_CODEX_DATA: data }, ask }),
    UNREGISTERED.unknown(false),
  );
  assert.equal(await unregisteredAnswer({ root: '/src/packages/context', env: {}, ask }), UNREGISTERED.unknown(null));
  assert.equal(asked, 0);
  assert.doesNotMatch(UNREGISTERED.unknown(null), /가능성이 큽니다/);
});

test('Codex trust: the answer is kept for a minute in the server', async () => {
  let clock = 0,
    calls = 0;
  const answer = remembered(async () => `a${++calls}`, { now: () => clock });
  assert.equal(await answer(), 'a1');
  clock = 59000;
  assert.equal(await answer(), 'a1');
  clock = 60001;
  assert.equal(await answer(), 'a2');
});
