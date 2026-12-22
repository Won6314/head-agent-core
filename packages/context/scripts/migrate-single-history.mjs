// node scripts/migrate-single-history.mjs <프로젝트 절대 경로> [--dry-run]
//
// Takes every work branch in a file of its own (sessions/<name>/work/<branch>/history.md) into the
// session's one history.md, one to one. First every session is converted in memory and its record
// graph compared with the one before (core/single-history.mjs); one difference anywhere and nothing
// is written. Then, a session at a time under its locks: convert and compare again, copy the
// originals to .head/backup/single-history-<UTC>/ and check the bytes, replace history.md, remove
// the branch files, and remove their folders where nothing else is left. Stopped at any point it is
// run again. To undo before anything new is saved: copy the backup's session folder back.
import fs from 'node:fs';
import path from 'node:path';
import { locations, noSymlink, optionalRead, atomicText, validName } from '../core/storage.mjs';
import { locked } from '../core/lock.mjs';
import { legacyBranches } from '../core/branch-format.mjs';
import { convert, compare } from '../core/single-history.mjs';

const USAGE = '사용법: node scripts/migrate-single-history.mjs <프로젝트 절대 경로> [--dry-run]';
const INDEX = 'index-v6.sqlite';
const count = (n) => n.toLocaleString('en-US');

// The work sessions with branch files left ([{name, dir}]); archive folders (_…) and links are not.
function sessionsToConvert(topics) {
  if (!fs.existsSync(topics)) return [];
  return fs
    .readdirSync(topics, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('_'))
    .map((e) => ({ name: e.name, dir: path.join(topics, e.name) }))
    .filter(({ dir }) => fs.existsSync(path.join(dir, 'context.md')) && legacyBranches(dir).length)
    .map((s) => ({ ...s, name: validName(s.name) }));
}
// A session as it is now, converted and compared. Throws when it does not come out the same.
function prepare(topics, { name, dir }, ending) {
  const main = optionalRead(noSymlink(path.join(dir, 'history.md'))),
    files = legacyBranches(dir).map((b) => ({ ...b, text: fs.readFileSync(b.file, 'utf8') }));
  const converted = convert({ session: name, dir, main, branches: files }),
    result = compare({ topics, session: name, main, converted });
  if (result.failures.length)
    throw new Error(
      result.failures
        .map((f) => `검증 실패: ${name} — ${f.item} ${count(f.count)}건 (예: ${f.example}). ${ending}`)
        .join('\n'),
    );
  return { ...converted, files, verified: result.records, repairs: result.repaired };
}
function describe(name, { stats, done, verified, repairs }) {
  const parts = [
    `작업 브랜치 ${count(stats.branches)}개`,
    `남긴 기록 ${count(stats.records)}`,
    `뺀 중복 줄 ${count(stats.index)}`,
    `고아 줄(남김) ${count(stats.orphans)}`,
    `옮긴 갈래 ${count(stats.anchors)}`,
    `되돌린 링크 ${count(stats.links)}`,
  ];
  if (done.size) parts.push(`이미 옮겨진 옛 파일 ${count(done.size)}개`);
  if (stats.repaired)
    parts.push(
      `보정한 갈래(변환 뒤 옛 판이 연 브랜치) ${count(stats.repaired)}개, 풀린 오류 ${count(repairs.length)}건`,
    );
  parts.push(`검증 통과(기록 ${count(verified)}개 같음)`);
  return [`- ${name}: ${parts.join(' · ')}`, ...repairs.map((error) => `    보정: ${error}`)].join('\n');
}
const lockedAll = (files, fn) => (files.length ? locked(files[0], () => lockedAll(files.slice(1), fn)) : fn());
function copyChecked(file, to) {
  fs.mkdirSync(path.dirname(noSymlink(to)), { recursive: true });
  fs.copyFileSync(file, to, fs.constants.COPYFILE_EXCL);
  if (!fs.readFileSync(file).equals(fs.readFileSync(to))) throw new Error(`백업이 원본과 다릅니다: ${to}`);
}
// The branch files are locked before history.md, the order an older plugin's save takes them in.
function apply(topics, session, backup) {
  const history = path.join(session.dir, 'history.md');
  for (let attempt = 0; attempt < 5; attempt++) {
    const names = legacyBranches(session.dir).map((b) => b.file);
    if (!names.length) return null; // another run finished it
    const done = lockedAll([...names, history], () => {
      if (
        legacyBranches(session.dir)
          .map((b) => b.file)
          .join('\n') !== names.join('\n')
      )
        return null;
      const ready = prepare(topics, session, '이 세션은 원본 그대로입니다.');
      for (const file of [...(fs.existsSync(history) ? [history] : []), ...names])
        copyChecked(file, path.join(backup, session.name, path.relative(session.dir, file)));
      if (ready.branches.length) atomicText(history, ready.text); // From here on the session is converted.
      for (const file of names) fs.unlinkSync(file);
      return ready;
    });
    if (!done) continue; // a branch was opened meanwhile
    const kept = [];
    for (const file of names) {
      const folder = path.dirname(file);
      if (!fs.existsSync(folder)) continue;
      const others = fs.readdirSync(folder);
      if (others.length) kept.push({ folder, others });
      else fs.rmdirSync(folder);
    }
    return { ...done, kept };
  }
  throw new Error(`작업 세션 '${session.name}'의 작업 브랜치가 계속 바뀌어 변환하지 못했습니다. 다시 실행하세요.`);
}
export function migrate(project, { dryRun = false, log = console.log } = {}) {
  const { root, topics } = locations(project),
    sessions = sessionsToConvert(topics);
  log(dryRun ? '# 단일 history.md로 변환 (미리 보기 — 아무것도 바꾸지 않음)' : '# 단일 history.md로 변환');
  if (!sessions.length) {
    log('변환할 작업 세션이 없습니다(할 일 0건).');
    return;
  }
  const totals = { branches: 0, records: 0, index: 0, orphans: 0, anchors: 0, links: 0, repaired: 0 };
  const add = (stats) => Object.keys(totals).forEach((key) => (totals[key] += stats[key]));
  // 1. Every session, writing nothing.
  const failures = [];
  for (const session of sessions)
    try {
      const ready = prepare(topics, session, '아무것도 바꾸지 않았습니다.');
      if (dryRun) {
        add(ready.stats);
        log(describe(session.name, ready));
      }
    } catch (error) {
      failures.push(error.message.startsWith('검증 실패') ? error.message : `${session.name}: ${error.message}`);
    }
  if (failures.length) throw new Error([...failures, '아무 파일도 바꾸지 않았습니다.'].join('\n'));
  // 2. One session at a time.
  const backup = path.join(root, 'backup', `single-history-${new Date().toISOString().replace(/[-:.]/g, '')}`),
    finished = [],
    kept = [];
  if (!dryRun)
    try {
      for (const session of sessions)
        try {
          const done = apply(topics, session, backup);
          if (!done) continue;
          finished.push(session.name);
          kept.push(...done.kept);
          add(done.stats);
          log(describe(session.name, done));
        } catch (error) {
          throw new Error(
            `${error.message}\n멈춘 작업 세션: ${session.name}. 앞서 변환한 세션: ${finished.join(', ') || '없음'}. 백업: ${backup}`,
            { cause: error },
          );
        }
    } finally {
      // Built again from the files by the next read.
      const index = noSymlink(path.join(root, INDEX));
      if (fs.existsSync(index)) locked(index, () => fs.rmSync(index, { force: true }));
    }
  log(
    [
      '',
      `합계: 작업 세션 ${count(dryRun ? sessions.length : finished.length)}개 · 작업 브랜치 ${count(totals.branches)}개 · 남긴 기록 ${count(totals.records)} · 뺀 중복 줄 ${count(totals.index)} · 고아 줄(남김) ${count(totals.orphans)} · 옮긴 갈래 ${count(totals.anchors)} · 되돌린 링크 ${count(totals.links)}${totals.repaired ? ` · 보정한 갈래 ${count(totals.repaired)}` : ''}`,
      ...(dryRun ? ['검증을 모두 통과했습니다. --dry-run 없이 실행하면 변환합니다.'] : [`백업: ${backup}`]),
      ...(kept.length
        ? ['다른 파일이 있어 남긴 폴더:', ...kept.map((k) => `- ${k.folder}: ${k.others.join(', ')}`)]
        : []),
    ].join('\n'),
  );
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) {
  const args = process.argv.slice(2),
    paths = args.filter((a) => a !== '--dry-run');
  try {
    if (paths.length !== 1 || paths[0].startsWith('--') || !path.isAbsolute(paths[0])) throw new Error(USAGE);
    migrate(paths[0], { dryRun: args.includes('--dry-run') });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
