---
name: product-graph
description: Read when starting planning in an app that has a product graph, and when investigating that app's internals (screens, features, code, data, policies, metrics). An app has a graph if the project instructions or docs give guidance on querying a graph. Also start here, and go on to the matching procedure, when writing or updating a product's Graph README, when comparing and replacing the graph before and after a deploy, or when first setting up a graph for an existing product whose docs are missing or outdated. Covers what a product graph is, what belongs in a Graph README before the query manual, and how to go down from the graph to the primary sources.
---

# Product Graph

## 1. Why a Product Graph Is Needed

An LLM reads a single piece of code well, but code alone does not explain how the whole product fits together, which behaviors are settled policy rather than accidents, or what other initiatives are already in flight. As a result, a fresh context can duplicate an existing feature, change behavior against a decided policy, collide with an active experiment, or miss cross-layer links between screens, rules, and data.

- **It exposes approved intent that code alone cannot confirm**: code shows what runs today, not whether it was decided on purpose or why; the graph links behavior to approved policies and decision records.
- **It surfaces reverse cross-layer connections**: starting from a screen, policy, or table, you can gather incoming links, screens that obey a policy, and features that read or write a table in one step.
- **It keeps active and pending work in view**: paired with the operations graph, it shows unreleased initiatives and experiments awaiting verdict so new planning does not conflict with them.
- **It maps user language to code and shows overall structure**: a user-facing description follows user activity -> screen element -> feature -> code -> DB to narrow where to look in the primary sources.

A graph does not replace reading primary sources or querying live operational data. Use it for the context code search lacks and to narrow where to read next, then verify current facts directly in code, documents, and live data.

## 2. Three Eye-Level Layers and the Time-Axis Operations Graph

The product graph is a snapshot map of the one currently deployed product version, taken at three eye levels.

- **Layer 1 · overall intent**: product core (`제품코어`), user journey (`유저저니`), `IA` (omitted for a product without screens), metric definitions (`지표 정의`, `met.*`: linking observation purpose -> metric and calculation basis -> measurement means).
- **Layer 2 · experience, rules, design**: user activities (`유저 활동`, `ua.*`), screens (`화면`), screen elements (`화면요소`: not only elements inside a screen but also off-screen touchpoints such as notifications, emails, and external payment windows), policies (`정책`, `pol.*`: display and processing rules), core design bundles (`핵심 설계 묶음`, `cd.*`: the five kinds — state transition table, four-column conceptual flow, contracts/idempotency, QA scenarios, alert criteria — kept only for main composite features and long-lived core entities. By the four feature-size classes, a frontend-only operation is omitted, a simple API gets a machine summary, and a non-core composite feature gets one only when needed).
- **Layer 3 · actual things and code**: features (`기능`: one execution unit such as an API, scheduled job, webhook, frontend-only operation, or CLI), code (`코드`: module -> file -> symbol), DB (tables, columns), data (`데이터`: environment variables, flags, storage), tracking events (`계측 이벤트`: only those actually sent), external connections (`외부 연결`). Attached to these are the human-written Layer 3 auxiliary sources: module declarations (the machine builds the code map by setting these against the code), coding guidelines, the shared module list, and meaning files (`뜻 파일`: a one-line meaning for each feature, DB item, and event, and its link to metrics).

The flow of time in which the product changes is carried not by the product graph but by the operations graph (or the project's operations records). The operations graph runs on eight nodes, `observation·signal -> backlog -> requirement (hypothesis · decision document · graph patch) -> task -> release`, and the two graphs mesh like this: observations are read against the product graph's metric definitions, a requirement's graph patch points to the IDs of the product nodes that will change, and at release the product graph snapshot is replaced with the new version.

Queries follow two lines.
- **Experience -> implementation**: `Layer 1 table of contents (product core · user journey · IA, plus the operations graph's work in progress) -> Layer 2 (user activity · screen · screen element · policy · core design bundle) <-> Layer 3 (feature -> module·code -> DB / data / external connection)`. Where to enter depends on how open the task is. Planning, investigation, or blank-slate review whose scope is still open enters at the Layer 1 table of contents and opens only the sections and areas it needs. A lookup or change whose target node is already known goes straight to that node's layer and checks which area, activity, and work in progress the node belongs to.
- **Observation -> measurement**: `product core·main user journey -> observation purpose -> metric definition (Layer 1) -> DB / tracking event (Layer 3)`. A metric computed from the DB links to the DB, and only the parts of the journey that leave nothing in the DB link to tracking events.

## 3. The Graph README Before the Query Manual

Handing an agent only a graph store and a command manual forces it to issue queries without a mental picture of the product, while leaving unclear which questions the graph actually answers better than code search and which facts live outside the graph altogether. Every product graph therefore places a short, plain-prose **Graph README** (그래프 리드미 / 서문) at the front of its graph entry guidance, ahead of the query command reference and table of contents.

Write the Graph README in direct, plain prose without metaphors, invented terms, or fake formulas, covering four parts:

1. **Product landscape at a glance**: what the service is, who uses it, its core value, how monetization works structurally, its major areas, and how the main user flows fit together. Describe structure rather than volatile numbers or detailed rules, and point straight to the Layer 1 or policy queries that hold the authoritative details.
2. **What only this graph holds**: the approved policies and decision reasons that cannot be read from code alone, the reverse cross-layer connections (incoming links to a screen, screens obeying a policy, features touching a table), and the active or hypothesis-pending initiatives in the operations graph.
3. **What is outside this graph and known structural gaps**: facts that must be checked directly in other sources — live operational counts and baselines (real user, content, or conversion volumes from the production DB or analytics), current runtime constants and detailed branches (primary source code), and off-app dashboards or operational scripts — together with this graph's current structural gaps and query pitfalls (such as unsupported reverse-lookup inputs, missing intermediate module layers, unlinked edges, or sync lag).
4. **First entry point by task**: for each common task shape — new planning, change-impact checking, and bug or root-cause tracing — which query to start from, how to step down, and which outside sources to check alongside it.

**Avoid the summary illusion.** A Graph README orients a fresh reader before its first query; it does not replace opening the graph's nodes or primary sources. If the README packs in specific pricing numbers, quota limits, exception conditions, or long item lists, readers treat the preface as sufficient and skip opening Layer 1 sections, policies, core design bundles, or source code — and the README quickly drifts out of date. Keep the README at structural resolution, point to the exact command or primary source whenever exact rules, numbers, or live state matter, and keep the narrative preface cleanly separated from the command manual that follows it.

**When to update.** Because the Graph README stays structural, it does not change on minor copy or parameter tweaks. Update it alongside Layer 1 primary sources whenever the product's identity, monetization structure, major areas or user flows, graph tooling, or known structural gaps change materially. When external or remote readers receive a single packaged usage document, include a reader-safe version of the four parts at the top of that document without local-only paths or commands they cannot run.

## 4. The Primary Source Comes First and the Graph Is an Index

- Do not edit the graph store by hand. To change the graph, fix the primary source and rebuild with the tool.
- For Layers 1 and 2, the planning and design documents and the policy files are the primary source. For Layer 3, the actual code and the Layer 3 auxiliary sources (module declarations, coding guidelines, meaning files) are the primary source.
- The graph is an index built by reading the primary sources. When the graph and a primary source differ, the job is to fix the primary source and rebuild, not to edit the graph to match.
- Query commands follow that project's graph guidance.

## 5. Start with the Graph and Confirm in the Primary Source

Scanning repository files directly makes it easy to miss settled policies, reverse links, or parallel initiatives. At the same time, the graph is a snapshot as of its last update and omits live operational volumes, off-app tools, and changes made since the last build. Start from the product's Graph README and graph queries to see the current flow, approved policies, active work, and related code, data, and metrics, then read the narrowed primary sources directly to confirm present facts (following the `research` skill for evidence).

Investigate directly in primary sources whatever was not found in the graph, and record that gap alongside the finding. When the graph's code or schema differs from the actual primary source, the graph lags behind, so take the primary source as current fact. When a graph policy or planning document differs from how the actual code behaves, do not assume either side won — if that difference affects the decision being made, confirm with a human whether it is a bug or a changed plan. In records and reports, keep what was confirmed in primary sources separate from what was seen only in the graph, and note any discrepancies in the work log. For an app without a product graph, investigate primary sources directly as the `research` skill says.

## 6. Take the Procedure That Fits the Situation

- When comparing a release candidate with this release's graph patch, and when applying the changes to the primary sources and replacing the snapshot after deploy: [references/release-sync.md](references/release-sync.md).
- When setting up the first baseline graph for an existing product that is already in operation but whose docs are missing or outdated: [references/post-hoc-restore.md](references/post-hoc-restore.md).
- When first setting up a new product without code, follow the `0→1` procedure of the `product-planning` skill.
