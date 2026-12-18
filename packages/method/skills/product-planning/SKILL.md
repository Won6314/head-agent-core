---
name: product-planning
description: Read when planning a product, service, or user-facing system, when writing a planning document (PRD), and when deciding metrics or tracking events. Defines how to think from the user's perspective as problem -> value -> user flow, write only the topics a human decides and their reasons in the PRD, and derive metrics and measurement means from observation purposes. Also the starting point when first setting up a new product that has no code.
---

# Product Planning

Planning starts from the user's perspective before dividing internal features or implementation, and writes what humans decide separately from what machines and agents compare. If the product has its own planning procedure, repository, or templates, follow them as well; this skill sets the standards those procedures keep in common. How to divide and delegate work follows `start-job`, and what comes after implementation follows the `development` skill.

## 1. Start from the User's Perspective

**Rationale**
Writing the feature list first blurs whose problem is being solved and which problem, and unneeded features get attached. Only by starting from the problem the user experiences can you tell what is truly needed.

**Rules**
- Derive each step from the one before, in the order below.
  1. **Problem definition**: which user, in what situation, trying to do what, experiences what problem. Confirm it with real evidence (data, feedback, the user's words).
  2. **User value**: how that problem is solved and what gets better for the user. Choices that split the direction are aligned with the user.
  3. **User flow**: how the user starts, what the user and the system exchange, and how the user gets that value. Write it so that what the system takes on and the points where the user judges and controls are visible.
- Carry over what is already agreed, and confirm what is unknown. If asked one step at a time, make it concrete only up to that step.

## 2. Write Only the Topics a Human Decides, and Their Reasons, in the PRD

**Rationale**
A PRD is a document humans read and decide from. Listing every policy sentence or screen element as 1, 2, 3… buries what needs deciding, and the same content then exists in two places, the PRD and the canonical change record, and drifts apart.

**Rules**
- A PRD is one or two screens long and covers the four topics below with their reasons. Do not list individual policies and screen elements one by one.
  1. **Why · what changes**: the problem to solve, newly introduced concepts, the core user experience flow (before -> after).
  2. **Policy topics**: who can and cannot do what, how far it is allowed or restricted, and why.
  3. **Screen topics**: what information is emphasized, what action is encouraged, and why. When screens change, continue with the product's mockup procedure.
  4. **Observation hypotheses and major decisions**: what will be observed to judge success or failure (hypothesis, verdict criteria, guard metric), major decisions that need human approval such as a new table, what is out of scope, and remaining questions.
- Write hypotheses so they can be judged: rather than revenue, pick a near behavioral metric that happens right on the changed screen, and instead of an arbitrary numeric target set a baseline, the verdict sample (number of exposures or actions, and a maximum period), and one guard metric that must not get worse (if the cause cannot be separated because the sample falls short or another change got mixed in, the verdict is "cannot judge").
- Write PRD sentences with the actual screen copy and graph identifiers so that a colleague who does not know the background understands right away, and leave out work dates, code symbol names, and section numbers of other documents (the short name of a new concept is a decision, so raise it as a remaining question).
- Leave the before/after change of each individual node to the canonical change record (Section 4), and keep in the PRD only the decisions that led to choosing that change, with their reasons.

## 3. Derive Metrics and Measurement Means from Observation Purposes

**Rationale**
Making up tracking events first piles up events that feed no judgment and measures twice what the DB can already count. Only by coming down from what must be watched and why does only the necessary measurement remain.

**Rules**
- Metrics and measurement always come down in this order: **product identity and main user journey -> observation purpose (which part of the journey is watched, and why) -> official metric definition (name and calculation basis) -> measurement means**.
- For the measurement means, whatever can be computed from operational DB records is set as a DB aggregate, and tracking events are placed only on parts of the journey that leave nothing in the DB (exposure, conversion, drop-off). With each new event, write which observation purpose and metric it measures.
- For data to be newly stored, first check whether existing tables or areas can hold it. Only when there is a clear reason it cannot go in an existing table, state that reason, get human approval, and create a new table.

## 4. Separate the Decision Document from the Canonical Change Record, and Build a New Product from the Skeleton

**Rationale**
Mixing node comparison tables into prose for humans makes it hard to read, and free prose alone makes implementation and the pre-deploy comparison unstable. So decisions go in the PRD and the nodes that actually change go in the canonical change record. For a product starting without code, coding from the first screen sets circular dependencies and multiple writers of the same data early.

**Rules**
- For an app with a product graph, first check the current flows, policies, and data in the graph, following the `product-graph` skill.
- In such an app, write a **graph patch (the canonical change record)** separately from the PRD (the decision document). At the planning stage write its front part, that is, the Layer 1 nodes (product core (제품코어), user journey, IA, metric definitions) and the Layer 2 experience and policy nodes (user activities (유저 활동), screens, screen elements (화면요소), policies) that will change, as `existing content and evidence -> content after the change`. Major decisions stay only in the PRD, and the patch carries those decisions over node by node. Changes to the core design bundle (핵심 설계 묶음) and Layer 3 (features, code, DB, tracking events) are filled in by the dev planning stage as the back part of the patch.
- When first setting up a new product without code (`0→1`), read [references/zero-to-one.md](references/zero-to-one.md) and build the skeleton in that order.

**Scope**: Planning and PRD writing for products, services, and user-facing systems, and metric and tracking design. A PRD is not written for Tier 0 simple fixes such as copy or config (`development` Section 7).
