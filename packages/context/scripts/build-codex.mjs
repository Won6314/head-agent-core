// The Codex install folder, packages/context-codex: a generated copy of what Codex runs or reads
// from packages/context, so that a release whose change Codex never sees leaves the folder — and
// so Codex's trust of the hooks, which covers every file in it — as it was.
//
//   node packages/context/scripts/build-codex.mjs --from <commit>   a Codex release
//     [--same-version]   again under the Codex version not yet published (its own fixes)
//   node packages/context/scripts/build-codex.mjs --check           the folder is what its record says
//
// --from builds from a committed source only (never the working tree): packages/context at that
// commit, which must be in HEAD's history. It writes the folder and, outside it (a file inside
// would be part of what Codex hashes), packages/context-codex.source.json = {commit, tree,
// version}; tree is that commit's packages/context tree, which survives a rebase or squash. It
// refuses when nothing but the version would change (no Codex release for it) and when the
// content changes under the version already given to Codex — unless --same-version says that
// version is not published yet and its folder is being made again.
// --check builds again from the recorded tree and compares file names and bytes, manifest
// included, with the folder; the recorded tree must have been packages/context somewhere in HEAD's
// history. It also fails when the shared index version (core/graph.mjs VERSION) of the source and
// the folder differ: a release that changes what both apps share goes to Codex too.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SOURCE = 'packages/context',
  OUT = 'packages/context-codex',
  RECORD = 'packages/context-codex.source.json';
// What Codex starts by path (manifest, hooks, tool server; threads.mjs spawns query.mjs) and what
// it or the code reads as files. Every relative import of the entries comes along.
// The converter to the single history.md is run by the user (core/sessions.mjs names its path).
// The TF script and the command-line turn runner are started by path too (the tf-manager skill,
// the send tool's receive branch); the manager instructions and the board page are read as files.
const ENTRIES = [
  'scripts/codex-hook.mjs',
  'scripts/codex-mcp.mjs',
  'hosts/codex/query.mjs',
  'scripts/tf.mjs',
  'scripts/app-turn.mjs',
  'scripts/migrate-single-history.mjs',
];
const FIXED = [
  '.codex-plugin/plugin.json',
  '.codex-mcp.json',
  'hooks/codex-hooks.json',
  'instructions/HEAD_CORE.md',
  'instructions/TF_MANAGER.md',
  'assets/tf-board.html',
];
const TREES = ['skills/'];
const IMPORT =
  /(?:import|export)\s[^'"]*?from\s*['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)|import\s+['"](\.[^'"]+)['"]/g;

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: here, encoding: 'utf8' }).trim();
const git = (args, encoding = 'utf8') =>
  execFileSync('git', args, { cwd: repo, encoding, maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const fail = (message) => {
  console.error(`build-codex: ${message}`);
  process.exit(1);
};

// The Codex folder's files ({path: bytes}) from one packages/context tree.
function build(tree) {
  const blobs = new Map();
  for (const line of git(['ls-tree', '-r', '-z', tree]).split('\0').filter(Boolean)) {
    const [meta, file] = line.split('\t'),
      [mode, , id] = meta.split(' ');
    blobs.set(file, { mode, id });
  }
  const read = (file) => {
    const blob = blobs.get(file);
    if (!blob) fail(`${tree}에 ${file}이 없습니다.`);
    if (blob.mode === '120000') fail(`${file}은 심볼릭 링크입니다(Codex는 설치할 때 링크를 뺍니다).`);
    return git(['cat-file', 'blob', blob.id], 'buffer');
  };
  const files = new Map();
  const walk = (file) => {
    if (files.has(file)) return;
    files.set(file, read(file));
    for (const m of files.get(file).toString('utf8').matchAll(IMPORT))
      walk(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1] || m[2] || m[3])));
  };
  for (const entry of ENTRIES) walk(entry);
  for (const file of FIXED) files.set(file, read(file));
  for (const file of blobs.keys()) if (TREES.some((t) => file.startsWith(t))) files.set(file, read(file));
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
}
const versionOf = (files) => JSON.parse(files.get('.codex-plugin/plugin.json').toString('utf8')).version;
// The folder as it is on disk ({path: bytes}); an empty map when there is none.
function onDisk(dir) {
  const files = new Map();
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath ?? entry.path, entry.name),
      rel = path.relative(dir, full).split(path.sep).join('/');
    if (entry.isSymbolicLink()) fail(`${OUT}/${rel}은 심볼릭 링크입니다.`);
    if (entry.isFile()) files.set(rel, fs.readFileSync(full));
  }
  return files;
}
// Names of the files that differ: missing from b, extra in b, or other bytes.
function differences(a, b, ignore = () => false) {
  const out = [];
  for (const [file, bytes] of a)
    if (!b.has(file)) out.push(`없음 ${file}`);
    else if (!ignore(file) && !bytes.equals(b.get(file))) out.push(`다름 ${file}`);
  for (const file of b.keys()) if (!a.has(file)) out.push(`남음 ${file}`);
  return out;
}
const graphVersion = (text) => /const VERSION = (\d+);/.exec(text)?.[1] ?? null;
const sameButVersion = (a, b) => {
  const strip = (bytes) => ({ ...JSON.parse(bytes.toString('utf8')), version: null });
  const m = '.codex-plugin/plugin.json';
  return (
    differences(a, b, (f) => f === m).length === 0 &&
    JSON.stringify(strip(a.get(m))) === JSON.stringify(strip(b.get(m)))
  );
};

function write(from, sameVersion = false) {
  let commit;
  try {
    commit = git(['rev-parse', '--verify', `${from}^{commit}`]).trim();
  } catch {
    fail(`커밋을 찾을 수 없습니다: ${from}`);
  }
  try {
    git(['merge-base', '--is-ancestor', commit, 'HEAD']);
  } catch {
    fail(`${commit.slice(0, 7)}은 HEAD의 이력에 없습니다. 판 올림 커밋을 먼저 HEAD에 넣습니다.`);
  }
  const tree = git(['rev-parse', `${commit}:${SOURCE}`]).trim();
  const files = build(tree),
    version = versionOf(files);
  const dir = path.join(repo, OUT),
    before = onDisk(dir);
  if (before.size) {
    if (sameButVersion(files, before))
      fail(`${commit.slice(0, 7)}로 만든 내용이 지금 Codex 폴더와 같습니다(판 번호 말고는). Codex 판을 내지 않습니다.`);
    const was = before.has('.codex-plugin/plugin.json') ? versionOf(before) : null;
    if (was === version && !sameVersion)
      fail(`내용이 바뀌었는데 판이 지금 Codex 판(${version})과 같습니다. 원본 판을 먼저 올립니다.`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [file, bytes] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), bytes);
  }
  fs.writeFileSync(path.join(repo, RECORD), `${JSON.stringify({ commit, tree, version }, null, 2)}\n`);
  console.log(
    `${OUT}: ${files.size}개 파일, Codex 판 ${version}, 원본 ${commit.slice(0, 7)} (${SOURCE} ${tree.slice(0, 7)})`,
  );
}

function check() {
  const recordFile = path.join(repo, RECORD);
  if (!fs.existsSync(recordFile)) fail(`${RECORD}가 없습니다. --from <커밋>으로 만듭니다.`);
  const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  let tree = record.tree;
  try {
    if (git(['cat-file', '-t', tree]).trim() !== 'tree') throw new Error();
  } catch {
    try {
      tree = git(['rev-parse', `${record.commit}:${SOURCE}`]).trim();
    } catch {
      fail(`기록된 원본(tree ${record.tree}, commit ${record.commit})을 이 저장소에서 찾을 수 없습니다.`);
    }
  }
  // The recorded source must have been packages/context at some point of HEAD's history.
  const commits = git(['rev-list', 'HEAD', '--', SOURCE]).split('\n').filter(Boolean);
  let found = false;
  for (let i = 0; i < commits.length && !found; i += 200)
    found = git(['rev-parse', ...commits.slice(i, i + 200).map((c) => `${c}:${SOURCE}`)])
      .split('\n')
      .includes(tree);
  if (!found) fail(`기록된 원본 tree ${tree.slice(0, 7)}가 HEAD 이력의 ${SOURCE}에 없습니다.`);
  const files = build(tree);
  if (versionOf(files) !== record.version)
    fail(`기록된 판 ${record.version}이 원본 매니페스트의 판 ${versionOf(files)}과 다릅니다.`);
  const diff = differences(files, onDisk(path.join(repo, OUT)));
  if (diff.length)
    fail(
      `${OUT}가 기록된 원본으로 만든 것과 다릅니다(손으로 고치지 않고 --from으로 다시 만듭니다):\n  ${diff.join('\n  ')}`,
    );
  const source = graphVersion(fs.readFileSync(path.join(repo, SOURCE, 'core/graph.mjs'), 'utf8')),
    codex = graphVersion(files.get('core/graph.mjs').toString('utf8'));
  if (source !== codex)
    fail(
      `색인 판(core/graph.mjs VERSION)이 원본 ${source}, Codex 폴더 ${codex}입니다. 공유 기록 형식을 바꾸는 판은 Codex 판으로 함께 냅니다.`,
    );
  console.log(
    `${OUT}: 기록과 같음 — Codex 판 ${record.version}, 원본 ${String(record.commit).slice(0, 7)} (${SOURCE} ${tree.slice(0, 7)}), ${files.size}개 파일, 색인 판 ${codex}`,
  );
}

const args = process.argv.slice(2);
if (args[0] === '--check' && args.length === 1) check();
else if (args[0] === '--from' && args[1] && (args.length === 2 || (args.length === 3 && args[2] === '--same-version')))
  write(args[1], args.length === 3);
else fail('사용법: build-codex.mjs --from <커밋> [--same-version] | --check');
