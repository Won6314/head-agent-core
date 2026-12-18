// One Claude transcript: each SessionStart command's output that holds the manager instructions or the radar (its
// command, length, stderr, exit code, whether the host cut it), and per prompt the radar lines UserPromptSubmit put in.
//   node count.mjs <plugin package dir> <transcript.jsonl>
import fs from 'node:fs';
import path from 'node:path';
const [core, file] = process.argv.slice(2);
const body = fs.readFileSync(path.join(core, 'instructions/TF_MANAGER.md'), 'utf8').trim();
const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const radar = (c) => /^\*?\[tf:/.test(c);
const start = [];
const given = []; // what the model got from SessionStart (the host cuts an output over its cap there)
const turns = [];
let n = 0;
for (const r of rows) {
  if (r.type === 'user' && typeof r.message?.content === 'string' && !r.isMeta && !r.message.content.startsWith('<'))
    turns[++n] = { prompt: r.message.content.slice(0, 40), radar: [] };
  const a = r.type === 'attachment' ? r.attachment : null;
  if (a?.type === 'hook_success' && a.hookEvent === 'SessionStart' && /hook\.mjs tf(-radar)?$/.test(a.command || '')) {
    const text = a.stdout ? JSON.parse(a.stdout).hookSpecificOutput.additionalContext : '';
    start.push({ command: a.command.split(' ').at(-1), hook: a.hookName, chars: text.length, stderr: a.stderr, exit: a.exitCode, wholeBody: text.endsWith(body), radar: radar(text) ? text : null });
  }
  if (a?.type === 'hook_additional_context' && a.hookEvent === 'SessionStart')
    for (const c of a.content || [])
      if (c.startsWith('# 관리 TF') || radar(c) || c.includes('Output too large')) given.push({ chars: c.length, wholeBody: c.endsWith(body), cut: c.includes('Output too large'), radar: radar(c) ? c : null });
  if (a?.type === 'hook_additional_context' && a.hookEvent === 'UserPromptSubmit' && n) turns[n].radar.push(...(a.content || []).filter(radar));
}
const bash = rows.flatMap((r) => (r.type === 'assistant' ? r.message.content : [])).filter((c) => c.type === 'tool_use' && c.name === 'Bash').map((c) => c.input.command);
console.log(JSON.stringify({ file: path.basename(file), sessionStart: start, given, turns: turns.filter(Boolean), bash }, null, 1));
