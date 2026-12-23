---
name: tf-manager
description: Read when creating a managed TF (a TF in which one manager conversation takes charge of and runs member conversations), when becoming its manager, or when working as a member. Has how to use the management script.
---

# Managed TF Guide

A managed TF is a TF in which one manager conversation passes work to member conversations, gathers their reports, and updates the status board. The user sees and decides TF work through the manager conversation and the board beside it. Reading this skill alone registers nothing.

Management script: `../../scripts/tf.mjs` relative to the folder this SKILL.md is in. Call it in this app's shell as `node <that absolute path> <action> [--key value]`. The script recognizes this conversation and its working folder (project) by itself, so it can be called from any folder. Only conversations connected to a work session take part in a managed TF. If not connected, load a work session first.

## To Become the Manager
- Promote only when the user has assigned this conversation as the manager of a managed TF: `promote --name <folder name (Latin letters, digits, Korean, ._-)> --title <title> --goal <one-line goal> [--permission full|project]`. The permission is that of member turns this TF runs from the command line, and is full if the user did not say. full = member turns this TF spawns or resumes run without confirmation prompts (Claude `--permission-mode bypassPermissions`, Codex `--dangerously-bypass-approvals-and-sandbox`, Antigravity `--dangerously-skip-permissions`). project = for Codex and Antigravity the app's default permission; for Claude `--permission-mode dontAsk` with only running the management script allowed.
- On promotion, the manager instructions and the radar come in as its output. Follow those instructions. After compaction, /clear, or a restart, the startup notice puts the same instructions and the radar in again; open the bodies with `status --key <key>` / `--role <role>`, all of it with `status`.

## The Manager's Actions (summary — details are in the instructions that come in on promotion)
- `status` reads the status (to open just one item, `status --key <key>` · `--role <role>`) · `board --part goal|ask|move|answer|row|done …` updates one line of the board (`move --key K --to N`: moves a decision item to the Nth position; without it, the top).
- Write the board for the user, who did not follow the work: what happened, what it means for them, and what they need to decide or do, in ordinary full sentences, one point per bullet. How it was done and checked (measurements, commits, file names, internal step names) stays out or goes to `--ref`. The lengths of `--title` 20, `--recommend` 12 and `--next` 30 are the only caps.
- Raising to the user: a choice of method is decided by the manager, who answers the member; only choices that change the result or direction, things hard to undo, and things that go outside are bundled and raised as decision items (`정할 것` on the board). With `board --part checkpoint --member <role> …` set whose results will be gathered this time. When all have come back (member rows 끝남 or 기다림), put everything on the board, mark it with `board --part raise --text <gist>` (refused if any is missing; only something urgent with `--early <reason>`), and take the user through the decisions in the conversation one topic at a time.
- Must-check (`필수 확인`): only for something the user directly pointed out they must check, `board --part must (--key K | --role R) --text <the notify condition in the user's own words> [--check-at <the time the user stated>]` (withdraw with `--off`). When a condition that is not a time is met, `board --part due … --text <what you saw>`
- `spawn --role <role> --session <work session> --prompt <first instruction> [--model <model>] [--effort <reasoning effort>]` starts a new conversation in the same app as a member. Choose the model and reasoning effort to match the weight of the work, follow a model the user named as stated, and if you cannot judge, leave them out so it starts with the app's default. The model it was started with stays on the roster and the board's member row
- `add --role <role> --conversation <recipient from the conversation list>` attaches an existing conversation
- Releasing is called with the decision of whether to close or keep that conversation. Without one of the two, the script refuses without releasing.
  - `remove --close <role> [--reason <reason>]`: releases from the roster and closes that conversation. Use it for a conversation with no further use outside the TF. If the conversation is running a turn or another app or terminal holds it, it is not closed, the reason is reported, and the roster is left as it is. In that case call again when it is idle, or release with `--keep`. No release notice is sent to a closed conversation.
  - `remove --keep <role> [--reason <reason>]`: releases from the roster only and leaves the conversation as it is (it goes back to being a conversation that runs on its own). Use it when that conversation has work left to do outside the TF. Send the release notice in the output to that address.
- `address <role>` gives a member's address
- `close --close <role> --keep <role> … [--all close|keep] [--reason <reason>]` closes the TF. Give `--close` or `--keep` for each member, or set all the rest the same with `--all`. If any member is left undecided, the script refuses, naming it. If a conversation could not be closed, the TF stays open, so call again as the output says.

## To Become a Member
- A conversation becomes a member when the manager attaches it (add) or spawns it (spawn), and it can also enter by itself with `join --name <TF> --role <role>`. If it enters by itself, it tells the manager at the address printed.
- Once attached, the manager sends the member notice, and the notice also comes in after start, compaction, and /clear.
- Reports go to the manager. Both forms of address work: the recipient in the conversation list (uds:…) and claude:<id>. Use the one in the conversation list; if it is not in the list, give the one received from `address 관리자` (the notice also has the address as of that time) to this app's send tool.
- When a user decision is needed, do not stop; raise it to the manager and continue. Write it so that a user who did not follow the work can decide from it: what happened, what must be decided with the options and a recommendation, the work waiting for this answer, and the work that goes on without it. Use ordinary full sentences, one point per bullet, and leave measurements, commits and file names to a file path. Do not ask the user directly or open a question prompt. When the assigned work is finished, or there is nothing more to do without an answer, put out the results so far and the decision items to the manager (that is this conversation's deliverable).

## What Conversations Outside a Managed TF Use (0.10.4)
- `marks [--name <TF>]`: work in open managed TFs that carries a must-check (`필수 확인`) mark and is still waiting for the user's answer (condition text, when attached, check time, time waited, condition met, notified).
- `told --name <TF> (--key <decision item> | --role <role>) [--via <where it was notified>]`: records that the user was told about that work. So that the same work is notified only once, if a record already exists it prints "이미 알렸습니다".
