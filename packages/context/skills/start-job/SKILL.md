---
name: start-job
description: Load before starting work. Skip for brief one-off questions or lookups, even when not connected to a work session. Aligns the problem, goal, and constraints with the user, uses existing records first, and decides the work session, work branch, and how to proceed.
---

# Start Job

## First Message in an Unconnected Conversation
If at startup you were told this conversation is not connected to a work session, propose a work session when the request looks like work to be continued (skip `start-job` and `list` for brief one-off questions or lookups; propose on a later turn if it grows into continuing work). Whether the work is to be continued is for the user to decide.
- If it is a question that looks likely to continue, answer first and attach the proposal as one line at the end.
- If it assigns work, state the purpose as you understood it in one line and propose.
- Only when proposing a work session, check `list` — if a work session fits, give that name; if none does, give a new name.
- Form: "○○를 하는 일로 이해했습니다. 다음 대화에서 이어 가거나 계속 쓸 일이면 '○○' 작업 세션으로 남기겠습니다."
- If the user accepts, load that work session. If it is a new name, create it with the confirmed purpose written as `context`. If the user corrects the proposed name or purpose, confirm the revised wording before creating or writing it. If the user does not accept, continue without a work session.

## 1. Understand the Problem
Read the user's request and the conversation and work out what the problem is and what result is wanted. Also check what is already decided and the constraints to keep. If the meaning or scope is not clear, ask. When there are several things to choose, ask only about those that change the result, with a recommendation; decide the rest and report them.

## 2. Check Existing Records First
When loaded context or `context.md` already links a living outline (or the wiki root when one is open) for the active work, read that outline first to see the current structure, conclusions, and open gaps before drilling into leaf files or older logs. To find current or past work (what was done, what was decided), look first in the work session records with `read`: `read(action: find, branch: <this work branch>)` with one or two words from the question, and `read(action: recent, branch: <this work branch>)` if nothing matches. A branch name covers that branch with the ones above and below it; on main, or when it is not there, give `branch: null` for the whole work session. Look at files and code after that. For outside facts (pricing, external docs, service status), go straight to that source. In the project's materials, look for related content, decisions, and tools. If the project has a set starting point for investigation (such as a product graph), start there. Whether to read directly or delegate, and how to check returned results, follow the `research` skill. Read what you found to confirm it is evidence that fits the current work before using it, and adapt it as much as needed. Build something new when nothing fits.

## 3. Align Problem, Goal, and Constraints
- Show the problem (what does not work or is lacking), the goal (what should become possible), and the constraints (what is already decided, the scope to keep) as short bullets and align them with the user. Write what is already agreed as agreed.
- If they are aligned but a conversation that falls under "First Message in an Unconnected Conversation" at the top is still not connected, propose a work session to keep the work in, as that section says.
- When starting the aligned work, if it is work to be continued, declare it with `branch` (`create`): the aligned problem, the goal written as the one event that ends the work, and the constraints. That opens the work branch and writes its document; `save` does not open one. Work with a different goal is declared as its own branch. If it is work that ends quickly, a work branch need not be opened, and its record goes to main (`branch: null`).

### Classify the Work Before Executing
After aligning the problem, goal, and constraints, and before touching anything, classify the nature of the work.
- **Exploration · quality research** (work where the way to build it or the passing quality bar is not yet known): do not go straight into the product change procedure. First set up the four below to validate the direction, then hand over to the main work.
  1. Scoring method: decide what will tell good from bad. For sensory or experiential quality, put candidate samples side by side and have a person judge.
  2. Two or three candidate approaches: set up approaches that differ from one another. If it is an open exploration where no one knows what will turn up, delegate separately to several agents as Section 2 of the `research` skill says.
  3. One entry check: give a new agent that does not know the preceding conversation the goal and the candidates, and have it check once whether there is a simpler alternative or a fatal pitfall.
  4. Cut-loss condition: decide in advance how far to go and what must have come out by then; if it has not, drop the direction.
- **Product · code change**: set the tier not by urgency but by the damage when it breaks and by structural complexity. Tier 0 simple (a change to 1–2 files unrelated to DB, money, permissions, or state transitions), Tier 1 standard (a regular feature, screen, or single API inside the existing structure), Tier 2 high-risk (DB schema, money, permissions, complex state transitions, or multiple modules or external integrations). After setting the tier, how to proceed follows the `development` skill.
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
- **Open a wiki instead of one outline page** when the work is large, several documents hold criteria that depend on each other, and no product graph or PRD already holds them. Create `wiki/root.md` in the work session folder, or `wiki/<task>/root.md` with `branch: <work branch>` in its front matter for one task of a standing session. Keep the root to about 1,800 characters: goal, scope, settled criteria, a map of `[[node]]` links, and open problems. Define each fact in one document and point to it with `[[node]]`. Record what the user settled with `wiki confirm`, upper criteria before the documents that depend on them. When a document is marked for review and nothing in it changes, note the date and conclusion in it; that clears the mark. Give a new agent its context with `wiki pack`.

## 4. Choose Execution Mode
When work is delegated, this conversation is not filled with that work's details. In return, the side that takes it knows only as much as it was given.
So choose by "what knowledge does this work need" and "will this conversation use those details again".

| Mode | When to use | Examples |
|---|---|---|
| Direct | Talking with the user; reading the sources a judgment rests on, including read-only commands you judge from and step-by-step diagnosis where each output picks the next step; writing records; checking returned results by reading the evidence they cite. Executions that finish in a few commands with a compact result, including small edits and running a script, are done here too. | Reading the two configs a decision depends on; running `git log` to decide which change to trust; tracing why a job fails; saving a decision; fixing one value in a config; running a short aggregation script and reading its table |
| Default Fork (subagent inheriting this conversation's context) | A subagent that takes over this conversation's context, so it can use decisions made in this thread without a brief. It stops and returns at any step that needs a decision not made in this thread (note: inherits current narrowing if this thread is already deep in details). When to prefer it for an execution is in this app's instructions ("Tools in this app"). | Applying rules agreed in this thread across many files |
| Side Fork (desktop) | Work the user will carry on by continuing a separate conversation | Refining one feature of an agreed plan separately with the user |
| Agent (calling a subagent with a new context; on desktop, a new side conversation) | An answer not pulled toward this conversation's context is needed, or there is too much material to read directly. Independent review, exploration where no one knows what will turn up (delegated separately to several), research over a large volume of material, and work after this conversation has gone deep into details. The brief carries the goal, the needed material, the constraints, and observations with no interpretation attached | Reviewing a produced result against a rubric. Having several agents separately look for a way to build or a solution. Re-examining the verification method itself after the same correction has been made several times |

- How to call them (which tool gets what) follows this app's instructions ("Tools in this app"). In a default fork the same model takes over this conversation, so it does not cross apps.
- **Agent (one-off subagent with a new context)**: default to this app's built-in subagent tool (see "Tools in this app" in the server instructions) for bounded searches, summary surveys with source locations, independent reviews, and decided single-slice implementations. Where a cross-model tool is installed, use a different model family when distinct reasoning tendencies or an independent perspective on the same context help (such as multi-model blind exploration or cross-family critique).
- **Managed TF (manager + persistent member conversations)**: when a large effort splits into multiple continuing tracks that each run through several stages (investigation -> design -> implementation/verification) and accumulate their own context, autonomously open a managed TF (`tf-manager` skill), assign each track to a member conversation (which uses subagents inside its own track), and close finished members autonomously while gathering user-level decisions at checkpoints.
- Review of a result you made yourself is delegated to an agent, not a fork, because a fork takes over the same thinking.
- When delegating to an agent, do not block it from reading primary sources (code, documents, data). What is filtered out is the preceding stage's long conversation and overturned drafts (conversation bias); the brief carries only the confirmed outputs and the needed background summary. Only in a task that extracts two sides separately and sets them against each other (such as two-sided independent extraction, or pre-deploy change analysis), write in the brief the condition that the opposite side's output is not looked at during that task.
- When it is unclear whether to build or review directly or to delegate, delegate. This conversation keeps what was agreed and the results returned. Reading the facts a judgment will use follows the `research` skill.
- Product code follows `development`: Tier 1/2 go to fresh agents and QA never uses a fork; Tier 0 edits follow the same rule as other executions (here when compact), and `development` Sections 6 and 8 still apply. Other executions follow the table above.
- Tell every fork to stop and return at any step that needs a decision not made in this thread, listing it under "Could change the decision", instead of guessing and continuing.
- End every fork command with this return format, and require it from fresh agents too. Add the second line only when there is something in it:
  ```
  Result: <one line> · Output: <path or where the evidence is>
  Could change the decision: <constraints found / deviations from what was agreed / assumptions made / items not verified / exceptions>
  ```
  Check returned work by reading the evidence it points to. If the evidence is missing or does not match, ask that fork again. For product code, the `development` runtime-evidence and pre-deploy gates still apply.
- To learn more about how a finished fork reached its result, ask that fork again (fork the finished child with the question, where the host supports it) instead of reading its raw log or redoing the work here.
- For open-ended exploration (`research` Section 2), pass only the open questions rather than tentative outline slots so agents can surface new dimensions, then reorganize the living outline when results return. Pass the living outline path and target section when delegating focused drafting, targeted lookup, or implementation of a settled section.
