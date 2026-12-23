import fs from 'node:fs';
import { decide } from '../hosts/antigravity/pretool.mjs';
let answer = { decision: 'allow' };
// HEAD_CONTEXT_OFF=1: nothing is read (scripts/antigravity-hook.mjs); agy still needs an answer.
if (process.env.HEAD_CONTEXT_OFF !== '1')
  try {
    answer = decide(JSON.parse(fs.readFileSync(0, 'utf8')));
  } catch {}
fs.writeSync(1, `${JSON.stringify(answer)}\n`);
