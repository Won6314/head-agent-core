---
name: tf-manager
description: Read when creating a managed TF (one manager conversation coordinating member conversations), acting as TF manager, or working as a TF member. Documents the TF management script and commands.
---

# Managed TF Guide

A managed TF has one manager conversation delegating tasks to member conversations, collecting reports, and updating the TF status board. The user monitors and makes decisions through the manager conversation and its side board. Reading this skill alone does not register anything.

Management script: `../../scripts/tf.mjs` relative to this `SKILL.md`. Invoke via shell as `node <absolute-path> <action> [--key value]` from any directory (the script resolves this conversation and its project automatically). Only conversations connected to a work session can participate in a managed TF — load a work session first if unconnected.

## Becoming a TF Manager
- Promote only when the user explicitly assigns this conversation as TF manager: `promote --name <folder-name (alphanumeric, Korean, ._-)> --title <title> --goal <one-line goal> [--permission full|project]`. `--permission` controls CLI member turns (default `full`): `full` runs spawned/resumed member turns without confirmation prompts (Claude `--permission-mode bypassPermissions`, Codex `--dangerously-bypass-approvals-and-sandbox`, Antigravity `--dangerously-skip-permissions`); `project` uses default app permissions for Codex/Antigravity and `--permission-mode dontAsk` allowing only the TF script for Claude.
- Promotion outputs the full manager instructions and current status. Follow those instructions; after compaction, `/clear`, or restart, startup hooks re-inject them automatically.

## Manager Commands (Summary — full rules arrive on promotion)
- `status` reads current state · `board --part goal|ask|move|answer|row|done ...` updates one board entry (`move --key K --to N` moves a decision item to position N, default top). Keep summary fields concise and put details in detail fields (`ask` `--title` <=20 chars, `--recommend` <=12 chars; `row` `--next` <=30 chars).
- Raising decisions to the user: resolve execution/method choices yourself and reply directly to members; escalate only choices that change outcome/direction, irreversible actions, or external actions as bundled `ask` items. Register expected deliverables with `board --part checkpoint --member <role> ...`; once all checkpoint members report back (`done`/`waiting`), raise them together with `board --part raise --text <summary>` (raising early is refused unless urgent with `--early <reason>`).
- Must-check mark (`필수 확인`): attach only when the user explicitly states they must check an item themselves via `board --part must (--key K | --role R) --text <user's exact trigger condition> [--check-at <user-stated time>]` (clear with `--off`). When a non-time condition is met, record `board --part due ... --text <observed evidence>`.
- `spawn --role <role> --session <work-session> --prompt <initial-brief> [--model <model>] [--effort <effort>]` launches a new member conversation in the same app. Choose model and reasoning effort according to task weight, follow any user-specified model, or omit both to use the app default. Chosen values appear on the roster and board row.
- `add --role <role> --conversation <recipient-from-conversations>` attaches an existing connected conversation as a member.
- Removing a member requires explicitly choosing `--close` or `--keep` (omitting both is refused):
  - `remove --close <role> [--reason <reason>]`: removes from roster and closes the conversation (use when no work remains outside the TF). Refuses without modifying the roster if the conversation is mid-turn or attached elsewhere — retry when idle or use `--keep`. Sends no detach notice.
  - `remove --keep <role> [--reason <reason>]`: removes from roster while keeping the conversation open as a standalone thread. Send the printed detach notice to its address.
- `address <role>` prints a member's recipient address.
- `close --close <role> --keep <role> ... [--all close|keep] [--reason <reason>]` closes the TF. Specify `--close` or `--keep` for every member (or `--all` for remaining members). If any conversation cannot be closed, the TF stays open so you can retry or switch to `--keep`.

## Working as a TF Member
- Members join by being attached (`add`), launched (`spawn`), or self-joining via `join --name <TF> --role <role>` (if self-joining, notify the manager at the printed address).
- Once attached, the manager sends member instructions, which also re-inject on startup, compaction, and `/clear`.
- Report to the manager using the recipient address from `conversations` (`uds:...` or `claude:<id>`), falling back to `address 관리자` (or the address in member instructions) if absent from the live list.
- When a user decision is needed, do not block — escalate to the manager with four items (what needs deciding / options + recommendation / work blocked by this answer / work continuing without it) and keep going on unblocked tasks. Never ask the user directly or open a question dialog. When finished or fully blocked, deliver all results and open decisions to the manager.

## For Conversations Outside the TF (0.10.4)
- `marks [--name <TF>]`: lists open TF items carrying a `필수 확인` mark still awaiting user response (condition, timestamp, check-at time, wait duration, due status, notified status).
- `told --name <TF> (--key <ask-key> | --role <role>) [--via <channel>]`: marks that the user has been notified so duplicate alerts are prevented.
