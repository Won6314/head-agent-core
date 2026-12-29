// Imported first by every test file: the tests and every child they start get homes of their
// own, so nothing reads or writes the user's ~/.claude (sessions registry) or ~/.codex.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// The expected course a declaration needs (branch create), for a test that is about something else.
export const COURSE = { output: 'O', input: 'I', course: 'C' };
// What the one who subcontracts gives for the contract (spawn, add), and the same as options of the script.
export const DRAFT = { output: 'O', words: 'W', unknown: '없음', exclusions: '없음' };
export const DRAFTED = Object.entries(DRAFT).flatMap(([key, value]) => [`--${key}`, value]);
// The contracts taken away: the lines go on as ones from before contracts.
export const beforeContracts = (dir) => {
  for (const session of fs.readdirSync(path.join(dir, '.head/sessions')))
    fs.rmSync(path.join(dir, '.head/sessions', session, 'contracts'), { recursive: true, force: true });
};
const home = fs.mkdtempSync(path.join(process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir(), 'home-'));
// What the host that runs the tests says about itself (a Claude Code fork's entrypoint, its
// project, the plugin's own per-conversation settings) does not leak into the tests.
for (const key of Object.keys(process.env))
  if (/^(CLAUDE_CODE_|CLAUDECODE$|CLAUDE_PROJECT_DIR$|CLAUDE_PLUGIN_|HEAD_CONTEXT_(?!TEST_ROOT$))/.test(key))
    delete process.env[key];
process.env.HOME = home;
// A message to a conversation whose terminal process ended runs that app's command line
// (core/app-turn.mjs): never the real app from a test. A test that wants a turn gives its own stand-in.
for (const app of ['CLAUDE', 'CODEX', 'AGY']) process.env[`HEAD_CONTEXT_BIN_${app}`] = path.join(home, 'no-app', app);
process.env.CLAUDE_CONFIG_DIR = path.join(home, '.claude');
process.env.CODEX_HOME = path.join(home, '.codex');
process.on('exit', () => {
  try {
    fs.rmSync(home, { recursive: true, force: true });
  } catch {}
});
