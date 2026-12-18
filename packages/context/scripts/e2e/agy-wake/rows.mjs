// A conversation's transcript, one line per step: index, type, source and the first characters of its content.
//   node scripts/e2e/agy-wake/rows.mjs <conversation id> [from step]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [id, from = 0] = process.argv.slice(2);
const file = path.join(
  os.homedir(),
  '.gemini/antigravity-cli/brain',
  id,
  '.system_generated/logs/transcript_full.jsonl',
);
for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  const r = JSON.parse(line);
  if (r.step_index < Number(from)) continue;
  const text = String(r.content ?? '').replace(/\s+/g, ' ');
  const hook = /injected by an? (\w+) hook: (.*?)<\/SYSTEM_MESSAGE>/.exec(text);
  const body = hook ? `[${hook[1]}] ${hook[2]}` : (/<USER_REQUEST>(.*?)<\/USER_REQUEST>/.exec(text)?.[1] ?? text);
  console.log(`${r.step_index} ${r.type} ${r.source} | ${body.trim().slice(0, 160)}`);
}
