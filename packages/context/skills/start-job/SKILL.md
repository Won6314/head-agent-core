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
To look up ongoing or past work (what was done or decided), start with `read` on session history: run `read(action: find)` with 1–2 keywords, and `read(action: recent)` if nothing matches. Inspect files and code next. For external facts (pricing, third-party docs, live service status), check the external source directly. Use the project's canonical starting index (such as a product graph) when available. Follow the `research` skill for whether to read directly or delegate and how to verify findings. Confirm retrieved material still matches current reality before relying on it, and build from scratch only when nothing suitable exists.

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
- For tasks that are neither (documentation cleanup, factual lookup), choose the execution mode in section 4.

## 4. Choose Execution Mode
Delegating keeps detailed execution out of this conversation's context, while the delegated context knows only what you pass it. Choose based on what knowledge the work requires and whether this conversation needs the fine-grained details afterward.

| Mode | When to use | Examples |
|---|---|---|
| Direct | Quick to do here, and this conversation directly uses the details for judgment | Editing one file with agreed copy; verifying one fact while aligning goals |
| Default Fork (subagent inheriting this conversation's context) | Needs decisions made in this thread, finishes in one shot, and only the result is needed (note: inherits current narrowing if this thread is already deep in details) | Implementing an agreed design with tests; updating multiple docs with agreed terms |
| Side Fork (desktop) | Work the user will continue interactively in parallel | Refining one feature of an agreed plan interactively with the user |
| Fresh Agent (new context; side conversation on desktop) | Needs unbiased judgment free from this thread's drift, or reading volume is too large: independent review, open-ended exploration (multiple independent agents), large-scale research, or work after this thread is already deep in details. Brief with goal, required inputs, constraints, and raw observations without your interpretation | Reviewing outputs against criteria; exploring unknown solutions independently; re-evaluating verification strategy after repeated fixes |

- Tool invocation syntax follows the host-specific section in MCP server instructions (`이 앱에서 부르는 도구` / Tools in this app). Default forks inherit the same model and stay inside the host app.
- Always delegate review of your own output to a fresh agent, never a fork (a fork inherits the same assumptions).
- Do not block agents from reading primary sources (code, docs, data); filter out long prior conversation history and discarded drafts (conversational bias) instead, passing confirmed artifacts and essential background. Restrict cross-visibility only in dual-blind tasks (such as pre-deploy independent diffing), and state that boundary explicitly in the brief.
- When unsure whether to build/review directly or delegate, delegate. Keep this conversation focused on agreements and packaged results; follow `research` for reading evidence.
- Require delegated work to return the outcome plus anything that could change upstream decisions (constraints, exceptions, uncertainties) and source locations. Always verify returned work against the primary evidence or runtime proof.
