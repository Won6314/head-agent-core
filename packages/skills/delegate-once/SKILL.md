---
name: delegate-once
description: >
  One-shot delegation of one decided kind of work. Investigation, design, implementation, and review are separate assignments; HEAD receives the result and decides the next task. The worker gets the necessary context and returns only the assigned result.
---

# Delegate Once

Use this workflow only after HEAD has directly established and retained the whole-outcome context and selected one decided kind of work. Choose a fresh agent or fork using [start-job](../../context/skills/start-job/SKILL.md); a bounded result alone is not a reason to fork.

## Choosing the Worker

Choose by how much HEAD has already decided and how costly it is when the worker fills a gap wrongly.

| When | Worker | What it gets |
|---|---|---|
| The decision or criteria are fully set, and a wrongly filled gap is costly | Tight: `coder`, `investigator`, `reviewer`, `evaluator`, and a project's dedicated auditor such as `db_event_auditor` | One decided task. It returns a gap instead of filling it. |
| The direction is set, and details the worker settles are caught by review or execution evidence | Loose: `developer`, `designer` | One kind of work with room to settle details inside the brief. |
| A whole result that HEAD cannot cut into decided pieces in advance | Loosest: `head` worker | One result. It investigates, judges, and may delegate one level down. |

Among the tight workers that judge, choose by what is looked at:

- `reviewer` compares a change (a plan, code, a release candidate) with the confirmed canon and returns pass or revise. This includes the pre-release code-only change summary and the comparison table, as separate runs.
- Where the project has a dedicated auditor for part of a change (`db_event_auditor`: storage schema and instrumentation events, pass or block), that part goes to the auditor and `reviewer` judges the rest.
- `evaluator` measures the quality of an output (AI replies, characters, screens and screenshots, content) against a rubric, from the supplied packet only, and returns scores or paired comparisons. Options are compared here when a rubric exists; without one, the question goes to a `head` worker.

Between `developer` and `coder`, the risk tiers of the head-method [development skill](../../method/skills/development/SKILL.md), section 7, decide.

## One Kind of Work per Delegation

- Give each tight or loose worker one kind of work: investigation, design, implementation, or review. Give a `head` worker one whole result with its acceptance boundary; it sequences the kinds of work inside that result itself.
- If investigation is needed, delegate only investigation and have the findings returned.
- Whether to delegate an investigation, and whether to one worker or several independent ones, follows the [research skill](../../context/skills/research/SKILL.md).
- When delegating investigation, have each finding returned with the location it was read from (file:line, page and paragraph).
- HEAD reviews the findings, decides what to change and how, then delegates implementation separately.
- If the assigned work requires a new decision, the worker returns the findings and decision needed to HEAD instead of proceeding to the next stage.

A tight or loose worker performs one decided task. It does not choose and execute the next task.

## Entry Contract

Before delegation, HEAD knows:

1. why the result is needed and its exact real consumer;
2. the required observable output or state and acceptance boundary;
3. the authoritative inputs, locked boundaries (confirmed purpose and scope), and revisable defaults (details set for the current step);
4. the mutation and preservation boundaries;
5. the representative proof that will demonstrate the consumed result.

Local source inspection begins only inside this bounded result. Parent understanding, product or policy judgment, and integration decisions remain with HEAD.

## Slice And Dispatch

1. Select an owner for the single assigned kind of work, and distinguish its starting context:
   - **Context fork:** It is yourself with the source context. State only a clear goal; do not restate the background it already holds. `context_run` adds the `[forked]` marker automatically. This is a task to perform, not text to comment on. Do not fork `current` to review work you just produced. The Entry Contract is what HEAD must know, not a checklist to repeat in the prompt.
   - **Fresh worker:** Supply the context it lacks: required output, authoritative inputs, locked boundaries, revisable defaults, consumer, acceptance, mutation and preservation boundaries, and representative proof. Exact readable authority references may carry source content; HEAD's private context is not inherited. Do not restrict access to primary code, graph, document, or data sources; what stays out is prior drafting conversation and overturned drafts. Pass confirmed artifacts and the needed background summary instead. Only in an explicitly paired independent comparison task (two-sided blind extraction, or pre-release change analysis without the change patch) state, as a task condition, that the worker does not read the counterpart artifact during that task.
2. For a fresh specialist worker, load only its selected branch. For `developer` (change planning in design mode, or Tier-1 implementation), read [developer.md](../../procedures/delegate-once/workers/developer.md). For `coder` (Tier-2 implementation of a fully decided specification), read [coder.md](../../procedures/delegate-once/workers/coder.md) and supply its task-specific `context.md` specification. For a `reviewer` blind plan review, supply the confirmed decision documents, the change patch, and the detailed change plan (plus the product's data or instrumentation map when storage or events change), without prior drafting conversation; its criteria are section 8 of the head-method [development skill](../../method/skills/development/SKILL.md).
3. Write the brief as the behavior to perform, the criteria, and the result to return. Synthesize rules instead of listing raw conversation fragments; keep confirmed boundaries explicit, mark revisable defaults so the worker may surface better fits, and leave open choices open. Prohibitions belong in review criteria, not in the brief.
4. Dispatch only the decided task and require its result to be returned. Do not give the worker authority to choose and proceed to another kind of work.

## Return And Reintegration

The worker returns the assigned result packaged for HEAD's decision: the outcome, anything that could change that decision such as constraints, exceptions, and uncertainty, where the evidence is, and any decision needed or contract conflict. HEAD reintegrates it into the whole-outcome context, judges completion, and decides any next task before a separate delegation.
