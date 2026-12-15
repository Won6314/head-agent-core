---
name: product-planning
description: Read when planning a product, service, or user-facing system, writing a PRD, or designing metrics and analytics events. Defines user-first thinking (problem -> value -> user flow), writing PRDs around human decisions and rationale only, and deriving metrics/instrumentation from observation goals. Also the entry point for greenfield (0->1) products.
---

# Product Planning

Start planning from the user's perspective before dividing internal features or implementation, and separate human-decision documents (PRDs) from machine/agent diff specs (graph patches). Follow product-specific planning adapters alongside these universal standards. Use `start-job` for scoping/delegation and `development` after planning.

## 1. Start from the User's Perspective

**Rationale**
Starting from a feature list blurs whose problem is being solved and adds unnecessary scope. Starting from the user's problem clarifies what is strictly needed.

**Rules**
- Derive each stage from the previous one in order:
  1. **Problem definition**: which user, in what situation, trying to do what, hits what problem — verified with real evidence (data, feedback, user quotes).
  2. **User value**: how this solves the problem and what improves for the user. Align direction-changing choices with the user.
  3. **User flow**: how the user starts, interacts with the system, and receives value, making system responsibilities vs user control points explicit.
- Inherit already-agreed decisions and verify unknowns. If asked for one stage at a time, detail only up to that stage.

## 2. Write PRDs Around Human Decisions and Rationale Only

**Rationale**
A PRD is a decision document for humans. Listing every policy sentence or UI element 1-by-1 buries the actual decisions and creates drift against the change spec.

**Rules**
- Keep PRDs concise (1–2 screens) covering four topics with rationale, without enumerating every atomic policy or UI element:
  1. **Why & What Changes**: target problem, new concepts, core user experience flow (before -> after).
  2. **Policy Topics**: who can/cannot do what, allowed/restricted boundaries, and why.
  3. **Screen Topics**: what information to emphasize, what user action to drive, and why (handoff to UI `design` workflow when screens change).
  4. **Observation Hypotheses & Major Decisions**: what will be observed to judge success (hypothesis, verdict criteria, guardrail metric), major human-approval decisions (e.g., new DB tables), out-of-scope items, and open questions.
- Make hypotheses judgeable: pick a proximal behavioral metric directly on the changed surface rather than revenue; replace arbitrary target numbers with a baseline, sample threshold (exposures/events + max duration), and one guardrail metric (close as "inconclusive" if sample is insufficient or confounded).
- Write PRDs so a colleague without thread history understands immediately: use actual UI copy and graph IDs; omit task dates, raw code symbols, and external doc section numbers (new concept nicknames are decisions, so raise them as open questions).
- Put per-node before/after diffs in the change spec (Section 4), keeping only decisions and rationale in the PRD.

## 3. Derive Metrics and Instrumentation from Observation Goals

**Rationale**
Inventing tracking events upfront accumulates unused events and duplicates metrics already computable from the DB. Working downward from what must be observed keeps only necessary instrumentation.

**Rules**
- Always derive in order: **Product identity & core user journey -> Observation goal (which journey step and why) -> Official metric definition (name + formula) -> Measurement source**.
- Use DB queries for anything recorded in the production DB; add tracking events only for journey stages absent from the DB (impressions, conversions, drop-offs), tagging each new event with its observation goal and metric.
- Before creating a new DB table, check whether existing tables/fields can hold the data. Only propose a new table with explicit justification and human approval.

## 4. Separate Decision Docs from Change Specs, and Build Greenfield Products Skeleton-First

**Rationale**
Mixing node diff tables into human prose hurts readability, while free-form prose alone causes drift in implementation and pre-deploy audits. Greenfield apps that code screens first lock in circular dependencies and multi-writer DB corruption early.

**Rules**
- For apps with a product graph, check current flows, policies, and data via the `product-graph` skill first.
- Maintain a **graph patch (canonical change spec)** alongside the PRD (decision doc). During planning, fill the front half: Layer 1 (product core, user journey, IA, metric definitions) and Layer 2 experience/policy nodes (user activities, screens, UI elements, policies) as `current + evidence -> target`. Keep big decisions in the PRD and translate them to node diffs in the patch. Core design packs and Layer 3 (features, code, DB, events) are filled during dev planning.
- For greenfield (`0->1`) products without code, read [references/zero-to-one.md](references/zero-to-one.md) and establish the skeleton in that order.

**Scope**: Planning, PRDs, and metric/event design for products, services, and user-facing systems. Skip PRDs for Tier 0 simple edits like copy or config tweaks (`development` Section 7).
