# Coder Specification Branch

Use after `delegate-once` selects coder for a fully decided Tier-2 (high-risk) implementation result. HEAD or developer applies development criteria before preparing the specification; coder receives the resulting specification, not the criteria as design authority.

## Contract Readiness

Write one task-specific `context.md` in the task's artifact directory, separate from HEAD's session context. It is the complete implementation specification and names the exact source inputs. It carries the formal detailed change plan from the head-method development skill's change planning, with all five items settled: (1) changed files and modules with their before → after roles, (2) processing order with failure and compensation branches, (3) data and state changes per transaction unit, (4) input/output contracts, error codes, and duplicate-request safety (idempotency), and (5) a verification case table. It states real change rules, not pseudo-code.

Where the product's core design bundle (state transition table, conceptual flow, contracts) already fixes a rule, `context.md` cites that exact bundle entry instead of copying it, and adds only this change's file and transaction rules.

Fix each applicable decision before dispatch:

- primary logic and execution order
- inputs, outputs, and interfaces
- persistent data meaning and schema
- state and state transitions
- validation, exception, and failure behavior
- security, permission, cost, and operational policy
- intended mutations and preservation boundaries
- representative acceptance result

Specify processing rules as well as external behavior. Code-expression details may remain open; choosing another algorithm, processing order, validation policy, or state rule does not belong to coder. A known missing decision returns to the specification author before dispatch.

The dispatch names `context.md` and the runtime handoff, without adding another behavioral brief. Corrections are authored by HEAD, not amendments by coder.

## Worker preflight

The [Coder Core](../../../agents/coder/CODER_CORE.md) governs this check before implementation or test mutation:

1. Read `context.md` and its exact inputs, including the specified processing rules, boundaries, and verification.
2. Determine whether implementation requires a behavior, state, or processing decision not settled there, or whether the actual target conflicts with the specification.
3. If so, make no implementation or test mutation. Return `contract_conflict` with the required decision and source evidence rather than filling the gap.
4. Otherwise translate the specified rules into code and perform the specified verification.
