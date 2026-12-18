---
name: research
description: Load when gathering facts for decisions or exploring methods, technologies, root causes, and solutions. Defines when to read directly vs delegate to one or multiple independent agents, and how to verify returned results against primary sources.
---

# Research

Choose the research mode based on whether the target is known. When you can name what you are looking for and know where the answer lives (what a doc says, how a library works, key points of a page), read directly by default and delegate to a single agent only when volume is too large (Section 1). When candidates only emerge through exploration (solutions, implementation approaches, unknown root causes), delegate independently to multiple agents regardless of data volume (Section 2). In both modes, require source citations on every item and verify key claims against the originals (Section 3).

## 1. Read Primary Sources Directly When the Target Is Known

**Rationale**
Research findings become the premise for downstream decisions. Summarized secondhand findings look like facts even when wrong and propagate hallucinations downstream. Reading primary sources directly reduces errors and preserves traceability. Delegate only when reading volume would crowd out judgment context.

**Rules**
- Read primary sources directly for judgment. Start from session history (`read`), then any project-defined index (such as a product graph) to narrow target files, then read those files/code/docs/pages directly.
- Inspect the scope and size (file count, page count, record count) before reading. Delegate to one agent only when volume would overwhelm this conversation's context, specifying the exact questions and target sources.
- If size is unknown upfront, read a sample first to gauge remaining volume before deciding.

**Scope**: Gathering facts from primary sources to inform HEAD's judgment, planning, or answers. Not for open-ended exploration (Section 2) or implementation/review (see `start-job`).

## 2. Delegate Open-Ended Exploration Independently to Multiple Agents

**Rationale**
Exploring an unknown problem in a single context produces minor variations of the first idea, and bias deepens as details accumulate. Multiple fresh agents that cannot see each other's outputs explore genuinely different angles. Including HEAD's preconceived idea in the brief defeats independence.

**Rules**
- Assign the same question to multiple fresh-context agents that cannot see each other's work; use diverse models when available.
- Give each agent the problem, goal, constraints, and confirmed starting facts only. Omit HEAD's own tentative ideas from the brief and compare them alongside returned options afterward.
- Group returned proposals into: converged across agents, unique to one agent, and conflicting. Present only decision-changing options to the user with a recommendation.

**Scope**: Open-ended searches for solutions, implementation strategies, technologies, or unknown root causes. Not for targeted lookups (Section 1) or executing an already-chosen approach.

## 3. Verify Returned Results Against Primary Sources

**Rationale**
Research outputs can contain errors, and outdated assumptions can be repeated identically by multiple agents — consensus alone is not proof. Citations enable verification against ground truth.

**Rules**
- Require every returned item to include its exact source location (file + line, page + section, or URL) and separate observed facts, inferences, and unfound items.
- For proposed approaches/solutions, require source references, working examples (if any), and unverified points for each option.
- Verify decision-critical findings and chosen option evidence against the cited primary source before acting. If any citation is wrong, audit additional items from the same report.
- Include exact source locations when recording or handing off your own research.
- In multi-round or long-running work with a living outline, place verified findings into the matching outline sections (1–2 sentence current conclusion + citation), split/merge/reorder sections when findings reshape the structure, move overturned values to `Corrections`, and record remaining unknowns or source conflicts under `Open Gaps` before starting the next step.

**Scope**: Facts and proposals gathered for decision-making. Not for built artifacts/code (verify those by runtime evidence per `development`).
