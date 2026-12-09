# HEAD Agent Core

The product-neutral skeleton for a HEAD-led agent installation: the coordinating principles, the advertised work skills and their procedures, the worker role cores, and the runtime meaning behind the Claude Code adapters. A project attaches this skeleton; it does not copy it.

## Read first

- [User Guide](packages/core/docs/USER_GUIDE.md) — what a project must provide to attach Core, and how the runtime consumes it.
- [Technical Architecture](packages/core/docs/TECHNICAL_ARCHITECTURE.md) — packages, ownership, the shared runtime, and source boundaries.
- [Foundations](packages/core/docs/FOUNDATIONS.md) — authority, context, continuity, delegation, and evidence from first principles.
- [Theory](packages/core/theory/README.md) — context management and knowledge-graph background.

## Packages

| Package | Owns |
|---|---|
| `packages/context/` | The `head-context` Claude Code (and Antigravity) plugin, published through this repository's marketplace. Install and upgrade: [packages/context/README.md](packages/context/README.md) |
| `packages/context-codex/` | head-context의 Codex 설치 폴더(생성 사본, 손대지 않음; `packages/context/scripts/build-codex.mjs`가 만들고 `packages/context-codex.source.json`이 원본 커밋을 적음). Codex는 `.agents/plugins/marketplace.json`으로 이것을 설치한다 |
| `packages/core/` | `head/HEAD_CORE.md` (always-loaded principles), `docs/`, `theory/` |
| `packages/method/` | The `head-method` add-on plugin: the `product-planning`, `development`, and `product-graph` skills, each with condition-selected `references/`. See [packages/method/README.md](packages/method/README.md) |
| `packages/skills/` | Advertised top-level skills: `delegate-once`, `agent-reply` (`start-job` and `research` ship in `head-context`; the durable `plan-run` Run workflow is retired) |
| `packages/procedures/` | Condition-selected procedures a skill links to |
| `packages/agents/` | Worker role cores: `coder`, `developer`, `reviewer` |
| `packages/head-runtime/` | Runtime meaning (`shared/`), plus the thin Claude adapters (`claude/`) |

`release-manifest.json` selects what a release contains. `packages/core/purity.test.mjs` keeps the tree free of absolute paths, product names, and project session paths.

## Tests

```bash
node --test 'packages/core/**/*.test.mjs' 'packages/head-runtime/**/*.test.mjs'
```

Only behavior tests are kept — real inputs to real outputs. Tests that assert on prose wording, frontmatter, or link presence were removed on 2026-09-08.
