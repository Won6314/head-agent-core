import readline from 'node:readline';
import fs from 'node:fs';
import { sessions, CONTEXT_REQUIRED } from './sessions.mjs';
import { setupTool } from './project.mjs';
import { takeNotices } from './storage.mjs';
import { runtimeProblem } from './platform.mjs';
import { MAP_CHARS } from './graph.mjs';
export const INSTRUCTIONS = `일을 시작할 때는 먼저 start-job 스킬을 불러옵니다. 시작할 때 작업 세션에 연결되지 않았다는 안내를 받은 대화는 첫 말을 받을 때도 불러옵니다.

작업 세션
- 무엇: 다음 대화에서 이어 가거나 계속 쓰일 일의 묶음입니다. 목적은 context.md에 있습니다. 호스트가 말하는 "세션"은 이 대화이며 작업 세션과 다릅니다.
- 언제: 시작할 때 연결되지 않았다는 안내를 받은 대화는 첫 말에 답하면서 남길 작업 세션을 제안합니다. 목록(list)에 맞는 것이 있으면 그 이름을, 없으면 새 이름을 댑니다. 이어 갈 일인지는 사용자가 정하고, 사용자가 받으면 불러오거나 만듭니다. context.md는 사용자가 동의한 뒤에 고칩니다.

작업 브랜치
- 무엇: 작업 세션 안에서 열리고 닫히는 한 번의 일입니다. 이름이 있고, 여러 개가 동시에 열릴 수 있으며, 닫히면 메인에 합쳐집니다.
- 언제: 문제·목표·조건을 맞춘 일에 착수할 때, 이어서 할 일이면 엽니다. 짧게 끝날 일이면 열지 않아도 됩니다. 불러온 작업 맥락에 이어 갈 작업 브랜치가 있으면 골라 이어 갑니다.

저장
- 무엇: 작업 브랜치에 남기는 기록 한 번입니다. 다음에 이 일을 이어 갈 대화가 이 기록을 읽고, 무엇을 했고 무엇이 정해졌는지 압니다. 무엇을 남길지는 그 대화에 무엇이 필요할지로 정합니다.
- 언제: 결과나 결정이 생기면 남깁니다. 이어 갈 일이 있으면 다음을 적고, 끝났으면 다음 없이 정리를 줍니다. 그 저장으로 작업 브랜치가 닫힙니다.
- 참조파일: 기록이 기대는 파일은 save의 files에 줍니다. 다음 대화는 이 파일을 기록에서 찾아갑니다. 파일 경로는 기록 어디에서나 \`~/\`로 시작하는 전체 경로로 적습니다.
- 작업 파일: 작업 내용을 파일로 남길 때는 작업 세션 폴더(작업 맥락 맨 위 '작업 세션 폴더' 줄)의 work/YYYY-MM/YYYY-MM-DD-<이름>.md에 둡니다(여러 개면 같은 이름 폴더). 커진 작업은 work/<작업명>/으로 옮기고 그 파일을 가리키던 기록의 경로도 고칩니다. work/<작업 브랜치 이름>/ 폴더는 플러그인이 그 작업 브랜치의 기록(history.md)을 쓰는 폴더라서, 작업 파일은 그 폴더 밖에 두고 작업명도 작업 브랜치 이름과 다르게 짓습니다. 포크·에이전트에 맡길 때는 결과 파일 경로를 이 규칙대로 정해 줍니다.

읽기
- 무엇: 작업 세션의 기록을 연결을 바꾸지 않고 읽습니다(read).
- 언제: 지금 하는 일이나 지난 일(한 것·정한 것)을 찾을 때는 read부터 씁니다. 물음의 낱말 한두 개로 read(action: find), 없으면 read(action: recent). 파일·코드는 그다음에 봅니다. 바깥 사실(가격·외부 문서·서비스 상태)은 그 원천에서 바로 찾습니다.

할 일
- 무엇: 작업 세션에 남는 나중에 할 일입니다. 작업 브랜치가 닫혀도 남습니다.
- 언제: 사용자가 나중에 하자고 하거나 미룬 일이 생기면 남깁니다(todo add). 끝나면 끝냄으로 표시합니다(todo done).

다른 대화
- 무엇: 이 프로젝트에서 살아 있는 대화와, 각 대화가 일하는 작업 세션·작업 브랜치입니다.
- 언제: 다른 대화에 말을 전하거나 그 대화가 무엇을 하는지 알아야 할 때 먼저 목록(conversations)을 봅니다. 보낼 때는 목록의 보낼 곳을 이 앱의 보내기 도구에 그대로 줍니다.`;
// Per app: which of the app's own tools does what the shared instructions and the start-job
// skill describe in the app's terms. Each app gets the shared part and its own part only.
export const APP_INSTRUCTIONS = {
  antigravity: `이 앱(Antigravity)에서 부르는 도구
- 기록 도구는 플러그인 MCP 서버 head-context_session의 도구를 call_mcp_tool로 부릅니다.
- 다른 대화에 보내기: 이 플러그인의 send(threadId: 보낼 곳, prompt). Antigravity의 delivery는 started(살아 있는 ACP 대화나 깨우기 등록을 마친 터미널 대화를 바로 깨움), queued(다음 입력 때 받음)입니다. 등록 안 된 터미널 대화와 데스크톱 앱은 queued입니다.`,
  claude: `이 앱(Claude Code)에서 부르는 도구
- 다른 대화에 보내기: SendMessage(to: 보낼 곳)
- 기본 포크(하위 에이전트를 이 대화의 컨텍스트를 이어받게 부르기): Agent 도구에 subagent_type "fork". 같은 모델이 이 대화를 이어받으므로 앱을 넘지 않습니다.
- 에이전트(하위 에이전트를 새 컨텍스트로 부르기): Agent 도구에 다른 subagent_type. 브리프는 prompt에 줍니다.`,
  codex: `이 앱(Codex)에서 부르는 도구
- 다른 대화에 보내기: 이 플러그인의 send(threadId: 보낼 곳, prompt). Codex의 send_message_to_thread는 Claude Code 대화로 보내지 못하니 대화 간 메시지에는 send를 씁니다.
- 기본 포크(하위 에이전트를 이 대화의 컨텍스트를 이어받게 부르기): spawn_agent에 fork_turns "all"(기본값). 같은 모델이 이 대화를 이어받으므로 앱을 넘지 않습니다.
- 에이전트(하위 에이전트를 새 컨텍스트로 부르기): spawn_agent에 fork_turns "none". 브리프는 message에 줍니다.`,
};
// The instructions one app's model reads: the shared part, then that app's part (none for a
// host without one).
export const instructionsFor = (host) =>
  APP_INSTRUCTIONS[host] ? `${INSTRUCTIONS}\n\n${APP_INSTRUCTIONS[host]}` : INSTRUCTIONS;
// The version of the manifest this copy ships with: the Claude one in the source package, the
// Codex one in the Codex folder (packages/context-codex carries no .claude-plugin).
const manifest = ['../.claude-plugin/plugin.json', '../.codex-plugin/plugin.json']
  .map((f) => new URL(f, import.meta.url))
  .find((url) => fs.existsSync(url));
export const VERSION = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
const string = { type: 'string' };
// 필수 인자가 빠졌을 때 이유까지 알리는 문구. 없으면 일반 문구를 쓴다.
const missing = { create: { context: CONTEXT_REQUIRED } };
// Tools that change a record or a connection. A call made by a task running inside the
// conversation that called it (the host fills agent_id) may read but not write.
const WRITES = { load: true, create: true, save: true, branch: true, todo: (args) => args.action !== 'list' };
export const FORK_WRITE_REFUSED =
  '이 작업에서는 작업 기록을 쓰지 않습니다(읽기만 됩니다). 결과를 돌려주면 부른 대화가 확인하고 저장합니다.';
// Said once to a task that runs inside the conversation that called it (the host's
// SubagentStart: a fork made with the Agent tool or a subagent). A copy that becomes a
// conversation of its own (a desktop side session) gets nothing and saves like any other.
export const SUBAGENT_NOTICE =
  '이 작업은 부른 대화 안에서 맡은 일 하나를 합니다. 끝나면 결과를 돌려주세요. 부른 대화가 결과를 확인하고 저장합니다. 작업 기록 도구(load, save 등)는 읽기만 됩니다.';
export const DEFINITIONS = [
  [
    'list',
    '작업 세션 목록을 읽습니다: 이름, context.md 첫 문장, 메인의 최신 요약, 열린 작업 브랜치 수를 최근 기록 순으로. 기록 지도는 read map입니다.',
    {},
    [],
  ],
  [
    'load',
    '작업 세션을 불러와 이 대화를 연결하고 작업 맥락을 돌려줍니다: context.md, 이 대화의 작업 브랜치(최근 기록과 다음), 열린 작업 브랜치, 할 일, 흐름 지도(git 그래프 모양, 최신이 위). branch를 주면 그 작업 브랜치를 이어 갑니다(닫힌 것은 다시 열립니다). branch=main은 메인에서 일합니다. 생략하면 이 작업 세션에서 쓰던 작업 브랜치, 처음이면 메인입니다.',
    {
      name: string,
      branch: string,
      history_count: { type: 'integer', minimum: 0, default: 3 },
      map_limit: { type: 'integer', minimum: 0, default: 30, description: '흐름 지도 줄 최대 수. 0은 전체.' },
    },
    [],
  ],
  [
    'create',
    '새 작업 세션을 만들고 이 대화를 그 메인에 연결합니다. context(목적)는 필수이며 없거나 공백뿐이면 만들지 않고 거절합니다. 기존 파일은 덮어쓰지 않습니다. context는 context.md 본문입니다. 첫 줄은 `# 이름`, 바로 아래에는 이 작업 세션이 무엇을 하는지 한 문장을 씁니다(작업 세션 목록에 그대로 나갑니다). 그 아래에는 방향·전제·범위·다른 작업 세션과의 경계 중 정해진 것만 둡니다. 진행 상황·최근 작업·파일 목록은 쓰지 않습니다.',
    {
      name: string,
      context: {
        type: 'string',
        description: '필수. 사용자와 정한 이 작업 세션의 목적·방향. 비어 있으면 만들지 않습니다.',
      },
    },
    ['name', 'context'],
  ],
  [
    'save',
    '이 대화가 일하는 작업 브랜치(없으면 메인)에 기록 하나를 남깁니다. 다음에 이 일을 이어 갈 대화가 이 기록을 읽습니다. summary는 한 줄 요약으로, 흐름 지도에는 이 줄만 나옵니다. history는 본문입니다. next는 이어 갈 일이 있을 때만 한 줄로 줍니다. files는 이 기록이 기대는 파일의 목록이고, `~/`로 시작하는 전체 경로로 줍니다. 플러그인이 기록에 참조파일 줄로 쓰고, 홈 아래 절대경로나 작업 세션 폴더 기준 경로는 `~/` 경로로 바꿔 씁니다. 찾지 못한 경로는 적은 그대로 남기고 답에서 알려 줍니다. 본문에 파일을 적을 때도 `~/` 전체 경로를 링크([이름](경로))나 백틱(`경로`)으로 적습니다. read의 find·files는 참조파일과 이렇게 적은 파일을 따라갑니다. 작업 맥락에는 지금 작업 브랜치의 최근 기록 3개가 본문까지 나오고, 그보다 오래된 기록은 흐름 지도에 요약 한 줄로만 나옵니다. 작업 브랜치에서 next 없이 저장하면 recap(그 작업 브랜치에서 한 일 전체 정리)이 필수이고, 그 저장으로 작업 브랜치가 닫혀 메인에 합쳐집니다. next와 recap은 함께 줄 수 없습니다.',
    {
      summary: string,
      history: string,
      next: string,
      recap: {
        type: 'string',
        description: '작업 브랜치를 닫는 저장(next 없음)에만. 그 작업 브랜치에서 한 일 전체 정리.',
      },
      files: {
        type: 'array',
        items: string,
        description: '이 기록이 기대는 파일. `~/`로 시작하는 전체 경로. 없으면 생략.',
      },
    },
    ['summary', 'history'],
  ],
  [
    'branch',
    '작업 브랜치 다루기. create는 branch 이름(필수, 그 일을 나타내는 짧은 이름)으로 새 작업 브랜치를 열고 이 대화를 거기에 둡니다(parent 생략은 이 대화의 작업 브랜치, 없으면 메인). attach는 있는 작업 브랜치를 이어 갑니다(다른 대화가 같은 작업 브랜치에 있어도 됩니다). abandon은 사용자가 그만둔 작업 브랜치를 reason과 함께 중단합니다. 다른 작업 브랜치로 옮겨도 떠난 작업 브랜치는 열린 채 남습니다.',
    {
      action: { type: 'string', enum: ['create', 'attach', 'abandon'] },
      branch: string,
      parent: string,
      reason: string,
    },
    ['action'],
  ],
  [
    'read',
    `연결 바꾸지 않고 기록을 읽습니다: overview(둘러보기: 불러올 때와 같은 작업 맥락 — context.md 전문, 열린 작업 브랜치와 다음, 할 일, 흐름 지도, 작업 세션 전체의 최근 기록 — 을 연결 없이) / map(흐름 지도. limit가 몇이든 ${MAP_CHARS.toLocaleString('en-US')}자까지만 보이고, 넘으면 오래된 쪽을 잘라 끝 줄에 적습니다) / recent(최근 본문) / entry(id 기록의 본문. id는 find·지도가 보여 준 짧은 ID 또는 작업세션/짧은ID를 그대로 주고, 전체 ID·시각·브랜치@시각도 받습니다. 시각만 주면 branch로 좁힐 수 있습니다) / find(file은 그 파일을 가리키는 기록. query는 공백으로 나눈 낱말이 모두 본문에 든 기록이며 대소문자를 가리지 않습니다. name이 없으면 이 대화의 작업 세션만 찾고, 거기 없으면 다른 작업 세션의 건수를 알려 줍니다. 결과 줄 맨 앞의 ID를 entry의 id로 주고, 그 아래 들여 쓴 줄은 맞은 대목입니다) / files(id 기록 또는 branch 작업 브랜치 기록 전체가 가리킨 파일과, 그 파일들이 링크·백틱 경로로 가리킨 파일을 나무 모양으로. depth 1~3, 기본 2, 파일 50개까지). name은 다른 작업 세션, branch는 그 작업 브랜치(부모 포함). limit는 지도·결과 건수(보통 기본값 30으로 충분합니다), 0 전체(지도는 글자 한도까지).`,
    {
      action: { type: 'string', enum: ['overview', 'map', 'recent', 'entry', 'find', 'files'] },
      name: string,
      branch: string,
      limit: { type: 'integer', minimum: 0, default: 30 },
      count: { type: 'integer', minimum: 0, default: 5 },
      id: string,
      file: string,
      query: string,
      depth: { type: 'integer', minimum: 1, default: 2 },
    },
    ['action'],
  ],
  [
    'todo',
    '작업 세션의 할 일(todo.md). 사용자가 나중에 할 일을 말하면 add, 할 일을 물으면 list, 끝났다고 하면 done. add의 text는 나중에 오해가 없도록 할 일과 범위를 분명히 쓰고 사용자 원문을 근거로 인용합니다. 사용자가 정하지 않은 것을 확정사항으로 쓰지 않습니다. 기한이 있으면 상대 날짜를 실제 날짜로 바꿔 due(YYYY-MM-DD)에 넣습니다. done은 match가 열린 항목 하나에만 맞을 때 끝냅니다. name 생략은 이 대화의 작업 세션입니다.',
    {
      action: { type: 'string', enum: ['add', 'list', 'done'] },
      text: string,
      due: string,
      match: string,
      name: string,
    },
    ['action'],
  ],
  [
    'conversations',
    '다른 대화에 말을 전하기 전에 받을 대화를 고르는 목록입니다. 살아 있는 대화를 작업 세션 → 작업 브랜치 → 대화로 보여 주고(작업 세션에 안 붙은 대화는 따로), 대화마다 이름, 보낼 곳, 종류(사람 / 포크·워커), 마지막 활동, 하는 일 한 줄을 붙입니다. 포크·워커는 띄운 대화가 살아 있으면 그 대화 아래에 들여 써서 한 번만 보입니다. 하는 일은 포크·워커면 맡은 일, 작업 브랜치면 그 이름(주제), 그리고 사람이 마지막으로 시킨 말이고, 메인이면 메인의 마지막 저장이 붙습니다. 고르는 법: 1) 전할 내용과 맞는 작업 세션·작업 브랜치(주제) 아래의 대화를 고릅니다. 2) 같은 곳에 여럿이면 사람 대화 가운데 하는 일이 맞고 마지막 활동이 가장 최근인 것을 고릅니다. 포크·워커에는 그 대화가 맡은 일에 관한 말만 보냅니다. 3) 그래도 하나로 좁혀지지 않으면 보내지 말고 후보(작업 브랜치·이름·하는 일)를 사용자에게 보여 고르게 합니다. 같은 말을 여러 대화에 한꺼번에 보내지 않습니다. 보내기는 이 앱의 보내기 도구(서버 지침의 「이 앱에서 부르는 도구」)에 목록의 보낼 곳을 그대로 줍니다. Claude Code·Codex·Antigravity 대화가 한 목록에 함께 나옵니다. 이름(head-2b 같은 것)은 여러 대화가 같을 수 있으니 보낼 곳을 씁니다. 보낼 곳은 대화가 다시 시작하면 바뀌므로 방금 읽은 목록의 것을 씁니다. name을 주면 그 작업 세션만.',
    { name: string },
    [],
  ],
].map(([name, description, properties, required]) => ({
  name,
  description,
  // Claude Code defers MCP tools behind tool search unless a tool asks to load upfront
  // (code.claude.com/docs/en/mcp, "Mark a tool to load upfront or stay deferred"); read is
  // the first call of most turns. Hosts that do not know the key ignore `_meta`.
  ...(name === 'read' ? { _meta: { 'anthropic/alwaysLoad': true } } : {}),
  inputSchema: {
    type: 'object',
    properties: {
      ...properties,
      conversation_id: { type: 'string', description: '호스트 연결 전용. 모델은 지정하지 않습니다.' },
      agent_id: { type: 'string', description: '호스트 연결 전용. 모델은 지정하지 않습니다.' },
    },
    required,
    additionalProperties: false,
  },
}));
// Project-level, not conversation-level: no conversation_id.
DEFINITIONS.push({
  name: 'setup',
  description:
    '프로젝트 첫 실행의 유일한 쓰기 도구. 사용자가 동의했을 때만 부릅니다. action=setup: 이 프로젝트에서 코어 지침을 켜고(다음 시작부터 시작·/clear·압축 때 들어감, 사본은 .head/core.md), 프로젝트 .claude/settings.json에 기본 포크를 켜는 env.CLAUDE_CODE_FORK_SUBAGENT="1"과 이 플러그인의 마켓(extraKnownMarketplaces, 자동 업데이트)·enabledPlugins를 더하고(다른 설정은 그대로, 이미 있으면 그대로) 초기설정을 끝남으로 기록한 뒤 코어 지침 본문을 돌려줍니다. 이 대화부터 그 지침을 따르세요. action=method_on: 사용자가 방법론 애드온(head-method)을 켜자고 했을 때 부릅니다. Claude Code는 프로젝트 .claude/settings.json의 enabledPlugins에 "head-method@head-agent-core": true를 더하고(다른 설정은 그대로, 이미 있으면 그대로, 다음 대화부터 켜짐), Codex·Antigravity는 설정을 바꾸지 않고 사용자에게 알릴 설치 명령을 돌려줍니다. 어느 앱이든 이 단계를 끝남으로 기록합니다. action=never_ask: 사용자가 다시 묻지 말라고 한 단계(step=setup, survey, method)를 기록합니다. action=survey_done: 프로젝트 조사를 끝남으로 기록합니다.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['setup', 'never_ask', 'survey_done', 'method_on'] },
      step: { type: 'string', enum: ['setup', 'survey', 'method'] },
    },
    required: ['action'],
    additionalProperties: false,
  },
});
const METHODS = { read: 'inspect' };
// readOnly: the host says this conversation is run by a program (a fork or worker started
// with claude -p); it may read but not write, like a task inside a conversation.
export function callTool(store, name, args, conversation_id, project, readOnly = false, host = 'claude') {
  const tool = DEFINITIONS.find((t) => t.name === name);
  if (!tool) throw new Error(`알 수 없는 도구: ${name}`);
  for (const [key, value] of Object.entries(args)) {
    const schema = tool.inputSchema.properties[key];
    if (
      !schema ||
      (schema.type === 'string'
        ? typeof value !== 'string'
        : schema.type === 'boolean'
          ? typeof value !== 'boolean'
          : schema.type === 'array'
            ? !Array.isArray(value) || value.some((v) => typeof v !== 'string')
            : !Number.isInteger(value)) ||
      (schema.enum && !schema.enum.includes(value)) ||
      (schema.minimum !== undefined && value < schema.minimum)
    )
      throw new Error(`유효하지 않은 인자: ${key}`);
  }
  for (const key of tool.inputSchema.required)
    if (!(key in args)) throw new Error(missing[name]?.[key] || `필수 인자: ${key}`);
  const { agent_id, ...rest } = args;
  // First-run setup writes project settings: the calling conversation does it, not a task inside it.
  if (name === 'setup') {
    if (agent_id || readOnly) throw new Error(FORK_WRITE_REFUSED);
    return setupTool(project, args, { host });
  }
  const writes = WRITES[name];
  if ((agent_id || readOnly) && (typeof writes === 'function' ? writes(rest) : writes))
    throw new Error(FORK_WRITE_REFUSED);
  return store[METHODS[name] || name]({ ...rest, conversation_id });
}
// project: the one project of this server (Claude: CLAUDE_PROJECT_DIR). projectOf(request):
// the project of each call, for a host that starts its server outside the project (Codex);
// options may then be a function of the project.
export const PROJECT_UNKNOWN =
  '이 대화의 프로젝트를 알 수 없습니다. 대화를 새로 시작하거나 다시 열어 주세요(시작할 때 프로젝트를 등록합니다).';
// unknownProject: what a call whose project is not known answers — text, or a function of the
// request (awaited) for a host that works out why (Codex: hosts/codex/trust.mjs).
// tools: a host's own tools beside these ([{definition, call({project, args, conversation_id,
// request}) → text}], awaited): Codex's send.
// agentOf(request): the task inside the conversation that makes this call, when the host names
// it on the call itself (Codex); it makes the call read-only like a host-filled agent_id.
// What was set right on the way (a broken record moved aside) goes with the answer.
const withNotices = (text) => [text, ...takeNotices()].filter(Boolean).join('\n\n');
export async function serve({
  project,
  projectOf,
  host,
  conversationOf,
  agentOf = () => null,
  options = {},
  readOnly = () => false,
  tools = [],
  unknownProject = PROJECT_UNKNOWN,
}) {
  const stores = new Map();
  const storeOf = (dir) => {
    if (!stores.has(dir))
      stores.set(dir, sessions(dir, { host, ...(typeof options === 'function' ? options(dir) : options) }));
    return stores.get(dir);
  };
  const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    if (request.id === undefined) continue;
    const { id, method, params = {} } = request;
    if (method === 'initialize')
      send({
        id,
        result: {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'head-context', version: VERSION },
          instructions: instructionsFor(host),
        },
      });
    else if (method === 'ping') send({ id, result: {} });
    else if (method === 'tools/list')
      send({ id, result: { tools: [...DEFINITIONS, ...tools.map((t) => t.definition)] } });
    else if (method === 'tools/call') {
      try {
        // An older Node starts this server (so the host keeps it) and answers every call with the reason.
        const problem = runtimeProblem();
        if (problem) throw new Error(problem);
        const dir = projectOf ? projectOf(request) : project;
        if (!dir)
          throw new Error(typeof unknownProject === 'function' ? await unknownProject(request) : unknownProject);
        const own = tools.find((t) => t.definition.name === params.name);
        const text = own
          ? await own.call({
              project: dir,
              args: params.arguments || {},
              conversation_id: conversationOf(request),
              request,
            })
          : callTool(
              storeOf(dir),
              params.name,
              params.arguments || {},
              conversationOf(request),
              dir,
              readOnly(request) || Boolean(agentOf(request)),
              host,
            );
        send({ id, result: { content: [{ type: 'text', text: withNotices(text) }] } });
      } catch (error) {
        send({ id, result: { isError: true, content: [{ type: 'text', text: withNotices(error.message) }] } });
      }
    } else send({ id, error: { code: -32601, message: 'Method not found' } });
  }
}
