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
const INPUT = '**인풋**',
  COURSE = '**과정**';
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
export function declared({ goal, ongoing, problem, constraints, output, input, course }) {
  if ((goal === undefined) === (ongoing === undefined))
    throw new Error(
      'goal과 ongoing 가운데 정확히 하나를 주세요. 끝나는 일이면 goal(이 일을 끝내는 사건 한 줄), 사용자가 끝없이 맡긴 일이면 ongoing(계속 맡는 일)입니다.',
    );
  const empty = emptyPlan({ output, input, course });
  if (empty.length) throw new Error(PLAN_REQUIRED(empty));
  const aim = goal === undefined ? text(ongoing, 'ongoing') : line(goal, 'goal');
  return {
    kind: goal === undefined ? ONGOING : GOAL,
    label: firstLine(aim),
    aim,
    problem: text(problem, 'problem'),
    constraints: constraints === undefined ? '' : text(constraints, 'constraints', { empty: true }),
    output: text(output, 'output'),
    input: text(input, 'input'),
    course: text(course, 'course'),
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

export const docText = (name, { kind, aim, problem, constraints, output, input, course }) =>
  [
    `# ${name}\n종류: ${kind}`,
    `## ${HEADING[kind]}\n${aim}`,
    `## 문제\n${problem}`,
    ...(constraints ? [`## 제약\n${constraints}`] : []),
    `## 일하는 예상 과정\n**아웃풋**\n${output}\n${INPUT}\n${input}\n${COURSE}\n${course}`,
  ].join('\n\n') + '\n';

// The document as a conversation is shown it. title: how the branch is named to a reader, time: clock of the project.
export function docBlock({ title, header, file, time }) {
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
    `## 이 대화의 작업 브랜치: ${title}\n문서: ${tilde(file)} · 선언 ${time(header.declared || header.started)} · ${header.kind}`,
    `### ${heading}\n${aim}${off}`,
    ...(rest ? [rest.replace(/^## /gm, '### ')] : []),
  ].join('\n\n');
}
// A document without its name, its kind and the section `heading`, and what that section says.
function withoutSection(text, heading) {
  const [head, ...sections] = text.split(/^(?=## )/m),
    at = sections.findIndex((s) => s.split('\n')[0].trim() === `## ${heading}`),
    own = at < 0 ? '' : sections.splice(at, 1)[0];
  return {
    section: own.split('\n').slice(1).join('\n').trim(),
    rest: [head.replace(/^# .*$/m, '').replace(/^종류:.*$/m, ''), ...sections].join('').trim(),
  };
}
