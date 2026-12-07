# head-runtime

Neutral Core runtime package. The runtime meaning lives in `shared/`; the Claude adapters in `claude/` keep the host connection.

## Ownership

| Role | Path | Meaning |
|---|---|---|
| Shared implementation | `shared/` | Session recovery (context + history-derived memory), compact policy, ledger, prompt composition, work-items, Herdr. One implementation each. |
| Claude adapter | `claude/` | Hook/CLI wrappers: session recovery, PreCompact prompt, compact user turns. |
