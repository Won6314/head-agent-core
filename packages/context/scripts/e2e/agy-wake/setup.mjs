// Real-agy check, step 0: a throwaway project whose workspace plugin is this checkout's plugin.
//   node scripts/e2e/agy-wake/setup.mjs <empty root folder>
// agy loads <project>/.agents/plugins/head-context in place of the installed head-context (same name; agy 1.6.0),
// but gives a workspace plugin no PLUGIN_DATA: the copy's hooks.json commands get it in front (agy runs hooks
// through a shell on Linux). Nothing else of the copy differs from this checkout. Prints the paths as JSON.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] || '');
if (!process.argv[2] || (fs.existsSync(root) && fs.readdirSync(root).length)) throw new Error('빈 폴더를 주세요.');
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const project = path.join(root, 'proj'),
  plugin = path.join(project, '.agents/plugins/head-context'),
  pluginData = path.join(root, 'plugin_data');
for (const dir of [path.join(project, '.head'), pluginData, path.join(root, 'logs')])
  fs.mkdirSync(dir, { recursive: true });
fs.cpSync(source, plugin, { recursive: true, filter: (f) => !f.split(path.sep).includes('.git') });
const hooks = JSON.parse(fs.readFileSync(path.join(plugin, 'hooks.json'), 'utf8'));
const prefix = (h) =>
  h.command ? { ...h, command: `PLUGIN_DATA="${pluginData}" ${h.command}` } : { ...h, hooks: h.hooks.map(prefix) };
for (const group of Object.values(hooks))
  for (const [event, list] of Object.entries(group)) group[event] = list.map(prefix);
fs.writeFileSync(path.join(plugin, 'hooks.json'), JSON.stringify(hooks, null, 2) + '\n');
const { setupTool } = await import(pathToFileURL(path.join(plugin, 'core/project.mjs')));
const { sessions } = await import(pathToFileURL(path.join(plugin, 'core/sessions.mjs')));
setupTool(project, { action: 'setup' }, { host: 'antigravity' });
sessions(project, { host: 'antigravity' }).create({
  name: 'e2e-wake',
  context: 'agy 깨우기 확인용',
  conversation_id: 'e2e-setup',
});
console.log(
  JSON.stringify({ project, plugin, pluginData, settings: JSON.stringify({ trustedWorkspaces: [project] }) }),
);
