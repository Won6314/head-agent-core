---
name: product-graph
description: Read when starting planning or investigating internals (screens, features, code, data, policies, metrics) of an app backed by a product graph. Covers why to start from the graph, how the 3-layer product graph and ops graph work, how to drill down to primary sources, and links to pre/post-deploy diff and initial graph restoration procedures.
---

# Product Graph

## 1. Why Use a Product Graph

LLMs read isolated code well but lack holistic product context and user experience perspective — leading to duplicate features, policy violations, and missed cross-cutting impacts. The product graph prevents this by:
- **Tracing user language to code**: following `user activity -> UI element -> feature -> code -> DB` to locate exact source files.
- **Surfacing approved intent**: linking code to policies so you know whether current behavior is intentional or a bug.
- **Mapping change impact**: traversing links to collect every affected screen, feature, policy, table, and metric.
- **Preventing duplication**: showing the full feature landscape before designing anything new.

## 2. Three Resolution Layers & the Operational Graph

The product graph is a snapshot map of the currently deployed release across three layers:
- **Layer 1 (Overall Intent)**: `ProductCore`, `UserJourney`, `IA` (omitted for headless products), `MetricDefinitions` (`met.*`: observation goal -> metric formula -> measurement source).
- **Layer 2 (Experience, Rules, Design)**: `UserActivity` (`ua.*`), `Screen`, `UIElement` (including off-screen touchpoints like notifications, emails, external checkout), `Policy` (`pol.*`), and `CoreDesignPack` (`cd.*`: 5 artifacts for major composite features & long-lived core entities — state transition table, 4-column concept flow, contracts/idempotency, QA scenarios, alerting criteria; scaled by feature size: skip frontend-only ops, auto-summary for simple APIs, on-demand for minor composites).
- **Layer 3 (Implementation & Code)**: `Feature` (single execution unit: API, cron, webhook, frontend-only op, CLI), `Code` (module -> file -> symbol), `DB` (tables, columns), `Data` (env vars, feature flags, storage), `TrackingEvents` (actually emitted only), `ExternalIntegrations`, plus human-maintained Layer 3 auxiliary sources (module declarations, coding guidelines, shared module catalog, glossary mapping features/DB/events to meanings and metrics).

Changes over time live in the **Operational Graph** (or project ops logs) across 8 nodes: `Observation/Signal -> Backlog -> Requirement (Hypothesis, Decision Doc, Graph Patch) -> WorkItem -> Release`. Observations read Layer 1 metric definitions, Requirement graph patches target specific product node IDs, and Releases swap in the new product graph snapshot.

Two traversal paths:
- **Experience -> Implementation**: `UserActivity -> UIElement (Policy, CoreDesignPack) <-> Feature -> Module/Code -> DB / Data / External`.
- **Observation -> Measurement**: `ProductCore/CoreJourney -> ObservationGoal -> MetricDefinition (L1) -> DB / TrackingEvent (L3)` (DB for persisted facts; tracking events only for unpersisted journey steps).

## 3. Primary Sources Are Authoritative; the Graph Is an Index

- Never edit the graph store manually; edit primary sources and rebuild via tooling.
- Layers 1–2 derive from planning/design docs and policy files; Layer 3 derives from source code and Layer 3 auxiliary sources.
- When the graph disagrees with primary sources, fix the source or rebuild the index rather than hand-patching the graph.
- Follow the project's graph skill/procedure for query commands.

## 4. Start from the Graph, Verify in Primary Sources

**Rationale**
Scanning files directly risks missing related policies or hidden callers. The graph gathers connected context in one query, but because it reflects the last snapshot and is incomplete, always verify live facts in the originals.

**Rules**
- Start planning or internal investigations by querying current flows, policies, code, data, and metrics in the graph.
- Use the graph to narrow the source set, then read those primary sources directly (per `research`). If the graph lacks an item, search primary sources directly and note the graph gap.
- If graph code/data entries differ from live code, trust live code (graph is stale).
- If graph policy/spec differs from live code, do not guess whether it is a bug or spec drift — confirm with the user if it affects current decisions.
- In logs and reports, distinguish what was verified in primary sources from what came only from the graph, and note any discrepancies.

**Scope**: Planning, internal code/policy/metric investigation, and verifying intent in graph-backed apps (for apps without a graph, follow `research` directly).

## 5. Situation-Specific Procedures

- Pre-deploy diff against the release graph patch & post-deploy source/snapshot sync: [references/release-sync.md](references/release-sync.md).
- Bootstrapping an initial baseline graph for an existing live product with missing/stale docs: [references/post-hoc-restore.md](references/post-hoc-restore.md).
- Building a greenfield (`0->1`) product from scratch: `product-planning` skill's `0->1` flow.
