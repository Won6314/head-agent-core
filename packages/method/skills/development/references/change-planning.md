# Tier 1–2 Dev Planning, Plan Review, and Implementation Delegation

Read when continuing, after the plan is agreed, a change that Section 7 of SKILL.md set as Tier 1 or Tier 2. The order is `independent dev planning -> lead (HEAD) confirmation -> one blind plan review -> implementation`. Tier 0 does not use this document.

## 1. Set Up Independent Dev Planning in a Fresh Context Without the Preceding Planning Conversation

- Delegate dev planning not to the conversation that discussed the plan but to a `Developer` in a fresh context that was not handed that conversation. This keeps the planning conversation's overturned drafts and arguments from being dragged into the design.
- Put only the following in the brief.
  - **One-page product background summary**: the essentials of the product core (제품코어), the flow of the target user activities (유저 활동), the policies involved, and the code map and owned data of the target modules.
  - **Confirmed plan**: the approved PRD, the approved screen mockup (when screens change), and the front part of the graph patch (Layer 1 and Layer 2 experience and policy changes).
- The `Developer` opens primary sources without restriction. It sets the actual code and the product graph against the confirmed plan and decides what to reuse and where to change.
- If the upstream plan has a gap or conflicts with the actual code, it does not fill the gap arbitrarily. It returns `contract_conflict` without changing app code, and the lead sends the work back to the planning stage and fixes the decision document first (getting approval again if it is in the scope of human decisions).

## 2. Deliverables of Dev Planning

Dev planning returns three things. The lead reviews and confirms them.

1. **Dev direction**: reused code and owning modules; changed data, contracts, and external dependencies with reasons; deploy order, rollback, and data migration (only when schemas, persistent data, or multi-target rollout order change); the end-to-end verification path, repository flow tests to add or update, and touched unit tests to delete; and what the user must decide. Only when a major structure was chosen among several alternatives, leave the chosen structure and the rejected alternatives with reasons separately as a short architecture decision record (`ADR`).
2. **Back part of the graph patch** (for an app with a product graph):
   - Layer 2 `core design bundle` (핵심 설계 묶음): kept only for main composite features and long-lived core entities. The five kinds are (1) the core object's state transition table, (2) the fixed four-column conceptual flow (`screen/entry · API entry · collaborating modules · DB/external`, with failure and async branches and `file:line` anchors), (3) contracts, errors, and idempotency, (4) QA scenarios, (5) observability and alert criteria. Design depth follows the four feature-size classes: a frontend-only operation is omitted, a simple single-module API gets only a machine summary, a main composite feature keeps all five kinds, and a non-core composite feature gets one made once, only when it is modified or investigated.
   - Layer 3 changes: changes to the actual features, code, DB, data, tracking events, and external connections; the meaning files (뜻 파일) of features, DB, and events (for an event, including the IDs of the observation purpose and metric it measures); and changes to module declarations and coding guidelines.
3. **Detailed change plan**: write the actual change rules instead of fake pseudocode that only imitates functions.
   - **Short form (Tier 1, around 10–20 lines)**: (1) changed files and modules, (2) the core processing order and required failure handling, (3) two or three end-to-end flow checks (persisted in the repository suite when a runner exists) and any superseded unit tests to delete.
   - **Formal form (Tier 2, all five items confirmed)**: (1) the role of each changed file and module (before -> after), (2) the processing order with failure and compensation branches, (3) data and state changes per transaction, (4) input/output contracts, error codes, and safeguards against duplicate requests (idempotency), (5) a table of verification cases (Section 6 flow scenarios to persist, high-damage rule checks, and superseded unit tests to delete).
   - State tables, sequences, and contracts already written in the core design bundle are referenced, not copied. The plan states only this change's file and transaction rules.

## 3. Run One Blind Plan Review

- Give a `Reviewer` in a fresh context, not handed the preceding conversation, the confirmed decision documents (PRD, dev direction), the whole graph patch, and the detailed change plan. If the DB or tracking events change, give the relevant data map and metric definitions as well.
- The verdict is a single page, pass or revise, on the three criteria of Section 8 of SKILL.md only (upstream mismatch, critical omission, unnecessary over-design). Demands for hypothetical exceptions or defensive code are not accepted.
- For minor supplements, the lead confirms they were applied and moves on. If a revision changes the structure or an upstream decision, review again after fixing. If the scope of human decisions (policy, billing, new tables, scope) changes, send the work back to the planning stage and get approval again.

## 4. Delegate Implementation According to the Tier

- **Tier 1**: delegate the passed plan and the check cases to the `Developer`. The `Developer` decides function splitting, naming, and internal structure while looking at the actual code, and returns the code and tests with dev-server runtime evidence. If a new policy, data meaning, or upstream contract change becomes necessary during implementation, it stops and returns `contract_conflict`.
- **Tier 2**: delegate the confirmed formal detailed change plan to the `Coder`. The `Coder` carries the decided rules and order into code without design discretion. If any one of the behavior, state, or processing rules is undecided or conflicts with the actual code, it refuses with `contract_conflict` at zero lines of code, and the lead sends the work back to the dev planning stage and fixes the plan.
- At any tier, the lead confirms QA with runtime evidence in the real environment (Section 6 of SKILL.md) and confirms that repository flow tests and planned unit-test deletions were applied when a runner exists. Implementation and QA defects go back to implementation, design gaps and conflicts go back to dev planning, and changes in the scope of human decisions go back to planning.
