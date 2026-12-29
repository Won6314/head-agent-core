---
name: start-job
description: Load before starting work. Skip for brief one-off questions or lookups, even when not connected to a work session. Aligns the problem, goal, and constraints with the user, uses existing records first, and decides the work session, work branch, the expected course, and who does each piece.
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
When loaded context or `context.md` already links a living outline (or the wiki root when one is open) for the active work, read that outline first to see the current structure, conclusions, and open gaps before drilling into leaf files or older logs. To find current or past work (what was done, what was decided), look first in the work session records with `read`: `read(action: find, branch: <this work branch>)` with one or two words from the question, and `read(action: recent, branch: <this work branch>)` if nothing matches. A branch name covers that branch with the ones above and below it; on main, or when it is not there, give `branch: null` for the whole work session. Look at files and code after that. For outside facts (pricing, external docs, service status), go straight to that source. In the project's materials, look for related content, decisions, and tools. If the project has a set starting point for investigation (such as a product graph), start there. Whether to read directly or hand it off, and how to check returned results, follow the `research` skill. Read what you found to confirm it is evidence that fits the current work before using it, and adapt it as much as needed. Build something new when nothing fits.

## 3. Align Problem, Goal, and Constraints
- Show the problem (what does not work or is lacking), the goal (what should become possible), and the constraints (what is already decided, the scope to keep) as short bullets and align them with the user. Write what is already agreed as agreed.
- If they are aligned but a conversation that falls under "First Message in an Unconnected Conversation" at the top is still not connected, propose a work session to keep the work in, as that section says.
- Plan before starting: what has to come out (output) and what has to go in (input). They show who can take each piece, and what comes back is compared with them.
- Work that finishes right away is done on the spot, without a work branch; its record goes to main (`branch: null`).
- Larger work is declared with `branch` (`create`): the aligned problem, the goal written as the one event that ends the work, the constraints, and the expected course (`output`, `input`, `course`): not the answer, but how the work is likely to go. The branch does not open while one of the three is empty. That opens the work branch and writes its document; `save` does not open one. Work with a different goal is declared as its own branch.
- A branch keeps its goal in force until the work ends. As the details of other long work pile up, the goal loses its hold on this context, so long work that would get in the way of reaching it is not taken onto the branch: end the branch or let it rest, then open a new one. A question or a short fix in between is done as it is. When the user gives such work directly, say that you will open a new branch for it, and open it.
- A standing duty (`ongoing`) has its expected course too. Its output is what must stay true while the duty is held, and what is handed over each time: what, when, to whom. Its course is what sets the work off, what is looked at then, and what is passed up. Work with an end that comes up under it opens a branch of its own.
- An assumption the result depends on is checked before anything is built on it; one that only the user can settle is asked.
- The course is settled by the conversation that does the work, and may turn out differently. When it changes so much that the next conversation would be misled, correct it in the document (the output of a subcontracted track changes through its contract). Only what changes the result goes to the user, or to the manager in a managed TF.
- When the user is to decide from a document you wrote, set apart at the top the part they decide from. Their approval covers only that part, so record it in those words. When a choice that changes the result comes up in the details below, bring it up and ask.
- Before a text with details goes to the user, delegate one question to a new agent: do the details contain a decision that changes the result and is not in the part the user reads? Move what it finds up, or take it out.

### Classify the Work Before Executing
After aligning the problem, goal, and constraints, and before touching anything, classify the nature of the work.
- **Exploration · quality research** (work where the way to build it or the passing quality bar is not yet known): do not go straight into the product change procedure. First set up the four below to validate the direction, then hand over to the main work.
  1. Scoring method: decide what will tell good from bad. For sensory or experiential quality, put candidate samples side by side and have a person judge.
  2. Two or three candidate approaches: set up approaches that differ from one another. If it is an open exploration where no one knows what will turn up, delegate separately to several agents as Section 2 of the `research` skill says.
  3. One entry check: give a new agent that does not know the preceding conversation the goal and the candidates, and have it check once whether there is a simpler alternative or a fatal pitfall.
  4. Cut-loss condition: decide in advance how far to go and what must have come out by then; if it has not, drop the direction.
- **Product · code change**: set the tier not by urgency but by the damage when it breaks and by structural complexity. Tier 0 simple (a change to 1–2 files unrelated to DB, money, permissions, or state transitions), Tier 1 standard (a regular feature, screen, or single API inside the existing structure), Tier 2 high-risk (DB schema, money, permissions, complex state transitions, or multiple modules or external integrations). After setting the tier, how to proceed follows the `development` skill.
- For tasks that are neither (documentation, synthesis, factual lookup), decide who does it by section 4.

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

## 4. Decide Who Does It
A conversation with the user, a manager, and a conversation on a track decide by the same three questions. A fork or an agent plans its one task, does it itself, and returns it in the format below.

**Must this context know the steps in between to judge?** Details that pile up here pull later judgment toward them, so only the steps a judgment rests on are kept here.
- Work whose steps are themselves what the judgment rests on is done **directly**: talking with the user; reading the original text of what the user will approve, or of SQL that will change a production database; writing records; reading the evidence a result cites.
- Work that finishes right away is done directly too: one value in a config, one short script, one check.
- Work of which only the output is needed is **handed off**. Research that an answer needs is such work, even in the middle of a conversation.
- Small checks that start leading from one to the next are handed off from there, as one piece to a fork. They become a track only when they have grown into work with stages and context of its own.
- When it is unclear whether to do something directly or to hand it off, hand it off.

**Does it come back in one output, or go on in stages and gather context of its own?** One agent given several stages fills up before the end, and leaves no records to resume from.
- Work in which one stage decides the next is **subcontracted**: open a track, and a dedicated conversation carries it from start to end (`tf-manager` skill).
- Every subcontract has a contract: output, input and exclusions, written by each side alone and then merged, so that a difference in understanding comes out before the work does (`tf-manager` skill, 「The Contract」). A fork, a new agent, and the user's work with this conversation have none.
- When everything this context was given is one such line, this context is the dedicated one. It forks or delegates each stage.
- A context that has subcontracted two or more pieces is their manager. It becomes one without waiting for permission, says in one line how the work was divided, and keeps to the overview.

**If it comes back at once, must the one doing it have the input held here, or must it not?**
- Work that needs the input held here is **forked**. A fork takes over this conversation as it is, including the direction it is already leaning in.
- Work that must not have it is **delegated** to a new agent that gets only the documents: development, review, and research in which several look for an answer without knowing of each other. A result made here is reviewed by a new agent, because a fork takes over the same thinking.
- Work that fits either is forked. Where this app's instructions say that work to fork is delegated, write down the input it needs and delegate it.
- Work the user will carry on in a separate conversation is a side fork (desktop).

**Product code follows `development`.** Tier 0 is fixed directly, and once the fix grows long the rest of it is forked. Tier 1 goes to Developer, Tier 2 goes to Coder after the plan review, and QA never uses a fork. A Developer or Coder has no authority to decide and comes back when something is missing; that return shows the gap in the documents. A fork would fill the gap from the conversation and pass over it.

### Handing It Off
- Which tool does each is in this app's instructions ("Tools in this app"). Where a cross-model tool is installed, delegate to a different model family when a distinct reasoning tendency or an independent view helps.
- A new agent may read primary sources (code, documents, data). What is left out is the long conversation before it and overturned drafts; the brief carries the confirmed outputs and the background it needs. Only in a task that extracts two sides separately and sets them against each other, write in the brief that the opposite side's output is not looked at during that task.
- For open-ended exploration (`research` Section 2), pass only the open questions rather than tentative outline slots, then reorganize the living outline when results return. For focused drafting, targeted lookup, or a settled section, pass the living outline path and the target section.
- The one who takes the work settles how to do it. At a decision that changes the result it stops and returns that decision.
- End every command that hands work off with this return format. The first line is always there; each of the others is written whenever there is something in it:
  ```
  Result: <the output that was asked for> · Evidence: <path or where it is>
  Needs a decision: <the choice that changes the result, where the work stopped>
  Decided on the way: <what was settled without asking>
  Not checked: <guesses>
  Could overturn this: <facts, constraints, exceptions, deviations from what was agreed>
  How counted: <for each number above>
  ```
- A worker that gets no start notice from this plugin (`quick_task`) is also told in the command: plan first by the output asked for and the input you have, settle how to do it, and do the work yourself (unless the tool says that worker may hand work on).
- Check returned work against the output that was asked for, by reading the evidence it points to. If the evidence is missing or does not match, ask the same fork or agent again. For product code, the `development` runtime-evidence and pre-deploy gates still apply.
- To learn more about how a finished fork reached its result, ask that fork again (fork the finished child with the question, where the host supports it).
