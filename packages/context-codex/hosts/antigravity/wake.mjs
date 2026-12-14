import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { antigravityAlive } from './process.mjs';
import { processOf, processBirth, refreshWindowsProcesses } from '../../core/platform.mjs';
import { readKey, portOf, holdsLock } from './wake-key.mjs';

// Only the process that holds the conversation may receive this signal. Another process would
// silently load the conversation and fork its execution. Never scan other pids.
// `birth` and `refresh` are the process-identity reads, replaceable in tests.
export async function wake(presence, id, { birth = processBirth, refresh = refreshWindowsProcesses } = {}) {
  try {
    // The Windows process listing is read anew once here, not taken from before a pid reuse;
    // without it the owner cannot be confirmed.
    if (!refresh() || !antigravityAlive(presence, { birth })) return false;
    const argv = processOf(presence.pid)?.argv;
    if (!argv) return false;
    // A pid may have belonged to ACP in the past, leaving an old log behind.
    return argv.includes('acp') ? await acpSignal(presence, id, birth) : await terminalSignal(presence, id, birth);
  } catch {
    // Queuing already succeeded. An unavailable/private RPC must not fail send.
    return false;
  }
}

async function acpSignal(presence, id, birth) {
    const dir = path.join(os.homedir(), '.gemini/antigravity-cli/log');
    const logs = fs.readdirSync(dir)
      .filter((name) => new RegExp(`^acp-server-[0-9_]+-${presence.pid}\\.log$`).test(name))
      .sort()
      .reverse();
    if (!logs.length) return false;
    const log = fs.readFileSync(path.join(dir, logs[0]), 'utf8');
    const port = /Language server listening on random port at (\d+) for HTTP\r?$/m.exec(log)?.[1];
    if (!port || Number(port) < 1 || Number(port) > 65535 || !antigravityAlive(presence, { birth })) return false;
    // The payload is delivered only by the inbox hook, not by this signal.
    return signal(port, id, {});
}

// A terminal agy needs the CSRF token its own model's command recorded, and only the
// conversation on its screen (agy holds that conversation's lock file open) is signalled.
async function terminalSignal(presence, id, birth) {
  if (!presence.start) return false;
  const key = readKey({ pid: presence.pid, start: presence.start });
  const port = portOf(key?.address);
  if (!key || port === null || typeof key.token !== 'string' || !key.token) return false;
  // holdsLock takes seconds on Windows: the start time is read anew after it.
  if (!holdsLock(presence.pid, id) || !antigravityAlive(presence, { fresh: true, birth })) return false;
  // The payload is delivered only by the inbox hook, not by this signal.
  return signal(port, id, { 'x-codeium-csrf-token': key.token });
}

// node:http, not fetch(): fetch refuses the WHATWG "bad ports" (6000, 6665-6669, 10080, ...), and
// the language server takes whatever random port the OS gives it. node:http follows no redirect.
function signal(port, id, headers) {
  const body = JSON.stringify({ recipient: id, content: '다른 대화에서 메시지가 도착했습니다.', senderId: 'head-context' });
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: Number(port),
        path: '/exa.language_server_pb.LanguageServerService/SendAgentMessage',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers },
        signal: AbortSignal.timeout(3000),
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300));
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}
