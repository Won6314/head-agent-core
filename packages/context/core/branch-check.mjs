import { spawnSync } from 'node:child_process';
import { branchCheckCommand } from './project.mjs';
import { childEnv } from './platform.mjs';

// The project's own check of a goal about to be declared (.head/config.json branch_check: a program and its
// arguments). It gets {project, session, branch, goal} on stdin and answers {"ok": true} or {"ok": false, "reason"}
// on the last line of its stdout. A goal is sent back only by such an answer: no command, no answer within the time,
// a failed exit or an answer that cannot be read lets it through. No lock may be held while it runs.
const TIME = 30_000;
export function checkGoal(project, { session, branch, goal }) {
  const command = branchCheckCommand(project);
  if (!command) return { ok: true };
  const run = spawnSync(command[0], command.slice(1), {
    cwd: project,
    input: JSON.stringify({ project, session, branch, goal }),
    encoding: 'utf8',
    timeout: TIME,
    // A command that ignores SIGTERM would hold the call past its time.
    killSignal: 'SIGKILL',
    windowsHide: true,
    env: childEnv(),
  });
  // run.error is no sign of failure: a command that does not read its input may leave EPIPE there and still answer.
  const answer = run.status === 0 ? answerOf(run.stdout) : null;
  if (!answer) {
    console.error(
      `head-context: 선언 확인 명령의 답을 받지 못해 그대로 엽니다(${run.status === null ? run.error?.message || run.signal : `종료 코드 ${run.status}`}).`,
    );
    return { ok: true };
  }
  if (answer.ok) return { ok: true };
  const reason = typeof answer.reason === 'string' ? answer.reason.trim() : '';
  return { ok: false, reason: reason || '(까닭을 받지 못함)' };
}
function answerOf(out) {
  try {
    const answer = JSON.parse(out.split('\n').findLast((l) => l.trim()));
    return typeof answer?.ok === 'boolean' ? answer : null;
  } catch {
    return null; // not JSON: no answer
  }
}
