# Skills

Top-level workflows advertised to HEAD through runtime Skill discovery. Detailed condition-selected branches live outside Skill discovery under [`packages/procedures/`](../procedures/README.md).

## Work routing

- Run `start-job` (from the head-context plugin, `packages/context/skills/start-job`) before proposing or making a solution: problem → goal → what already exists → how it gets solved → the smallest set that produces it.
- Use `product-planning` (head-method add-on, `packages/method/skills/product-planning`) for the user-facing planning sequence: problem → user value → user flow, the decision-focused PRD, and observation → metric → measurement, before breaking down internal functions or implementation.
- Continue directly when implementation and proof remain connected to HEAD's active whole-outcome context.
- Use `delegate-once` when HEAD already holds the whole context and one bounded result can independently return once. Larger product changes run as a sequence of such single results (change planning, plan review, implementation) under the head-method `development` skill.
- The durable `plan-run` Run workflow is retired.
- Worker branches are procedures, not independently advertised Skills.

## Shared catalogue

- [agent-reply](agent-reply/README.md)
- [delegate-once](delegate-once/README.md)
- [product-planning](../method/skills/product-planning/SKILL.md) (head-method)

Browser workflows belong to projects that own the browser daemon and profile binding.
