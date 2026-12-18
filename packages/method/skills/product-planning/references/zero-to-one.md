# Initial Build of a New Product (`0→1` Exploration Mode)

Read when first setting up a new product that has no code. In a new app, coding straight from the first screen sets circular dependencies and multiple writers to the same DB data early. So before writing code, lay the skeleton with steps 1–4, and join the everyday cycle with step 5. The result of each step is kept as the product's source documents (Layer 1 and 2 documents, Layer 3 auxiliary sources), and the trial and error along the way stays in the work session records.

## 1. Pick Out Core Activities, Data, and Observation Purposes Together

- Under a one-page product core (제품코어: what value is given to whom), pick out the following three together.
  - 5–8 core user activities (유저 활동): activities the user recognizes as one piece of work.
  - 5–8 long-lived core data entities: data that stays for a long time and is used by several activities together.
  - Initial observation purposes and metrics: what must be watched on the core journey and why, which metric measures it, and where it is measured (DB or tracking event). The derivation order follows Section 3 of SKILL.md.
- Do not make the three separately. Activities produce data and the journey produces observation purposes, so fit them together in one sitting.

## 2. Divide So That Only One Module Writes Each Core Table

- Divide the large modules so that each DB table (core state) is written by only one domain module. For each module, write a one-line responsibility, its owned data, and its public entry point.
- Match the module division 1:1 with the actual folder structure. This declaration becomes the module declaration in the Layer 3 auxiliary sources.

## 3. Put Boundary Rules and Checks in Place Before Code

- Decide the allowed call direction: `entry -> flow -> domain module public entry point -> shared/external`.
- Write the list of shared modules (the designated place for general-purpose handling that puts this product's way on top of external libraries) and the coding guidelines (in condition -> action form).
- Whatever among these boundaries can be blocked by machine is made into a boundary lint and installed before the first code.

## 4. Draw the 3–5 Most Complex Core Flows in Advance

- Choose only the 3–5 most complex core activities and, on the module skeleton from step 2, draw the fixed four-column conceptual flow (`screen/entry · API entry · collaborating modules · DB/external`, conceptual inputs and outputs, failure and async branches) and the core entity state transition table (allowed and forbidden moves).
- If a circular dependency or a missing intermediate state shows up while drawing, fix steps 1–3 before coding.
- This drawing becomes that feature's first core design bundle (핵심 설계 묶음). The remaining features are not drawn in advance.

## 5. Get the First Release Baseline Approved and Join the Everyday Cycle

- Until the first release, without the operating cycle (requirements, graph patch, pre-deploy comparison), keep things up by directly editing the source documents and code to match the development base branch and rebuilding the graph.
- At the first release commit, get human approval and confirm that version as the first baseline snapshot.
- Every change after that goes through the everyday cycle (requirement -> PRD and graph patch -> dev planning -> plan review -> implementation and QA -> pre-deploy comparison -> deploy).
