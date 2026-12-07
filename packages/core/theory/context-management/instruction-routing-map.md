# HEAD Instruction Routing Map

[Back to task instructions](01-instructions-on-demand.md) · [한국어](ko/instruction-routing-map.md)

This map shows how advertised Skills select a top-level workflow and how a Skill body reads one exact reference or procedure for the current condition. `HEAD_CORE.md` supplies stable ownership and judgment principles; it is not a file or workflow router.

## Instruction Surfaces

```text
Always loaded principles
└── packages/core/head/HEAD_CORE.md

Advertised workflow surface
├── packages/context/skills/*/SKILL.md      (head-context: start-job, research)
├── packages/method/skills/*/SKILL.md       (head-method: product-planning, development, product-graph)
└── packages/skills/*/SKILL.md              (delegate-once, agent-reply)

Condition-selected detail surface
├── packages/method/skills/*/references/*.md
└── packages/procedures/**/*.md
```

## Overall Routing

```mermaid
flowchart TD
    R["User request"] --> SJ["start-job/SKILL.md"]
    SJ --> KIND{"kind of work"}
    KIND -->|"method or quality bar still unknown"| EXPLORE["exploration and quality research<br/>(scoring, 2-3 approaches, entry check, stop condition)"]
    KIND -->|"product or code change"| DEV["development/SKILL.md<br/>risk tier 0 / 1 / 2"]
    KIND -->|"other work"| M{"select execution ownership"}
    DEV -->|"tier 1 or 2"| CP["development/references/change-planning.md"]
    M -->|"execution remains connected to HEAD context"| DIRECT["Direct HEAD execution"]
    M -->|"one bounded result can return once"| ONCE["delegate-once/SKILL.md"]
    CP --> ONCE
    ONCE --> WORKER["one exact delegate-once worker branch"]
```

## Routing Inside head-method

```mermaid
flowchart TD
    PP["product-planning/SKILL.md"] -->|"new product without code"| Z["references/zero-to-one.md"]
    DEV["development/SKILL.md"] -->|"tier 1 or 2 change"| CP["references/change-planning.md"]
    PG["product-graph/SKILL.md"] -->|"pre-release diff and post-release snapshot swap"| RS["references/release-sync.md"]
    PG -->|"existing product without current documents"| PH["references/post-hoc-restore.md"]
    CP -->|"Tier-1 implementation or change planning"| DW["procedures/delegate-once/workers/developer.md"]
    CP -->|"Tier-2 specification-locked implementation"| CW["procedures/delegate-once/workers/coder.md"]
```

A change advances one single result at a time: independent change planning, HEAD confirmation, one blank-slate plan review, then implementation. Each step is a separate one-shot delegation, and HEAD reintegrates its result before the next.

## Role Index

| Instruction surface | Role | Selection condition |
|---|---|---|
| `packages/context/skills/start-job/SKILL.md` | Problem → goal → conditions, kind of work, execution shape | Before proposing or making a solution |
| `packages/method/skills/product-planning/SKILL.md` | User-facing planning, decision PRD, observation → metric → measurement | Planning a product, service, or user-facing system |
| `packages/method/skills/development/SKILL.md` | Development criteria, risk tier, two independent review gates | Before writing, planning, delegating, or reviewing code changes |
| `packages/method/skills/product-graph/SKILL.md` | Graph-first, source-confirmed inquiry | Planning or investigating an app that has a product graph |
| `packages/skills/delegate-once/SKILL.md` | One decided kind of work to one worker | One bounded result can return once |
| `packages/procedures/delegate-once/workers/` | Worker execution contracts (`developer`, `coder`) | `delegate-once` selects that worker |

## Loaded Volume

```text
Always loaded = Core and project base instructions
Advertised = genuine top-level Skills
Conditionally loaded = one Skill body + one exact reference or procedure + only authority/evidence that can change it
```

Run `start-job` before proposing or making a solution. It separates exploration from product change and selects direct work or `delegate-once`. Always-on Core is not a substitute once work context has grown. Do not re-inject Core into the system prefix.
