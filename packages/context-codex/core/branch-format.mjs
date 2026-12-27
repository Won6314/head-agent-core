import fs from 'node:fs';
import path from 'node:path';
import { validName, line, noSymlink } from './storage.mjs';
import { BRANCH_MARKER, branchBlocks } from './history.mjs';
const RECAP_HEADING = '## 지금까지 요약';
// Where versions before the single history.md kept a work branch: read, never written.
export function branchPath(dir, name) {
  return path.join(dir, 'work', validName(name), 'history.md');
}
const startsWithMarker = (file) => {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
  try {
    const want = Buffer.from(BRANCH_MARKER + '\n'),
      got = Buffer.alloc(want.length);
    return fs.readSync(fd, got, 0, want.length, 0) === want.length && got.equals(want);
  } finally {
    fs.closeSync(fd);
  }
};
// The work branches of a session folder still in their own files ([{name, file}]): the
// work/<name>/history.md that start with the branch marker. A month folder's files are none.
export function legacyBranches(dir) {
  const work = noSymlink(path.join(dir, 'work'));
  if (!fs.existsSync(work)) return [];
  return fs
    .readdirSync(work, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, file: path.join(work, e.name, 'history.md') }))
    .filter(({ file }) => !fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() && startsWithMarker(file))
    .map((b) => ({ ...b, name: validName(b.name) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}
// A work branch's declaration: marker, name, the header fields, then — once a save closed
// it — the recap of everything done on this branch.
// 이름표 is the label; 주제 is the field earlier versions wrote and is still read.
// 종류 is there only when the branch was declared with a document (core/branch-doc.mjs); 선언 is when a branch
// opened without one got it.
export function branchText({
  name,
  label,
  kind,
  session,
  parent,
  anchor,
  anchorId,
  started = new Date().toISOString(),
}) {
  return `${BRANCH_MARKER}\n# ${name}\n\n이름표: ${line(label, 'label')}\n${kind ? `종류: ${kind}\n` : ''}시작: ${started}\n갈래: ${session}/${parent === 'main' ? '메인' : parent}@${anchor || '없음'}\n갈래-ID: ${anchorId || ''}\n상태: 열림\n`;
}
const fieldEnd = (text) => {
  const heading = text.match(/^##[ \t]+\d{4}-\d{2}-\d{2}/m),
    recap = text.indexOf(`\n${RECAP_HEADING}`);
  return Math.min(heading ? heading.index : text.length, recap < 0 ? text.length : recap + 1);
};
export function branchHeader(text) {
  if (!text.startsWith(BRANCH_MARKER + '\n')) return null;
  const heading = text.match(/^##[ \t]+\d{4}-\d{2}-\d{2}/m),
    end = heading?.index ?? text.length,
    header = text.slice(0, fieldEnd(text));
  const field = (key) =>
    header
      .split('\n')
      .find((l) => l.startsWith(key + ':'))
      ?.slice(key.length + 1)
      .trim() || '';
  const origin = field('갈래').match(/^([^/]+)\/([^@]+)@(.+)$/);
  if (!origin) throw new Error('브랜치 갈래 형식이 잘못됐습니다.');
  const recapStart = text.indexOf(`\n${RECAP_HEADING}`);
  const recap = recapStart < 0 ? '' : text.slice(recapStart + RECAP_HEADING.length + 1, end).trim();
  return {
    label: field('이름표') || field('주제'),
    topic: field('이름표') || field('주제'),
    kind: field('종류'),
    started: field('시작'),
    declared: field('선언'),
    status: field('상태') || '열림',
    parent: origin[2] === '메인' ? 'main' : origin[2],
    anchor: origin[3] === '없음' ? null : origin[3],
    anchor_id: field('갈래-ID') || null,
    recap,
    end,
  };
}
// Edits of one declaration: only the field value or the recap is replaced.
export const withStatus = (block, status) => block.replace(/^상태: .*$/m, () => `상태: ${status}`);
export const withRecap = (block, recap) =>
  `${block.slice(0, fieldEnd(block)).trimEnd()}\n\n${RECAP_HEADING}\n\n${String(recap).trim()}\n`;
// A declaration given another label and kind, and with `declared` the time it was given them.
export function withDeclaration(block, { label, kind, declared }) {
  const end = fieldEnd(block),
    head = block.slice(0, end).replace(/^(?:이름표|종류|선언):.*\n/gm, '');
  return (
    head.replace(
      /^시작:.*$/m,
      (started) => `이름표: ${line(label, 'label')}\n종류: ${kind}\n${started}${declared ? `\n선언: ${declared}` : ''}`,
    ) + block.slice(end)
  );
}
// The history.md text with one work branch's declaration edited; every other byte stays.
export function editBlock(text, name, edit) {
  const block = branchBlocks(text).find((b) => b.name === name);
  if (!block) throw new Error(`작업 브랜치 선언을 읽지 못했습니다: ${name}`);
  const gap = /\s*$/.exec(block.body)[0] || '\n';
  return text.slice(0, block.start) + edit(block.body).trimEnd() + gap + text.slice(block.end);
}
