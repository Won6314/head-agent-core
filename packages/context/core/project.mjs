import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { optionalRead, readSettings, atomicText, atomicJSON, noSymlink, projectRoot, locations } from './storage.mjs';
import { locked } from './lock.mjs';
// Project first run. Three steps, each asked once per project: setup (the core instructions
// turned on for the project), method (the head-method add-on from the same marketplace,
// asked after setup) and survey (asked only when the plugin carries its procedure).
// State lives in .head/config.json under first_run: {setup, survey, method}, each 'done' or 'never_ask'.
// From 0.8 the core reaches the model through the start hook of every host (corePart), not
// through a CLAUDE.md import: Claude Code puts imported files back after a compaction, so
// an import arrived twice. .head/core.md stays as the project copy for hosts and tools that
// read instruction files themselves.
const plugin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CORE_SOURCE = path.join(plugin, 'instructions', 'HEAD_CORE.md');
export const SURVEY_SOURCE = path.join(plugin, 'instructions', 'survey.md');
// The line 0.7 setup put in CLAUDE.md; the Claude start hook takes it out again (migrateImport).
const IMPORT_LINE = '@.head/core.md';
const STEPS = ['setup', 'survey', 'method'];
const VALUES = ['done', 'never_ask'];
const files = (project) => {
  project = projectRoot(project);
  const root = path.join(project, '.head');
  return {
    root,
    config: noSymlink(path.join(root, 'config.json')),
    core: noSymlink(path.join(root, 'core.md')),
    claude: noSymlink(path.join(project, 'CLAUDE.md')),
    settings: noSymlink(path.join(project, '.claude', 'settings.json')),
  };
};
// The host's built-in fork (Agent tool, subagent_type "fork") is off unless this is set;
// the desktop app does not list it among the agent types either.
const FORK_ENV = 'CLAUDE_CODE_FORK_SUBAGENT';
// The marketplace this plugin is published from. Setup writes it into the project settings
// with autoUpdate, so the host fetches new versions when it starts, and turns the plugin
// on for the project.
const MARKETPLACE = 'head-agent-core',
  MARKETPLACE_REPO = 'Won6314/head-agent-core',
  PLUGIN_ID = `head-context@${MARKETPLACE}`,
  METHOD_ID = `head-method@${MARKETPLACE}`;
// The add-on as it is installed where setup does not write the app's settings.
const METHOD_INSTALL = {
  codex: `codex plugin add ${METHOD_ID}`,
  antigravity: `agy plugin install https://github.com/${MARKETPLACE_REPO}/tree/main/packages/method`,
};
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
// The project settings as an object ({} for a missing or empty file), or why they are left alone.
function readProjectSettings(file) {
  const text = optionalRead(file);
  if (!text.trim()) return { text, settings: {} };
  let settings;
  try {
    settings = JSON.parse(text);
  } catch {
    return { why: '읽을 수 없는 JSON이라 고치지 않았습니다' };
  }
  return isObject(settings) ? { text, settings } : { why: 'JSON 객체가 아니라 고치지 않았습니다' };
}
// Adds the fork switch, the marketplace (autoUpdate) and the plugin switch to the project
// settings, keeping every other key. A settings file that is not a JSON object is left
// alone and reported; a value already set is kept.
function projectSettings(file) {
  const { text, settings, why } = readProjectSettings(file);
  if (why)
    return {
      fork: `${why}. 기본 포크를 쓰려면 env.${FORK_ENV}="1"을 직접 넣어 주세요`,
      market: `${why}. 자동 업데이트를 받으려면 extraKnownMarketplaces.${MARKETPLACE}와 enabledPlugins."${PLUGIN_ID}"를 직접 넣어 주세요`,
    };
  const next = { ...settings },
    added = [];
  let fork, market;
  if (settings.env !== undefined && !isObject(settings.env)) fork = 'env가 객체가 아니라 고치지 않았습니다';
  else if (settings.env?.[FORK_ENV] !== undefined)
    fork =
      settings.env[FORK_ENV] === '1'
        ? '이미 있어 그대로 두었습니다'
        : `이미 다른 값(${JSON.stringify(settings.env[FORK_ENV])})이 있어 그대로 두었습니다`;
  else {
    next.env = { ...(settings.env || {}), [FORK_ENV]: '1' };
    added.push('fork');
    fork = text.trim() ? '기존 설정에 env 한 줄을 더했습니다' : '새로 만들었습니다';
  }
  const parts = [];
  if (settings.extraKnownMarketplaces !== undefined && !isObject(settings.extraKnownMarketplaces))
    parts.push('extraKnownMarketplaces가 객체가 아니라 마켓은 고치지 않았습니다');
  else if (settings.extraKnownMarketplaces?.[MARKETPLACE] !== undefined) {
    // `claude plugin marketplace add Won6314/head-agent-core` writes the entry without
    // autoUpdate; that GitHub entry gets it. Any autoUpdate already set and any other
    // source (a local directory, a fork) are kept.
    const entry = settings.extraKnownMarketplaces[MARKETPLACE];
    if (
      isObject(entry) &&
      entry.autoUpdate === undefined &&
      entry.source?.source === 'github' &&
      entry.source?.repo === MARKETPLACE_REPO
    ) {
      next.extraKnownMarketplaces = {
        ...settings.extraKnownMarketplaces,
        [MARKETPLACE]: { ...entry, autoUpdate: true },
      };
      added.push('autoUpdate');
      parts.push('마켓에 자동 업데이트를 더했습니다');
    } else parts.push('마켓은 이미 있어 그대로 두었습니다');
  } else {
    next.extraKnownMarketplaces = {
      ...(settings.extraKnownMarketplaces || {}),
      [MARKETPLACE]: { source: { source: 'github', repo: MARKETPLACE_REPO }, autoUpdate: true },
    };
    added.push('market');
    parts.push('마켓을 더했습니다');
  }
  if (settings.enabledPlugins !== undefined && !isObject(settings.enabledPlugins))
    parts.push('enabledPlugins가 객체가 아니라 플러그인 켜기는 고치지 않았습니다');
  else if (settings.enabledPlugins?.[PLUGIN_ID] !== undefined)
    parts.push(`플러그인 켜기는 이미 있어(${JSON.stringify(settings.enabledPlugins[PLUGIN_ID])}) 그대로 두었습니다`);
  else {
    next.enabledPlugins = { ...(settings.enabledPlugins || {}), [PLUGIN_ID]: true };
    added.push('plugin');
    parts.push('플러그인 켜기를 더했습니다');
  }
  market = parts.join(', ');
  if (added.length) atomicJSON(file, next);
  return { fork, market };
}
// Turns the add-on on in the project settings, keeping every other key and a value already set.
function methodSettings(file) {
  const { settings, why } = readProjectSettings(file);
  if (why) return `${why}. 켜려면 enabledPlugins."${METHOD_ID}": true를 직접 넣어 주세요`;
  if (settings.enabledPlugins !== undefined && !isObject(settings.enabledPlugins))
    return `enabledPlugins가 객체가 아니라 고치지 않았습니다. 켜려면 enabledPlugins."${METHOD_ID}": true를 직접 넣어 주세요`;
  if (settings.enabledPlugins?.[METHOD_ID] !== undefined)
    return `이미 있어(${JSON.stringify(settings.enabledPlugins[METHOD_ID])}) 그대로 두었습니다`;
  atomicJSON(file, { ...settings, enabledPlugins: { ...(settings.enabledPlugins || {}), [METHOD_ID]: true } });
  return '더했습니다. 다음 대화부터 켜집니다';
}
const readConfig = readSettings;
// The project's own starter of a TF member for an app (.head/config.json tf_spawn.<host>): a program and its
// arguments, which a spawn runs with its request file last instead of the app's command line (scripts/tf.mjs
// spawn). null when the project names none, or not as a list of strings.
export const tfSpawnCommand = (project, host) => tfCommand(project, 'tf_spawn', host);
// The same for closing a member's conversation (tf_close.<host>, 0.10.4): an environment that holds conversations
// (e.g. mobile chat) closes the ones it holds (scripts/tf.mjs remove --close, close --close).
export const tfCloseCommand = (project, host) => tfCommand(project, 'tf_close', host);
// The same for asking what state conversations are in (tf_state.<host>, core/conversation-state.mjs askStates).
export const tfStateCommand = (project, host) => tfCommand(project, 'tf_state', host);
// The same for putting a conversation to sleep until a message wakes it (tf_rest.<host>, core/app-turn.mjs).
export const tfRestCommand = (project, host) => tfCommand(project, 'tf_rest', host);
// The same for turning one that is off on again (tf_resume.<host>, core/app-turn.mjs).
export const tfResumeCommand = (project, host) => tfCommand(project, 'tf_resume', host);
const tfCommand = (project, key, host) => commandOf(readConfig(files(project).config)[key]?.[host]);
// The project's own check of a work branch's goal before it is declared (branch_check, core/branch-check.mjs).
export const branchCheckCommand = (project) => commandOf(readConfig(files(project).config).branch_check);
function commandOf(command) {
  return Array.isArray(command) && command.length && command.every((a) => typeof a === 'string' && a) ? command : null;
}
export function firstRun(project) {
  const s = readConfig(files(project).config).first_run || {};
  return Object.fromEntries(STEPS.map((k) => [k, VALUES.includes(s[k]) ? s[k] : null]));
}
function mark(project, step, value) {
  if (!STEPS.includes(step)) throw new Error(`알 수 없는 단계: ${step}`);
  const { config } = files(project);
  fs.mkdirSync(path.dirname(config), { recursive: true });
  locked(config, () => {
    const c = readConfig(config);
    c.first_run = { ...(c.first_run || {}), [step]: value };
    atomicJSON(config, c);
  });
}
const surveyReady = () => fs.existsSync(SURVEY_SOURCE);
const hasImport = (text) => text.split(/\r?\n/).some((l) => l.trim() === IMPORT_LINE);
// Keeps the project copy equal to the plugin's core.
export function refreshCore(project) {
  if (firstRun(project).setup !== 'done') return false;
  const { core } = files(project),
    body = fs.readFileSync(CORE_SOURCE, 'utf8');
  if (optionalRead(core) === body) return false;
  atomicText(core, body);
  return true;
}
// The core as the start hook gives it, after setup only (setup is where the user agrees to
// it). One hook output is cut at about 10,000 characters on Claude Code, so a core over the
// budget is given in `count` parts, split before a bold-headed paragraph or a section heading near the middle; each
// later part names itself, because the host does not keep the outputs in a fixed order.
// The tag the first core part carries when given in parts; a conversation's records holding
// it got the core from the start hook.
export const CORE_MARK = '(HEAD Core 1/';
// The project's own instructions for a conversation a person opened (.head/config.json person_instructions:
// {file, hosts}), whole; '' when the project names none for this app. A file that cannot be read fails the caller.
export function personPart(project, host) {
  const { person } = locations(project);
  return person?.hosts.includes(host) ? fs.readFileSync(person.file, 'utf8').trim() : '';
}
export function coreParts(project, count = 1, budget = Infinity) {
  if (firstRun(project).setup !== 'done') return [];
  const body = fs.readFileSync(CORE_SOURCE, 'utf8').trimEnd();
  if (count <= 1) return [body];
  if (body.length <= budget - 40) return [`${body}\n\n${CORE_MARK}1)`];
  const starts = [...body.matchAll(/\n(?=\*\*|## |\d+\. \*\*)/g)].map((m) => m.index + 1),
    parts = [];
  let from = 0;
  for (let i = 1; i < count; i++) {
    const want = Math.round((body.length * i) / count),
      at = starts.filter((x) => x > from).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
    if (!at) break;
    parts.push(body.slice(from, at).trimEnd());
    from = at;
  }
  parts.push(body.slice(from).trimEnd());
  return parts.map((text, i) =>
    i
      ? `# HEAD Core (계속 ${i + 1}/${parts.length})\n\n${text}`
      : parts.length > 1
        ? `${text}\n\n(HEAD Core 1/${parts.length} — 이어지는 부분이 따로 들어옵니다)`
        : text,
  );
}
// 0.7 setup imported the core from CLAUDE.md. Only the import line goes (with its own line
// ending); every other byte stays as it was — line endings, blank lines, trailing spaces.
// A file with nothing but blank space left goes too. Returns true when it took the line out.
export function migrateImport(project) {
  const { claude } = files(project),
    text = optionalRead(claude);
  if (!hasImport(text)) return false;
  const kept = (text.match(/[^\n]*\n|[^\n]+$/g) || [])
    .filter((l) => l.replace(/\r?\n$/, '').trim() !== IMPORT_LINE)
    .join('');
  if (kept.trim()) atomicText(claude, kept);
  else fs.rmSync(claude, { force: true });
  return true;
}
export const claudeImports = (project) => hasImport(optionalRead(files(project).claude));
const surveyQuestion = () =>
  `"프로젝트 조사해볼까요?"를 물으세요. 예면 ${SURVEY_SOURCE} 절차를 따르고 끝나면 setup(action=survey_done). 아니오면 "다시는 묻지 않을까요?"를 물어 예일 때만 setup(action=never_ask, step=survey).`;
const methodQuestion = () =>
  `"방법론 애드온(head-method)도 켤까요? 이 플러그인을 만든 사람이 실제 제품을 꾸준히 관리하면서 쓰는 개발·기획 방법론을 스킬 두 개로 담은 거예요."를 물으세요. 예면 setup(action=method_on)을 부르고 돌려받은 결과를 사용자에게 알리세요. 아니오면 "다시는 묻지 않을까요?"를 물어 예일 때만 setup(action=never_ask, step=method).`;
// The questions still to ask once setup is done, in order: the add-on (one yes or no) before
// the survey (a long procedure).
const pendingQuestions = (s) => [
  ...(s.method ? [] : [methodQuestion()]),
  ...(!s.survey && surveyReady() ? [surveyQuestion()] : []),
];
const STEP_NAMES = { setup: '초기설정을', survey: '프로젝트 조사를', method: '방법론 애드온을' };
// Start-hook guide, kept short to stay inside the hook cap together with the identity.
// What setup writes, as told on each host. The .claude/settings.json lines are Claude Code
// settings: on Codex they are written too (the same project may be opened with Claude Code
// later) but take no effect there, and Codex's own settings are left alone.
const settingsWhat = (host) =>
  host === 'antigravity'
    ? `나중에 같은 프로젝트를 Claude Code로 열 때 쓰도록 프로젝트 \`.claude/settings.json\`에 Claude Code용 설정(기본 포크, 이 플러그인의 마켓과 자동 업데이트, 플러그인 켜기)을 넣습니다. Antigravity 설정은 바꾸지 않습니다`
    : host === 'codex'
      ? `나중에 같은 프로젝트를 Claude Code로 열 때 쓰도록 프로젝트 \`.claude/settings.json\`에 Claude Code용 설정(기본 포크, 이 플러그인의 마켓 GitHub ${MARKETPLACE_REPO}와 자동 업데이트, 플러그인 켜기)을 넣습니다(파일이 없으면 만들고 기존 내용은 그대로 둡니다). Codex에서는 이 설정이 쓰이지 않고, Codex 설정은 바꾸지 않습니다`
      : `프로젝트 \`.claude/settings.json\`에 기본 포크를 켜는 env 한 줄과, 새 판을 자동으로 받도록 이 플러그인의 마켓(GitHub ${MARKETPLACE_REPO})과 플러그인 켜기를 넣습니다(파일이 없으면 만들고 기존 내용은 그대로 둡니다)`;
export function guide(project, { host = 'claude' } = {}) {
  const s = firstRun(project);
  if (!s.setup)
    return `# 프로젝트 첫 실행 (head-context)\n이 프로젝트는 초기설정 전입니다. 사용자의 첫 입력에 답하기 전에 먼저 짧게 "초기설정 해도 될까요?"를 물으세요. 초기설정은 HEAD 코어 지침을 이 프로젝트에서 켜고(시작할 때마다 들어가며, 사본을 \`.head/core.md\`에 둡니다), ${settingsWhat(host)}.\n- 예: setup(action=setup)을 부르고, 돌려받은 코어 지침을 이 대화부터 따르세요.\n- 아니오: "다시는 묻지 않을까요?"를 물으세요. 예면 setup(action=never_ask, step=setup), 아니오면 아무것도 기록하지 않습니다(다음 시작에 다시 묻습니다).\n답을 받은 뒤 사용자의 원래 이야기로 이어가세요. 파일은 직접 쓰지 말고 이 도구만 쓰세요.`;
  const ask = s.setup === 'done' ? pendingQuestions(s) : [];
  if (!ask.length) return '';
  return `# 프로젝트 첫 실행 이어서 (head-context)\n사용자의 첫 입력에 답하기 전에 먼저 짧게 ${ask.join(' 그 답을 받은 뒤 ')} 답을 받은 뒤 원래 이야기로 이어가세요. 파일은 직접 쓰지 말고 이 도구만 쓰세요.`;
}
// The one writer of the project files. The LLM guides; this code writes.
export function setupTool(project, { action, step }, { host = 'claude' } = {}) {
  if (action === 'never_ask') {
    if (!STEPS.includes(step)) throw new Error('never_ask에는 step(setup, survey, method 중 하나)이 필요합니다.');
    mark(project, step, 'never_ask');
    return `이 프로젝트에서는 ${STEP_NAMES[step]} 다시 묻지 않습니다. 기록: .head/config.json first_run.${step}=never_ask`;
  }
  if (action === 'method_on') return methodOn(project, host);
  if (action === 'survey_done') {
    mark(project, 'survey', 'done');
    return '프로젝트 조사를 끝남으로 기록했습니다.';
  }
  if (action !== 'setup') throw new Error('action은 setup, never_ask, survey_done, method_on 중 하나입니다.');
  const f = files(project),
    body = fs.readFileSync(CORE_SOURCE, 'utf8');
  fs.mkdirSync(f.root, { recursive: true });
  atomicText(f.core, body);
  // Two conversations started together may both ask and both get a yes: the second finds the
  // first's settings and says so. Under the settings lock: whether setup was done, the
  // settings read and written, and setup marked done (the config lock inside it).
  fs.mkdirSync(path.dirname(f.settings), { recursive: true });
  const { already, fork, market } = locked(f.settings, () => {
    const was = firstRun(project).setup === 'done',
      result = projectSettings(f.settings);
    mark(project, 'setup', 'done');
    return { already: was, ...result };
  });
  const ask = pendingQuestions(firstRun(project)),
    next = ask.length ? `\n\n이어서 ${ask.join(' 그 답을 받은 뒤 ')}` : '';
  const claudeOnly =
    host === 'antigravity'
      ? ' (Claude Code용, Antigravity에서는 쓰이지 않음)'
      : host === 'codex'
        ? ' (Claude Code용, Codex에서는 쓰이지 않음)'
        : '';
  const after =
    host === 'antigravity'
      ? '- 다음 시작부터는 시작·압축 뒤에 코어 지침이 들어갑니다. Antigravity 설정은 바꾸지 않았습니다. .claude/settings.json은 Claude Code용입니다.'
      : host === 'codex'
        ? '- 다음 시작부터는 시작·/clear·압축 때 코어 지침이 들어갑니다. Codex 설정은 바꾸지 않았습니다. .claude/settings.json은 이 프로젝트를 Claude Code로 열 때 쓰입니다.'
        : '- 다음 시작부터는 시작·/clear·압축 때 코어 지침이 들어가고 기본 포크가 켜지며, 앱이 시작할 때 새 판을 받습니다.';
  // The core given here carries the same tag as the start hook's, so a resume of this
  // conversation knows it already holds the core.
  return `${already ? '이 프로젝트는 이미 초기설정되어 있었습니다(다른 대화가 먼저 했을 수 있습니다). 이미 있던 값은 그대로 두었습니다.\n' : ''}초기설정을 마쳤습니다.\n- 코어 지침: 이 프로젝트에서 켰습니다(사본: .head/core.md).\n- .claude/settings.json의 env.${FORK_ENV}="1"(기본 포크 켜기)${claudeOnly}: ${fork}.\n- .claude/settings.json의 마켓 ${MARKETPLACE}(GitHub ${MARKETPLACE_REPO}, 자동 업데이트)와 enabledPlugins."${PLUGIN_ID}"${claudeOnly}: ${market}.\n${after} 이 대화에서는 아래 코어 지침을 지금부터 따르세요.${next}\n\n${body.trimEnd()}\n\n${CORE_MARK}1 — 초기설정이 돌려준 코어)`;
}
// The user said yes to the add-on. Claude Code: the project settings get the plugin switch
// (setup already put the marketplace there), under the settings lock. Codex and Antigravity:
// their settings are left alone and the install command goes back to the user. Either way
// the step is done.
function methodOn(project, host) {
  const f = files(project);
  let result;
  if (METHOD_INSTALL[host])
    result = `${host === 'codex' ? 'Codex' : 'Antigravity'} 설정은 바꾸지 않았습니다. 사용자에게 이 설치 명령을 알려 주세요: \`${METHOD_INSTALL[host]}\``;
  else {
    fs.mkdirSync(path.dirname(f.settings), { recursive: true });
    result = `.claude/settings.json의 enabledPlugins."${METHOD_ID}": ${locked(f.settings, () => methodSettings(f.settings))}.`;
  }
  mark(project, 'method', 'done');
  return `방법론 애드온(head-method)을 끝남으로 기록했습니다.\n- ${result}`;
}
