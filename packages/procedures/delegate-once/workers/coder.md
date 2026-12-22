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

Specify processing rules as well as external behavior. Code-expression details may stay open; the algorithm, processing order, validation policy, and state rules are fixed in the specification. A known missing decision goes back to the specification author before dispatch.

The dispatch names `context.md` and the runtime handoff, without another behavioral brief. HEAD authors any correction to `context.md`.

## Worker Readiness

Coder runs the readiness check of [Coder Core](../../../agents/coder/CODER_CORE.md) before any implementation or test change, and refuses with `contract_conflict` and no code changed when a decision is open or the target conflicts with the specification. HEAD answers a refusal by correcting `context.md`, returning to change planning when the plan itself changes, and dispatching again.
