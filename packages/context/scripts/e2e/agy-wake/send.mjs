// One send the way the plugin's send tool does it, from the workspace plugin copy.
//   node scripts/e2e/agy-wake/send.mjs <project> <conversation id> <text>
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [project, id, text] = process.argv.slice(2);
const plugin = path.join(path.resolve(project), '.agents/plugins/head-context');
const { antigravityPeer } = await import(pathToFileURL(path.join(plugin, 'hosts/antigravity/peer.mjs')));
const delivery = await antigravityPeer.send(`antigravity:${id}`, text, {
  project: path.resolve(project),
  from: 'claude:00000000-e2e',
  fromName: 'e2e',
});
console.log(JSON.stringify({ delivery }));
