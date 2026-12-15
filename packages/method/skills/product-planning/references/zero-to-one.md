# Greenfield Product Bootstrapping (`0->1` Exploratory Mode)

Read when starting a new product with zero existing code. Coding screens immediately locks in circular dependencies and multi-writer DB corruption early. Build the skeleton via steps 1–4 first, then join the regular cycle at step 5. Store canonical outputs in product source docs (Layers 1–2 and Layer 3 auxiliary sources) and keep exploration iterations in session logs.

## 1. Align Core Activities, Data Entities, and Observation Goals Together

- Under a one-page Product Core (who gets what value), define three items together:
  - 5–8 core user activities (distinct tasks from the user's perspective).
  - 5–8 long-lived core data entities shared across activities.
  - Initial observation goals and metrics (what to watch on core journeys, how to calculate it, and whether it comes from DB or tracking events, per `product-planning` Section 3).
- Do not draft these in isolation — activities produce data and journeys define observation goals.

## 2. Assign One Owning Module per Core Table

- Partition domain modules so each core DB table (core state) has exactly one writing module. Record each module's one-line responsibility, owned data, and public entry API.
- Align module boundaries 1:1 with the actual directory layout. This becomes the Layer 3 module declaration.

## 3. Establish Dependency Rules and Automated Boundary Checks Before Coding

- Define allowed call direction: `Entry -> Flow/Orchestration -> Domain Module Public API -> Shared/External`.
- Document the shared-module catalog (project-specific wrappers over external libraries) and coding guidelines (`condition -> action` rules).
- Enforce machine-checkable boundary rules via lint checks before writing the first feature code.

## 4. Sketch the 3–5 Most Complex Core Flows Upfront

- Pick only the 3–5 hardest core activities and draw a 4-column conceptual flow (`Screen/Entry | API Entry | Collaborating Modules | DB/External`, conceptual I/O, failure/async branches) plus core entity state transition tables (allowed/forbidden transitions) on top of the module skeleton.
- If circular dependencies or missing intermediate states appear, fix steps 1–3 before coding.
- These become the initial Core Design Packs; leave simpler features unsketched.

## 5. Approve the Initial Release Baseline and Join the Regular Cycle

- Before launch v1, update source docs, code, and graph directly against the dev branch without full ops ceremony (requirements, graph patches, pre-deploy diff).
- Get human approval on the v1 launch commit as the first baseline snapshot.
- Route all subsequent changes through the standard cycle: `Requirement -> PRD & Graph Patch -> Dev Plan -> Blind Plan Review -> Implementation & QA -> Pre-Deploy Diff -> Release`.
