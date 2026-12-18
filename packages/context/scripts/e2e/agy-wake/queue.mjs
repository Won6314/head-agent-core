// A message put in a conversation's inbox only (no wake), as core queue() writes it.
//   node scripts/e2e/agy-wake/queue.mjs <project> <conversation id> <text>
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [project, id, text] = process.argv.slice(2);
const plugin = path.join(path.resolve(project), '.agents/plugins/head-context');
const { queue } = await import(pathToFileURL(path.join(plugin, 'hosts/antigravity/threads.mjs')));
console.log(queue(path.resolve(project), id, { from: 'claude:00000000-e2e', from_name: 'e2e', text }));
