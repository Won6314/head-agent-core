---
name: development
description: Read before writing or modifying code, before planning or delegating development, and when reviewing dev plans or release candidates. Defines what to build, what to agree upfront, where to record rationale, how to verify completion via runtime evidence, and how Tier 0/1/2 risk routing splits dev planning, blind plan review, and implementation.
---

# Development

Build only what is needed in a readable structure, and verify completion with real runtime evidence. These standards apply to planners, implementers, and reviewers alike. Follow project docs for repo layout, tools, and commands; follow this skill for design, implementation, verification, and review. Have delegated agents read this skill (or inline the relevant sections in the brief if skills are unavailable).

## 1. Build Only What Is Needed

**Rationale**
Every added line increases reading, maintenance, and future change cost. Speculative options or premature extensibility add drag. Existing code patterns may reflect past workarounds — do not copy them blindly.

**Rules**
- Scope is the requested behavior plus existing behavior that must remain intact.
- Read related existing code first and reuse anything that already solves the need.
- Follow existing conventions when they fit the requirement and these standards; escalate significant conflicts to the planner.
- Every addition must answer "what breaks without this?" Report unrelated improvements separately instead of bundling them.

**Scope**: All code changes (if refactoring was requested, that cleanup is the requested behavior).

## 2. Keep Business Rules and Validation in One Authoritative Place

**Rationale**
Duplicating rules across modules causes silent divergence and missed updates. Mixing multiple responsibilities in one module forces readers to understand unrelated logic on every edit.

**Rules**
- Enforce each business rule and input/auth/state validation in one owning place; trust upstream checks unless crossing a trust boundary (e.g., client -> server) or state could have changed.
- Design each module so callers only need its inputs, outputs, and state transitions; keep overall orchestration clear in the flow layer.
- Add new layers or abstractions only when responsibilities or dependency boundaries clearly warrant them.
- Route errors through existing error-handling paths; add retries or fallbacks only when required by failure handling specs.

**Scope**: Adding, changing, or moving modules, functions, business rules, or validations.

## 3. Store Each Piece of Data in One Place

**Rationale**
Persisted data outlives code and is hard to migrate. Storing the same fact in two places or allowing multiple writers causes silent drift.

**Rules**
- Before adding a table or column, verify whether the same data already exists and reuse it.
- Create a new table only with explicit human approval and a clear reason why existing tables cannot hold it.
- Keep mutation ownership of each dataset in one module/service.
- Compute derived values (sums, counts, status summaries) on read; if cached/materialized for performance, document why and where writes stay in sync. Point-in-time historical snapshots stay immutable.
- Separate semantically distinct data into distinct columns.
- Define lifecycle/deletion rules (account deletion, expiration) upfront.

**Scope**: Adding or changing tables, columns, storage files, or caches.

## 4. Record Decisions and Deferred Work in Canonical Docs, Not Code Comments

**Rationale**
Agents treat inline comments next to code as high-priority instructions. Comments like "temporary hack" or "fix later" normalize workarounds for future editors. By contrast, external constraints (third-party API rate limits, library bugs) cannot be inferred from code and belong in brief inline comments with links.

**Rules**
- Record decisions in specs/policies/decision logs, and deferred work or root-cause follow-ups in TODOs (or commit messages/session logs if no spec docs exist).
- Cross-link canonical docs with code paths and commit messages with doc paths.
- Document external constraints inline with a concise comment and source link (issue/doc URL).
- Express internal technical invariants (e.g., "caller must hold lock") via types, assertions, or naming first; use a brief comment only when code cannot express it, without rationale or excuses.
- Verify existing comments against live behavior and canonical docs before trusting them; live behavior beats stale comments, and conflicts between live behavior and canonical docs go back to the planner.

**Scope**: Writing, editing, or investigating code (excludes API docstrings, type annotations, lint pragmas, license headers).

## 5. Prevent Recurring Mistakes Through Automated Checks or Structure

**Rationale**
Written guidelines are easily missed and costly to audit manually. Lints, types, tests, and safe structural boundaries prevent repeated classes of bugs automatically.

**Rules**
- When encountering a repeat mistake class (from logs, reviews, or user feedback), check whether an automated check or structural guard can block it before adding another instruction line. For judgment/planning criteria that automation cannot enforce, rewrite the broader behavioral rule instead of piling up exception/ban lines.
- Track new automated guards as a separate task rather than mixing them into unrelated changes; implementers report opportunities to the planner.
- Write check error messages to explain both what failed and how to fix the root cause.
- Block new occurrences first, then clean up legacy instances.

**Scope**: Recurring mistake classes in app code (not one-off mistakes or situational design trade-offs).

## 6. Verify Completion in a Real Environment with Runtime Evidence

**Rationale**
Reading code or reporting unit test passes does not prove end-to-end behavior. Running real inputs through to the consumer with observable evidence lets reviewers judge without re-reading code.

**Rules**
- Define verification paths, checkpoints, and test scope before coding (in the dev direction doc, or in session logs for small changes).
- Run those paths in a realistic environment (e.g., dev server matching prod topology) as a real user would.
- Record pass / fail / unverified per item with concrete evidence (screenshots, outputs, logs). Report unverified items with reasons; the recipient (or user if product behavior/scope is affected) decides whether to accept.
- Pick tests that guard changed behavior, related regressions, and core invariants — test count/coverage is not a goal; adding zero new tests is valid if existing coverage proves the change.
- Recipients verify the actual evidence, not summary claims.

**Scope**: Any change to executable code (including behavior-preserving refactors). Not for doc/comment-only edits.

## 7. Match Dev Planning Depth to Risk and Structural Complexity

**Rationale**
Heavy process slows trivial fixes, while light process on risky changes leaves spec gaps that implementers silently guess. Classify by failure blast radius and structural complexity (not urgency). Data semantics, external contracts, permissions, billing, and external dependencies are always agreed before coding regardless of tier.

**Rules**
- Classify before starting:
  - **Tier 0 (Simple)**: 1–2 files unrelated to DB, billing, permissions, or state transitions (copy, config, trivial bug). Skip dev plan and blind plan review; log targets and Section 6 verification paths in session history before editing, then still run Section 6 runtime evidence and Section 8 pre-deploy diff.
  - **Tier 1 (Standard)**: regular feature, screen, or single API inside existing architecture. Independent dev planning -> 1 blind plan review -> `Developer` implements (lightweight detailed plan).
  - **Tier 2 (High-risk)**: DB schema changes, billing/credits, permissions, complex state transitions, or cross-module/external integrations. Independent dev planning -> 1 blind plan review -> `Coder` implements exact spec only (rejects at 0 lines on any gap/conflict; full detailed plan required).
- Escalate tier immediately if higher risk (e.g., DB schema change) surfaces mid-work.
- For Tier 1–2, do not code straight from a PRD; follow [references/change-planning.md](references/change-planning.md).
- In the dev direction, agree only on upstream decisions (data meaning, external contracts, ownership boundaries, auth, billing, major dependencies, and transaction/atomicity ordering for concurrency/failure). Leave internal function splitting, naming, and algorithms within agreed bounds to the implementer.
- If an unagreed decision or spec gap arises during coding, stop and escalate instead of guessing.

**Scope**: Before starting or delegating any code change.

## 8. Concentrate Independent Review into Two Gates

**Rationale**
Repeated adversarial reviews at every step trigger hypothetical edge-case padding and bloated defensive code, whereas runtime evidence proves execution better.

**Rules**
- Confirm implementation via Section 6 runtime evidence and automated checks (lint, types, tests, boundary checks) — do not repeat independent reviews on the same output.
- Concentrate fresh-context independent review into two gates:
  1. **One blind plan review before implementation (Tier 1+)**: a fresh reviewer receives only confirmed decision docs (PRD, dev direction), graph patch, and detailed plan, and checks strictly three things: (a) drift from upstream decisions or live code, (b) critical omissions that break behavior, (c) unnecessary over-engineering (including unjustified new tables or unlinked tracking events). Reject hypothetical defensive padding. Minor tweaks are verified by the planner; re-review only if architecture or upstream decisions change.
  2. **One pre-deploy diff check: change spec vs release candidate (including Tier 0)**: compare machine-extracted candidate code diffs (including DB/event diffs) and a blind code-only change summary against the release's canonical change spec. For changes affecting UI, copy, or user activities, also run a fresh-context user walkthrough on dev server (without code or spec) and reconcile discrepancies against code/policy before requesting human deploy approval. Follow `product-graph` for graph-backed apps.
- Reviewers audit against Sections 1–7 (not personal preference) and verify facts directly in code/graph/docs.
- Flag repeat findings for automated prevention (Section 5). Zero findings is a valid review outcome.

**Scope**: Reviewing dev plans and release candidates (PRDs and UI prototypes use their own review criteria).
