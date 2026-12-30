import fs from 'node:fs';
import path from 'node:path';
import { noSymlink, optionalRead, tilde, validName } from './storage.mjs';
import { docFile, isMark, readCourse } from './branch-doc.mjs';

// The contract of a subcontracted track (하청 계약): each side writes the output, the input (words, unknown) and the
// exclusions alone, the two are merged, and the one who subcontracted agrees. It is kept in the work session folder:
//   contracts/<branch>/contract.json — {v: 1,
//     given: {output, words, unknown, exclusions, by, at, from: 'document' | null (whether the output is the one the
//             document had), earlier: [what it was before a change]}   the side of the one who subcontracted
//     existing (whether the branch had a document before), ended: {by, at} | null (its closing save; read only when a
//             new line is made for the branch),
//     taken: {the four, by, at} | null   the side of the one who took it; it does not change
//     merged: [{n, the four, differences, by, at, answer: {agree, text, by, at} | null}],
//     reopened: {why, by, at} | null, questions: [{n, text, holds, by, at, answer: {text, by, at} | null}]}
//   contracts/<branch>/contract-<n>.json — the ones before, of a track that had ended.
//   contracts/<branch>/briefing.md — the descriptions the track was started with, that of the work now first (briefed).
// contract.json is the source; the document of the branch is written from it (core/branch-doc.mjs contractDoc). Only
// core/sessions.mjs writes them, under the lock of the session's history.md. This module reads, works out and says; it
// writes nothing, takes no lock and decides nothing about a conversation. where: {dir: the work session folder, branch}.
export const FIELDS = ['output', 'words', 'unknown', 'exclusions'];
export const FIELD_NAME = {
  output: '아웃풋',
  words: '사용자 말씀',
  unknown: '아직 모르는 것',
  exclusions: '하지 않을 것',
  differences: '두 글이 다른 곳',
  course: '과정',
  input: '볼 자료',
};
const folder = ({ dir, branch }) => path.join(dir, 'contracts', validName(branch));
export const contractFile = (where) => noSymlink(path.join(folder(where), 'contract.json'));
export const briefingFile = (where) => noSymlink(path.join(folder(where), 'briefing.md'));
// Where the contract before goes: the first number not used, or used for this very text already.
export function keptFile(where, text) {
  for (let n = 1; ; n++) {
    const file = noSymlink(path.join(folder(where), `contract-${n}.json`)),
      there = optionalRead(file);
    if (!there || there === text) return file;
  }
}
// null: the branch has none. {error}: it cannot be read; never what the file says.
export function readContract(where) {
  const file = path.join(folder(where), 'contract.json');
  try {
    const c = JSON.parse(fs.readFileSync(contractFile(where), 'utf8'));
    if (c?.v === 1 && c.given && Array.isArray(c.merged) && Array.isArray(c.questions)) return c;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
  }
  return { error: `계약 파일을 읽지 못함: ${tilde(file)}` };
}
// The line of an open TF on a branch, with its TF's name (tf): one that is not being closed first. null: none.
// {unknown: true}: a roster cannot be read, so there may be one. Only reads (core/tf.mjs moves a broken one aside).
export function onRoster(root, { session, branch }) {
  if (!root) return null;
  let names,
    unknown = false;
  try {
    names = fs.readdirSync(path.join(root, 'tf'), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.'));
  } catch (error) {
    return error.code === 'ENOENT' ? null : { unknown: true };
  }
  const lines = names.flatMap(({ name }) => {
    try {
      const tf = JSON.parse(fs.readFileSync(path.join(root, 'tf', name, 'tf.json'), 'utf8'));
      if (tf.status !== 'open') return [];
      return (tf.members || [])
        .filter((m) => !m.removed_at && m.session === session && m.branch === branch)
        .map((m) => ({ ...m, tf: tf.name }));
    } catch (error) {
      if (error.code !== 'ENOENT') unknown = true;
      return [];
    }
  });
  const member = lines.find((m) => m.closing?.kind !== 'end');
  return member || (unknown ? { unknown } : lines[0] || null);
}

const plain = (value) => String(value ?? '').replace(/\r\n?/g, '\n').trim();
const flat = (value) => plain(value).replace(/\s*\n\s*/g, ' ');
export const blanksOf = (given, fields = FIELDS) => fields.filter((key) => !plain(given?.[key]));
// The first line of what was given that would be read as the start of another field of the document, or null.
export const badLine = (given, fields = Object.keys(FIELD_NAME)) =>
  fields.flatMap((key) => plain(given[key]).split('\n')).find(isMark) ?? null;
export const BAD_LINE = (row) =>
  `문서의 칸 제목과 똑같은 줄이 있어 쓰지 않았습니다: "${row}". 문서를 되읽을 때 칸이 섞입니다. 그 줄을 바꿔 다시 부르세요.`;
const four = (given) => Object.fromEntries(FIELDS.map((key) => [key, plain(given[key])]));

// Where a contract stands. text: the document of the branch now. {stage: 'draft' | 'merge' | 'agreed' | 'unread', turn:
// 'given' (the one who subcontracted) | 'taken' | '', taken: whether that side handed in its own, everAgreed, why: what reopened it ('' else), open: the
// questions without an answer, last: the last merged contract or null, blanks: the fields of given left empty, differs:
// why the document is not the last merged contract ('' when it is), error}.
export function stateOf(c, text) {
  if (c.error) return { stage: 'unread', turn: '', taken: false, everAgreed: false, why: '', open: [], last: null, blanks: [], differs: '', error: c.error };
  const blanks = blanksOf(c.given),
    last = c.merged.at(-1) || null,
    everAgreed = c.merged.some((m) => m.answer?.agree),
    differs = last ? unlike(last, readCourse(text)) : '',
    base = { everAgreed, taken: Boolean(c.taken), open: c.questions.filter((q) => !q.answer), last, blanks, differs, why: '' };
  if (!c.taken || blanks.length) return { ...base, stage: 'draft', turn: blanks.length ? 'given' : 'taken' };
  const agreed = last?.answer?.agree && !c.reopened && !differs,
    why = !everAgreed || agreed ? '' : c.reopened?.why || differs;
  if (agreed) return { ...base, stage: 'agreed', turn: '' };
  return { ...base, why, stage: 'merge', turn: last && !last.answer ? 'given' : 'taken' };
}
function unlike(last, doc) {
  for (const key of ['output', 'words', 'exclusions']) {
    if (doc[key] === undefined)
      return key === 'words'
        ? '문서의 인풋에서 「사용자 말씀:」이나 「아직 모르는 것:」 줄을 찾지 못함'
        : `문서에서 ${FIELD_NAME[key]} 칸을 찾지 못함`;
    if (plain(doc[key]) !== plain(last[key])) return `문서의 ${FIELD_NAME[key]} 칸이 합친 글과 다름`;
  }
  return '';
}
// The contract of a branch with where it stands, or null: {contract, state, text: its document}.
export function contractState(where) {
  const contract = readContract(where);
  if (!contract) return null;
  const text = optionalRead(docFile(where.dir, where.branch));
  return { contract, text, state: stateOf(contract, text) };
}
// The part of a state that others are shown.
export const brief = ({ stage, turn, open }) => ({ stage, turn, questions: open.length });
export function stageText({ stage, turn }) {
  if (stage === 'unread') return '계약을 읽지 못함';
  if (stage === 'agreed') return '합의됨';
  if (stage === 'draft') return `각자 적는 중${turn === 'given' ? '(맡긴 쪽이 적을 차례)' : ''}`;
  return `합쳐 보는 중(${turn === 'given' ? '맡긴 쪽이 답할' : '맡은 쪽이 합칠'} 차례)`;
}
// What one line says of it: `합의 전 · 합쳐 보는 중(…) · 물음 1`.
export const briefText = (facts) =>
  [
    ...(facts.stage === 'draft' || facts.stage === 'merge' ? ['합의 전'] : []),
    stageText(facts),
    ...(facts.questions ? [`물음 ${facts.questions}`] : []),
  ].join(' · ');
// What follows `계약: ` in the document and wherever it is shown. held: whether the branch has a line of an open TF; day:
// a time as a date of the project.
export function stateLine(state, { held, day }) {
  const { stage, last, why, open } = state,
    left = open.length ? ` · 물음 ${open.length}` : '';
  if (stage === 'unread') return state.error;
  if (stage === 'agreed') return `합의됨 (${day(last.answer.at)}, 합친 글 ${last.n})${left}`;
  if (!held) return `합의 없이 풀림${left}`;
  if (why) return `합의 전 · 합의가 풀림: ${flat(why)}${left}`;
  return briefText(brief(state));
}
// What the one who took the track does next. address: its manager's.
export function nextStep({ stage, turn, last, error, taken }, address) {
  if (stage === 'unread') return `${error}. 관리자에게 알리세요`;
  if (stage === 'draft') return taken ? `관리자(${address})가 자기 글을 적기를 기다립니다` : 'create로 이 대화의 글을 내세요';
  return turn === 'given' && last ? `관리자(${address})의 답을 기다립니다` : 'merge를 부르세요';
}

// ── A contract changed ── Each returns a new one; whether it may be is asked of stateOf before.
// given: the four of the one who subcontracts; document: the output the document had, taken when none is given.
// What marks an output of work that ended among the earlier ones, for whoever opens the file.
const oldOutput = (again) => (again?.at ? { note: '끝난 일의 아웃풋(지금 것이 아님)' } : {});
// again: of work that ended: {at: when it did, [OLD_DOCUMENT]: the fields its document had, the course too} on the same branch, {branch} of one that was dropped for this one; null else.
export function begin({ given, document = '', existing, again = null, by, at }) {
  const said = four(given),
    from = !said.output && document ? 'document' : null;
  return {
    v: 1,
    given: {
      ...said,
      output: said.output || document,
      by,
      at,
      from,
      earlier: said.output && document ? [{ output: document, from: 'document', at, ...oldOutput(again) }] : [],
    },
    existing,
    ...(again ? { again } : {}),
    ended: null,
    taken: null,
    merged: [],
    reopened: null,
    questions: [],
  };
}
const last = (c, change) => ({ ...c, merged: [...c.merged.slice(0, -1), { ...c.merged.at(-1), ...change }] });
export function correct(c, { given, by, at }) {
  const { earlier, ...was } = c.given,
    changed = Object.fromEntries(FIELDS.filter((key) => plain(given[key])).map((key) => [key, plain(given[key])]));
  return {
    ...c,
    given: {
      ...was,
      ...changed,
      by,
      at,
      from: changed.output ? null : was.from,
      earlier: [
        ...earlier,
        ...(blanksOf(was).length < FIELDS.length ? [{ ...was, ...(changed.output && was.from === 'document' && oldOutput(c.again)) }] : []),
      ],
    },
  };
}
export const take = (c, { given, by, at }) => ({ ...c, taken: { ...four(given), by, at } });
// why: what reopened the agreement, when this merging does.
export const merge = (c, { given, why, by, at }) => ({
  ...c,
  reopened: c.reopened || (why ? { why, by, at } : null),
  merged: [
    ...c.merged,
    { n: (c.merged.at(-1)?.n || 0) + 1, ...four(given), differences: plain(given.differences), by, at, answer: null },
  ],
});
export const learn = (c, { unknown }) => last(c, { unknown: plain(unknown) });
export const answerMerged = (c, { agree, text, by, at }) => ({
  ...last(c, { answer: { agree, text: plain(text), by, at } }),
  ...(agree ? { reopened: null } : {}),
});
export const reopen = (c, { why, by, at }) => ({ ...c, reopened: { why, by, at } });
export const ask = (c, { question, holds, by, at }) => ({
  ...c,
  questions: [...c.questions, { n: (c.questions.at(-1)?.n || 0) + 1, text: plain(question), holds: plain(holds), by, at, answer: null }],
});
export const answerQuestion = (c, { n, text, by, at }) => ({
  ...c,
  questions: c.questions.map((q) => (q.n === n ? { ...q, answer: { text: plain(text), by, at } } : q)),
});
export const finish = (c, { by, at }) => ({ ...c, ended: { by, at } });
export const goOn = (c) => ({ ...c, ended: null });

// ── The descriptions ── A later one goes after the first with its date; the same as the last one is not added again.
// ended: the day the work before ended, when it is subcontracted anew: what is there goes below a line that says so, the new
// one (when there is one) above it. What stands above the first such line is of the work now.
const ADDED = /^--- \d{4}-\d\d-\d\d에 더한 설명 ---$/m,
  OLD = /^--- 끝난 일의 설명 \(.*\) ---$/m;
const splitOld = (text) => {
  const at = text.search(OLD);
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at)];
};
export function briefed(text, prompt = '', day, { ended } = {}) {
  const said = prompt.trim(),
    join = (...parts) => `${parts.map((part) => part.trim()).filter(Boolean).join('\n\n')}\n`;
  if (ended) return text.trim() ? join(said, `--- 끝난 일의 설명 (${ended}에 끝남. 지금 일의 설명이 아님) ---`, text) : said && join(said);
  const [now, old] = splitOld(text);
  if (!now.trim()) return join(said, old);
  if (now.split(ADDED).at(-1).trim() === said) return text;
  return join(now, `--- ${day}에 더한 설명 ---`, said, old);
}
// The file of the descriptions of a track and what it has: {file, now: one of the work now, old: ones of work that ended}, or null.
export function briefingOf(where) {
  const file = briefingFile(where),
    text = optionalRead(file);
  if (!text) return null;
  return { file, ...standing(text) };
}
const standing = (text) => {
  const [now, old] = splitOld(text);
  return { now: Boolean(now.trim()), old: Boolean(old) };
};
// The line of the document on them. text: what the file says.
export function briefingLine(file, text) {
  const { now, old } = standing(text);
  return `${now ? (old ? '이번에 받은 설명(맨 앞)' : '처음 받은 설명') : '끝난 일의 설명'}: ${tilde(file)}`;
}

// ── What each side is shown ── The only place that decides what is kept from whom.
const block = (heading, given, fields = FIELDS) => [
  `## ${heading}`,
  ...fields.map((key) => `**${FIELD_NAME[key]}**\n${given[key] || '(아직 적지 않음)'}`),
];
const SIDES = { given: '맡긴 쪽', taken: '맡은 쪽' };
const both = (c) => [
  '## 각자 적은 글',
  ...FIELDS.map((key) =>
    [`**${FIELD_NAME[key]}**`, ...Object.entries(SIDES).map(([side, name]) => `[${name}]\n${c[side]?.[key] || '(적지 않음)'}`)].join('\n'),
  ),
];
const mergedText = ({ last }) =>
  last
    ? [
        ...block(`합친 글 ${last.n}`, last, [...FIELDS, 'differences']),
        last.answer
          ? `맡긴 쪽의 답: ${last.answer.agree ? '맞음' : `아님 — ${last.answer.text}`}`
          : '맡긴 쪽의 답: 아직 없음',
      ]
    : [];
const questionsText = (c) =>
  c.questions.length
    ? [
        '## 물음',
        ...c.questions.map((q) => `${q.n}. ${q.text}\n걸린 부분: ${q.holds}\n${q.answer ? `답: ${q.answer.text}` : '답: 아직 없음'}`),
      ]
    : [];
const out = (parts) => parts.filter(Boolean).join('\n\n');
// For the one who subcontracted. line: stateLine; upper: the output of the contract above it ('' for none).
export function forGiver(c, state, { line, upper = '' }) {
  const top = [upper && `## 위 계약의 아웃풋\n${upper}`, `계약: ${line}`];
  if (state.blanks.length || !c.taken)
    return out([
      ...top,
      ...block('맡긴 쪽의 글 (맡은 쪽에는 아직 보이지 않음)', c.given),
      c.taken ? '맡은 쪽은 자기 글을 냈습니다. 빈 칸을 모두 적으면 두 글이 보입니다.' : '맡은 쪽은 아직 자기 글을 내지 않았습니다.',
      ...questionsText(c),
    ]);
  return out([...top, ...both(c), ...mergedText(state), ...questionsText(c)]);
}
// Named so that whoever opens the file does not take it for the contract of now.
export const OLD_DOCUMENT = '끝난 일의 문서(지금 것이 아님)';
const AGAIN =
  '끝난 일을 다시 맡긴 트랙입니다. 두 글이 다르면 맡긴 쪽이 이번에 적은 것이 지금 것입니다. 끝난 일의 설명에 있던 값은 사용자 말씀이 아닙니다. 따옴표로 옮겨진 사용자 말씀과 어긋나 보일 때만 합치기 전에 관리자에게 물으세요.';
// For the one who took it, and whoever else is on the branch. held: whether the branch has a line; without one nothing is
// kept back any more. seated: whether this conversation is the one on that line.
export function forTaker(c, state, { line, held, seated }) {
  const top = `계약: ${line}`,
    // Told with the two sides only: before that the one who took it does not know what the other wrote.
    again = held && c.again && !state.everAgreed ? AGAIN : '';
  if (!held || (c.taken && !state.blanks.length)) return out([top, again, ...both(c), ...mergedText(state), ...questionsText(c)]);
  if (state.blanks.length && !seated) return top;
  return out([
    top,
    ...(c.taken ? block('맡은 쪽의 글', c.taken) : []),
    c.taken
      ? '맡긴 쪽은 아직 자기 글을 다 적지 않았습니다. 다 적으면 두 글이 보입니다.'
      : `이 트랙을 맡은 쪽은 아직 자기 글을 내지 않았습니다. ${
          state.blanks.length
            ? '관리자도 자기 글을 아직 다 적지 않았습니다. 이 대화가 내고 관리자가 다 적은 뒤에 두 글이 보입니다.'
            : '내면 맡긴 쪽의 글이 보입니다.'
        }`,
    ...questionsText(c),
  ]);
}
