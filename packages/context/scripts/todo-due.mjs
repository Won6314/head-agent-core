// The to-dos of every work session that are due today or earlier, for whoever hands them out. Reads only.
//   node scripts/todo-due.mjs --project <folder that holds .head> --json
// Each: {session, text, match, kind, due, overdueDays, defers, elapsedDays, stuck}; match fits that item alone
// in `todo` (done, defer, drop). Without --json, a line each. A session that cannot be read is told on stderr.
import fs from 'node:fs';
import path from 'node:path';
import { locations, validName, noSymlink } from '../core/storage.mjs';
import { openTodos, today, elapsedDays, stuck, todoState } from '../core/todo.mjs';

try {
  const args = process.argv.slice(2),
    at = args.indexOf('--project'),
    project = at < 0 ? null : args[at + 1];
  if (!project) throw new Error('사용법: node scripts/todo-due.mjs --project <.head를 품은 폴더> --json');
  if (!fs.existsSync(path.join(path.resolve(project), '.head'))) throw new Error(`.head 폴더가 없습니다: ${project}`);
  const { topics, timezone } = locations(path.resolve(project)),
    day = today(timezone);
  const out = [];
  for (const entry of fs.existsSync(topics) ? fs.readdirSync(topics, { withFileTypes: true }) : []) {
    if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
    try {
      const dir = path.join(topics, validName(entry.name));
      if (!fs.existsSync(noSymlink(path.join(dir, 'context.md')))) continue;
      const open = openTodos(dir);
      for (const t of open.filter((t) => t.due && t.due <= day)) {
        const needle = t.text.toLowerCase();
        out.push({
          session: entry.name,
          text: t.text,
          match: open.filter((o) => o.line.toLowerCase().includes(needle)).length === 1 ? t.text : t.line.trim(),
          kind: t.kind,
          due: t.due,
          overdueDays: elapsedDays({ due: t.due }, day),
          defers: t.defers,
          elapsedDays: elapsedDays(t, day),
          stuck: stuck(t, day),
        });
      }
    } catch (error) {
      console.error(`head-context: ${entry.name}: ${error.message}`);
    }
  }
  out.sort((a, b) => a.due.localeCompare(b.due) || a.session.localeCompare(b.session));
  if (args.includes('--json')) console.log(JSON.stringify(out, null, 2));
  else for (const t of out) console.log(`${t.session} ${todoState(t, day)}`);
} catch (error) {
  console.error(`head-context: ${error.message}`);
  process.exitCode = 1;
}
