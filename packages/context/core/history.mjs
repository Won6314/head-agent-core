function summaryLine(line) {
  let text = line.replace(/^(?:#{1,6}(?:\s+|$)|>\s*|[-+*](?:\s+|$)|\d+[.)]\s+)/, '').trim();
  // Strip emphasis wrappers, not punctuation inside identifiers (context_run, a-b.v1).
  text = text
    .replace(/(\*{1,3})(?=\S)(.+?\S|\S)\1/g, '$2')
    .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=\S)(.+?\S|\S)\1(?![\p{L}\p{N}_])/gu, '$2');
  if (/^[-*_`~#\s]+$/.test(text)) return '';
  return text;
}
function headerRange(lines) {
  let start = 1;
  while (start < lines.length && lines[start].trim() === '') start++;
  if (!lines[start]?.startsWith('요약:')) return [0, 0];
  let end = start;
  while (end < lines.length && lines[end].trim() !== '') end++;
  return [start, end];
}
// One history.md holds main and every work branch of a session. Two kinds of line start a new
// part: a checkpoint heading (`## <time>`, on a work branch ending in ` · 작업 브랜치: <name>`)
// and the marker line a work branch's declaration starts with.
export const BRANCH_MARKER = '<!-- head-context branch:1 -->';
// Date-only descriptive headings inside a checkpoint are Markdown body, not records.
const MARKS =
  /^##[ \t]+\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})[^\n]*|(?:[ \t]+(?:work:|run:|· 작업 브랜치:)[^\n]*)?[ \t]*\r?$)|^<!-- head-context branch:1 -->[ \t]*\r?$/gm;
const STEM = /[ \t]· 작업 브랜치: (\S+)[ \t]*\r?$/;
// The heading a checkpoint of `stem` carries.
export const stemSuffix = (stem) => (stem && stem !== 'main' ? ` · 작업 브랜치: ${stem}` : '');
const parts = (text) => {
  const marks = [...text.matchAll(MARKS)];
  return marks.map((m, i) => ({ m, end: marks[i + 1]?.index ?? text.length }));
};
const isHeading = ({ m }) => m[0].startsWith('##');
// The work branch declarations of a history.md: from the marker line to the next part.
export function branchBlocks(text) {
  return parts(text)
    .filter((p) => !isHeading(p))
    .map(({ m, end }) => {
      const body = text.slice(m.index, end);
      return { name: /^# (\S+)[ \t]*\r?$/m.exec(body)?.[1] || '', start: m.index, end, body };
    });
}
export function parseHistory(text) {
  const matches = parts(text).filter(isHeading);
  let position = 0;
  let bytes = 0;
  return matches.map(({ m, end: stop }) => {
    const body = text.slice(m.index, stop).trimEnd();
    const tokens = m[0]
      .replace(/^##\s+/, '')
      .trim()
      .split(/\s+/);
    const rawLines = body
      .slice(m[0].length)
      .split('\n')
      .map((l) => l.replace(/\r$/, ''));
    const unindented = rawLines.filter((l) => l.trim());
    const lines = unindented.map((l) => l.trim());
    const explicit = unindented
      .find((l) => l.startsWith('요약:'))
      ?.slice(3)
      .trim();
    const fallback = lines
      .filter((l) => !/^(다음:|상태:|기록:|브랜치:|이유:|이름표:|참조파일:)/.test(l))
      .map(summaryLine)
      .find(Boolean);
    const summary =
      explicit ||
      Array.from(fallback || '(요약 없음)')
        .slice(0, 80)
        .join('');
    // A main-line index entry: one unindented line naming the branch label and the file the body is in.
    const index = unindented.map((l) => /^이름표: (.*) · 본문: (\S+)$/.exec(l)).find(Boolean);
    bytes += Buffer.byteLength(text.slice(position, m.index));
    position = m.index;
    const start = bytes;
    bytes += Buffer.byteLength(text.slice(position, m.index + body.length));
    position = m.index + body.length;
    const end = bytes;
    const bodyLines = body.split('\n').map((l) => l.replace(/\r$/, ''));
    const [headerStart, headerEnd] = headerRange(bodyLines);
    const headed = (prefix) =>
      bodyLines
        .slice(headerStart, headerEnd)
        .find((l) => l.startsWith(prefix))
        ?.slice(prefix.length)
        .trim() || '';
    const fieldOf = (prefix) =>
      unindented
        .find((l) => l.startsWith(prefix))
        ?.slice(prefix.length)
        .trim() || '';
    const behalf = headed('대신 끝냄:');
    const statusValue = fieldOf('상태:') || '열림';
    return {
      conversation: headed('대화:'),
      ...(behalf ? { behalf } : {}),
      stem: STEM.exec(m[0])?.[1] || 'main',
      timestamp: tokens[0],
      label: index?.[1] || '',
      source: index?.[2] || '',
      explicit_summary: explicit || null,
      work: tokens.find((t) => t.startsWith('work:'))?.slice(5) || '',
      summary,
      status: statusValue,
      branch: fieldOf('브랜치:'),
      record: fieldOf('기록:'),
      reason: fieldOf('이유:'),
      ended: ['끝남', '멈춤', '중단'].includes(statusValue),
      next: unindented.at(-1)?.startsWith('다음:') ? unindented.at(-1).slice(3).trim() : '',
      body,
      start,
      end,
    };
  });
}
export function mapSummary(entry) {
  if (entry.explicit_summary) return { text: entry.explicit_summary, source: 'summary' };
  if (entry.work) return { text: entry.work, source: 'label' };
  return { text: entry.summary, source: 'body' };
}
// The body as a reader needs it: no heading, no summary/marker lines, no trailing cursor.
// Summary lives in the map line, and only the newest entry's cursor is shown by the load.
export function contentBody(entry) {
  const all = entry.body.split('\n').map((l) => l.replace(/\r$/, ''));
  const [start, end] = headerRange(all);
  const lines = all.filter((l, i) => !(i >= start && i < end && /^(대화|대신 끝냄):/.test(l))).slice(1);
  if (lines.length && /^다음:/.test(lines.findLast((l) => l.trim()) || ''))
    lines.splice(
      lines.findLastIndex((l) => l.trim()),
      1,
    );
  return lines
    .filter((l) => !/^(요약|상태|브랜치|기록|이유):/.test(l))
    .join('\n')
    .trim();
}
// True only for the tool-written main index line (`이름표: … · 본문: work/<branch>/history.md`)
// carrying no body prose or cursor of its own.
export function isIndexStub(entry) {
  return Boolean(
    entry.source && !entry.next && !contentBody(entry).replace(/^이름표: .* · 본문: \S+$/m, '').trim(),
  );
}
