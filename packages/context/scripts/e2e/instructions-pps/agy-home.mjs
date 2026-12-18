// Antigravity checks, step 0: an isolated HOME whose only head-context is the given checkout.
//   node agy-home.mjs <PKG> <ROOT>      (ROOT: an empty folder outside any real project; delete it afterwards)
// The home is ROOT/home; its .gemini/config/plugins/head-context is a copy of PKG; the real HOME's agy sign-in file is copied in
// (mode 600, never printed) because agy needs it; ROOT/proj is the project (trusted in ROOT/home's agy settings,
// no first-run question). Every run below uses HOME=ROOT/home, so nothing is written under the real ~/.gemini.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [pkg, root] = process.argv.slice(2).map((p) => path.resolve(p));
if (fs.existsSync(root) && fs.readdirSync(root).length) throw new Error('빈 폴더를 주세요.');
const home = path.join(root, 'home'),
  cli = path.join(home, '.gemini/antigravity-cli'),
  plugin = path.join(home, '.gemini/config/plugins/head-context'),
  proj = path.join(root, 'proj');
for (const dir of [cli, path.join(proj, '.head'), path.join(root, 'out')]) fs.mkdirSync(dir, { recursive: true });
fs.cpSync(pkg, plugin, { recursive: true, filter: (f) => !f.split(path.sep).includes('.git') && !f.includes(`${path.sep}.head`) });
fs.copyFileSync(path.join(os.homedir(), '.gemini/antigravity-cli/antigravity-oauth-token'), path.join(cli, 'antigravity-oauth-token'));
fs.chmodSync(path.join(cli, 'antigravity-oauth-token'), 0o600);
fs.writeFileSync(path.join(cli, 'settings.json'), JSON.stringify({ trustedWorkspaces: [proj] }));
fs.writeFileSync(
  path.join(proj, '.head/config.json'),
  JSON.stringify({ first_run: { setup: 'never_ask', method: 'never_ask', survey: 'never_ask' } }),
);
console.log(JSON.stringify({ home, plugin, proj, out: path.join(root, 'out') }));
