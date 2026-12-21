---
name: development
description: Read before writing or modifying code, before planning or delegating development, and when reviewing a dev plan or a release candidate. Defines what to build, what to agree on upfront, where to record reasons, what proves completion, and how dev planning, plan review, and implementation are split across risk/complexity Tiers 0/1/2.
---

# Development

Build only what is needed, in a structure that is easy to read, and finish by checking evidence from actually running it. The standards below are shared by the planner, the implementer, and the reviewer. Project conventions such as repository layout, tools, and commands follow the project docs; design, implementation, verification, and review follow this skill. When delegating implementation or review, have the receiving agent read this skill too, and where the skill cannot be read, put the needed sections into the brief.

## 1. Build Only What Is Needed

**Rationale**
Every piece of added code is more to read, maintain, and change together later. Options or extension structures built ahead of use only add maintenance burden. An existing code pattern may also have been shaped by the circumstances of its time, so do not copy it just because it is in the existing code.

**Rules**
- Scope is the requested behavior plus the existing behavior that must still hold after the change.
- Read the related existing implementation first, and if code already does the same job, use it.
- Follow an existing convention when it fits the requirement and the standards of this skill. When it conflicts significantly, tell the planner about the difference and do as decided.
- When adding something, you must be able to say what fails without it. Leave unrelated improvements out of this change and report them separately.

**Scope**: All code changes. If cleanup or refactoring was requested, that cleanup is the requested behavior.

## 2. Handle Each Business Rule and Check in One Place

**Rationale**
When the same rule or check is implemented separately in several places, the copies drift apart over time and one is easily missed during a fix. When several responsibilities are mixed in one module, changing one requires understanding the rest.

**Rules**
- Handle each business rule and each input, permission, or state check in the one place responsible for it. For a condition already verified upstream, use that result. Check again, however, when the trust boundary changes (e.g., client to server) or the state has changed in between.
- Build each module so it can be used knowing only its inputs, outputs, and state changes. Keep the overall processing order visible at a glance in the code responsible for the flow.
- Add a new layer or abstraction only when it makes responsibilities or dependencies clearer.
- When an error occurs, hand it to the already defined error-handling path. Add retries or fallback behavior only when the required failure handling needs them.

**Scope**: Adding, changing, or moving modules, functions, business rules, or checks. Not for a fix that touches no business rule and stays inside one module.

## 3. Store the Same Data in One Place Only

**Rationale**
Once data accumulates it outlives code and is hard to fix. When the same data is stored in two places, or several pieces of code each modify it, the two values eventually diverge and no one can tell which is right.

**Rules**
- Before creating a new table or column, check whether the same data is already stored. If it is, use it.
- Create a new table only after stating a clear reason why existing tables cannot hold it and getting human approval.
- Put the responsibility for changing a given piece of data in one place (a module or service).
- Compute values that can be derived from other data (sums, counts, status summaries) when needed. If one must be stored separately for speed, record the reason and where it is updated together when the source data changes. Data that keeps the value at a point in time, such as history, stays as it is even when the source data changes.
- Store data with different meanings in separate columns.
- Decide at the start when the data is deleted (account deletion, expiration, and so on).

**Scope**: Adding or changing tables, columns, storage files, or caches. Not for changes that do not touch the storage structure.

## 4. Record Decisions and Reasons for Deferral in the Canonical Source, Not in Comments

**Rationale**
An agent reads the comment right next to code as the closest instruction. A comment like "left this way temporarily" or "fix later" makes a stopgap look like an acceptable approach, so the next one to work there follows it. External constraints such as an external API's rate limit or a library bug, by contrast, cannot be known from the code alone, so they must be left as a comment next to the relevant code.

**Rules**
- Record the decisions we made in the spec, policy, or decision record, and deferred work in the todo list. Where something was handled with a stopgap, record the work of fixing the root cause separately in the todo list. In a project without such documents, record them in commit messages and the work log.
- Write the related code location in the canonical source and the location of the canonical source in the commit message, so each can be found from the other.
- Write an external constraint as a short comment next to the relevant code and attach its source (issue or document URL).
- A technical condition that must hold inside our own code (e.g., this function is called after taking the lock) is first expressed in the code through types, checks, or names. Only when that is not possible, write the condition as a short comment, without the reason or the circumstances of a deferral.
- Before trusting an existing comment, compare it with actual behavior and the canonical docs. When a comment and actual behavior differ, take actual behavior as the standard. When actual behavior and the canonical source differ, the planner confirms whether it is a bug or the canonical source has changed.

**Scope**: When writing or modifying code, and when finding out why code is the way it is. Not for comments used by the language or tools (API doc comments, type annotations, lint directives, license headers).

## 5. Block Recurring Mistakes with Automated Checks or Structure

**Rationale**
Guidelines written in documents are easy to miss, and checking one by one whether they were followed is hard. Turned into automated checks such as lint, types, and tests, or into a code structure that makes the mistake hard to make, they block the same mistake every time no matter who writes the code.

**Rules**
- When you learn that the same kind of mistake has already been fixed before (from the work log, a review finding, or what the user said), see whether an automated check or structure can block it before adding one more guideline line. If it is a judgment or planning criterion that automated checks cannot block, do not append exception or prohibition lines; rewrite the higher-level criterion as a behavior statement that covers that case too.
- If it can be blocked, register it as a separate task instead of mixing it into the current work. If the implementer found it, the implementer tells the planner.
- In a check's error message, write what the problem is and how to fix the root cause.
- Block new occurrences first, then clean up the ones that already exist.

**Scope**: When the same kind of mistake recurs in app code. Not for a one-time mistake or a design choice that needs judgment case by case.

## 6. Use It in the Real Environment and Confirm Completion by Evidence

**Rationale**
Reading the code, or a report that tests passed, is not enough to be sure it actually works. Behavior is confirmed only by putting in real input and running it all the way to the place where the final result is used. With evidence such as screens and output, the recipient can judge from the evidence without rereading the code.

**Rules**
- Before working, decide the path to run, the items to check, and the test scope. If the work has a dev direction, write them there; for a small fix done without a dev direction, write them in the work log before changing the code.
- On completion, run that path in the real environment (such as a dev server configured like the real service), the way a user would use it.
- For each item, record one of pass, fail, or could not verify, together with the evidence (screen, output, log). Report an item that could not be verified with the reason; whether to treat the work as complete anyway is decided by whoever receives the result. If the problem affects product behavior or the agreed result, the user decides.
- Verify changed flows end-to-end in the repository's E2E or integration suite (or by real-environment execution when no runner exists), and delete touched unit tests that the flow test already covers. Use unit tests only for pure rules where a silent error causes high damage (money, quotas, permissions, data integrity).
- The implementer follows the decided test scope and, if it seems insufficient, tells the planner so.
- The recipient looks at the evidence directly, not at the report's sentences.

**Scope**: When finishing work that changed running code (including refactoring that must preserve behavior), and when receiving delegated development. Not for work that changes only documents or comments.

## 7. Set Up Dev Planning to Match the Risk/Complexity Tier

**Rationale**
Putting the same weight of process on every change slows small fixes, and putting a light process on a large change lets the implementer fill the gaps in the plan arbitrarily. So tiers are divided not by urgency but by the damage when it breaks and by structural complexity, and the depth of what is decided in advance is matched to each tier. The meaning of data, external contracts, permissions, billing, and external dependencies are hard to change later and directly affect product behavior, so at any tier they are agreed on before implementation.

**Rules**
- Decide the tier before starting.
  - **Tier 0 (simple)**: a change to 1–2 files unrelated to DB, money, permissions, or state transitions (copy, config, simple bug). Without dev planning or plan review, first write only what will change and the path to run and items to check (Section 6) in the work log, then fix it directly. The Section 6 runtime evidence and the pre-deploy diff (Section 8) still apply.
  - **Tier 1 (standard)**: a regular feature, screen, or single API inside the existing structure. Independent dev planning -> one plan review -> an implementer who understands the dev planning implements it. The detailed change plan is kept in short form.
  - **Tier 2 (high-risk)**: DB schema changes, money/credits, permissions, complex state transitions, or multiple modules or external integrations. Independent dev planning -> one plan review -> an implementer who implements only a confirmed spec implements it (on anything undecided or conflicting, it refuses at zero lines of code). The detailed change plan is confirmed in full, in formal form.
- If a higher tier's risk (such as a DB schema change) surfaces mid-work, raise the tier on the spot and go through the steps that were skipped.
- Tiers 1 and 2 are not implemented straight from a confirmed plan. For the standards of dev planning, plan review, and delegating implementation, read and follow [references/change-planning.md](references/change-planning.md).
- The dev direction settles only what must be agreed on in advance. Changing data meaning, external contracts, major responsibility boundaries, permissions, billing, or major external dependencies is agreed on with the user before implementation, with the reason stated (the same holds when HEAD implements directly); and when an error or concurrent execution could cause a problem with amounts, data integrity, or permissions, write the execution order and the scope to be handled as one unit. Function splitting, naming, and internal algorithms inside the agreed scope are left to the implementer.
- If something new to agree on, or a gap in the upstream plan, comes up during implementation, the implementer does not fill it arbitrarily but stops and tells the planner. The planner fixes the dev direction — or, if it is in the scope of human decisions, the plan (decision document) first — and then has the work continue.

**Scope**: Before starting or delegating a code change.

## 8. Concentrate Independent Review in Two Gates

**Rationale**
Running adversarial reviews several times at every step makes reviewers demand hypothetical exceptions and defensive code, which only inflates code and cost. Whether the implementation works is shown more accurately by actual runtime evidence than by review. And when review uses criteria different from those used in planning and implementation, problems that must be fixed get mixed with personal preference.

**Rules**
- Confirm implementation completion with the Section 6 runtime evidence and automated checks (lint, types, tests, boundary checks). Do not repeat independent review on the same result.
- Independent review by someone who does not know the preceding conversation is concentrated in two gates.
  1. **One blind plan review right before implementation** (Tier 1 and above): a reviewer (including any data/event auditor when storage or events change) who received only the confirmed decision documents (PRD, dev direction), the canonical change record (graph patch), and the detailed change plan judges only three things: (a) mismatch with upstream decisions, the actual code, or downstream consumers, (b) critical omissions that break behavior, (c) unnecessary over-design (including a new table where existing tables suffice, tracking events not linked to an observation purpose or metric, options, compatibility layers, or defensive branches not required by the main flow, and unit tests that duplicate a flow test or restate implementation). It does not demand hypothetical exception scenarios or added defensive behavior. For minor supplements, the planner confirms they were applied and moves on; review again after fixing only when the structure or an upstream decision changes.
  2. **One pre-deploy diff of the canonical change record against the candidate code** (including Tier 0): the changes extracted mechanically from the candidate code (including DB and tracking event changes), and a change summary written from the code alone by a party that did not receive the canonical change record, are set against the scope of this release's canonical change record to confirm they match. If the release changes screens, guidance, or user activities, a fresh context that received neither the code nor the canonical change record uses the changed flow on the dev server from the user's position, and that result is also compared with the code and policy to confirm any mismatch, before human deploy approval is obtained. For an app with a product graph, the comparison procedure follows the `product-graph` skill.
- The reviewer judges against Sections 1–7 above, not against the design they consider ideal. When a fact needs checking, they open the actual code, graph, and documents themselves.
- If the same finding appears in the work log or previous review results, write it down as well as something to block with an automated check (Section 5).
- Write down only what was found. A review with no findings is also a normal result.

**Scope**: When reviewing a dev plan or a release candidate. Reviews of specs and screen mockups use their own criteria.
