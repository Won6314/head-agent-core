# Graph Comparison Before and After Deploy, and Snapshot Replacement

Read when, in an app with a product graph, comparing a release candidate, and applying the changes to the primary sources and replacing the snapshot after deploy. This corresponds to the pre-deploy diff (step 6) and the deploy and measurement (step 7) of the everyday cycle.

In everyday development, the `graph patch` (canonical change record) has already accumulated in the operations records during the planning and dev planning stages (for a Tier 0 simple fix, the one-line requirement and task record doubles as the patch). The comparison and the candidate snapshot validation **must be finished before deploy**, in the staging space (`staging/<release-candidate>/`), and after deploy only the formal application and the all-at-once replacement are done. The product graph always holds only the one currently deployed version. Each product's deploy procedure and storage adapter point to these steps and connect only the physical storage commands. Do not write the graph update method again separately elsewhere.

## Before Deploy — Comparison in the Staging Space and Candidate Snapshot Validation

For the release candidate commit that has finished QA runtime evidence, do the following in order on a dev server configured like the real service (an environment filled with a dump of the operational DB).

1. **Prepare the staging space**: open a staging space for this release candidate and fix the `graph patch` scope of the requirements bundled into this deploy. For a partial deploy, take as the scope only the patch items that went into this commit.
2. **Machine re-parse of the candidate code and change detection**: extract the Layer 3 actual-things graph and the code map afresh from the candidate commit and compare them by machine with the current operating snapshot. Extract the changed code and features, DB schema and query changes, changes in tracking event sending, module boundary violations (`⚠`), and the list of upper nodes reached by going back up (screen elements, screens, policies, user activities, core design bundles, metric definitions).
3. **Independent observation not biased by the patch or the code** *(task condition)*:
   - **Code change analysis**: a worker in a fresh context that received only the machine change list from step 2 and the actual code diff summarizes, on the basis of the code, what changed and how. During this task, do not hand the worker this release's `graph patch` or the PRD. The comparison is meaningful only when the summary is independent and not pulled along by the patch.
   - **Check of the changed screens and flows from the user's position** *(when screens, guidance, or user activities are affected)*: when step 2 reached screens, screen elements, or user activities (including off-screen notification and email touchpoints), a fresh context not handed the code, the patch, or the PRD (the view of a user arriving for the first time) uses the changed flow directly on the dev server and records the visible copy, behavior, and guidance, the requests actually sent and their results, and the points that were confusing or blocked (omitted for purely internal or backend changes).
4. **Comparison verdict table**: a reviewer the lead (HEAD) assigns sets this release's `graph patch` scope, the code change analysis, and the user-position check result against one another and fills the table on two axes; the lead judges from the table.

   - **Patch ↔ code comparison**:

   | Verdict | Meaning |
   |---|---|
   | Match | The patch and the code change are the same |
   | In the patch only | Written in the patch but not in the code |
   | In the code only | The code changed without a patch (including unauthorized DB or event changes) |
   | Content differs | Both exist but their content differs |

   - **User view ↔ code·policy comparison** *(when screens or user activities are affected)*: places where the behavior and guidance the user saw and understood on the screen do not agree with the actual code and policy (`display·guidance mismatch / flow blocked·worked around / differs from actual behavior`).

   If there is a mismatch, do not move on to deploy. A human and the lead judge and either **fix the code or screens** (send back to implementation, then compare again from step 2) or **fix the decision document and the patch** (send back to planning or dev planning; approve again if it is in the scope of human decisions).
5. **Edit the primary sources inside the staging space**: in line with the changes that passed the comparison, edit only the primary sources in the staging space that will change.
   - Layer 1 and 2 documents and structure files: the affected metric definitions, user activities, screen design documents (screen elements), policies, and the core design bundles of main composite features (state table, the `file:line` anchors of the four-column conceptual flow, QA scenarios, and so on). Update the product's Graph README (`SKILL.md` Section 3) alongside Layer 1 documents only when the product's overall shape, monetization structure, major areas or journeys, graph tooling, or known structural gaps changed materially.
   - Layer 3 auxiliary sources: the meaning files of features, DB items, and tracking events that are new or changed (for a tracking event, always confirm the IDs of the Layer 1 observation purpose and metric definition it measures), and, if modules changed, the module declarations and coding guidelines.
6. **Re-capture only the affected screens**: only when screens changed, take the original capture and the version matched with screen-element numbers again on the dev server with real data and real responses, and put them in the staging space. Images of unaffected screens are not copied.
7. **Candidate snapshot validation and deploy approval**: lay the staging-space edits over the current formal primary sources, build the candidate snapshot and code map, and get them through the reference and boundary checks. Show the comparison verdict table and the candidate validation result to a human and get deploy approval.

Even when only errors in documents, policies, or meaning files are corrected without a code deploy, go through primary-source edits in the staging space -> candidate snapshot validation -> human approval, and, together with the formal application below, leave a document-update baseline release in the operations records. A product that raises its version periodically instead of updating at every everyday deploy also applies, on the same principle, the re-parse of changed code (2), the user-position check of changed flows when screens or user activities are affected (3), the user view ↔ code·policy comparison (4), the edits to changed primary sources and re-capture (5–6), and the snapshot validation and approved replacement (7–8); and if there is no `graph patch` prepared in advance, it compares, instead of the patch ↔ code axis, the changes since the previous version and the user view ↔ code axis.

## After Deploy — Formal Application and All-at-Once Snapshot Replacement

8. **Commit check and formal application**: first check that the commit actually released to operation is the same as the candidate commit approved in step 7. If it differs, stop the application and tell a human. If it is the same, apply the edited primary sources in the staging space (Layer 1 and 2 documents + Layer 3 auxiliary sources) and the new captures to the formal primary-source location (`product/`). After confirming by machine check that every node, image, and report path points only to the formal location and not to the staging space, replace the current snapshot with the new snapshot in one go.
9. **Release record and staging space cleanup**: leave the release in the operations records (version, included patch scope, commit range, the comparison verdict table carried over, and the document and code baselines before and after replacement for rollback), and update the state of the linked requirements and tasks. Then empty the staging space and the previous snapshot. Commands that write to physical storage follow the product's storage adapter.
10. **Collecting live-service measurements and judging the hypothesis**: when the verdict deadline (sample and period) is reached, collect the live-service DB and tracking data and record them as an observation, judge the hypothesis of that requirement, and carry it on to the next backlog.

If a rollback happens because of a failure after deploy, add a rollback release to the operations records, go back to the document and code baselines written in the previous release, and bring the product graph snapshot back in line right away.
