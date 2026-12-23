# After-the-Fact Restoration of an Existing Product (Setting Up the First Baseline Graph)

Read when setting up the first baseline snapshot for an existing product that is already in operation but whose planning documents are missing or outdated. Fix the commit to be restored to a single one, go in the order `0 preparation -> A·B two-sided extraction -> C plan integration -> D merge and reality check -> F switch to the baseline version`, and then join the everyday cycle. For a new product without code, use the `0→1` procedure of the `product-planning` skill instead of this procedure.

```text
A. Write from the screens ── temporary graph: screen layer + front-end-view inference ──┐
                                                                                        ├──▶ C. Plan integration·trial ──▶ D. Merge and reality check ──▶ F. Switch to the baseline version
B. Build up from the code ── temporary graph: Layer 3 actual things·auxiliary sources + code inference ┘
```

- A and B are made separately under the **task condition** of not looking at the opposite side's output. The places where the two inferences differ are the key gaps for C and D to find. This condition applies only during this task; ordinary roles have no restriction on reading primary sources.
- Start a fresh context at every step where the viewpoint changes, and hand over only the confirmed outputs the next viewpoint needs instead of the previous context's long conversation.
- When each section ends, load it as a temporary graph, finish the self-checks inside that layer, and then merge in D. When there are only screens or only code, go only as far as the A-only or B-only temporary graph.

## 0. Preparation

- **Fix the target commit**: fix the live address and the baseline commit to a single one. If there are several services (web, API, worker, and so on), record each commit and the time differences between services.
- **Runtime environment**: for your own product, use a dev server filled with a dump of the operational DB, that is, the same environment as the real service. Do not build a separate test environment with fake data or fixed responses. If the dev server code differs from the baseline commit, record the changed files in advance. For an external product without code, collect only the range visible in the browser with the public environment and an ordinary account.
- **Preparing and isolating account states**: states such as guest, new, free, paid, quota exhausted, and admin are made by the side that knows the code and DB, and internal manipulation methods are not handed to the A worker. So that the same browser or account is not used at the same time, run in turn or give each worker its own account.
- **Classifying existing material**: among the existing planning documents, approved policies, and old graphs, separate what will serve as the base for C from what will only be consulted and compared.
- **Small preliminary trial**: for a stack being restored for the first time, first run A→D all the way through with a few representative screens and one journey, have the user confirm the per-stack boundary criteria, and use it as the model.

## A. Write from the Screens *(task condition: no reference to the code or the existing graph)*

Start an actual browser with an automation tool and look and click directly. Steps 1–4 change viewpoint, so start a fresh context at each step (do not use a conversation fork, where the code context remains).

1. **Exploration (tester's view)**: for each screen × state, extract every interactive element from the DOM and accessibility tree without omission, and click them while switching account states. Leave the list of screen × state (including how to reach each) and the operation record (the element clicked; the method, address, identifying headers, status code, and order of the requests actually sent; stream events; the state that changed). The request and stream records are left mechanically by a tool running alongside. Response bodies are saved only in the dev environment and with test accounts.
2. **Screen specification and capture (screen planner's view)**: for each state, make a draft screen design document (screen element numbers, the actual copy, the visible behavior and movement, display policies), the original capture (HTML, PNG), and a position-matched version with screen-element number boxes laid over it. The tool attaches the request records from step 1 as the evidence for the `screen element -> feature` links.
3. **First-time user trial**: for each major journey, give a new worker only the starting situation, what they want, and the account (not the results of steps 1 and 2) and have them use it like a real user. Leave what they tried to do, where they were confused, and whether there was a detour path not found in step 1.
4. **Front-end-view inference (product planner's view)**: taking steps 1–3, write drafts of the user activities, user journey, IA, and product core, and mark them as front-end inference.
5. **Temporary load**: load the screen layer and the inference from step 4 into the A temporary graph.

## B. Build Up from the Code *(task condition: no reference to screen captures or A's results)*

Steps 1–5 are extracted by script so that the same commit always gives the same result, and steps 6 and 7 add judgment on top.

1. **Complete survey of call and access methods**: survey completely not every method that could occur but the methods this product actually uses. Do not append exception rules one at a time whenever a problem shows up.
   - Candidate list (stack knowledge): rules the framework executes without an explicit call statement, such as file-based routes, lifecycle and guard methods, decorator and config registration, and global exception handling.
   - Actual list (code scan): every symbol reference site, ORM and raw SQL, external calls and SDKs, environment variables, cookies, and device storage, event sending, separate-process and dynamic call sites, and files and symbols used nowhere.
   - This product's method table: combine the candidates and the actuals. Candidates actually used go in, methods unique to this product that were not among the candidates go in with a meaning attached, and unused candidates are left out.
2. **Confirm the execution model table**: for each method, decide once among `follow / leave as a boundary (supplemented by runtime comparison) / out of scope (test·dev only)` and mark it as a judgment.
3. **Extract the code graph and module grouping**: following the execution model table, extract code, data, external connections, DB (tables, columns, foreign keys), tracking events (those actually sent), and links (`call`, `callback`, `render`, `http`, `enqueue`, `navigate`, `read / write`, and so on, in developer terms as they are) **per call site**. Group symbols as `product -> container -> module -> file -> symbol`, decide the module grouping rules once per stack, and mark them as a judgment. Files that belong to no rule and functions that are not explained are put out as a check list.
4. **Deterministic feature generation**: set up as features the server entry points (API, standalone server action, scheduled job, startup job, webhook, CLI) and the frontend-only operations that do not reach an API. Frontend handlers and proxies that call an API are grouped as the processing code of that API feature. A screen's entry component is mapped by the screen attribute `page_code` (no screen -> code edge is placed); links executed by screen entry or effects go in as `screen -> feature`, and pages reached by `navigate` inside processing code go in as `feature -> screen`.
5. **Machine and runtime checks**: look at the following as full lists and tables, not only as counts. If something does not agree, do not fix the graph by hand; fix the extraction rules of steps 1–4 and extract again.
   - The list of isolated code reached from no feature
   - The list of API features with no frontend processing code (excluding webhooks and server-internal-only ones)
   - A comparison table against the source code for a random sample of features, with the seed recorded
   - A runtime comparison between actual execution traces on the dev server and the graph's reach
6. **Layer 3 auxiliary sources and main composite design drafts**: write the meaning files (one line per feature, the meaning of DB tables and columns, and at what point the actually sent tracking events and parameters carry what), the module declarations (per module, a one-line responsibility, owned tables, and layer placement) and the code map the machine builds from them (including boundary and multiple-writer violations `⚠`), and drafts of the coding guidelines and shared module list that collect the current implementation variants. For the few main composite features such as payment and the core conversation, and for long-lived core entities, also extract a draft core design bundle (핵심 설계 묶음: the fixed four-column conceptual flow + `file:line` anchors + state transition table) on top of the extracted code facts.
7. **Reverse inference from the code view**: a fresh context separated from steps 1–6 reads only the code-layer graph and writes, as inference, drafts of the screen design documents (including off-screen notification and email touchpoints), policies (compared with existing approved policies), user activities, and upper documents.
8. **Temporary load**: load the Layer 3 actual things and auxiliary sources, the main composite design drafts, and the inference from step 7 into the B temporary graph.

## C. Plan Integration and Flow Trial *(separate integration context)*

1. **Arrange the base**: if there is an existing plan, write when it was written and what range it reflects, and move it into document form. If there is none, use the A and B inferences as the base.
2. **Integrate into one plan**: read the base and both A and B, and arrange them into consistent Layer 1 and 2 primary sources as if written by one person, not pieces stuck together.
   - **Deterministic pairing**: match on deterministic keys first. Screens by address and state; screen elements by causing the same feature or going to the same destination screen within the same screen; the rest by name and content. Connect off-screen touchpoints as screen elements too, and match the core design bundles of main composite features with user activities as well.
   - **Source priority**: the user-side description (problem, goal, what is gained, journey) is based on A, implementation facts (features, screen element ↔ feature, where a policy applies) on B, and original intent on the existing plan (if it differs from reality, write that it differs). Where A and B, or the plan and reality, differ, confirm with the code and the runtime environment and leave the evidence, and mark separately the differences that come from the code differences recorded in step 0.
   - **Tracing Layer 1 observation purposes and metrics backward**: set up observation purposes and official metric definitions from the integrated product core and main user journey, then follow B's DB tables and actually sent tracking events backward to link them, and update the meaning files. Events linked to no observation purpose or metric, and events that duplicate the DB, are set aside as a check list.
3. **Use it following the flow**: a new worker who received only the one-line screen summaries and the user activity documents (not the detailed element tables, captures, or code) walks through the actual service as written and records where they got stuck or it felt awkward.
4. **Separate applying from human confirmation**: fix obvious document omissions, and narrow down to a human-confirmation list only those where the judgment of product intent is split.
5. **Temporary load**: load the integrated Layer 1 and 2 primary sources into the C temporary graph.

## D. Merge into One and Check Against Reality *(separate verification context)*

Read all the sources (A's screens and operation records, B's Layer 3 actual things and runtime comparison, C's integrated plan and trial records, the live product) and see whether the whole agrees with the actual product. Do not patch mismatches piece by piece; rewrite them from an understanding of the whole.

1. **Join on confirmed keys**: merge on deterministic keys — A's actual requests (method, address, identifying headers) ↔ B's feature IDs, screen addresses and entry points ↔ code routes and `page_code`, declared IDs in documents ↔ target nodes. Put out every item that does not connect as a list.
2. **Compare actual requests ↔ frontend processing code**: tell apart what was sent in A but is not in the processing code of a B feature (missed by the scan), what is in B but was never sent (dead code, or a state A did not visit), and where the operation and the feature do not agree.
3. **Follow purpose questions to the end**: with actual operations and planning questions ("when the quota is used up, where is the user blocked and which screen do they go to", "which table and event measure this metric, and from which operation is it sent"), follow `Layer 1 metrics·core ↔ Layer 2 user activities·screen elements·policies·core design bundles ↔ Layer 3 features·code·DB·tracking events` to the end and see whether it agrees with actual behavior. The node count or the parser passing is not the completion criterion.
4. **Check consistency signals**: run all of blocked paths, isolated screens and features, events not linked to a metric, core design anchor mismatches, and code map `⚠`.
5. **Fix the primary source or ask for human confirmation**: for errors established as fact, fix the primary source (the document, or B's extraction rules and auxiliary sources) and load again, and raise to the confirmation list only what needs the product owner's decision.

## F. Switch to the Baseline Version and Join the Everyday Cycle

- With human approval, switch to it as the first baseline snapshot. If there are old IDs that the existing operations records pointed to, connect them with a mapping table. If commits were newly deployed during the restoration, carry that difference in before opening.
- Before handing the baseline graph to everyday use, write the product's Graph README (`SKILL.md` Section 3 — product landscape, what only this graph holds, outside sources and known structural gaps, and task entry points) at the front of the project's graph guidance so new contexts start with the whole picture and know the current gaps.
- After the switch, every change goes through the everyday cycle (for the comparison before and after deploy, see [release-sync.md](release-sync.md)). The module boundary and multiple-writer violations (`⚠`) of the existing code are only recorded in the first version, and are reinforced gradually starting from the sections that later work touches.
