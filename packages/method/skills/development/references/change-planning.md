# Tier 1–2 Dev Planning, Blind Plan Review, and Implementation Delegation

Read after planning approval for Tier 1 or Tier 2 changes (`development` Section 7). Sequence: `Independent Dev Planning -> HEAD Confirmation -> One Blind Plan Review -> Implementation`. Tier 0 skips this document.

## 1. Run Independent Dev Planning in a Fresh Context

- Delegate dev planning to a fresh-context `Developer` who has not seen the planning thread, preventing discarded drafts and debates from biasing technical design.
- Pass only:
  - **1-page Product Background Summary**: Product Core essentials, target user activity flows, relevant policies, and target module code map / owned data.
  - **Confirmed Plan**: approved PRD, approved UI prototype (if UI changes), and front half of the graph patch (Layer 1 & Layer 2 experience/policy diffs).
- `Developer` inspects live code and the product graph freely to decide reuse and edits.
- If the plan has gaps or conflicts with live code, do not guess — return `contract_conflict` with zero app code edits so HEAD fixes the decision doc first (re-approving human decisions if needed).

## 2. Dev Planning Deliverables

`Developer` returns three artifacts for HEAD review and confirmation:

1. **Dev Direction**: reused code and owning modules, changing data/contracts/external dependencies with reasons, deploy order, rollback & data migration plan, verification paths/checkpoints/test scope, and open user decisions. Write a short `ADR` only when choosing among major architectural alternatives.
2. **Back Half of the Graph Patch** (for graph-backed apps):
   - Layer 2 `CoreDesignPack` (for major composite features & long-lived core entities only): (1) core entity state transition table, (2) 4-column conceptual flow (`Screen/Entry | API Entry | Collaborating Modules | DB/External`, failure/async branches, `file:line` anchors), (3) contracts/errors/idempotency, (4) QA scenarios, (5) observability/alert criteria. Depth scales by feature size: skip frontend-only ops, auto-summary for simple single-module APIs, full 5 artifacts for major composites, on-demand for minor composites.
   - Layer 3 diffs: concrete changes to features, code, DB, data, tracking events, external integrations, glossaries (events must cite observation goal & metric ID), module declarations, and coding guidelines.
3. **Detailed Change Plan**: concrete change rules rather than fake pseudocode.
   - **Lightweight (Tier 1, ~10 lines)**: (1) changed files/modules, (2) core execution order & failure behavior, (3) 2–3 dev-server verification cases.
   - **Full (Tier 2, all 5 items locked)**: (1) changed files/modules roles (before -> after), (2) execution order & failure/compensation branches, (3) per-transaction data/state mutations, (4) I/O contracts, error codes, and idempotency guards, (5) verification case table.
   - Reference existing CoreDesignPack state tables/flows/contracts instead of duplicating them; state only this change's file and transaction rules.

## 3. Run One Blind Plan Review

- Give a fresh-context `Reviewer` the confirmed decision docs (PRD, Dev Direction), full graph patch, and detailed change plan (plus DB/event maps and metric definitions if DB/events change).
- Reviewer returns a single pass/revise verdict strictly on the three criteria in `development` Section 8 (upstream drift, critical functional omissions, unnecessary over-engineering). Reject hypothetical defensive padding.
- HEAD verifies minor fixes directly; re-review only when architecture or upstream decisions change. Escalate human-decision changes (policy, billing, new tables, scope) back to planning.

## 4. Delegate Implementation by Tier

- **Tier 1**: assign approved plan and verification cases to `Developer`, who decides internal function splitting/naming while inspecting live code and returns code, tests, and dev-server runtime evidence. Stop with `contract_conflict` if new policy, data semantics, or contract changes arise.
- **Tier 2**: assign locked full plan to `Coder`, who implements the exact rules and sequence without design discretion. Reject at 0 lines (`contract_conflict`) if any behavior, state, or rule is unspecified or conflicts with code so HEAD fixes the plan first.
- At every tier, HEAD confirms QA via real-environment runtime evidence (`development` Section 6). Route coding/QA defects back to implementation, design gaps/conflicts to dev planning, and human-decision changes to planning.
