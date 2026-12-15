# Post-Hoc Product Graph Restoration (Bootstrapping an Initial Baseline)

Read when establishing the first baseline product graph for an existing live product whose specs are missing or stale. Pin a single target commit and execute `0 Prep -> A & B Dual-Blind Extraction -> C Spec Integration -> D Merge & Ground-Truth Audit -> F Baseline Cutover`, then join the regular cycle. For greenfield apps with no code, use `product-planning`'s `0->1` flow instead.

```text
A. From UI/Screens ── temp graph: screen layer + frontend inference ──┐
                                                                      ├──> C. Spec Integration & Walkthrough ──> D. Merge & Audit ──> F. Baseline Cutover
B. From Code       ── temp graph: Layer 3 + aux sources + code guess  ┘
```

- Run A and B under a **dual-blind task condition** (neither sees the other's outputs); divergences surface the key gaps for C and D. Apply this visibility restriction only during A and B.
- Launch a fresh context whenever perspective shifts, passing confirmed artifacts instead of long prior chat history.
- Load each phase into a temporary graph and pass intra-layer checks before merging in D (use A-only or B-only if only UI or only code exists).

## 0. Preparation
- **Pin commit**: lock live URL and target commit (for multi-service stacks, log each service's commit and any skew).
- **Environment**: use a prod-equivalent dev server loaded with a prod DB dump (no mock fixtures); record any files differing from the pinned commit. For external products without code, observe public/standard-account UI only.
- **Account state isolation**: have someone who knows code/DB prepare guest, new, free, paid, quota-exhausted, and admin states without leaking internal mechanics to Worker A; serialize or separate accounts to prevent browser collisions.
- **Triage legacy docs**: separate existing specs/approved policies to serve as C's baseline vs reference-only material.
- **Pilot run**: for a new tech stack, run a small slice (a few screens + one journey) end-to-end A->D first and confirm stack-specific boundary rules with the user.

## A. Extract from UI/Screens *(blind to code & existing graph)*
Operate a real browser via automation, launching a fresh context per step 1–4:
1. **Exploration (tester lens)**: enumerate interactive elements from DOM/accessibility trees across screens x account states, clicking through and recording screen/state reachability plus mechanically captured network requests (method, URL, headers, status, order), stream events, and state transitions (save response bodies only on dev/test accounts).
2. **Screen specs & captures (UI planner lens)**: per state, produce draft screen specs (UI element IDs, live copy, visible behavior/navigation, display rules), raw HTML/PNG captures, and numbered element overlays, linking captured requests as `UIElement -> Feature` evidence.
3. **First-time user walkthrough**: give a fresh agent only the starting situation, user goal, and account (no step 1–2 outputs) to test core journeys and note confusion or workarounds.
4. **Frontend inference (PM lens)**: draft Layer 1–2 user activities, journeys, IA, and product core from steps 1–3, tagged as frontend-inferred.
5. **Load Temp Graph A**.

## B. Extract from Code *(blind to UI captures & A outputs)*
Make steps 1–5 deterministic scripts (same commit -> identical output), then layer judgment in 6–7:
1. **Inventory actual invocation/access mechanisms**: combine stack framework conventions (file routes, lifecycle hooks, decorators, global handlers) with full code scans (symbol refs, ORM/raw SQL, external SDKs, env/cookies/storage, event emits, dynamic/out-of-process calls, dead files) into this product's active mechanism table.
2. **Lock execution model table**: classify each mechanism as `trace / boundary (verified via runtime trace) / out-of-scope (test/dev only)` and tag as judgment.
3. **Extract code graph & modules**: extract code, data, external integrations, DB (tables, columns, FKs), emitted tracking events, and call-site edges (`call`, `callback`, `render`, `http`, `enqueue`, `navigate`, `read/write`) grouped as `Product -> Container -> Module -> File -> Symbol`. List unmatched files/functions for audit.
4. **Deterministic feature synthesis**: define features from server entry points (APIs, server actions, crons, startup jobs, webhooks, CLI) and non-API frontend-only actions; attach API-calling frontend handlers/proxies to the API feature, map screen entry components via `page_code`, link mount/effect triggers as `Screen -> Feature`, and link `navigate` targets as `Feature -> Screen`.
5. **Automated & runtime checks**: audit full lists (not counts) of orphan code, APIs lacking frontend callers (excluding webhooks/internal), seeded random sample source diffs, and live dev-server execution trace coverage. Fix extraction rules in 1–4 rather than hand-patching the graph.
6. **Layer 3 auxiliary sources & core design pack drafts**: write glossaries (feature, DB table/column, emitted event/params), module declarations -> machine code map (flagging boundary/multi-writer violations `⚠`), coding guidelines & shared module catalog, plus draft Core Design Packs (4-column flow with `file:line` anchors + state tables) for major composite features & long-lived core entities.
7. **Reverse-infer from code**: a fresh context reading only the code graph drafts screen specs (including off-screen touchpoints), policies (compared with legacy approved policies), user activities, and Layer 1 drafts as code-inferred.
8. **Load Temp Graph B**.

## C. Spec Integration & Flow Walkthrough *(separate integration context)*
1. **Organize baseline**: convert usable legacy specs (noting date/scope) into target format, or start from A & B inferences.
2. **Unify into one coherent Layer 1–2 spec**:
   - **Deterministic matching**: join screens by URL/state, UI elements by same screen + triggered feature/target screen, and remaining items by name/content; link off-screen touchpoints and Core Design Packs.
   - **Source priority**: A for user narrative/journeys, B for live implementation/policy enforcement, legacy specs for original intent (explicitly flagging drift). Resolve A vs B or spec vs live conflicts against code/runtime and separate commit-skew diffs from step 0.
   - **Trace Layer 1 metrics downward**: establish observation goals and official metrics from Product Core/journeys, link down to B's DB tables and emitted events, update glossaries, and flag unlinked or DB-duplicate events for audit.
3. **Walkthrough**: a fresh agent given only screen summaries and user activities (no detailed specs/captures/code) follows them on the live app and logs stalls or mismatches.
4. **Separate obvious fixes from product-intent decisions** for human review.
5. **Load Temp Graph C**.

## D. Merge & Ground-Truth Audit *(separate verification context)*
Inspect all sources (A captures/requests, B code/traces, C unified specs/walkthrough, live app) and fix discrepancies holistically:
1. **Deterministic key join**: bind A live requests <-> B feature IDs, screen URLs/entries <-> code routes/`page_code`, and doc IDs <-> target nodes; list all orphans.
2. **Live requests <-> frontend handler diff**: identify missed scan paths, dead/unvisited handlers, and action-to-feature mismatches.
3. **End-to-end goal questions**: trace real ops/product questions across `L1 Metrics/Core <-> L2 Activities/UI/Policies/Design Packs <-> L3 Features/Code/DB/Events` against live behavior (node count or parser pass is not completion).
4. **Integrity checks**: audit blocked flows, orphan screens/features, unlinked events, broken design anchors, and code map `⚠` warnings.
5. **Fix primary sources or escalate intent decisions** to the product owner.

## F. Baseline Cutover & Regular Cycle
- Promote to the first baseline snapshot upon human approval, mapping legacy operational record IDs and reconciling any commits deployed mid-restoration.
- All subsequent changes follow the regular cycle (see [release-sync.md](release-sync.md)). Record pre-existing boundary/multi-writer `⚠` flags in v1 and remediate incrementally as areas are touched.
