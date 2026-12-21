---
name: product-graph
description: Read when starting planning in an app that has a product graph, and when investigating that app's internals (screens, features, code, data, policies, metrics). An app has a graph if the project instructions or docs give guidance on querying a graph. Also start here, and go on to the matching procedure, when comparing and replacing the graph before and after a deploy, or when first setting up a graph for an existing product whose docs are missing or outdated. Covers what a product graph is, why to look at it first, and how to go down from the graph to the primary sources.
---

# Product Graph

## 1. Why a Product Graph Is Needed

An LLM reads a single piece of code well, but it has no context for tying the whole product together and does not know what the user goes through. So it rebuilds a feature that already exists, changes things against a policy that was already decided, and, when changing one place, misses the places that must change with it. The product graph is used to prevent these problems.

- **It finds the related code location from a person's words**: a remark like "something is off when a free user sends the fourth message" is followed in the order user activity -> screen element -> feature -> code -> DB to find the actual code location.
- **It lets you check the policy as originally decided**: from the code alone you cannot tell whether the current behavior is intended, but in the graph you can check the linked policy alongside it.
- **It shows what a change affects**: following the links gathers the screens, features, policies, data, and metrics that will change together.
- **It shows the overall structure first**: it shows at a glance which feature is where, so an existing feature is not built again.

## 2. Three Eye-Level Layers and the Time-Axis Operations Graph

The product graph is a snapshot map of the one currently deployed product version, taken at three eye levels.

- **Layer 1 · overall intent**: product core (`제품코어`), user journey (`유저저니`), `IA` (omitted for a product without screens), metric definitions (`지표 정의`, `met.*`: linking observation purpose -> metric and calculation basis -> measurement means).
- **Layer 2 · experience, rules, design**: user activities (`유저 활동`, `ua.*`), screens (`화면`), screen elements (`화면요소`: not only elements inside a screen but also off-screen touchpoints such as notifications, emails, and external payment windows), policies (`정책`, `pol.*`: display and processing rules), core design bundles (`핵심 설계 묶음`, `cd.*`: the five kinds — state transition table, four-column conceptual flow, contracts/idempotency, QA scenarios, alert criteria — kept only for main composite features and long-lived core entities. By the four feature-size classes, a frontend-only operation is omitted, a simple API gets a machine summary, and a non-core composite feature gets one only when needed).
- **Layer 3 · actual things and code**: features (`기능`: one execution unit such as an API, scheduled job, webhook, frontend-only operation, or CLI), code (`코드`: module -> file -> symbol), DB (tables, columns), data (`데이터`: environment variables, flags, storage), tracking events (`계측 이벤트`: only those actually sent), external connections (`외부 연결`). Attached to these are the human-written Layer 3 auxiliary sources: module declarations (the machine builds the code map by setting these against the code), coding guidelines, the shared module list, and meaning files (`뜻 파일`: a one-line meaning for each feature, DB item, and event, and its link to metrics).

The flow of time in which the product changes is carried not by the product graph but by the operations graph (or the project's operations records). The operations graph runs on eight nodes, `observation·signal -> backlog -> requirement (hypothesis · decision document · graph patch) -> task -> release`, and the two graphs mesh like this: observations are read against the product graph's metric definitions, a requirement's graph patch points to the IDs of the product nodes that will change, and at release the product graph snapshot is replaced with the new version.

Queries follow two lines.
- **Experience -> implementation**: `Layer 1 table of contents (product core · user journey · IA, plus the operations graph's work in progress) -> Layer 2 (user activity · screen · screen element · policy · core design bundle) <-> Layer 3 (feature -> module·code -> DB / data / external connection)`. Where to enter depends on how open the task is. Planning, investigation, or blank-slate review whose scope is still open enters at the Layer 1 table of contents and opens only the sections and areas it needs. A lookup or change whose target node is already known goes straight to that node's layer and checks which area, activity, and work in progress the node belongs to.
- **Observation -> measurement**: `product core·main user journey -> observation purpose -> metric definition (Layer 1) -> DB / tracking event (Layer 3)`. A metric computed from the DB links to the DB, and only the parts of the journey that leave nothing in the DB link to tracking events.

## 3. The Primary Source Comes First and the Graph Is an Index

- Do not edit the graph store by hand. To change the graph, fix the primary source and rebuild with the tool.
- For Layers 1 and 2, the planning and design documents and the policy files are the primary source. For Layer 3, the actual code and the Layer 3 auxiliary sources (module declarations, coding guidelines, meaning files) are the primary source.
- The graph is an index built by reading the primary sources. When the graph and a primary source differ, the job is to fix the primary source and rebuild, not to edit the graph to match.
- Query commands follow that project's graph guidance.

## 4. Start with the Graph and Confirm in the Primary Source

**Rationale**
When you search by scanning files directly, it is hard to know whether there is related code or policy you have not yet found. The graph gathers related things widely in one query and shows the policies already decided and the affected places together. But the graph is a map as of its last update, and it does not hold everything about the product. So use the graph to decide where to look, and confirm the present facts in the primary source.

**Rules**
- When starting planning or investigating an app's internals, first check in the graph the current behavior flow of that part, the existing policies, and the related code, data, and metrics.
- After narrowing with the graph which primary sources (code, documents, data) to read, read those sources directly to confirm. How to read and attach evidence follows the `research` skill. Investigate directly in the primary sources whatever was not found in the graph, and note along with it that it was not in the graph.
- If the graph's code or data information differs from the actual primary source, the graph has not been updated yet, so take the primary source as the standard.
- If the graph's policy or planning-document content differs from how the actual code behaves, you cannot conclude whether it is a bug or the plan has changed. If that difference affects the judgment being made now, confirm with the user.
- When recording or reporting, write separately what was confirmed in the primary source and what was seen only in the graph. Write the differences found in the work log of the current work.

**Scope**: Planning for an app with a product graph, investigating its internal structure, code, policies, and metrics, and judging whether the current behavior is intended. For an app without a graph, investigate the primary sources directly as the `research` skill says.

## 5. Take the Procedure That Fits the Situation

- When comparing a release candidate with this release's graph patch, and when applying the changes to the primary sources and replacing the snapshot after deploy: [references/release-sync.md](references/release-sync.md).
- When setting up the first baseline graph for an existing product that is already in operation but whose docs are missing or outdated: [references/post-hoc-restore.md](references/post-hoc-restore.md).
- When first setting up a new product without code, follow the `0→1` procedure of the `product-planning` skill.
