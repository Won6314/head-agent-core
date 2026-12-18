---
name: start-job
description: Load before starting any work, and on the first user message in any conversation not yet connected to a work session. Aligns problem, goal, and constraints with the user, checks prior records first, and selects the work session, work branch, and execution mode.
---

# Start Job

## First Message in an Unconnected Conversation
If the startup hook reported that this conversation is not connected to a work session, answer the user's first message and propose a work session to record ongoing work. The user decides whether to persist it.
- If the user asked a question, answer first and add the proposal as one line at the end.
- If the user assigned a task, state your one-line understanding of the goal and propose the work session.
- If a matching work session exists in `list`, suggest that name; otherwise propose a new name.
- Format: "○○를 하는 일로 이해했습니다. 다음 대화에서 이어 가거나 계속 쓸 일이면 '○○' 작업 세션으로 남기겠습니다."
- If the user accepts, `load` the existing session or `create` a new one with the confirmed purpose as `context`. Follow any user edits; if declined, continue without a work session.

## 1. Understand the Problem
Read the user's request and conversation to identify what is wrong, what outcome is desired, what is already decided, and what constraints hold. Clarify ambiguous intent or scope before proceeding. When multiple choices exist, ask only about choices that change the overall outcome (with a recommendation); decide the rest and report what you settled.

## 2. Check Existing Records First
When loaded context or `context.md` already links a living outline for the active work, read that outline first to see the current structure, conclusions, and open gaps before drilling into leaf files or older logs. To look up ongoing or past work (what was done or decided), start with `read` on session history: run `read(action: find)` with 1–2 keywords, and `read(action: recent)` if nothing matches. Inspect files and code next. For external facts (pricing, third-party docs, live service status), check the external source directly. Use the project's canonical starting index (such as a product graph) when available. Follow the `research` skill for whether to read directly or delegate and how to verify findings. Confirm retrieved material still matches current reality before relying on it, and build from scratch only when nothing suitable exists.

## 3. Align Problem, Goal, and Constraints
- Present concise bullets for **Problem** (what is broken or missing), **Goal** (what should become possible), and **Constraints** (existing decisions and boundaries) and confirm with the user. Keep already-agreed items as agreed.
- If the conversation is still unconnected to a work session after alignment, propose one per the section above.
- When starting work that will continue across turns or conversations, open a work branch and save the aligned problem, goal, and constraints as the first record. Skip opening a branch for brief one-off tasks.

### Classify the Work Before Executing
Before editing or building, classify the nature of the task:
- **Exploratory / Quality Research** (the method or acceptance bar is not yet known): do not jump straight into product implementation. Establish these four items first to validate direction:
  1. **Evaluation method**: how good vs bad will be judged (for experiential/subjective quality, place candidate samples side-by-side for human judgment).
  2. **2–3 distinct candidate approaches**: genuinely different directions; for open-ended exploration, delegate independently to multiple agents per `research` section 2.
  3. **One fresh-context pre-check (사전 검토)**: give the goal and candidates to a new agent with no prior conversation context to spot simpler alternatives or fatal pitfalls.
  4. **Stop/pivot criteria**: define upfront what failure signal will cause you to drop or pivot the direction.
- **Product / Code Change**: classify tier by failure blast radius and structural complexity (not urgency):
  - **Tier 0 (Simple)**: 1–2 files unrelated to DB, billing, permissions, or state transitions.
  - **Tier 1 (Standard)**: regular feature, screen, or single API inside existing structure.
  - **Tier 2 (High-risk)**: DB schema, billing/credits, permissions, complex state transitions, or cross-module/external integrations.
  - Proceed according to the `development` skill.
- For tasks that are neither (documentation, synthesis, factual lookup), choose the execution mode in section 4.

### Maintain a Living Outline for Evolving or Long-Running Deliverables
- **When to use** (by deliverable and task shape, independent of work-branch creation): establish a living outline whenever the work synthesizes two or more topics into a deliverable, spans multiple rounds of investigation or design, or accumulates decisions across a long-running effort.
  - **Skip** for brief Q&A, single factual lookups, `development` Tier-0 simple edits, and short 1–2 step chores (even on an open work branch).
  - **Reuse existing product canons**: when `PRD + graph patch + change plan` already govern a product change, follow the `product-planning` and `development` skills and use their top-level sections as the outline instead of creating a duplicate outline file.
- **Form and update loop**:
  - Organize by the deliverable's **subject/question tree** (not an action todo list) within ~1 screen: each section holds its title, current 1–2 sentence conclusion (or the question to answer if unresolved), status, and links to detail/evidence files.
  - Use the target document's own headings for a single-file deliverable; use a `README.md` index (`work/YYYY-MM/YYYY-MM-DD-<name>/README.md`, or `work/<topic>/README.md` when shared across branches in a long-running session) with linked sub-files as details grow.
  - Park untouched topics, unverified assumptions, and conflicting sources under **`Open Gaps`** rather than guessing prose upfront, and move overturned conclusions to **`Corrections`** so active sections keep only current valid values.
  - Establish the skeleton before expanding uncertain prose, update and reorganize the outline first whenever findings or decisions arrive, and pass the outline path in `files` on every `save` so long-running threads and future conversations always keep it in view.

## 4. Choose Execution Mode
Delegating keeps detailed execution out of this conversation's context, while the delegated context knows only what you pass it. Choose based on what knowledge the work requires and whether this conversation needs the fine-grained details afterward.

| Mode | When to use | Examples |
|---|---|---|
| Direct | Talking with the user; reading the sources a judgment rests on, including read-only commands you judge from and step-by-step diagnosis where each output picks the next step (running a tool to produce the deliverable the user asked for is execution, not reading, apart from the single run below); writing records; checking returned results by reading the evidence they cite. A single change whose exact content is already decided in this conversation, or one run of an existing tool, is done here: at that size a fork costs more time and tokens than it saves. | Reading the two configs a decision depends on; running `git log` to decide which change to trust; tracing why a job fails; saving a decision |
| Default Fork (subagent inheriting this conversation's context) | Any execution or change that uses decisions made in this thread, small or multi-step, where this conversation needs the result and its exceptions rather than the intermediate output. The fork stops and returns at any step that needs a decision not made in this thread (note: inherits current narrowing if this thread is already deep in details) | Writing and running a quick check script; running an operational command and reporting the outcome; updating multiple docs with agreed terms |
| Side Fork (desktop) | Work the user will continue interactively in parallel | Refining one feature of an agreed plan interactively with the user |
| Fresh Agent (new context; side conversation on desktop) | Needs unbiased judgment free from this thread's drift, or reading volume is too large: independent review, open-ended exploration (multiple independent agents), large-scale research, or work after this thread is already deep in details. Brief with goal, required inputs, constraints, and raw observations without your interpretation | Reviewing outputs against criteria; exploring unknown solutions independently; re-evaluating verification strategy after repeated fixes |

- Tool invocation syntax follows the host-specific section in MCP server instructions (`이 앱에서 부르는 도구` / Tools in this app). Default forks inherit the same model and stay inside the host app.
- Always delegate review of your own output to a fresh agent, never a fork (a fork inherits the same assumptions).
- Do not block agents from reading primary sources (code, docs, data); filter out long prior conversation history and discarded drafts (conversational bias) instead, passing confirmed artifacts and essential background. Restrict cross-visibility only in dual-blind tasks (such as pre-deploy independent diffing), and state that boundary explicitly in the brief.
- When unsure whether to build/review directly or delegate, delegate. Keep this conversation focused on agreements and packaged results; follow `research` for reading evidence.
- Product code follows `development`: Tier 1/2 go to fresh agents and QA never uses a fork; Tier 0 edits follow the same rule as other changes (a single decided edit here, otherwise a default fork), and `development` Sections 6 and 8 still apply. The default fork covers every other execution.
- Tell every fork to stop and return at any step that needs a decision not made in this thread, listing it under "Could change the decision", instead of guessing and continuing.
- End every fork command with this return format, and require it from fresh agents too:
  ```
  Result: <one line> · Output: <path>
  Could change the decision: <deviations from what was agreed / assumptions made / items not verified / exceptions> — or "none"
  Evidence: <file:line, commands run, logs>
  ```
  Check returned work by reading the evidence it cites. If the evidence is missing or does not match, ask that fork again. For product code, the `development` runtime-evidence and pre-deploy gates still apply.
- To learn more about how a finished fork reached its result, ask that fork again (fork the finished child with the question, where the host supports it) instead of reading its raw log or redoing the work here.
- For open-ended exploration (`research` Section 2), pass only the open questions rather than tentative outline slots so agents can surface new dimensions, then reorganize the living outline when results return. Pass the living outline path and target section when delegating focused drafting, targeted lookup, or implementation of a settled section.
