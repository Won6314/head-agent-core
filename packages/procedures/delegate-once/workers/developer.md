# Developer One-Shot Branch

Use after `delegate-once` selects `developer` for one bounded engineering result in one of two modes: change planning (design mode) or Tier-1 implementation (implementation mode). One delegation carries one mode.

HEAD applies the shared head-method [development skill](../../../method/skills/development/SKILL.md) when preparing the result; its change planning reference sets the plan depth each mode uses. Supply that standard and the project's adopted conventions to developer, including the Section 6 real-environment verification path (and repository test scope only when settled high-damage behavior requires it) in the brief.

## Contract

HEAD supplies the exact subset of its whole-outcome context needed to execute the result, compiled from the developer's available starting context. Material facts and relationships are stated or supplied through exact readable authority references rather than assumed from HEAD's private context. The developer performs local source inspection, implementation or planning, correction, and proof inside that bounded context. Primary code, graph, and document sources stay open; prior planning chatter and overturned drafts are not passed.

Every brief carries a one-page product background slice: the product core, the target user activity flow, the policies that apply, and the target modules' code map and owned data. It adds the confirmed parent documents for the mode.

The bounded context states:

1. the required observable output or state and its acceptance boundary;
2. authoritative inputs, locked boundaries, and revisable defaults;
3. the real consumer;
4. the exact mutation boundary;
5. the behavior and state to preserve; and
6. one representative proof from authoritative input to the consumed result in the real environment.

The developer chooses local implementation details inside the contract and returns a bounded conflict when the result cannot be produced without changing a parent decision or boundary.

The contract names a prohibited implementation only when it is a plausible local choice that would materially violate the result, and pairs it with the required behavior.

## Mode 1: Change Planning (Design Mode)

- Input: the approved PRD, approved screen design when screens change, and the front part of the graph patch (layer-1 and layer-2 experience and policy changes).
- The developer reads the actual code and product graph against those inputs and leaves application code untouched.
- Output: a development direction draft (reuse, owning modules, changed data/contracts/external dependencies, release order and rollback/data migration when schemas, persistent data, or rollout order actually change, Section 6 real-environment verification scope plus permanent test scope only when settled high-damage behavior warrants it, and an ADR only when a large structural choice was made), the back part of the graph patch when applicable, and the detailed change plan at the requested tier's depth (Tier-1 concise short form without a mandatory permanent-test slot, or Tier-2 formal five items), each grounded in `file:line` evidence.
- If a parent decision is blank or the actual code conflicts with it, the developer stops without filling the gap and returns `contract_conflict` before producing a plan that depends on it.

## Mode 2: Tier-1 Implementation

- Input: the HEAD-confirmed Tier-1 short plan with its real-environment verification checks.
- The developer implements the main-line code change (adding permanent test code only when the plan explicitly calls for repository tests on settled high-damage behavior), decides local function decomposition, names, and internal structure, and returns real-environment execution evidence.
- If implementation requires a new policy, data meaning, or parent contract change, the developer stops the affected work and returns `contract_conflict`.

## Return

The developer returns artifacts and direct evidence. HEAD reintegrates them into the whole-outcome context and judges the result.
