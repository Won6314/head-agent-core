import readline from 'node:readline';
import fs from 'node:fs';
import { sessions, CONTEXT_REQUIRED } from './sessions.mjs';
import { setupTool } from './project.mjs';
import { takeNotices } from './storage.mjs';
import { runtimeProblem } from './platform.mjs';
import { MAP_CHARS } from './graph.mjs';
export const INSTRUCTIONS = `Load the start-job skill before starting any work, and on the first user message in any conversation that started without a work session.

Work Session
- What: a persistent container for work that continues across conversations. Its purpose lives in context.md. A host's "session" is just this conversation and differs from a work session.
- When: if the startup hook reports this conversation is unconnected, answer the first message and propose a work session to persist the work. Pick a matching name from \`list\` or propose a new one. The user decides whether to persist; if accepted, \`load\` or \`create\` it. Edit context.md only after user agreement.

Work Branch
- What: a scoped piece of work opened and closed inside a work session. Multiple branches can stay open concurrently; closing merges into main.
- When: open one when starting work that will continue after aligning problem, goal, and constraints. Skip for brief one-off tasks. Resume an existing open branch from loaded context when applicable.

Save
- What: one log entry on the active work branch so a future conversation knows what was done and decided. Record whatever that next conversation needs.
- When: save whenever a result or decision is reached. Include \`next\` if work continues; omit \`next\` and provide \`recap\` when done to close and merge the branch into main.
- Referenced files: pass files the record depends on via \`save\`'s \`files\` parameter using full \`~/\` paths, and cite them in the body with markdown links or backticks so \`read\` can trace them.
- Work files: place artifacts under \`<work-session-folder>/work/YYYY-MM/YYYY-MM-DD-<name>.md\` (or a same-named folder for multiple files). Move growing work to \`work/<topic>/\` and update record paths. Never place files inside \`work/<work-branch-name>/\` (reserved for branch \`history.md\`), and keep topic folder names distinct from work branch names. Pass target paths following this rule to forks and agents.
- Living outline: when the work maintains a living outline (single-doc skeleton or \`work/.../README.md\` index), update and reorganize that outline first (current conclusions, open gaps, and corrections) before calling \`save\` or starting the next sub-task, include the outline's \`~/\` path in \`save\`'s \`files\` every time so long-running work keeps it in the 3 latest entries, and note updated sections in \`history\`.

Read
- What: inspect work session history without changing connections (\`read\`).
- When: if loaded context or \`context.md\` links a living outline for the active work, read that outline first and drill down to the needed section; otherwise, to look up current or past work (what was done or decided), start with \`read\`: \`read(action: find)\` with 1–2 keywords, then \`read(action: recent)\` if nothing matches. Inspect files and code afterward. Check external facts (pricing, third-party docs, live service status) directly at their source.

Todo
- What: deferred tasks stored on the work session that persist after branches close.
- When: add when the user defers work (\`todo add\`); mark complete when done (\`todo done\`).

Other Conversations
- What: live conversations in this project and each one's work session and work branch.
- When: check \`conversations\` first before messaging another conversation or checking what it is doing. Pass the listed recipient address verbatim to this app's messaging tool.`;
// Per app: which of the app's own tools does what the shared instructions and the start-job
// skill describe in the app's terms. Each app gets the shared part and its own part only.
export const APP_INSTRUCTIONS = {
  antigravity: `Tools in this app (Antigravity)
- Call session history tools on the \`head-context_session\` MCP server via \`call_mcp_tool\`.
- Message another conversation: use this plugin's \`send(threadId: <recipient>, prompt)\`. Delivery is \`started\` (immediately wakes a live ACP thread or wake-registered CLI thread) or \`queued\` (delivered on next input — unregistered CLI threads and desktop app).
- Default fork (subagent inheriting this conversation's context): \`swarm\` with \`action: "add"\`, \`fork: "coordinator"\`, and the fork command with its return format in \`brief\`; wait for the reply within the same turn (\`schedule\`, then \`read_board\`). Runs on the same model inside this app. The swarm fork has file and command tools but no MCP servers, so keep MCP-dependent work in this conversation or give it to a fresh agent.`,
  claude: `Tools in this app (Claude Code)
- Message another conversation: \`SendMessage(to: <recipient>)\`
- Default fork (subagent inheriting this conversation's context): Agent tool with \`subagent_type "fork"\`. Runs on the same model inside this app.
- Fresh agent (subagent with a clean context): Agent tool with another \`subagent_type\`, passing the brief in \`prompt\`.`,
  codex: `Tools in this app (Codex)
- Message another conversation: use this plugin's \`send(threadId: <recipient>, prompt)\`. Codex's \`send_message_to_thread\` cannot reach Claude Code threads, so always use \`send\`.
- Default fork (subagent inheriting this conversation's context): \`spawn_agent\` with \`fork_turns "all"\` (default). Runs on the same model inside this app.
- Fresh agent (subagent with a clean context): \`spawn_agent\` with \`fork_turns "none"\`, passing the brief in \`message\`.`,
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
  'This sub-task has read-only access to session history. Return your result so the calling conversation can review and save it.';
// Said once to a task that runs inside the conversation that called it (the host's
// SubagentStart: a fork made with the Agent tool or a subagent). A copy that becomes a
// conversation of its own (a desktop side session) gets nothing and saves like any other.
export const SUBAGENT_NOTICE =
  'This task handles one scoped assignment inside the calling conversation. Return your result when finished; the calling conversation reviews and saves it. Session history tools (load, save, etc.) are read-only here.';
export const DEFINITIONS = [
  [
    'list',
    'List work sessions sorted by recent activity: name, first sentence of context.md, latest main summary, and open branch count. Use `read map` for the full flow graph.',
    {},
    [],
  ],
  [
    'load',
    'Load a work session, attach this conversation, and return its working context: context.md, active branch (recent entries and next step), open branches, todos, and flow map (git-graph style, newest on top). Pass `branch` to attach/reopen a branch (`branch=main` for main); omit to resume the session default or main.',
    {
      name: string,
      branch: string,
      history_count: { type: 'integer', minimum: 0, default: 3 },
      map_limit: { type: 'integer', minimum: 0, default: 30, description: 'Max flow map lines. 0 for all.' },
    },
    [],
  ],
  [
    'create',
    'Create a new work session and attach this conversation to its main branch. `context` (the purpose) is required; empty values are rejected and existing sessions are never overwritten. Write `context` as context.md: `# name` on line 1, one-sentence purpose right below (shown in session list), followed only by agreed direction, premises, scope, and boundaries. Do not put progress logs, recent work, or file lists in context.md.',
    {
      name: string,
      context: {
        type: 'string',
        description: 'Required. Agreed purpose and direction of this work session.',
      },
    },
    ['name', 'context'],
  ],
  [
    'save',
    'Append one log entry to the active work branch (or main) for future conversations. `summary` is a single-line summary shown in the flow map; `history` is the body; `next` is a single-line next step when continuing. Pass dependent files in `files` as full `~/` paths (normalized automatically; missing paths are flagged) and reference them in `history` via markdown links or backticks so `read` find/files can trace them. When the work maintains a living outline, update and reorganize that outline first, pass its `~/` path in `files` on every save so long-running work keeps it in view, and note changed sections in `history`. Context shows the 3 latest branch entries in full and older ones as map lines. Omitting `next` on a work branch requires `recap` (full summary of the branch) and closes/merges the branch into main (`next` and `recap` are mutually exclusive).',
    {
      summary: string,
      history: string,
      next: string,
      recap: {
        type: 'string',
        description: 'Required only when closing a work branch (no `next`). Overall summary of the branch.',
      },
      files: {
        type: 'array',
        items: string,
        description: 'Files this record depends on as full `~/` paths. Omit if none.',
      },
    },
    ['summary', 'history'],
  ],
  [
    'branch',
    'Manage work branches. `create` opens a new branch with a short descriptive `branch` name and attaches this conversation (`parent` defaults to current branch or main). `attach` joins an existing branch (multiple conversations may share it). `abandon` cancels a dropped branch with `reason`. Switching branches leaves the previous branch open.',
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
    `Read session records without changing attachments: overview (full context snapshot without attaching) / map (flow map, capped at ${MAP_CHARS.toLocaleString('en-US')} chars, trimming oldest entries with a footer note) / recent (latest entry bodies) / entry (full body for \`id\`; accepts short ID or \`session/shortID\` from find/map, full ID, timestamp, or \`branch@timestamp\`) / find (\`file\` matches records citing that file; \`query\` matches records containing all whitespace-separated words case-insensitively — searches current session by default and reports hit counts in other sessions if empty; returns short IDs and matching excerpts) / files (tree of files referenced by \`id\` or \`branch\` records and links inside them, depth 1–3, default 2, max 50 files). Optional \`name\` selects another work session, \`branch\` filters by branch (including parent), \`limit\` caps map/result rows (default 30, 0 for all up to char cap).`,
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
    'Manage work session todos (todo.md). Use `add` when the user defers work, `list` to inspect, and `done` when completed. In `add`, write clear scope in `text` quoting user wording as evidence without marking undecided items as decided, and convert relative dates into `due` (YYYY-MM-DD). `done` closes an item only when `match` uniquely matches one open todo. Omit `name` for the current work session.',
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
    'List live conversations across Claude Code, Codex, and Antigravity grouped by work session -> work branch -> conversation (unattached listed separately), showing name, recipient address, kind (person vs worker/sub-task), last activity, and current task summary. Selection rules: (1) pick the conversation matching the target work session and branch; (2) if multiple, prefer the most recently active person conversation matching the topic (message workers only about their assigned task); (3) if still ambiguous, ask the user instead of broadcasting. Pass the recipient address from a fresh listing (names like head-2b can collide and addresses change on restart) to this app\'s messaging tool (see "Tools in this app"). Optional `name` filters to one work session.',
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
      conversation_id: { type: 'string', description: 'Host-injected only. Do not set.' },
      agent_id: { type: 'string', description: 'Host-injected only. Do not set.' },
    },
    required,
    additionalProperties: false,
  },
}));
// Project-level, not conversation-level: no conversation_id.
DEFINITIONS.push({
  name: 'setup',
  description:
    'The only write tool during project first-run setup; call only after user consent. action=setup enables HEAD Core in this project (injected on start/clear/compact, copied to .head/core.md), adds env.CLAUDE_CODE_FORK_SUBAGENT="1", extraKnownMarketplaces, and enabledPlugins to .claude/settings.json without clobbering existing keys, marks setup done, and returns the Core body. action=method_on enables the head-method addon (updates .claude/settings.json on Claude Code; returns install command on Codex/Antigravity). action=never_ask records declined prompts (step=setup|survey|method). action=survey_done marks project survey complete.',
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
