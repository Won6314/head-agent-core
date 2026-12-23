import { readFileSync } from 'node:fs';

const allowed = new Set([
  'read_file', 'view_file', 'grep_search', 'find_by_name', 'list_dir',
  'list_directory', 'view_file_outline', 'view_code_item', 'search_web', 'read_url_content',
]);

export function decide(name) {
  return allowed.has(name)
    ? { decision: 'allow' }
    : { decision: 'deny', reason: 'head-cross is read-only' };
}

if (import.meta.main) {
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { /* unknown tool */ }
  console.log(JSON.stringify(decide(input?.toolCall?.name)));
}
