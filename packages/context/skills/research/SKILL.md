---
name: research
description: Read when starting to gather facts a judgment will use, and when starting to look for a way to build something, a technology, a cause, or a solution. Decides whether to read directly or hand it off, whether to one or to several, and how to check the results received.
---

# Research

Research splits along two axes: whether the target is known or open-ended, and whether a summary suffices or primary reading is required. Searching across files, records, or logs to locate facts or summarize material is handed off to a fork or an agent that attaches the exact source location to every item, keeping raw search noise out of the judging context; whenever a returned summary is thin, inconsistent, doubtful, or carries the judgment, read that primary passage directly at once (Section 1). Read directly from the start when summarizing would lose what matters or when the target is already narrowed to a short primary source (Section 1). Open exploration where candidates appear only once you look goes separately to several independent contexts—using different model families where cross-model tools are available and distinct reasoning tendencies help—that cannot see each other (Section 2). Either way, results are received with a source attached to each item and confirmed against the primary source when needed (Section 3).

## 1. Hand Off Summary Surveys with Source Locations, and Read Directly What Should Not Be Summarized

**Rationale**
Sweeping multiple files, long codebases, or raw logs inside the main conversation fills the judging context with search noise and narrows later decisions. At the same time, an untraceable summary looks like fact even when wrong. Handing the sweep off while requiring an exact source location (`file:line`, section, record ID) on every finding keeps the main context light and lets HEAD verify any critical or doubtful point directly in the primary source.

**Rules**
- Hand off multi-file, log, or record searches and summary surveys, requiring the exact source location on every returned item and separating observed facts, inferences, and unfound items. A search that needs the input held here, or that fits either way, is forked; one that must not be pulled by this conversation is delegated to a new agent.
- If a returned summary is thin, self-contradictory, or suspicious, or if a specific passage carries the decision, open and read that primary source directly right away.
- Read directly from the start when the text itself is what is judged (tone, phrasing, visual or UX flow, what the user will approve), or when one look at a short passage settles it. When one check starts leading to the next, hand the rest off.
- If there are work records or a project investigation entry point (such as a product graph), start there before sweeping raw files.

**Scope**
- Used for: when HEAD looks in the primary sources for facts to use in a judgment, a plan, or an answer.
- Not used for: exploration where no one knows what will turn up (Section 2). Implementation, review, and producing a set deliverable (whether to delegate those follows the execution mode in start-job, Section 4).

## 2. Exploration Where No One Knows What Will Turn Up Is Delegated Separately to Several

**Rationale**
When exploration where no one knows what will turn up is done in only one context, it finds only variations of the ideas that have already come up. The longer a context has handled one problem, the more easily it is stuck in the direction it first saw, and the harder it is for it to notice by itself. This holds even when there is little material. When the work is delegated separately to several agents that cannot see each other's content, each looks for an answer from a different direction. If the brief states the option HEAD has thought of, all of them explore on the basis of that option, and delegating separately to several loses its point.

**Rules**
- Delegate the same question separately to several agents that do not know of each other. Have each start in a new context, using different model families where cross-model tools are available and distinct reasoning tendencies help.
- Give each the problem, goal, and constraints. If there are confirmed facts that will be the starting point of the exploration, give them as well. The option HEAD thought of beforehand is not written in the brief; it is set alongside and looked at when the results come back and are compared.
- Sort the returned options into those several produced together, those only one produced, and those that conflict with one another. Present to the user only the options where the conclusion changes with the choice, together with a recommendation.

**Scope**
- Used for: when no one knows what will turn up, as when looking for candidate solutions, ways to implement, technologies, or causes.
- Not used for: research where what to find is settled (Section 1). Implementing or reviewing a method already chosen.

## 3. Check Received Results Against Their Sources

**Rationale**
Research results can be wrong, so only with a source location attached to each item can they be compared against the primary source and confirmed. Outdated knowledge or a common misconception is sometimes put forward identically by several agents, so the fact that several produced the same option is not, by itself, evidence.

**Rules**
- When delegating, have the location where each item of the result was confirmed attached to it (file and line, page and paragraph, source address). Receive separately what was seen, what was inferred, and what was not found.
- When receiving options for a method or solution, receive with each option its source, an example that actually works (if there is one), and the points not yet confirmed.
- Among the received results, the items that affect the judgment and the evidence for the option to be chosen are used after comparing the stated source against the primary source. If the comparison turns up something wrong, compare further items of the same result as well.
- When recording what you researched yourself or handing it on elsewhere, also attach to each item the location where it was confirmed.
- In multi-round or long-running work with a living outline (or the wiki root when one is open), place verified findings into the matching outline sections (1–2 sentence current conclusion + citation), split/merge/reorder sections when findings reshape the structure, move overturned values to `Corrections`, and record remaining unknowns or source conflicts under `Open Gaps` before starting the next step.

**Scope**
- Used for: facts gathered and options found for use in a judgment.
- Not used for: deliverables made or fixed through delegation. Such results are confirmed by the standard of the work in question (runtime evidence, if it is development).
