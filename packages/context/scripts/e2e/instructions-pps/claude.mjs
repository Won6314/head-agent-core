// K1 — Claude Code: the server instructions in the real API request reach the model whole.
//   node claude.mjs <PKG> <OUT>      (OUT: an empty folder outside any real project)
// Runs `claude -p` with this checkout as the only head-context (--plugin-dir, the installed one switched
// off for this run) through proxy.mjs, then checks the `## plugin:head-context:session` block of the first
// request against instructionsFor('claude'). Prints and writes <OUT>/k1.json.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [pkg, out] = process.argv.slice(2).map((p) => path.resolve(p));
const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.join(out, 'project'),
  reqs = path.join(out, 'req');
for (const dir of [path.join(project, '.head'), reqs]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(
  path.join(project, '.head/config.json'),
  JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
);
const proxy = spawn(process.execPath, [path.join(here, 'proxy.mjs'), reqs], { stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((resolve) => proxy.stdout.once('data', (d) => resolve(String(d).trim())));
const run = spawnSync(
  'claude',
  [
    '-p',
    'Reply with exactly: ok',
    '--plugin-dir',
    pkg,
    '--settings',
    JSON.stringify({ enabledPlugins: { 'head-context@head-agent-core': false } }),
    '--model',
    'haiku',
    '--no-session-persistence',
    '--output-format',
    'stream-json',
    '--verbose',
  ],
  { cwd: project, env: { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` }, encoding: 'utf8', input: '' },
);
proxy.kill();
fs.writeFileSync(path.join(out, 'stream.jsonl'), run.stdout);
const init = run.stdout
  .split('\n')
  .map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  })
  .find((r) => r?.type === 'system' && r.subtype === 'init');
const { instructionsFor } = await import(pathToFileURL(path.join(pkg, 'core/mcp.mjs')));
const want = instructionsFor('claude');
const first = fs.readdirSync(reqs).filter((f) => f.startsWith('req-')).sort()[0];
const req = JSON.parse(fs.readFileSync(path.join(reqs, first), 'utf8'));
const texts = req.messages.flatMap((m) => (typeof m.content === 'string' ? [m.content] : m.content.filter((b) => b.type === 'text').map((b) => b.text)));
const all = [...texts, req.system].join('\n');
const head = '## plugin:head-context:session\n';
const at = all.indexOf(head);
const rest = at < 0 ? '' : all.slice(at + head.length);
// Claude Code shows `<` + letter as `&lt;` (after its cut): the source text as the model should see it.
const expected = want.replace(/<(?=[A-Za-z])/g, '&lt;');
const block = rest.slice(0, expected.length);
const after = rest.slice(expected.length, expected.length + 40);
const count = (s, w) => s.split(w).length - 1;
const result = {
  claude_code_version: init?.claude_code_version,
  plugin: init?.plugins?.find((p) => p.name === 'head-context'),
  request: path.relative(out, path.join(reqs, first)),
  found: at >= 0,
  sourceLength: want.length,
  shownLength: expected.length,
  truncated: (block + after).includes('[truncated]'),
  after: after,
  'Give the brief in prompt.': count(block, 'Give the brief in prompt.'),
  'Fork an execution when': count(block, 'Fork an execution when'),
  sameAsSource: block === expected,
  answer: run.stdout.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((r) => r?.type === 'result')?.result,
};
result.pass = result.found && /^(\n\n|$)/.test(after) && !result.truncated && result.sameAsSource && result['Give the brief in prompt.'] === 1 && result['Fork an execution when'] === 1;
fs.writeFileSync(path.join(out, 'k1.json'), JSON.stringify(result, null, 1));
fs.writeFileSync(path.join(out, 'k1-block.txt'), block);
console.log(JSON.stringify(result));
