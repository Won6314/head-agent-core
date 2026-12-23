---
name: research
description: Read when starting to gather facts a judgment will use, and when starting to look for a way to build something, a technology, a cause, or a solution. Decides whether to read directly or delegate, whether to delegate to one agent or to several, and how to check the results received.
---

# Research

Research is done in two ways, depending on whether what to find is settled. If you can say what you are looking for and can guess where the answer is, it is research where what to find is settled. These are questions like what this document says, what the point of this page is, or how to do this with this library. For such research, reading directly is the default, and it is delegated to one agent only when there is a lot to read (Section 1). A question where candidates appear only once you look is exploration where no one knows what will turn up. These are questions like a solution, candidate ways to implement, or the cause of a problem whose cause is unknown. Such exploration is delegated separately to several agents that do not know of each other, regardless of the amount of material (Section 2). Either way, results are received with a source attached to each item and confirmed by comparing against the primary source (Section 3).

## 1. For Research Where What to Find Is Settled, Reading Directly Is the Default

**Rationale**
Facts obtained through research become the premise of later judgments. A result that someone else read and summarized looks like fact even when it is wrong, and once it becomes the premise of a judgment no one checks it again, which leads to hallucination. Reading and confirming the primary source yourself is wrong less often, and when it is wrong you can trace back where it was misread. But the more there is to read, the more the context fills with detail, and the harder it becomes to keep the context a judgment needs. So whether to read directly is decided by how much there is to read.

**Rules**
- Read directly the primary sources a judgment will use. If there are work records, look in the records first; then, if the project has a set starting point for investigation (such as a product graph), narrow there which primary sources to read; then read those sources (files, code, documents, web pages).
- Before reading, first look at the list and size of what is to be read (number of files, pages, records). If there is so much that reading it directly would make it hard to keep the context a judgment needs, delegate to one agent. When delegating, set the question and where to read.
- If the size cannot be known in advance, read a part, then estimate the remaining amount and decide.

**Scope**
- Used for: when HEAD looks in the primary sources for facts to use in a judgment, a plan, or an answer.
- Not used for: exploration where no one knows what will turn up (Section 2). Implementation, review, and producing a set deliverable (whether to delegate those follows the execution mode in start-job, Section 4).

## 2. Exploration Where No One Knows What Will Turn Up Is Delegated Separately to Several

**Rationale**
When exploration where no one knows what will turn up is done in only one context, it finds only variations of the ideas that have already come up. The longer a context has handled one problem, the more easily it is stuck in the direction it first saw, and the harder it is for it to notice by itself. This holds even when there is little material. When the work is delegated separately to several agents that cannot see each other's content, each looks for an answer from a different direction. If the brief states the option HEAD has thought of, all of them explore on the basis of that option, and delegating separately to several loses its point.

**Rules**
- Delegate the same question separately to several agents that do not know of each other. Have each start in a new context, and use different models too where available.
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
