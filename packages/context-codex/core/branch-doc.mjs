import path from 'node:path';
import { line, optionalRead, tilde, validName } from './storage.mjs';

// The document of a work branch, branches/<name>.md in the work session folder: what the branch is to reach (or what
// it keeps taking care of), the problem and the constraints. The kind and the goal are those of the declaration in
// history.md, whatever the document says; the problem and the constraints are edited in the document.
export const GOAL = '목표 있음',
  ONGOING = '계속 감';
const HEADING = { [GOAL]: '목표', [ONGOING]: '맡은 일' };
export const docFile = (dir, name) => path.join(dir, 'branches', `${validName(name)}.md`);

// What stands for the course in a document opened for another conversation, until the one that does the work writes it.
export const COURSE_UNWRITTEN = '(아직 쓰지 않음)';
const OUTPUT = '**아웃풋**',
  INPUT = '**인풋**',
  EXCLUSIONS = '**하지 않을 것**',
  COURSE = '**과정**';
// The heading of a field while what stands there is of work that ended, subcontracted again; forms: a heading both ways.
const oldOf = (mark) => mark.replace(/^(\*\*|)(.*?)(\*\*|:)$/, '$1끝난 일의 $2(지금 것이 아님)$3'),
  forms = (mark) => [mark, oldOf(mark)];
export const courseUnwritten = (text) => {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  return lines.some((l, i) => l === COURSE && lines[i + 1] === COURSE_UNWRITTEN);
};
// Whether the document of branch `name` in the work session folder `dir` still waits for its course. One that cannot be
// read does not say so.
export function courseMissing(dir, name) {
  try {
    return courseUnwritten(optionalRead(docFile(dir, name)));
  } catch {
    return false;
  }
}
// Whether a document says a course, the mark for an unwritten one left out.
export const courseWritten = (text) =>
  text.split(/\r?\n/).some((l) => l.trim() === COURSE) && !courseUnwritten(text);
// The course put where the mark stands, and more input after what the document has (unless it says just that already);
// nothing else is touched.
export function fillCourse(text, { course, input }) {
  const lines = text.split(/(?<=\n)/),
    at = lines.findIndex((l, i) => l.trim() === COURSE && lines[i + 1]?.trim() === COURSE_UNWRITTEN),
    end = /\r\n$/.test(lines[at]) ? '\r\n' : '\n',
    last = /\r?\n$/.exec(lines[at + 1])?.[0] || '',
    plain = (text) => text.replace(/\r\n/g, '\n').trim(),
    said = plain(lines.slice(lines.findLastIndex((l, i) => i < at && l.trim() === INPUT) + 1, at).join(''));
  return [
    ...lines.slice(0, at),
    ...(input && plain(input) !== said ? [`${end}${input}${end}`] : []),
    lines[at],
    `${course}${last}`,
    ...lines.slice(at + 2),
  ].join('');
}
// The three parts of the expected course a branch is opened with, as a reader is told them; emptyPlan: the ones left empty.
const PLAN = { output: '아웃풋(output)', input: '인풋(input)', course: '과정(course)' };
export const emptyPlan = (given, keys = Object.keys(PLAN)) =>
  keys.filter((key) => given[key] === undefined || (typeof given[key] === 'string' && !given[key].trim())).map((key) => PLAN[key]);
export const PLAN_REQUIRED = (empty) =>
  `일하는 예상 과정이 비어 브랜치를 열지 않았습니다. 빈 칸: ${empty.join('·')}. 해답이 아니라 일이 어떻게 흘러갈지를 적습니다. 끝없이 맡은 일이면 아웃풋에 늘 지켜져야 하는 상태와 그때그때 나오는 것을 적습니다. 채워서 다시 부르세요. 바로 끝나는 일이면 브랜치 없이 하고 메인에 기록합니다(branch: null).`;
// What a call that only fills the course was given, checked.
export const filled = ({ course, input }) => ({
  course: text(course, 'course'),
  input: input === undefined ? '' : text(input, 'input', { empty: true }),
});

// What a declaration was given, checked: {kind, label, aim, problem, constraints, output, input, course}. label is the one line the
// declaration keeps: the goal, or the first line of the standing duty.
// contract: of a track with a contract, whose document has marks for the output, the input and the course.
export function declared({ goal, ongoing, problem, constraints, output, input, course }, { contract = false } = {}) {
  if ((goal === undefined) === (ongoing === undefined))
    throw new Error(
      'goal과 ongoing 가운데 정확히 하나를 주세요. 끝나는 일이면 goal(이 일을 끝내는 사건 한 줄), 사용자가 끝없이 맡긴 일이면 ongoing(계속 맡는 일)입니다.',
    );
  const empty = contract ? [] : emptyPlan({ output, input, course });
  if (empty.length) throw new Error(PLAN_REQUIRED(empty));
  const aim = goal === undefined ? text(ongoing, 'ongoing') : line(goal, 'goal');
  return {
    kind: goal === undefined ? ONGOING : GOAL,
    label: firstLine(aim),
    aim,
    problem: text(problem, 'problem'),
    constraints: constraints === undefined ? '' : text(constraints, 'constraints', { empty: true }),
    ...(contract
      ? { contract }
      : { output: text(output, 'output'), input: text(input, 'input'), course: text(course, 'course') }),
  };
}
function text(value, label, { empty = false } = {}) {
  if (typeof value !== 'string' || !(empty || value.trim()))
    throw new Error(empty ? `${label}는 글이어야 합니다.` : `${label}는 비어 있지 않은 글이어야 합니다.`);
  return value.trim();
}
// The goal, or the first line of the standing duty, as one line; for a branch without a document the label it was
// opened with, '' when that says no more than its name.
export function aimLine(name, { kind, label }) {
  if (kind) return `${kind === GOAL ? '목표' : '맡은 일'}: ${label}`;
  return label && label !== name ? `열 때 적은 목표: ${label}` : '';
}
// What a conversation that has gone on for long is told of its goal. day: MM-DD of the declaration.
export const reminder = ({ goal, day }) =>
  `이 작업 브랜치의 목표(${day} 선언): ${goal}\n이 목표의 일이면 이어 간다. 목표가 이루어졌으면 recap으로 닫는다. 지금 하는 일이 이 목표 밖이면 그 일의 목표로 새 브랜치를 선언한다(branch create).`;
export const NO_DOCUMENT =
  '이 브랜치에는 문서가 없습니다. 처음 맡은 일이 아직 진행 중이면 그 목표와 일하는 예상 과정(output·input·course)으로 branch create를 불러 문서를 붙입니다. 처음 맡은 일이 끝났으면 recap으로 닫고, 지금 하는 일을 새 브랜치로 선언합니다.';
const firstLine = (aim) => aim.split(/[\r\n\u2028\u2029]/)[0].trim();
// Whether the goal or duty given is the one a declaration has.
export const sameAim = (header, { goal, ongoing }) =>
  (goal === undefined || (header.kind === GOAL && header.label === goal.trim())) &&
  (ongoing === undefined || (header.kind === ONGOING && header.label === firstLine(ongoing.trim())));

// The goal (or standing duty) and the problem of a document, as a declaration takes them; the goal of one whose document is
// gone is what its header says.
export function aimOf(text, { kind, label }) {
  const at = (heading) => {
      const [, after = ''] = `\n${text.replace(/\r\n?/g, '\n')}`.split(`\n## ${heading}\n`);
      return after.split(/^## /m)[0].trim();
    },
    of = kind || GOAL,
    aim = at(HEADING[of]) || label;
  return { ...(of === ONGOING ? { ongoing: aim } : { goal: firstLine(aim) }), problem: at('문제') || undefined };
}
// problem is left out for a declared branch whose document file is gone.
export const docText = (name, { kind, aim, problem, constraints, output, input, course, contract }) =>
  [
    `# ${name}\n종류: ${kind}`,
    `## ${HEADING[kind]}\n${aim}`,
    ...(problem ? [`## 문제\n${problem}`] : []),
    ...(constraints ? [`## 제약\n${constraints}`] : []),
    contract
      ? `${PLAN_HEADING}\n${fieldText(APART)}\n${COURSE}\n${COURSE_UNWRITTEN}`
      : `${PLAN_HEADING}\n${OUTPUT}\n${output}\n${INPUT}\n${input}\n${COURSE}\n${course}`,
  ].join('\n\n') + '\n';

// ── The document of a track with a contract (core/contract.mjs) ──
// The course section holds the merged contract in the place of the output and the input, and the exclusions. The
// `계약:` line, the lines of `## 물음` and the line on the first description are written by the tools.
export const APART_MARK = '(각자 적는 중)';
const PLAN_HEADING = '## 일하는 예상 과정',
  QUESTIONS = '## 물음',
  QUESTION = /^- \d+ \[(?:답 기다림|답함)\] /,
  BRIEFING = /^(?:처음 받은 설명|이번에 받은 설명\(맨 앞\)|끝난 일의 설명): .*briefing\.md$/,
  STATE = /^계약: /,
  WORDS = '사용자 말씀:',
  UNKNOWN = '아직 모르는 것:',
  MATERIAL = '볼 자료:',
  LABELS = [WORDS, UNKNOWN, MATERIAL],
  APART = { output: APART_MARK, words: APART_MARK, unknown: APART_MARK, exclusions: APART_MARK };
// A line that would be read as the start of another field.
export const isMark = (row) => [INPUT, ...[OUTPUT, EXCLUSIONS, COURSE, ...LABELS].flatMap(forms)].includes(row.trimEnd()) || row.startsWith('## ');
// The same text with such lines moved in, so that they are read as text.
const asText = (value) => value.split('\n').map((row) => (isMark(row) ? `  ${row}` : row)).join('\n');
const plain = (value) => value.replace(/\r\n?/g, '\n').trim();
const rowsOf = (text) => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const fieldText = ({ output, words, unknown, exclusions, material }) =>
  [
    OUTPUT,
    output,
    INPUT,
    WORDS,
    words,
    UNKNOWN,
    unknown,
    ...(material ? [MATERIAL, asText(material)] : []),
    EXCLUSIONS,
    exclusions,
  ].join('\n');

// The rows of a document (each with its line end) without what the tools write, and that: {rows, questions, briefing}.
function untooled(text) {
  const rows = [],
    questions = [];
  let section = '',
    briefing = '';
  for (const row of rowsOf(text)) {
    const at = row.trimEnd();
    if (at.startsWith('## ')) section = at;
    if (!section && STATE.test(at)) continue;
    if (section === QUESTIONS && QUESTION.test(at)) questions.push(at);
    else if (BRIEFING.test(at)) briefing = at;
    else rows.push(row);
  }
  // The section of the questions goes when nothing but them was in it.
  const from = rows.findIndex((row) => row.trimEnd() === QUESTIONS);
  if (from >= 0) {
    const to = sectionEnd(rows, from);
    if (rows.slice(from + 1, to).every((row) => !row.trim())) rows.splice(from, to - from);
  }
  if (questions.length || briefing) while (rows.length && !rows.at(-1).trim()) rows.pop();
  return { rows, questions, briefing };
}
const sectionEnd = (rows, from) => {
  const at = rows.findIndex((row, i) => i > from && row.startsWith('## '));
  return at < 0 ? rows.length : at;
};
// Where the fields of the last course section stand in rows, each [from, to) without its heading, or null when there is
// no such section. body: the whole section; lead: what stands before the first field. A field whose heading is not
// found is undefined.
function fieldsOf(rows) {
  const start = rows.findLastIndex((row) => row.trimEnd() === PLAN_HEADING);
  if (start < 0) return null;
  const end = sectionEnd(rows, start),
    find = (marks, to = end) => {
      const at = rows.findIndex((row, i) => i > start && i < to && marks.includes(row.trimEnd()));
      return at < 0 ? undefined : at;
    },
    course = find(forms(COURSE)),
    // The output and the input run together when the heading of the input is gone: its labels begin it then.
    input = find([INPUT], course),
    inputFrom = input ?? find(LABELS.flatMap(forms), course),
    marks = { output: find(forms(OUTPUT), course), input: inputFrom, exclusions: find(forms(EXCLUSIONS), course), course },
    starts = Object.values(marks).filter((at) => at !== undefined),
    range = (at, skip = 1) => [at + skip, Math.min(end, ...starts.filter((s) => s > at))];
  return {
    body: [start + 1, end],
    lead: [start + 1, Math.min(end, ...starts)],
    output: marks.output === undefined ? undefined : range(marks.output),
    input: inputFrom === undefined ? undefined : range(inputFrom, input === undefined ? 0 : 1),
    exclusions: marks.exclusions === undefined ? undefined : range(marks.exclusions),
    course: course === undefined ? undefined : [course + 1, end],
  };
}
const said = (rows, range) => (range ? plain(rows.slice(...range).join('')) : undefined);
const headed = (rows, range, mark) => Boolean(range) && rows[range[0] - 1].trimEnd() === mark;
const unmarked = (value) => (value === APART_MARK || value === COURSE_UNWRITTEN ? '' : value);
// The input apart: the user's words, what is not known, and the material. Of one that is not in that form, all is
// material.
function inputOf(rows, range) {
  if (!range) return {};
  const [from, to] = range,
    find = (label, after) => {
      const at = rows.findIndex((row, i) => i > after && i < to && forms(label).includes(row.trimEnd()));
      return at < 0 ? to : at;
    },
    first = rows.findIndex((row, i) => i >= from && i < to && row.trim());
  if (first >= 0 && rows[first].trimEnd() === MATERIAL) return { material: said(rows, [first + 1, to]) };
  const unknown = find(UNKNOWN, first),
    material = find(MATERIAL, unknown);
  if (first < 0 || !forms(WORDS).includes(rows[first].trimEnd()) || unknown === to) return { material: said(rows, range) };
  return {
    words: said(rows, [first + 1, unknown]),
    unknown: said(rows, [unknown + 1, material]),
    material: material === to ? '' : said(rows, [material + 1, to]),
  };
}
// The course section of a document: {output, words, unknown, material, exclusions, course, shaped}. A field without its
// heading is undefined; one that has only the mark for it is ''. shaped: whether the input is that of a contract; old: which of
// the output and the course are of work that ended.
export function readCourse(text) {
  const { rows } = untooled(text),
    at = fieldsOf(rows);
  if (!at) return { shaped: false };
  const input = inputOf(rows, at.input),
    fields = { output: said(rows, at.output), ...input, exclusions: said(rows, at.exclusions), course: said(rows, at.course) };
  return {
    ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, unmarked(value)])),
    shaped: input.words !== undefined && at.exclusions !== undefined,
    old: { output: headed(rows, at.output, oldOf(OUTPUT)), course: headed(rows, at.course, oldOf(COURSE)) },
  };
}
// The document changed, only what is given: line (what follows `계약: `), fields (the merged contract, in the place of
// what stood there; an input from before contracts goes to the material whole), course, material (after what is
// there, unless that ends with it), questions ([{n, text, holds, answer}]), briefing (the line on the descriptions,
// core/contract.mjs briefed), old ({field: whether what stands there is of work that ended}: its heading says so).
export function contractDoc(text, { line: state, fields, course, material, questions, briefing, old }) {
  const end = /\r\n/.test(text) ? '\r\n' : '\n',
    tooled = untooled(text),
    { rows } = tooled,
    make = (value) => `${value}\n`.split(/(?<=\n)/).filter(Boolean).map((row) => row.replace(/\n$/, end)),
    put = (from, to, value) => rows.splice(from, to - from, ...make(value));
  if (rows.length && !rows.at(-1).endsWith('\n')) rows[rows.length - 1] += end;
  // A field's text put in the place of the old one, the blank lines after it kept.
  const replace = ([from, to], value) => {
    while (to > from && !rows[to - 1].trim()) to--;
    put(from, to, value);
  };
  if (old) {
    const { body, course: last } = fieldsOf(rows) || {},
      now = readCourse(rows.join(''));
    for (const [key, mark] of Object.entries({ output: OUTPUT, words: WORDS, unknown: UNKNOWN, exclusions: EXCLUSIONS, course: COURSE })) {
      const at = body && key in old ? rows.findIndex((row, i) => i >= body[0] && i < (last?.[0] ?? body[1]) && forms(mark).includes(row.trimEnd())) : -1;
      if (at >= 0) put(at, at + 1, old[key] && now[key] ? oldOf(mark) : mark);
    }
  }
  if ((fields || course || material) && !fieldsOf(rows)) put(rows.length, rows.length, `\n${PLAN_HEADING}`);
  if (course) {
    const at = fieldsOf(rows);
    if (at.course) {
      replace(at.course, course);
      put(at.course[0] - 1, at.course[0], COURSE);
    }
    else {
      let to = at.body[1];
      while (to > at.body[0] && !rows[to - 1].trim()) to--;
      put(to, to, `${COURSE}\n${course}`);
    }
  }
  if (material) {
    const at = fieldsOf(rows),
      had = inputOf(rows, at.input),
      next = Math.min(...[at.exclusions, at.course].filter(Boolean).map(([from]) => from - 1), at.body[1]);
    if (!at.input) put(next, next, `${INPUT}\n${MATERIAL}\n${asText(material)}`);
    else if (!(had.material || '').endsWith(plain(material))) {
      const shaped = had.words !== undefined && !rows.slice(...at.input).some((row) => row.trimEnd() === MATERIAL);
      let to = at.input[1];
      while (to > at.input[0] && !rows[to - 1].trim()) to--;
      put(to, to, `${shaped ? `${MATERIAL}\n` : ''}${asText(material)}`);
    }
  }
  if (fields) {
    const at = fieldsOf(rows),
      { shaped } = readCourse(rows.join('')),
      input = inputOf(rows, at.input),
      // What the merged contract does not take the place of is kept with the material.
      kept = [
        said(rows, at.lead),
        shaped || input.words === undefined ? input.material : said(rows, at.input),
        at.course ? '' : said(rows, at.exclusions),
      ],
      whole = fieldText({ ...fields, material: kept.filter((value) => value && value !== APART_MARK).join('\n\n') });
    const rest = at.course ? rows.slice(at.course[0], at.course[1]) : make(COURSE_UNWRITTEN);
    if (!at.course && rows.length > at.body[1]) rest.push(end);
    rows.splice(at.body[0], at.body[1] - at.body[0], ...make(whole), ...make(headed(rows, at.course, oldOf(COURSE)) ? oldOf(COURSE) : COURSE), ...rest);
  }
  const lines = questions ? questions.map(questionLine) : tooled.questions,
    first = briefing || tooled.briefing,
    was = rowsOf(text).map((row) => row.trimEnd()).find((row) => STATE.test(row)),
    head = state === undefined ? was : `계약: ${state}`;
  if (lines.length) {
    const own = rows.findIndex((row) => row.trimEnd() === QUESTIONS);
    if (own < 0) put(rows.length, rows.length, `\n${QUESTIONS}\n${lines.join('\n')}`);
    else put(own + 1, own + 1, lines.join('\n'));
  }
  if (first) put(rows.length, rows.length, `\n${first}`);
  if (head) {
    const top = sectionEnd(rows, -1),
      kind = rows.findIndex((row, i) => i < top && /^종류:/.test(row)),
      name = rows.findIndex((row, i) => i < top && /^# /.test(row)),
      at = (kind >= 0 ? kind : name) + 1;
    put(at, at, head);
  }
  return rows.join('');
}
const flat = (value) => value.replace(/\s*[\r\n]+\s*/g, ' ').trim();
const questionLine = ({ n, text, holds, answer }) =>
  answer ? `- ${n} [답함] ${flat(text)} → ${flat(answer.text)}` : `- ${n} [답 기다림] ${flat(text)} · 걸린 부분: ${flat(holds)}`;

// The document as a conversation is shown it. title: how the branch is named to a reader, time: clock of the project,
// contract: where its contract stands now ('' without one). first: for a document that will be cut, what must not be
// lost comes first.
export function docBlock({ title, header, file, time, contract = '', first = false }) {
  const text = optionalRead(file).replace(/\r\n/g, '\n'),
    heading = HEADING[header.kind],
    { section, rest } = withoutSection(text, heading);
  const aim = header.kind === GOAL ? header.label : section || header.label;
  const off = !text
    ? '\n(문서 파일이 없다. 문제와 제약을 적으려면 이 경로에 쓴다)'
    : header.kind === GOAL && section !== header.label
      ? '\n(문서의 목표 칸이 선언과 다르다. 목표는 선언을 따른다)'
      : '';
  return [
    `## 이 대화의 작업 브랜치: ${title}\n문서: ${tilde(file)} · 선언 ${time(header.declared || header.started)} · ${header.kind}${contract ? ` · 계약: ${contract}` : ''}`,
    `### ${heading}\n${aim}${off}`,
    ...(rest ? [(first ? firstThings(rest) : rest).replace(/^## /gm, '### ')] : []),
  ].join('\n\n');
}
// The open questions, the output, the input and the exclusions, the constraints, the problem and the course, then
// the rest.
function firstThings(text) {
  const { rows, questions, briefing } = untooled(text),
    at = fieldsOf(rows),
    block = (from, to) => rows.slice(from, to).join('').trim(),
    open = questions.filter((row) => row.includes('[답 기다림]')),
    contract = at && block(at.body[0], at.course ? at.course[0] - 1 : at.body[1]),
    course = at?.course ? block(at.course[0] - 1, at.course[1]) : '',
    others = [...rows.slice(0, at ? at.body[0] - 1 : rows.length), ...rows.slice(at ? at.body[1] : rows.length)]
      .join('')
      .split(/^(?=## )/m)
      .map((part) => part.trim()),
    take = (heading) => {
      const i = others.findIndex((part) => part.split('\n')[0].trimEnd() === heading);
      return i < 0 ? '' : others.splice(i, 1)[0];
    },
    constraints = take('## 제약'),
    problem = take('## 문제');
  return [
    open.length ? [QUESTIONS, ...open].join('\n') : '',
    contract ? `${PLAN_HEADING}\n${contract}` : '',
    constraints,
    problem,
    course,
    ...others,
    ...questions.filter((row) => !open.includes(row)),
    briefing,
  ]
    .filter(Boolean)
    .join('\n\n');
}
// A document without its name, its kind and the section `heading`, and what that section says.
function withoutSection(text, heading) {
  const [head, ...sections] = text.split(/^(?=## )/m),
    at = sections.findIndex((s) => s.split('\n')[0].trim() === `## ${heading}`),
    own = at < 0 ? '' : sections.splice(at, 1)[0];
  return {
    section: own.split('\n').slice(1).join('\n').trim(),
    rest: [head.replace(/^# .*$/m, '').replace(/^종류:.*$/m, '').replace(/^계약:.*$/m, ''), ...sections].join('').trim(),
  };
}
