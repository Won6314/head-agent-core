import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dataDir } from './register.mjs';
import { engineOf } from './mode.mjs';

// Why a tool call came from a conversation the start hook never registered. Codex skips a
// plugin's hooks without asking until the person trusts them, after the install and again after
// any update that changes a file in the plugin folder. Codex says which on its public app-server
// (hooks/list, read only: nothing here writes Codex's settings or trust): the answer tells the
// model what to pass on. Asked only when such a call comes; the normal path costs nothing.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PLUGIN = 'head-context';
const HOW =
  '터미널 Codex는 새로 열 때 뜨는 Hooks need review(… hooks are new or changed)에서 Trust all and continue, Codex 앱은 설정 → 코딩 → Hook → 플러그인에서 제공 → Head Context → 모두 신뢰';
const LEAD = '이 대화의 프로젝트를 알 수 없습니다. 이 대화에서 head-context의 시작 훅이 돌지 않았습니다.';
// One answer per state Codex reports; unknown(seen) when it could not be asked, from whether a
// start hook of this install ever ran (seen: true, false, or null when there is no data folder).
export const UNREGISTERED = {
  modified: `${LEAD} head-context가 업데이트되어, Codex가 바뀐 플러그인의 훅을 다시 신뢰받을 때까지 꺼 두었기 때문입니다(Codex는 플러그인 파일이 바뀌면 훅을 다시 확인하게 합니다). 그동안에는 코어 지침·작업 맥락이 들어가지 않고, 다른 대화가 보낸 메시지도 입력 때 들어오지 않습니다. 사용자에게 이렇게 알려 주세요: head-context가 업데이트되어 훅을 한 번 다시 신뢰해야 합니다. ${HOW}. 신뢰한 뒤 새 대화를 열면 됩니다.`,
  untrusted: `${LEAD} Codex가 이 플러그인의 훅을 아직 신뢰하지 않았기 때문입니다(설치한 뒤 한 번 신뢰해야 동작합니다). 그동안에는 코어 지침·작업 맥락이 들어가지 않습니다. 사용자에게 이렇게 알려 주세요: ${HOW}. 신뢰한 뒤 새 대화를 열면 됩니다.`,
  trusted: `${LEAD} 훅은 지금 신뢰되어 있으므로, 이 대화가 신뢰하거나 업데이트하기 전에 열린 대화일 가능성이 큽니다. 사용자에게 새 대화를 열어 달라고 알려 주세요. 새 대화에서도 같으면 Codex가 node를 실행할 수 있는지 확인해 주세요.`,
  unknown: (seen) =>
    [
      `${LEAD} 대개 Codex가 이 플러그인의 훅을 신뢰하지 않아서입니다. 처음 설치한 뒤, 그리고 head-context가 업데이트된 뒤(Codex는 플러그인 파일이 바뀌면 훅을 다시 확인하게 합니다) 한 번씩 신뢰해야 합니다.`,
      seen === true
        ? '이 설치에서는 전에 훅이 돈 적이 있어 업데이트 뒤일 가능성이 큽니다.'
        : seen === false
          ? '이 설치에서 훅이 돈 적이 없어 처음 신뢰가 필요할 가능성이 큽니다.'
          : '',
      `사용자에게 이렇게 알려 주세요: ${HOW}. 신뢰한 뒤 새 대화를 열면 됩니다. 이미 신뢰했다면 새 대화를 열어 주세요.`,
    ]
      .filter(Boolean)
      .join(' '),
};
// Where Codex installed this copy: <home>/plugins/cache/<market>/head-context/<version>. Anywhere
// else (a source checkout, a test, a graph run) there is no install to ask about: null.
export function installOf(root = ROOT) {
  const plugin = path.dirname(root),
    market = path.dirname(plugin),
    cache = path.dirname(market),
    plugins = path.dirname(cache);
  if (path.basename(plugin) !== PLUGIN || path.basename(cache) !== 'cache' || path.basename(plugins) !== 'plugins')
    return null;
  return { home: path.dirname(plugins), market: path.basename(market) };
}
// The state of this plugin's hooks in a hooks/list result: modified if any is (an update),
// untrusted if all are (a new install), trusted if all are; anything else (none, a mix) is null.
export function trustOf(result, market) {
  const id = `${PLUGIN}@${market}`;
  const states = (result?.data ?? [])
    .flatMap((entry) => entry.hooks ?? [])
    .filter((hook) => hook.pluginId === id)
    .map((hook) => hook.trustStatus);
  if (!states.length) return null;
  if (states.includes('modified')) return 'modified';
  for (const state of ['untrusted', 'trusted']) if (states.every((s) => s === state)) return state;
  return null;
}
// Asks Codex once: `<bin> app-server` on stdio with CODEX_HOME = the install's home, initialize,
// then hooks/list. Any failure — no binary, an early exit, a broken pipe, an error answer (a Codex
// without hooks/list), no answer within timeoutMs — is null; the child is always ended.
export function hookTrust({ home, market, bin = 'codex', timeoutMs = 3000 }) {
  return new Promise((resolve) => {
    let child = null,
      done = false,
      buffer = '';
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        child?.stdin.end();
        child?.kill();
      } catch {
        /* already gone */
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const write = (message) => {
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      } catch {
        finish(null);
      }
    };
    try {
      child = spawn(bin, ['app-server'], {
        cwd: os.homedir(),
        env: { ...process.env, CODEX_HOME: home },
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch {
      return finish(null);
    }
    child.on('error', () => finish(null));
    child.stdin.on('error', () => finish(null));
    child.on('close', () => finish(null));
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      for (let at; (at = buffer.indexOf('\n')) >= 0;) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          if (message.error) return finish(null);
          write({ method: 'initialized' });
          write({ id: 2, method: 'hooks/list', params: { cwds: [os.homedir()] } });
        } else if (message.id === 2) return finish(message.error ? null : trustOf(message.result, market));
      }
    });
    write({ id: 1, method: 'initialize', params: { clientInfo: { name: 'head_context', version: '0' } } });
  });
}
// Whether a start hook of this install ever ran: another conversation's register in the data folder.
export function seenBefore(options) {
  const dir = dataDir(options);
  if (!dir) return null;
  try {
    return fs.readdirSync(path.join(dir, 'threads')).some((f) => f.endsWith('.json'));
  } catch {
    return false;
  }
}
// The engine's own binary when it is Codex's (not node running it), else codex from PATH.
function engineBin() {
  try {
    const bin = engineOf().bin;
    if (bin && /(^|[\\/])codex(\.exe)?$/i.test(bin)) return bin;
  } catch {
    /* no process table: PATH */
  }
  return 'codex';
}
// The answer for an unregistered call: Codex's own state of these hooks when this copy is an
// install Codex can be asked about, else the guess from the data folder.
export async function unregisteredAnswer({ root = ROOT, env = process.env, bin, ask = hookTrust } = {}) {
  const install = installOf(root);
  const state = install ? await ask({ home: install.home, market: install.market, bin: bin ?? engineBin() }) : null;
  return state ? UNREGISTERED[state] : UNREGISTERED.unknown(seenBefore({ env, root }));
}
// Kept for a minute in this server: a conversation that calls again soon does not start Codex again.
export function remembered(answer = unregisteredAnswer, { ms = 60000, now = Date.now } = {}) {
  let kept = null;
  return async (...args) => {
    if (kept && now() - kept.at < ms) return kept.text;
    const text = await answer(...args);
    kept = { at: now(), text };
    return text;
  };
}
