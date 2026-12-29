import readline from 'node:readline';
import fs from 'node:fs';
import { sessions, CONTEXT_REQUIRED } from './sessions.mjs';
import { setupTool } from './project.mjs';
import { takeNotices } from './storage.mjs';
import { runtimeProblem } from './platform.mjs';
import { MAP_CHARS } from './graph.mjs';
export const INSTRUCTIONS = `Load the start-job skill first when starting work. Skip it for a brief one-off question or lookup, even when not connected to a work session.

Work Session
- What: a bundle of work that will be continued in the next conversation or keeps being used. Its purpose and settled criteria are in context.md. What the host calls a "session" is this conversation and is different from a work session.
- When: an unconnected conversation proposes one when the work looks continuing (start-job), not on a one-off question. The user decides whether to keep it; update working status in context.md in place, and change settled criteria only after user agreement.

Work Branch
- What: one piece of work with its own goal, inside a work session. Closing it merges it into the branch it was opened from (main if none) and returns this conversation there. Its document has the goal, problem, constraints and expected course.
- When: declare one (\`branch\` \`create\`) when starting aligned work that does not finish right away (start-job), or continue one in the loaded context. Goal reached: close it. Work outside the goal: declare another.

Save
- What: one record on a work branch or main, read by the conversation that continues this work next. What to leave is decided by what that conversation will need.
- When: leave one when a result or decision arises. Write file paths anywhere in a record as full paths starting with \`~/\`. Every save names its \`branch\` (null only for main) and \`files\` ([] only when none). \`next\`, \`recap\` and the living outline follow the save tool.
- Work files: when leaving work content as a file, put it at work/YYYY-MM/YYYY-MM-DD-<name>.md in the work session folder (the '작업 세션 폴더' line at the top of the working context); for several files, a folder of the same name. When handing off, set the result file path by this rule.

Read
- When: for current or past work (what was done, what was decided), use \`read\` before files and code: \`find\` with one or two words from the question, then \`recent\` if nothing matches. \`branch\`: this work branch (its line), or null for the whole session. A living outline that the context links is read first (start-job).

Todo
- What: work for a later date, kept on the work session. A work to-do stays on its work branch; the backlog (\`branch: null\`) is work not started. What this work does next goes in \`next\`.
- When: the user defers something or later work arises (\`todo add\`). One past its date is settled first: \`done\`, \`defer\` or \`drop\`.

Memory
- When: the user gives a standing correction to how you talk or work: follow the memory tool. Task criteria go in task docs.

Wiki
- When: only a large task without a product graph whose criteria interlock across several documents (start-job).

Other Conversations
- When: to pass a message to another conversation or know what it is doing, look at the list (\`conversations\`) first, and give its recipient as it is to this app's send tool.`;
// Per app: which of the app's own tools does what the shared instructions and the start-job
// skill describe in the app's terms. Each app gets the shared part and its own part only.
export const APP_INSTRUCTIONS = {
  antigravity: `Tools in this app (Antigravity)
- Record tools live on MCP server head-context_session via call_mcp_tool. Core calls:
  - read: {action: "find"|"recent"|"entry"|"map"|"overview"|"files"|"conversation"|"branch", query?, file?, id?, branch: "<name>"|null, name?, count?, limit?, all?}
  - list: {all?}
  - save: {summary, history, branch: "<name>"|null, files: ["~/..."], next?, recap?}
  - branch: {action: "create", branch, goal | ongoing, problem, output, input, course, constraints?}
  - todo: {action: "list"|"add"|"done"|"defer"|"drop", text?, due?, kind?, match?, reason?, name?, branch?}
- Sending: send(threadId: <recipient>, prompt).
- Delegate (new context): invoke_subagent (returns via send_message). Work to fork is delegated too, with the input it needs.
- Subcontract (a track of its own): the tf-manager skill.`,
  claude: `Tools in this app (Claude Code)
- Sending to another conversation: SendMessage(to: <recipient>)
- Fork (takes over this conversation's context; the same model, so not across apps): the Agent tool with subagent_type "fork". Work that needs the input held here, and work that fits either, is forked.
- Delegate (a new agent without this context): the Agent tool with another subagent_type. Put the output, the input it needs and the return format in prompt. It gets the project's CLAUDE.md and, if it is a defined role, its own instructions, not HEAD Core or this conversation; Explore, Plan and web-fetch get no CLAUDE.md, so write in the rules they need.
- Subcontract (a track with its own conversation): the tf-manager skill.`,
  codex: `Tools in this app (Codex)
- Sending to another conversation: this plugin's send(threadId: <recipient>, prompt). Codex's send_message_to_thread cannot send to Claude Code conversations, so use send for messages between conversations.
- Fork (takes over this conversation's context; the same model, so not across apps): spawn_agent with fork_turns "all", for work that needs the input held here or fits either.
- Delegate (a new agent without this context): spawn_agent with fork_turns "none". Output, input and return format go in message.
- Subcontract (a track of its own): the tf-manager skill.
- In the main conversation, handing work off is requested here: when start-job calls for a fork or for delegating, spawn it without a further request from the user, and collect its result with wait_agent before ending the turn.`,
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
const missing = {
  create: { context: CONTEXT_REQUIRED },
  read: {
    branch:
      '필수 인자: branch. 볼 작업 브랜치 이름을 주세요(그 브랜치와 상위·하위의 기록만 봅니다). 작업 세션 전체를 보려면 branch: null입니다.',
  },
  save: {
    branch:
      '필수 인자: branch. 기록할 작업 브랜치 이름을 주세요(없는 이름은 먼저 branch create로 선언합니다). 작업 브랜치 없이 메인에 남길 기록만 branch: null입니다. 기록하지 않았습니다.',
    files:
      '필수 인자: files. 이 기록이 참조하거나 고친 파일을 ~/ 전체 경로로 주세요. 없을 때만 []입니다. 기록하지 않았습니다.',
  },
};
// An argument a tool no longer takes, said with what to do instead.
const refused = {
  save: {
    goal: 'save는 goal을 받지 않습니다. 기록하지 않았습니다. 새 작업 브랜치는 branch(action: "create")로 선언하고, 이미 있는 브랜치면 goal을 빼고 다시 부르세요.',
  },
};
// Whether a value is of one JSON Schema type the tools use (arrays are lists of strings).
const IS = {
  string: (v) => typeof v === 'string',
  boolean: (v) => typeof v === 'boolean',
  null: (v) => v === null,
  array: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
  integer: (v) => Number.isInteger(v),
};
// Tools that change a record or a connection. A call made by a task running inside the
// conversation that called it (the host fills agent_id) may read but not write.
const WRITES = {
  load: true,
  create: true,
  save: true,
  branch: true,
  todo: (args) => args.action !== 'list',
  memory: (args) => args.action !== 'list',
  wiki: (args) => args.action !== 'read' && args.action !== 'pack',
};
export const FORK_WRITE_REFUSED =
  'This task does not write work records (read-only). Return the result and the conversation that called it will check and save it.';
// Said once to a task that runs inside the conversation that called it (the host's
// SubagentStart: a fork made with the Agent tool or a subagent). A copy that becomes a
// conversation of its own (a desktop side session) gets nothing and saves like any other.
export const SUBAGENT_NOTICE =
  'This task does one assigned piece of work inside the conversation that called it. Plan it first by the output asked for and the input you have, settle how to do it, and do the work yourself. At a decision that changes the result, stop and return that decision. The caller looks at several pieces of work at once and reads only what you return: give the output it asked for, and add, whenever there is any, what you decided on the way, guesses you did not check, facts that could overturn the conclusion, and how each number was counted. Leave out how it went and the test figures; where a file already holds them, give its path. The calling conversation checks the result and saves it. The work record tools (load, save, and so on) are read-only.';
export const DEFINITIONS = [
  [
    'list',
    'Reads the list of work sessions: name, the first sentence of context.md, the latest record summary of the work session, and the number of open work branches, in order of most recent record. Long lists are capped to the most recent sessions; pass `all: true` for all. The record map is `read map`.',
    { all: { type: 'boolean', description: 'Show every work session without the length cap.' } },
    [],
  ],
  [
    'load',
    'Loads a work session, connects this conversation to it, and returns the working context: context.md, the work branch of this conversation (its document, recent records and next), the other open work branches with their goals (on main, their next too), todos, the work branches this conversation went through, and the flow map (git-graph shape, newest on top). On a work branch, the todos and the map are those of its line (the branches above and below it) and the backlog; the rest is read with `read`. If `branch` is given, that work branch is continued (a closed one is reopened). `branch=main` works on main. If omitted, it is the work branch that was in use in this work session (the nearest open one above it when it was closed), or main the first time.',
    {
      name: string,
      branch: string,
      history_count: { type: 'integer', minimum: 0, default: 3 },
      map_limit: { type: 'integer', minimum: 0, default: 30, description: 'Maximum number of flow map lines. 0 is all.' },
    },
    [],
  ],
  [
    'create',
    'Creates a new work session and connects this conversation to its main. `context` (the purpose) is required; if it is missing or only whitespace, the session is not created and the call is refused. Existing files are not overwritten. `context` is the body of context.md. The first line is `# name`, and right below it write one sentence saying what this work session does (it goes into the work session list as it is). Below that, put only what has been decided among direction, premises, scope, and boundaries with other work sessions. Do not write progress, recent work, or file lists.',
    {
      name: string,
      context: {
        type: 'string',
        description: 'Required. The purpose and direction of this work session as decided with the user. If empty, the session is not created.',
      },
    },
    ['name', 'context'],
  ],
  [
    'save',
    'Leaves one record. The conversation that continues this work next reads it. `branch` says where, on every save: a work branch name, or null only when the record belongs to no work branch (main). This conversation moves there. The branch must be declared already (`branch` `create`): an unknown name is refused and nothing is written. A closed branch is reopened, an abandoned one is refused. `summary` is a one-line summary, and only this line appears in the flow map. `history` is the body. Give `next` as one line only when there is work to continue. `files` is required: every file this record depends on or changed, as full paths starting with `~/`; [] only when there is none. The plugin writes them into the record as a referenced-files line (참조파일), rewriting absolute paths under home and paths relative to the work session folder as `~/` paths. A path that is not found is left as written and reported in the answer. When writing a file in the body too, write the full `~/` path as a link ([name](path)) or in backticks (`path`). `read` find and files follow the referenced files and the files written this way. When the work maintains a living outline, update and reorganize that outline first, pass its `~/` path in `files` on every save so long-running work keeps it in view, and note changed sections in `history`. The working context shows the 3 most recent records of the current work branch with their bodies, the other work branches this conversation went through as one line each, and older records only in the flow map. Saving on a work branch without `next` requires `recap` (an overall summary of what was done on that work branch); that save closes the branch, merges it into the branch it was opened from (the nearest open one above, or main), and returns this conversation there. `next` and `recap` cannot be given together.',
    {
      summary: string,
      history: string,
      branch: {
        type: ['string', 'null'],
        description: 'Name of a declared work branch. null only when the record belongs to no work branch (main).',
      },
      next: string,
      recap: {
        type: 'string',
        description: 'Only for a save that closes a work branch (no `next`). An overall summary of what was done on that work branch.',
      },
      files: {
        type: 'array',
        items: string,
        description:
          'Every file this record depends on or changed. Full paths starting with `~/`. [] only when there is none.',
      },
    },
    ['summary', 'history', 'branch', 'files'],
  ],
  [
    'branch',
    'Handles work branches without leaving a record. `create` declares a work branch, and is the only way to open one: give `branch` (a short name that stands for the work), `problem`, and either `goal` or `ongoing`. The expected course is required too, with `goal` and with `ongoing`: `output`, `input` and `course`. On a track subcontracted to this conversation, `create` with `branch`, `output`, `words`, `unknown`, `exclusions` and `course` (it can be left out when the document has one) hands in this side\'s draft of the contract; the draft of the one who subcontracted it is shown from then on. `merge` writes the merged contract (the same four, and `differences`) and waits for that side to agree; called again after the agreement, it reopens it. `contract` shows where the contract stands, both drafts once both are in, the last merged one and the questions. `ask` leaves a `question` in the document, with `holds`, what is not built until it is answered. `save` is refused until the draft or a question is there. It writes the document of the branch (branches/<name>.md in the work session folder), places this conversation on the branch, and returns the document. The branch opens under the work branch of this conversation; `parent` (`main` for main) names another. Until the first save on it, the same call again replaces the declaration. After that the goal stays: work with a different goal is a different branch, so close this one (`save` with `recap`) or `abandon` it and declare the new one. The problem and constraints are edited in the document itself, as agreed with the user. An open branch without a document gets one by the same call from a conversation on it. A goal may be sent back with a reason; nothing is opened then, so rewrite it and call again. `attach` continues an existing work branch (another conversation may be on the same one). `abandon` stops, with `reason`, a work branch the user has given up, and leaves that on the branch it was opened from. Moving to another work branch leaves the branch you left open.',
    {
      action: { type: 'string', enum: ['create', 'attach', 'abandon', 'merge', 'contract', 'ask'] },
      branch: {
        type: 'string',
        description:
          'The name of the work branch: short, standing for the work. Letters (한글 too), digits and . _ - only, no spaces and no slash: join words with "-". A name with a space is refused and the whole call has to be sent again.',
      },
      parent: string,
      goal: {
        type: 'string',
        description:
          'The one event that ends this work, in one line: who will have done, decided or confirmed what (for example "the user settles which of the two payment flows to build"). Once it has happened it stays true. The line is read by itself, so it says what it is about without the other fields, and it names people and conversations by role ("the manager"). Addresses, what must be kept and what comes after the goal go in `constraints`.',
      },
      problem: { type: 'string', description: 'What does not work or is lacking now, in two or three lines.' },
      constraints: {
        type: 'string',
        description:
          'The scope to keep and what is already settled, a few lines: what is left to other work, what comes after the goal, the address to report to. Steps, findings and file lists go in the records (`save`).',
      },
      ongoing: {
        type: 'string',
        description:
          'Instead of `goal`, only for a standing duty the user has assigned with no end: what it keeps taking care of, quoting the user. Each piece of it that has an end is declared as its own branch under this one.',
      },
      output: {
        type: 'string',
        description:
          'What exists when this work is done, in plain sentences: what is handed over and what it has to satisfy. `goal` is the event that ends the work; this is the thing itself. With `ongoing`: what must stay true while the duty is held, and what is handed over each time (what, when, to whom).',
      },
      input: {
        type: 'string',
        description:
          "What the work starts from: the user's own words about it, quoted; the material to look at; and what is not known yet, with how each will be found out.",
      },
      course: {
        type: 'string',
        description:
          'How the work is likely to go, in plain sentences; not the answer itself. In what order, and what is done directly, subcontracted, forked or delegated. With `ongoing`: what sets the work off, what is looked at then, and what is passed up.',
      },
      words: {
        type: 'string',
        description:
          "Only for the contract of a subcontracted track: the user's own words this side rests the work on, quoted; not the manager's. \"없음\" when there are none.",
      },
      unknown: {
        type: 'string',
        description: 'Only for the contract: what is not known yet and how it will be found out; "없음" when nothing.',
      },
      exclusions: {
        type: 'string',
        description: 'Only for the contract: what could be taken as part of this work but is left out; "없음" when nothing.',
      },
      differences: {
        type: 'string',
        description:
          'Only for merge: what the two drafts say differently and how it was settled, and what only one of them had; "없음" when nothing. What was settled goes into the four fields themselves.',
      },
      question: { type: 'string', description: 'Only for ask: what is unclear, asked so that it can be answered by itself.' },
      holds: { type: 'string', description: 'Only for ask: the part that is not built until the answer comes.' },
      reason: string,
    },
    ['action'],
  ],
  [
    'read',
    `Reads records without changing the connection. \`branch\` is required: the name of the work branch to look at, normally the one this conversation is on (map, find and overview then hold its line only: main, the branches above it, itself and the branches below it, not the branches beside it), or null for the whole work session. Actions: overview (a look around: the same working context as when loading — the full context.md, open work branches with their goal and next, todos, the flow map, and the recent records — without connecting) / map (the flow map. Whatever \`limit\` is, only up to ${MAP_CHARS.toLocaleString('en-US')} characters are shown; beyond that the older side is cut and noted on the last line) / recent (recent bodies: of the work branch and of those above it up to where it was opened, or with null of the whole work session) / entry (the body of the record \`id\`. Give \`id\` as the short ID shown by find or the map, or as work-session/short-ID, as it is; a full ID, a time, and branch@time are also accepted. A time alone is narrowed by a \`branch\` name; otherwise \`branch\` narrows nothing here) / find (\`file\` is the records that point to that file. \`query\` is the records whose body contains all of the words separated by spaces, case-insensitive. The last line says how many more hits are off the line of \`branch\`. Without \`name\`, only the work session of this conversation is searched, and if nothing is there the number of hits in other work sessions is reported. Give the ID at the front of a result line as the \`id\` of entry; the indented lines below it are the matching passages) / files (the files pointed to by the record \`id\`, or by all the records of the work branch \`branch\`, and the files those files point to by link or backtick path, as a tree. \`depth\` 1–3, default 2, up to 50 files) / conversation (what one conversation left over every work session: the order it moved in, its work branches, its records. Without \`id\` or with \`current\` it is this conversation; otherwise \`id\` is a conversation ID or its beginning, with or without the app (\`claude:…\`). \`name\` narrows it to one work session) / branch (who worked where: with a \`branch\` name (\`main\` for main), the conversations that left records on that work branch and its own records; with null, every work branch and conversation of the work session; with \`all\`: true, \`branch\` null and no \`name\`, the whole project, also when not connected). \`name\` is another work session. \`map\` with a \`branch\` name also keeps the work branches this conversation went through. \`limit\` is the number of map lines or results (the default 30 is usually enough), 0 is all (for map, conversation, and branch, up to the ${MAP_CHARS.toLocaleString('en-US')}-character limit).`,
    {
      action: {
        type: 'string',
        enum: ['overview', 'map', 'recent', 'entry', 'find', 'files', 'conversation', 'branch'],
      },
      name: string,
      branch: {
        type: ['string', 'null'],
        description: 'Required. A work branch name (its line only), or null for the whole work session.',
      },
      all: { type: 'boolean', description: 'Only for branch: the whole project.' },
      limit: { type: 'integer', minimum: 0, default: 30 },
      count: { type: 'integer', minimum: 0, default: 5 },
      id: string,
      file: string,
      query: string,
      depth: { type: 'integer', minimum: 1, default: 2 },
    },
    ['action', 'branch'],
  ],
  [
    'todo',
    'The todos of a work session (todo.md): work for a later date. Two kinds: a work todo is on a work branch and is what is left of that work (what it waits for, a date to check, a follow-up); the backlog has no branch and is work not started yet. What is left on a branch that closes counts as backlog, and is a work todo again when the branch is reopened. `add` when the user puts something off or later work arises, `list` when the user asks about todos, `done` when it is finished. `add` needs `text`, `due` and `kind`. Write `text` with the task and its scope stated clearly so there is no misunderstanding later, quoting the original words of the user as evidence. Do not write as settled what the user has not decided. `due` (YYYY-MM-DD) is a real date from today on; convert a relative date. What this work does next goes in `next` of `save`, not here. `kind` is `auto_readonly` (read-only checking and judging that can be finished without asking the user, nothing beyond that) or `needs_decision` (the user decides). A work todo is refused while its branch has 5 open ones or one past its date; a backlog item, while the backlog has 12 open ones or one past its date. Neither blocks the other, and it is the same for another session given as `name`: settle those first. An item past its date is settled with `done`, `defer` (a later `due`, `reason` optional; how often and how long it was put off stays on the line) or `drop` (not to be done, `reason` required; the line stays in the file). While a work todo is past its date, a save that closes its branch is refused. `done`, `defer` and `drop` act only when `match` fits exactly one open item. `list` shows the ones that keep being put off first. Omitting `name` means the work session of this conversation.',
    {
      action: { type: 'string', enum: ['add', 'list', 'done', 'defer', 'drop'] },
      text: string,
      due: { type: 'string', description: 'YYYY-MM-DD. Required for add and defer.' },
      kind: { type: 'string', description: 'Required for add: auto_readonly or needs_decision.' },
      match: string,
      reason: { type: 'string', description: 'Why it is dropped (required for drop) or deferred.' },
      name: string,
      branch: {
        type: ['string', 'null'],
        description:
          'A work branch name, or null for the backlog. add: where it goes; omitted, the work branch of this conversation (the backlog on main or for another session). list, done, defer, drop: only those; omitted, all.',
      },
    },
    ['action'],
  ],
  [
    'memory',
    'Short permanent memory that goes in at start, compaction, /clear and load, so a new conversation does not repeat a mistake. Two layers: scope "session" (this work session\'s memory.md; 12 items, 2,500 characters, 300 per item) and scope "global" (the project\'s .head/memory.md; 8 items, 1,200 characters, 250 per item; empty is normal). Put in only what holds whatever the topic and a new conversation starting tomorrow would get wrong: the user\'s corrections of how you talk or work, and settled preferences. Do not put in the figures and criteria of a task (the `## 사용자 확정` section of its wiki, context.md, or the task\'s own canonical document), environment pitfalls and entry points to canonical files (the document they belong to), the work session\'s purpose or boundaries (context.md), general rules of conduct (instructions, skills), work not yet done (todo), the outline or progress of ongoing work (save), or code and policy structure. Items already there stay as they are. Writing: global only when the user has said so or approved it. Session: a standalone standing correction or settled preference is added at once with their words quoted in `evidence`; a critique of a draft, proposal, or wording under review goes into the revised draft first and is written once agreed; an item you inferred, and replacing or removing an item when full, after a one-line confirmation from the user. `add` needs `text` and `evidence` (the user\'s "words" with who said them, a `~/` path, or a record ID); the date is added. Over a limit the write is refused (Memory Full) with the current list; nothing is cut. `remove` takes `id`; removed IDs are not reused. To replace, remove then add. Every answer shows the current list and what is left. An item that disagrees with the user\'s current instruction, the project instructions, context.md or the actual code is stale: fix or remove it.',
    {
      action: { type: 'string', enum: ['add', 'remove', 'list'] },
      scope: {
        type: 'string',
        enum: ['session', 'global'],
        default: 'session',
        description: '"session" (default): this work session. "global": the whole project.',
      },
      text: string,
      evidence: string,
      id: { type: 'string', description: 'The item to remove, such as m3.' },
    },
    ['action'],
  ],
  [
    'wiki',
    'The documents of the wiki open for this work (a folder with root.md); `node` is a path in it without .md. `read`: one document with its state, the approved criteria it refers to, and what refers to it (default `root`). `pack`: the root, the documents above, `node`, and the criteria they refer to, as context for a new agent. `confirm`: seals the `## 사용자 확정` section after the user approved it; `basis` quotes the approval, `content` or `items` replaces the section; documents that depend on it are marked for review. `move`: renames `from` to `to` and fixes the links.',
    {
      action: { type: 'string', enum: ['read', 'pack', 'confirm', 'move'] },
      node: string,
      basis: string,
      content: string,
      items: { type: 'array', items: string },
      from: string,
      to: string,
    },
    ['action'],
  ],
  [
    'conversations',
    'A list for choosing the conversation to receive a message before passing it to another conversation. It shows live conversations as work session -> work branch -> conversation (conversations not attached to a work session separately), and attaches to each conversation its name, recipient, kind (person / fork·worker), last activity, and one line on what it is doing. A fork or worker appears only once, indented under the conversation that started it if that conversation is alive. What it is doing is, for a fork or worker, its assigned work; for a work branch, that name (the topic) and what the person last told it to do; and for main, the last save on main is attached. How to choose: 1) Choose a conversation under the work session and work branch (topic) that fits what is to be passed on. 2) If there are several in the same place, choose among the person conversations the one whose work fits and whose last activity is most recent. Send to a fork or worker only messages about the work that conversation was assigned. 3) If it still does not narrow down to one, do not send; show the candidates (work branch, name, what each is doing) to the user and have them choose. Do not send the same message to several conversations at once. To send, give the recipient in the list as it is to the send tool of this app ("Tools in this app" in the server instructions). Claude Code, Codex, and Antigravity conversations appear together in one list. A name (such as head-2b) can be the same for several conversations, so use the recipient. The recipient changes when a conversation restarts, so use the one from the list just read. If `name` is given, only that work session.',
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
      conversation_id: { type: 'string', description: 'For host connection only. The model does not set this.' },
      agent_id: { type: 'string', description: 'For host connection only. The model does not set this.' },
    },
    required,
    additionalProperties: false,
  },
}));
// Project-level, not conversation-level: no conversation_id.
DEFINITIONS.push({
  name: 'setup',
  description:
    'The only write tool of the first run of a project. Call it only when the user has agreed. action=setup: turns on the core instructions in this project (from the next start they go in at start, /clear, and compaction; the copy is .head/core.md), adds to the project .claude/settings.json env.CLAUDE_CODE_FORK_SUBAGENT="1", which turns on the default fork, and the marketplace of this plugin (extraKnownMarketplaces, auto-update) and enabledPlugins (other settings are left as they are; if already present, left as is), records the initial setup as done, and then returns the body of the core instructions. Follow those instructions from this conversation on. action=method_on: call it when the user has said to turn on the methodology add-on (head-method). On Claude Code it adds "head-method@head-agent-core": true to enabledPlugins in the project .claude/settings.json (other settings are left as they are; if already present, left as is; it turns on from the next conversation); on Codex and Antigravity it changes no settings and returns the install command to tell the user. On any app it records this step as done. action=never_ask: records a step (step=setup, survey, method) that the user has said not to ask about again. action=survey_done: records the project survey as done.',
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
// What a branch action of the contract takes, and the arguments only one of them does; create says itself what it left out.
const CONTRACT_TAKES = {
  merge: ['output', 'words', 'unknown', 'exclusions', 'differences'],
  ask: ['question', 'holds'],
  contract: [],
};
const unusedOf = ({ action, branch: _branch, conversation_id: _id, ...given }) =>
  Object.keys(given).filter((key) =>
    CONTRACT_TAKES[action] ? !CONTRACT_TAKES[action].includes(key) : ['differences', 'question', 'holds'].includes(key),
  );
// readOnly: the host says this conversation is run by a program (a fork or worker started
// with claude -p); it may read but not write, like a task inside a conversation.
export function callTool(store, name, args, conversation_id, project, readOnly = false, host = 'claude') {
  const tool = DEFINITIONS.find((t) => t.name === name);
  if (!tool) throw new Error(`알 수 없는 도구: ${name}`);
  for (const [key, value] of Object.entries(args)) {
    const schema = tool.inputSchema.properties[key];
    if (
      !schema ||
      ![].concat(schema.type).some((type) => IS[type](value)) ||
      (schema.enum && !schema.enum.includes(value)) ||
      (schema.minimum !== undefined && value < schema.minimum)
    )
      throw new Error(refused[name]?.[key] || `유효하지 않은 인자: ${key}`);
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
  const said = store[METHODS[name] || name]({ ...rest, conversation_id }),
    unused = name === 'branch' ? unusedOf(rest) : [];
  return unused.length ? `${said}\n\n${unused.join('·')}은 쓰지 않았습니다(branch ${rest.action}에서 받지 않는 칸입니다).` : said;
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
