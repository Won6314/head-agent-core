// K2 — Codex: the start hook gives the shared part + the Codex part whole, and the tool list shows the
// instructions' first line.
//   node codex.mjs <PKG> <OUT>      (OUT: an empty folder outside any real project)
// Runs one `codex exec --ignore-user-config` (the installed head-context and every other plugin off for this run,
// the user config file not touched) and this checkout's start hook and tool server attached. Codex keeps the run's rollout in its own
// sessions folder (left there). Prints and writes <OUT>/k2.json; the two checked texts go to <OUT>/k2-*.txt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [pkg, out] = process.argv.slice(2).map((p) => path.resolve(p));
const project = path.join(out, 'project'),
  data = path.join(out, 'data');
for (const dir of [path.join(project, '.head'), data]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(
  path.join(project, '.head/config.json'),
  JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
);
const hook = (arg) => `[{hooks=[{type="command",command="node ${pkg}/scripts/codex-hook.mjs ${arg}",additionalContextLimit=0}]}]`;
const run = spawnSync(
  'codex',
  [
    'exec',
    '--skip-git-repo-check',
    '--dangerously-bypass-hook-trust',
    '-C',
    project,
    '--ignore-user-config',
    '-c',
    `hooks.SessionStart=${hook('start')}`,
    '-c',
    'mcp_servers.hcdev.command="node"',
    '-c',
    `mcp_servers.hcdev.args=["${pkg}/scripts/codex-mcp.mjs"]`,
    'Reply with the single word ok. Do not run any command or tool.',
  ],
  { cwd: project, env: { ...process.env, PLUGIN_DATA: data }, encoding: 'utf8', input: '' },
);
fs.writeFileSync(path.join(out, 'run.out'), run.stdout);
fs.writeFileSync(path.join(out, 'run.err'), run.stderr);
const id = /session id: (\S+)/.exec(run.stderr)?.[1];
const find = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? find(full) : e.name.includes(id) ? [full] : [];
  });
const rollout = id ? find(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions'))[0] : null;
const rows = rollout ? fs.readFileSync(rollout, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
const developer = rows
  .filter((r) => r.type === 'response_item' && r.payload?.type === 'message' && r.payload.role === 'developer')
  .flatMap((r) => r.payload.content.map((c) => c.text || ''));
const { instructionsFor } = await import(pathToFileURL(path.join(pkg, 'core/mcp.mjs')));
const want = instructionsFor('codex');
const firstLine = want.split('\n')[0];
const hookText = developer.find((t) => t.includes('Tools in this app (Codex)')) || '';
const toolLine = developer.flatMap((t) => t.split('\n')).find((l) => l.startsWith('- mcp__hcdev')) || '';
const count = (s, w) => s.split(w).length - 1;
const result = {
  codex: spawnSync('codex', ['--version'], { encoding: 'utf8' }).stdout.trim(),
  session: id,
  rollout,
  hookHasWhole: count(hookText, want),
  // Only this checkout's hook ran: one developer message with an app part, none with another version's text.
  messagesWithAppPart: developer.filter((t) => t.includes('Tools in this app (')).length,
  otherServers: developer.flatMap((t) => t.split('\n')).filter((l) => /^- mcp__/.test(l) && !l.startsWith('- mcp__hcdev')).map((l) => l.slice(0, 40)),
  'Give the brief in message.': count(hookText, 'Give the brief in message.'),
  toolLine,
  toolLineIsFirstLine: toolLine === `- mcp__hcdev: ${firstLine}` || toolLine === `- mcp__hcdev: ${firstLine.slice(0, 247)}...`,
  answer: run.stdout.trim(),
};
result.pass = result.messagesWithAppPart === 1 && result.hookHasWhole === 1 && result['Give the brief in message.'] === 1 && result.toolLineIsFirstLine;
fs.writeFileSync(path.join(out, 'k2.json'), JSON.stringify(result, null, 1));
fs.writeFileSync(path.join(out, 'k2-hook-message.txt'), hookText);
fs.writeFileSync(path.join(out, 'k2-tool-line.txt'), toolLine + '\n');
console.log(JSON.stringify(result));
