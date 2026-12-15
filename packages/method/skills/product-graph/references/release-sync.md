# Pre/Post-Deploy Graph Diff and Snapshot Swap

Read when auditing a release candidate in a graph-backed app and applying canonical updates + snapshot swap after deployment (steps 6–7 of the regular cycle).

In normal development, planning and dev planning already build the `graph patch` (canonical change spec) in operational logs (for Tier 0 simple edits, the one-line task record serves as the patch). Complete diffing and candidate snapshot validation **before deployment** inside `staging/<release-candidate>/`; after deploy, only promote canonical sources and swap the snapshot atomically. The product graph holds only one currently deployed snapshot at any time. Product deploy adapters link here and bind only physical storage commands.

## Pre-Deploy — Staging Diff and Candidate Snapshot Validation

Run against the QA-verified release candidate commit on a production-equivalent dev server (loaded with a prod DB dump):

1. **Prepare staging**: create the release staging workspace and lock the included `graph patch` scope (for partial deploys, include only patch items present in this commit).
2. **Machine re-parse & diff**: regenerate the Layer 3 implementation graph and code map from the candidate commit and diff against the live snapshot — extracting changed code/features, DB schema/query diffs, emitted tracking event diffs, module boundary violations (`⚠`), and impacted upstream nodes (UI elements, screens, policies, user activities, core design packs, metric definitions).
3. **Unbiased independent observations** *(task condition)*:
   - **Code change analysis**: a fresh worker receiving only the machine diff and raw code diff summarizes what changed from code alone. Withhold the `graph patch` and PRD during this task so comparison stays unbiased.
   - **User-perspective walkthrough** *(when screens, copy, or user activities change)*: a fresh context receiving no code, patch, or PRD tests the changed flows on the dev server as a first-time user, logging visible copy/behavior, actual network requests/outcomes, and confusing or blocked steps (skip for pure internal/backend changes).
4. **Reconciliation matrix**: HEAD reconciles the release `graph patch`, code change analysis, and user walkthrough along two axes:
   - **Patch <-> Code**: `Match` / `Patch only` (missing in code) / `Code only` (unapproved change, including unauthorized DB/event edits) / `Mismatch` (both exist but differ).
   - **User view <-> Code/Policy** *(when UI/user activities change)*: mismatches between what a user sees/understands and actual code/policy (`Copy/Display mismatch` / `Blocked or workaround flow` / `Behavior mismatch`).
   Do not deploy with unresolved mismatches: fix code/UI (return to implementation and re-diff from step 2) or update decision docs/patch (return to planning/dev planning; re-approve if human-decision scope changed).
5. **Update staged canonical sources**: apply only approved changes in staging — Layer 1–2 docs (metrics, user activities, screen specs, policies, core design packs with updated `file:line` anchors & QA scenarios) and Layer 3 auxiliary sources (feature/DB/event glossaries verifying event -> Layer 1 metric links, module declarations, coding guidelines).
6. **Re-capture changed screens only**: on the dev server with live data/responses, re-capture raw snapshots and numbered UI-element overlays only for changed screens into staging.
7. **Validate candidate snapshot & request deploy approval**: overlay staging onto current canonical sources, build the candidate snapshot and code map, pass reference/boundary checks, and present the reconciliation matrix + validation results for human deploy approval.

For doc/policy/glossary-only fixes without a code deploy, run the same staging update -> validation -> human approval flow and record a doc-baseline release. For products updated periodically rather than per deploy, run steps 2–8 against the diff since the previous baseline snapshot.

## Post-Deploy — Canonical Promotion and Atomic Snapshot Swap

8. **Verify deployed commit & promote**: confirm the live deployed commit matches step 7's approved candidate commit (stop and alert the user if not). Promote staged canonical sources and captures into canonical `product/`, verify via automated check that zero paths point into staging, and atomically swap the live snapshot.
9. **Log release & clean staging**: record the release in operational logs (version, patch scope, commit range, reconciliation matrix, before/after doc & code baselines for rollback), update linked requirement/work-item statuses, and purge staging and the superseded snapshot via the product storage adapter.
10. **Collect live measurements & judge hypotheses**: once sample/time thresholds are reached, pull live DB and analytics data, record the observation, and close the requirement hypothesis to feed the next backlog.

If a post-deploy rollback occurs, log a rollback release and immediately revert canonical docs/graph snapshot to the previous release baseline.
