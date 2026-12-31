# head-context 0.12.0 — 작업 세션·작업 브랜치·저장

작업 세션마다 메인과 작업 브랜치로 기록과 할 일을 남기고, 시작·/clear·압축 때 작업 맥락을 다시 불러온다.
살아 있는 대화를 작업 세션·작업 브랜치와 묶어 보여 준다. 포크·새 대화·대화 사이 메시지는 호스트(Claude Code) 기능을 그대로 쓴다.
기준 환경은 이 플러그인만 붙은 Claude Code, Codex(데스크톱 앱 포함), Antigravity CLI·ACP다. 한 패키지에 세 앱의 포장이 있다(`.claude-plugin`, `.codex-plugin`, 루트 `plugin.json`). Codex는 이 패키지에서 Codex가 쓰는 파일만 뽑아 만든 설치 폴더 `packages/context-codex/`를 설치한다(아래 Codex 포장). 세 앱은 프로젝트의 같은 기록을 같이 읽고 쓴다. 플러그인이 따로 띄우는 상주 프로세스는 없다. 사용자가 직접 치는 명령(스킬)은 두지 않는다: 모든 것은 자연어로 하고 모델이 도구를 부른다.
스킬은 모델이 부르는 셋이다. `start-job`(`skills/start-job`, 호스트 목록에는 `head-context:start-job`)은 일을 시작할 때, `research`(`skills/research`, `head-context:research`)는 판단에 쓸 사실을 모으거나 만드는 법·해결책을 찾기 시작할 때 부른다. start-job을 부르라는 지침은 서버 안내문 첫 줄에, research는 start-job 2·4절에서 가리킨다. 조사 스킬은 찾을 것이 정해진 조사는 직접 읽는 것을 기본으로, 무엇이 나올지 모르는 탐색은 서로 모르는 여럿에게 따로, 결과는 항목마다 출처를 달아 원본과 대조하게 한다(0.9.19). `tf-manager`(`skills/tf-manager`, `head-context:tf-manager`, 0.10.0)는 관리 TF를 만들거나 관리자·구성원으로 일할 때 읽는 안내서다(아래 관리 TF).
첫 실행 초기설정은 프로젝트 `.claude/settings.json`에 `env.CLAUDE_CODE_FORK_SUBAGENT="1"`도 넣는다(기본 포크 켜기, 다른 설정은 그대로, 이미 값이 있거나 JSON이 깨졌으면 손대지 않고 알린다).
첫 실행은 프로젝트마다 한 번씩 묻는 단계들이다(`.head/config.json`의 `first_run.setup·method·survey`, 각각 `done`이나 `never_ask`). 쓰기는 모두 `setup` 도구가 하고 모델은 파일을 직접 쓰지 않는다. 아니오면 "다시는 묻지 않을까요?"를 물어 예일 때만 `never_ask`를 적고, 아니면 다음 시작(시작·/clear)에 다시 묻는다.

1. 초기설정(`action=setup`): 코어 지침 켜기와 사본 `.head/core.md`, 위 `.claude/settings.json` 설정.
2. 방법론 애드온(`action=method_on`, 0.9.19): 초기설정을 마친 직후에, 이미 초기설정이 끝난 프로젝트에서는 다음 시작에 한 번 "방법론 애드온(head-method)도 켤까요? 이 플러그인을 만든 사람이 실제 제품을 꾸준히 관리하면서 쓰는 개발·기획 방법론을 스킬 두 개로 담은 거예요."를 묻는다. 예면 Claude Code는 프로젝트 `.claude/settings.json`의 `enabledPlugins`에 `"head-method@head-agent-core": true`를 더한다(마켓은 초기설정이 넣음, 다음 대화부터 켜짐, 이미 값이 있거나 파일이 JSON 객체가 아니면 손대지 않고 알린다). Codex는 `codex plugin add head-method@head-agent-core`, Antigravity는 `agy plugin install https://github.com/Won6314/head-agent-core/tree/main/packages/method`를 사용자에게 알리고 설정은 바꾸지 않는다. 어느 앱이든 이 단계를 끝남으로 적는다.
3. 프로젝트 조사(`action=survey_done`): 플러그인에 조사 절차(`instructions/survey.md`)가 있을 때만, 애드온 물음 다음에 묻는다.

채널·대화 목록 화면 같은 상태 표시는 코어 밖(추가기능)이다. 관리 TF의 현황판(`.head/tf/<이름>/board.html`)과 명령줄 턴의 잠금·결과(`.head/state/turn/`)만 코어가 남긴다(0.10.0, 아래 관리 TF·대화 간 메시지).

## 용어

| 말          | 뜻                                                                        | 코드                 |
| ----------- | ------------------------------------------------------------------------- | -------------------- |
| 작업 세션   | 다음 대화에서 이어 가거나 계속 쓰일 일의 묶음. 폴더 하나, 목적은 context.md | session, `sessions/` |
| 작업 맥락   | 작업 세션을 불러오면 들어오는 정보                                        | identity             |
| 작업 브랜치 | 작업 세션 안에서 열리고 닫히는 한 번의 일. 이름이 있고 여럿이 동시에 열림 | branch               |
| 메인        | 닫힌 작업 브랜치가 합쳐지는 하나의 흐름                                   | main                 |
| 기록        | 저장 한 번                                                                | checkpoint/entry     |
| 대화        | 호스트의 대화 하나(호스트가 "세션"이라 부르는 것)                         | conversation         |

## 동작

- 대화는 처음에 아무 작업 세션에도 붙지 않는다. 작업 세션을 불러오거나 만들면 그 메인에 붙는다. 작업 브랜치를 자동으로 만들지 않는다.
- 저장마다 어디에 남길지 `branch`로 적는다. 선언된 이름이면 그 브랜치로 옮겨 기록하고, JSON `null`이면 메인이다. 없는 이름은 아무것도 쓰지 않고 거절하며 선언하는 법을 알린다. 문자열 `null`·`main`·`메인`·빈 이름은 거절한다. 다른 작업 브랜치로 옮기거나 대화가 끝나도 떠난 작업 브랜치는 열린 채 남는다.
  작업 브랜치는 선언(`branch create`)으로만 열린다. 목표(`goal`, 끝나는 사건 한 줄)나 계속 맡는 일(`ongoing`) 가운데 하나와 문제(`problem`), 일하는 예상 과정 셋(`output` 끝나면 나와 있을 것, `input` 사용자의 말 원문·볼 자료·아직 모르는 것, `course` 일이 어떻게 흘러갈지)을 받고, 제약(`constraints`)은 있으면 받는다. 셋 가운데 하나라도 비면 `goal`이든 `ongoing`이든 열지 않고 빈 칸을 알린다. 선언은 작업 브랜치 문서 `branches/<이름>.md`를 쓰고 대화를 그 브랜치로 옮긴 뒤 문서를 답으로 준다. 상위는 그때 대화가 있던 열린 작업 브랜치(없으면 메인)이거나 `parent`다. 닫힌 상위를 이름으로 주면 거절한다.
  목표와 종류의 정본은 `history.md`의 선언이고, 첫 저장 전까지만 그 브랜치에 있는 대화가 다시 선언해 바꿀 수 있다. 문제와 제약, 예상 과정은 문서에서 고친다. 관리 TF의 `spawn`이 연 브랜치는 과정이 `(아직 쓰지 않음)`이고, 맡은 대화가 `branch create`에 `branch`와 `course`(더할 것이 있으면 `input`. 이미 적힌 것과 같으면 다시 더하지 않는다)만 주어 채운다. 채우기 전에는 그 브랜치에 저장되지 않는다. 문서 없이 열린 브랜치(앞 판의 `save`가 연 것)는 저장·닫기·다시 열기가 그대로 되고, 그 브랜치에 있는 대화가 같은 이름으로 선언하면 문서가 붙는다(`선언:` 시각이 남고, 그 뒤 첫 저장부터 목표가 고정된다).
  프로젝트가 선언 확인 명령을 줄 수 있다(`.head/config.json` `"branch_check": ["<프로그램>", "<인자>"…]`, `core/branch-check.mjs`). 목표가 있는 선언마다 아무것도 쓰기 전에 잠금 없이 부른다. 표준 입력으로 `{project, session, branch, goal}`을 받고 표준 출력 마지막 줄에 `{"ok": true}`나 `{"ok": false, "reason": "…"}`를 낸다. `ok: false`일 때만 그 까닭으로 되돌리고, 30초 안에 읽을 수 있는 답이 없으면(시간 초과, 실패 종료, 깨진 출력) 연다. 명령이 도는 동안 그 도구 서버의 다음 요청은 기다린다.
  목표 상기: 목표가 있는 브랜치에서 대화마다 턴 시작과 저장을 합쳐 세어 20번째마다 목표 한 줄과 갈림길(이어 간다 / 닫는다 / 새로 선언한다)을 그 자리(턴 시작의 글이나 저장의 답)에 넣는다(`core/turn-tail.mjs` `aim`). 목표가 대화에 들어온 때(선언, `attach`, `load`, 시작, /clear, 압축, 재개, 저장으로 옮김)부터 다시 센다. 저장이 대화를 목표 있는 다른 브랜치로 옮기면 답에 그 목표를 붙인다. 메인, 계속 가는 브랜치, 문서 없는 브랜치, `/compact`와 복원만 하는 자동 입력은 세지 않는다. 문서 없는 브랜치에 이어 가는 저장을 하면 문서를 붙이라는 안내가 대화마다 한 번 답에 붙는다.
  브랜치 앞으로 온 알림: 다른 프로그램이 `.head/state/branch-notice/<이름>.json`에 `{session, branch, text, at}`을 넣으면(다른 이름으로 다 쓴 뒤 `.json`으로 바꾼다) 그 브랜치에서 먼저 턴을 시작하거나 저장하는 대화 하나가 한 번 받는다(`core/branch-notice.mjs`). `to`(`"<앱>:<대화 ID>"`)가 있으면 자리와 상관없이 그 대화만, /clear로 바뀌었으면 이어받은 대화가 받는다. 닫는 저장의 답에는 `to`가 있는 것만 들어간다. 받은 파일은 `given/`으로 옮겨 `given`에 누가 언제 받았는지 적고, 닫혔거나 없는 브랜치 앞의 것은 `why: "closed"`로, 깨진 파일은 `<이름>.json.broken`으로 옮긴다. `given/`은 넣은 쪽이 치운다. 글 하나는 2,000자, 한 번에 4,000자(Antigravity의 저장 답은 1,200자)까지이고 넘는 것은 다음 자리를 기다린다. `to` 없는 알림이 나가면 상기를 빼고 다시 센다. 포크와 워커에는 주지 않는다.
  한 작업 브랜치를 여러 대화가 이어도 되고(attach), 작업 브랜치 없이 메인에 바로 기록해도 된다.
- 작업 브랜치는 next 없는 저장으로만 닫힌다. 그 저장은 recap(전체 정리)이 필수이고, 갈라져 나온 상위에 합침 기록 하나를 쓰며, 저장한 대화는 그 상위로 돌아온다. 상위가 닫혔으면 그 위의 가장 가까운 열린 작업 브랜치, 없으면 메인이다.
  닫힌 작업 브랜치에 붙어 있던 다른 대화도 같은 자리에서 이어 간다. 닫힌 작업 브랜치에 저장하거나 attach하면 다시 열린다. 사용자가 그만둔 일은 abandon(이유 필수)이고 상위에 중단 기록을 남긴다. 중단한 작업 브랜치에는 저장하지 않는다.
- 같은 대화가 같은 저장을 되풀이하면(시각만 다르고 브랜치 상태도 이미 그 결과와 같음) 새로 쓰지 않고 자리만 맞춘다.
- 대화가 거친 자리는 그 대화가 남긴 기록의 자리를 시간순으로 이은 것이다(`대화:` 줄, `core/trail.mjs`). 연결 파일은 지금 자리만 갖고, 앞 판이 남긴 `moves`는 다음 연결 때 지운다. 기록 없이 옮기기만 한 자리는 남지 않는다. `/clear` 뒤의 새 대화는 앞 대화의 자리는 이어받지만 거친 자리는 이어받지 않는다.
- 0.6의 `멈춤`(대화가 끝나 닫힌 것)은 열린 것으로 친다. 0.6 자동 이름(`branch-<시각>-<16진>`)은 짧은 이름 + 옛 이름표로 보인다.
- 대화 안에서 도는 작업(Agent 도구의 fork·하위 에이전트, 훅이 `agent_id`를 채운 호출)은 쓰기를 거절하고 읽기만 된다. 쓰기 = load·create·save·branch·todo add/done·memory add/remove. 시작할 때 SubagentStart 훅이 안내 한 덩어리를 넣는다(맡은 일 하나, 결과를 돌려주면 부른 대화가 확인·저장, 기록은 읽기만). 대화가 되는 복제(데스크톱 사이드 포크)에는 아무것도 넣지 않고 보통 대화처럼 저장한다. 지침에는 포크 저장 규칙을 두지 않는다.
- 프로그램이 돌리는 대화(entrypoint `sdk-cli`·`sdk-ts`·`sdk-py`, 곧 `claude -p`로 띄운 포크·워커)도 쓰기를 거절하고 읽기만 된다. 판정은 MCP 서버가 받는 `CLAUDE_CODE_ENTRYPOINT`(없으면 등록 파일). 사람이 돌리는 대화(cli·claude-desktop·편집기)는 그대로 쓴다.
- 기록의 상대 링크(`[이름](work/…)`)는 작업 세션 폴더 기준이고 적은 그대로 남는다. 작업 브랜치 기록은 `work/<작업 브랜치>/` 안에 남아 있는 파일도 그다음으로 찾는다(`../`로 시작하는 경로는 제외).
- 할 일은 작업 세션의 `todo.md`(작업 브랜치가 닫혀도 남는다). 줄 형식은 앞선 도구와 같다: `- [ ] 2026-09-18 기한 2026-09-23(수) "원문"`. 두 종류다.
  - 작업 todo: 작업 브랜치에 붙는, 그 작업 안에 남은 일. 줄에 `[브랜치 <이름>]`이 붙는다. 브랜치당 열린 것 5건까지이고, 기한 지난 것이 있으면 그 브랜치의 새 작업 todo와 마감만 막는다.
  - 백로그: 브랜치 없이 작업 세션에 두는, 아직 시작하지 않은 일. 열린 것 12건까지이고, 기한 지난 백로그가 있으면 백로그 추가만 막는다. 꼬리표가 없는 옛 줄과, 닫히거나 중단한 작업 브랜치에 남은 작업 todo도 백로그로 읽는다(다시 열면 그 브랜치의 것으로 돌아온다).
- 영구기억(`core/memory.mjs`): 작업 세션의 `sessions/<이름>/memory.md`(12항목·총 2,500자·항목당 300자)와 프로젝트의 `.head/memory.md`(8항목·총 1,200자·항목당 250자, 0건이 정상). 한 줄에 한 항목 `- [m3] 2026-12-19 · <내용> · 근거: <근거>`, 첫 줄 `<!-- head-context memory · next N -->`이 다음 번호를 든다(지운 번호는 다시 쓰지 않음). 상한은 저장된 줄 전체를 코드포인트로 센다. 형식 밖 줄과 항목당 상한을 넘는 줄은 파일에 남고 넣지도 세지도 않는다. 상한을 넘는 add는 쓰지 않고 거절한다(Memory Full, 지금 목록과 함께). 사람이 손으로 상한을 넘긴 파일은 상한 안 앞쪽만 넣고 `(상한 밖 N개 — memory list)` 한 줄을 붙이며, 상한 안으로 돌아올 때까지 add를 거절한다. 시작·압축·/clear 때 독립 부분으로 넣고(항목이 없으면 머리말도 없음), `load` 도구 답에는 세션 층만 붙인다(create·branch 답에는 없음). 연결 없는 대화의 시작에는 전체 층만, 연결 없는 `claude -p` 실행본에는 넣지 않는다. 45일이 지난 항목에는 `(N일 지남)`.
- 영구기억 범위(`all`·`session`·`none`, 좁은 순 `none` < `session` < `all`): 환경 변수 `HEAD_CONTEXT_MEMORY`(없으면 `all`, Codex 도구 서버는 `.codex-mcp.json` `env_vars`로 받음)와 시작 파일의 `memory` 칸. 시작 훅이 시작 파일 값과 /clear로 이어받은 앞 대화의 값을 대화의 연결(`.head/state/conversations/<앱>-<ID>.json` `memory`)에 적고, 연결 값은 좁아지기만 한다. 넣기·`load` 답·도구는 환경 변수, 연결 값, 이번 시작 파일 값, 이어받은 앞 대화의 연결 값 가운데 가장 좁은 것을 쓴다. `session`이면 전체 기억을 넣지도 읽지도 고치지도 않고, `none`이면 기억을 넣지 않고 도구도 거절한다. 모르는 값은 `session`으로 본다(시작 파일의 다른 칸은 그대로 쓴다).

## 도구 (도구 서버 이름 `session`, 호스트가 conversation_id·agent_id를 채움)

Claude Code에서는 `mcp__plugin_head-context_session__<도구>`, Codex에서는 `mcp__session__<도구>`로 보인다. Antigravity에서는 `head-context_session` 서버의 도구를 `call_mcp_tool`로 부른다.

| 도구           | 하는 일                                                                                                                                                                                                                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| list           | 작업 세션 목록: 이름, context.md 첫 문장, 작업 세션의 최신 기록 요약, 열린 작업 브랜치 수                                                                                                                                                                                                            |
| load           | 작업 세션 불러오기·연결, 작업 맥락 반환. branch로 작업 브랜치 이어 가기, branch=main은 메인                                                                                                                                                                                              |
| create         | 새 작업 세션(context 필수), 메인에 연결                                                                                                                                                                                                                                                  |
| save           | 기록. branch(이름 또는 메인이면 null)·files(없으면 []) 필수. 없는 이름은 거절, files는 `참조파일:` 줄로 씀. next 없으면 작업 브랜치를 닫음(recap 필수)                                                                                                                                                                                                  |
| branch         | 기록 없이 하는 일: create(작업 브랜치 선언. 이름·problem·output·input·course와 goal이나 ongoing 필수, constraints·parent, 답은 작업 브랜치 문서. 과정이 빈 문서에는 course만 주어 채움)/attach/abandon(reason 필수)                                                                                                                                                                                                                                            |
| read           | overview(둘러보기: 연결 없이 작업 맥락을 읽기 전용으로, 최근 기록은 작업 세션 전체에서)/map/recent/entry/find/files/conversation/branch, 연결을 바꾸지 않음. `branch` 필수: 작업 브랜치 이름이면 map·find·overview는 그 계통(메인, 상위로 메인까지, 자신, 하위. 옆 브랜치는 뺌)만, recent·files·branch는 그 브랜치, `null`이면 작업 세션 전체. entry·conversation은 받되 좁히지 않음. find는 끝줄에 계통 밖 건수를 알림. conversation은 대화 하나(id 생략·`current`는 이 대화, 아니면 대화 ID나 그 앞부분)가 전 작업 세션에 남긴 이동·작업 브랜치·기록, branch는 작업 브랜치(메인은 `main`)의 참여 대화와 기록 또는 `null`로 작업 세션의 브랜치·대화 현황(`all: true`면 프로젝트 전체, 연결 없이도 됨). files는 기록(id) 또는 작업 브랜치(branch)가 가리킨 파일과 그 파일들이 링크·백틱 경로로 가리킨 파일을 나무 모양으로(depth 1~3, 기본 2, 50개까지) |
| todo           | add(due·kind 필수, branch는 빼면 지금 작업 브랜치, `null`이거나 메인에 있으면 백로그)/list/done/defer(due)/drop(reason). `name`은 다른 작업 세션, `branch`는 같은 글이 여러 브랜치에 있을 때 하나로 좁힌다. kind는 `auto_readonly`(묻지 않고 읽기 전용으로 확인하고 끝낼 일)나 `needs_decision`(사용자가 정할 일) |
| wiki           | 선택형 위키: read/pack(읽기)·confirm(사용자 확정 봉인)·move(노드 이름 바꾸기). `wiki/root.md`가 있을 때만 |
| memory         | 영구기억 add(text·evidence 필수, 날짜는 자동)/remove(id)/list. scope `session`(기본, 이 대화의 작업 세션)·`global`(프로젝트). 답에는 늘 지금 목록과 남은 용량. 다른 세션을 가리키는 인자는 없다                                                                                         |
| conversations  | 살아 있는 대화: 작업 세션 → 작업 브랜치 → 대화, 안 붙은 대화 묶음. 대화마다 제목·주소·종류·마지막 활동·하는 일. 포크·워커는 띄운 대화가 살아 있으면 그 아래에 한 번만                                                                                                                    |
| setup          | 첫 실행의 쓰기: setup(코어 지침 켜기와 사본 .head/core.md, .claude/settings.json), method_on(방법론 애드온), survey_done, never_ask(step=setup·method·survey)                                                                                                                                 |
| send (Codex만) | 다른 대화에 메시지 보내기. threadId에 대화 목록의 보낼 곳(`claude:<ID>`·`codex:<ID>`), prompt에 보낼 말. Claude Code는 원래 SendMessage를 쓴다                                                                                                                                           |

## 작업 맥락 (시작 훅·load)

데이터만 담는다. 무슨 뜻인지는 서버 안내문(`core/mcp.mjs` instructions)에 한 번만 있다.

서버 안내문은 공용 부분과 앱별 부분으로 나뉜다. 공용 부분(`instructions`)과 `start-job` 스킬, 도구 설명은 앱의 도구 이름을 쓰지 않고 "이 앱의 보내기 도구", 포크(이 대화의 컨텍스트를 이어받음), 위임(문서만 받은 새 에이전트), 하청(트랙을 여는 전담 대화)처럼 쓴다. 앱별 부분(`APP_INSTRUCTIONS`의 "Tools in this app")이 그 앱에서 실제로 부르는 도구를 적는다: Claude Code는 SendMessage(to)·Agent 도구 subagent_type "fork"·다른 subagent_type(브리프는 prompt), Codex는 이 플러그인의 send(threadId, prompt)·spawn_agent fork_turns "all"·"none"(브리프는 message). 각 앱은 공용 부분 뒤에 자기 앱 부분만 받는다(`instructionsFor`; Claude Code는 서버 안내문, Codex는 시작 훅). load는 두 부분을 이어서 돌려준다. Claude Code(2.1.352 실측)는 서버 안내문을 UTF-16 4,096단위 뒤에서 자르므로, 공용 부분은 도구 설명·start-job에 이미 있는 규칙을 되풀이하지 않고 그쪽을 가리킨다(0.10.12). `scripts/instructions.test.mjs`가 앱마다 `instructionsFor(앱)`이 3,800자(JS 길이 = UTF-16 단위)를 넘으면 실패한다.

```
# 작업 세션: <이름>                    ← 작업 세션 부분: 반드시 들어온다
<context.md 전문>

## 이 대화의 작업 브랜치: <이름>       ← 작업 브랜치 문서 전체: 경로·선언 시각·종류, 목표(선언의 것), 문제, 제약, 일하는 예상 과정. 메인이면 `이 대화의 작업 브랜치: 없음(메인)` 한 줄, 문서 없는 브랜치는 이름 한 줄과 `열 때 적은 목표: …`(있으면)

## 열린 작업 브랜치 (n)                ← 작업 맥락 부분: 이름[ (계속)] — 목표 100자 · 마지막 시각. 메인의 대화와 overview에는 다음도 붙는다. 자기 브랜치는 이름과 시각만
## 할 일 (열린 n개, 기한 임박 k개)     ← 기한 임박 전부 + 최근 것까지 3줄. 작업 브랜치에 있으면 `작업 todo`(계통)와 `백로그` 둘로, 끝에 다른 브랜치의 건수
## 이 대화가 거쳐 온 작업 브랜치 (n개) ← 지금 것 말고 거친 작업 브랜치가 있을 때만: 이동 순서 한 줄, 브랜치마다 한 줄(다음·결론·이유)
## 흐름 (최신이 위)                    ← git 그래프 모양 지도, 최대 30줄. 작업 브랜치에 있으면 그 계통만
## 이 작업 브랜치의 최근 기록: <이름>  ← 작업 브랜치에 있을 때만: 목표 한 줄(계속 가는 브랜치는 맡은 일), 정리(있으면), 최근 3개 본문, 마지막 다음
```

코어 지침(`instructions/HEAD_CORE.md`)도 시작 훅이 넣는다(초기설정 뒤, 시작·/clear·압축 때. 재개·포크 때는 넣지 않음). 0.7은 CLAUDE.md의 `@.head/core.md` import로 넣었는데, Claude Code가 압축 뒤 import한 파일을 Read 결과로 다시 붙여 두 번 들어갔다. Claude에서는 출력 상한에 맞춰 두 출력(`core 1 2`, `core 2 2`)으로 나누고, 순서가 섞여 들어와도 알도록 앞부분 끝과 뒷부분 머리에 꼬리표를 단다.

- 0.7 프로젝트: 코어 출력이 CLAUDE.md의 import 줄을 빼고(그 줄만 있던 CLAUDE.md는 지움) 코어를 넣는다. 2.1.311은 시작 훅 뒤에 CLAUDE.md를 읽으므로 이 시작부터 한 번만 들어간다.
- 0.7에서 시작한 대화를 다시 열 때: 호스트가 "지침 파일이 더 이상 없다"를 붙이므로, 그 대화의 기록에 훅이 넣은 코어(꼬리표)가 없으면 한 번 넣는다.

시작 훅은 세 출력으로 나눠 넣고, 압축·/clear 뒤에는 복원 출력 하나를 더 넣는다. 목표는 앞의 두 출력에 다 있다(들어오는 순서가 정해져 있지 않다). 재개에는 마지막으로 받은 뒤 바뀐 것과 일의 자리만 넣는다: 작업 브랜치 문서는 바뀌었을 때만 전체, 목표 한 줄은 언제나.

- 작업 세션: 9,000자를 넘으면 작업 브랜치 문서를 3,000자까지, 그래도 넘으면 context.md를 앞부분까지 줄이고 저마다 전문 파일 경로를 적는다(Claude만. Codex·Antigravity와 load는 전체). 연결이 없으면 연결 안 됨 한 줄. 첫 실행 안내도 여기.
- 작업 맥락: 9,000자를 넘으면 이 순서로 줄여 맞춘다: 최근 본문 3→2→1개, 본문 앞부분 + `(전문: read entry <ID>, branch: null)`, 지도 30→15줄, 그다음 줄 길이와 거쳐 온 작업 브랜치 수(20→12→8→5→3개). 열린 작업 브랜치·할 일·목표 한 줄·마지막 다음은 끝까지 남는다(load 결과는 줄이지 않음).
- 복원(작업 세션에 연결된 대화의 압축·/clear 직후만, 0.9.20·0.9.24): 「컴팩트 뒤 먼저 할 것」·「/clear 뒤 먼저 할 것」 블록과 「이 대화가 남긴 기록」 지도. 지도는 이 대화와 이어짐·/clear로 이어진 앞 대화가 저장한 기록의 최신 15줄(짧은 ID·시각·작업 브랜치·요약)이다. 거쳐 온 다른 작업 브랜치의 기록은 작업 맥락에 한 줄씩 접혀 있으므로 빼고 수만 적는다. 닫기·중단이 상위에 남긴 기록은 줄에도 수에도 넣지 않는다. 메인 대화면 메인의 다른 기록은 다른 대화 것일 수 있다고 말한다. 기록은 머리의 `대화:` 줄로 찾고, 그 줄이 없는 옛 기록은 대화 기록 파일의 save 호출을 요약·시각으로 맞춰 찾는다(Claude Code·Antigravity). 복사·하위 에이전트에는 넣지 않는다.
- 최근 대화(작업 세션에 연결된 대화의 압축·/clear 직후만, 0.9.24 — 연결을 읽을 수 없는 옛 Node와 연결 판단이 실패했을 때는 넣는다): 직전 주고받기 5번의 원문(사용자가 친 말·작업 중에 보낸 말·질문 창 답, 모델 답 중 보이는 글). 도구 호출·결과·생각·훅/시스템 알림·명령 줄은 빼고, 그 앞 사용자 말은 버린다. /clear 뒤에는 /clear 전 대화의 기록 파일에서 읽는다. 넘치면 앞쪽 주고받기부터 빼고 기록 파일 경로를 적는다.

상한은 출력 하나마다 따로다(2.1.303 실측: 한 출력이 10,000자를 넘으면 2KB 미리보기와 파일 경로로 바뀌고, 9,000자 출력 넷은 합계 36,000자로 전부 들어옴). 출력들은 나란히 돌아 들어오는 순서가 정해져 있지 않다.

압축 직전 훅(PreCompact)은 작업 세션에 연결된 대화에만(그 순간 `locate`가 자리를 줄 때, 0.9.24) 호스트의 요약 대신 한 줄 포인터만 쓰게 하는 지시를 낸다(`hosts/claude/compact.mjs`). 되살릴 것은 위 세 출력이 넣는다. 연결되지 않은 대화와 연결 판단이 실패한 때는 아무것도 내지 않아 호스트의 요약이 그대로 남고, 압축 뒤에는 코어 지침과 연결 안 됨 한 줄만 들어간다.

## 대화 알아보기 (Claude)

- 연결 파일 `.head/state/conversations/claude-<대화ID>.json`: 작업 세션, 작업 브랜치, 연결 시각, 호스트가 알려 준 것(pid, 앱 주소 hostSessionId, 제목, entrypoint, 기록 경로).
  코어가 남기는 대화 상태는 이것과, 플러그인이 그 대화에 명령줄 턴을 넣을 때의 턴 잠금(`.head/state/turn/<앱>-<ID>.lock/`)·턴 결과 줄(`.head/state/turn/<앱>-<ID>.jsonl`, 500줄까지)뿐이다(작업 중·대기·끝남 같은 상태, 하위작업 기록, 종료 처리 없음). 연결 파일의 `client`(0.10.0)는 그 대화를 쥔 앱의 이름이다(모바일챗이 `HEAD_CONTEXT_CLIENT`로 준다). 연결 안 된 대화도 `person`·`client`가 있으면 연결 파일에 남는다.
- 새 대화가 이어받는 자리(시작 훅, 연결이 없을 때만): continued-in 사슬 → /clear 직전 대화(같은 앱 주소, 없으면 같은 pid) → 복사본의 부모(기록 앞부분에 복사된 다른 sessionId 중 자기 기록 바로 앞의 것: 데스크톱 사이드 포크·`--fork-session`).
  이어받으면 작업 세션과 작업 브랜치를 그대로 가져간다. 없으면 `HEAD_CONTEXT_SESSION` 이름의 메인, 그것도 없으면 연결하지 않는다.
- 살아 있는 대화: 등록 파일(`~/.claude/sessions/<pid>.json`)의 cwd가 이 프로젝트이고 pid가 응답하는 대화(CLI·데스크톱 모두),
  그리고 데스크톱 대화(entrypoint `claude-desktop`) 중 기록 파일이 7일 안에 바뀐 것. 데스크톱 앱은 쉬는 대화를 내렸다가 메시지가 오면 다시 띄우므로 데스크톱 대화에는 "끝남"이 없고, 7일은 보여 줄 범위다.
  보관한 데스크톱 대화(앱 기록의 isArchived)는 뺀다. 생존은 목록을 그릴 때만 보고 저장하지 않는다.
- 주소: CLI는 등록 파일의 `messagingSocketPath`를 `uds:<경로>`로(SendMessage가 받는 모양), 데스크톱은 hostSessionId(`local_…`). 프로세스가 없는 데스크톱 대화는 연결 파일이나 앱 기록에서 찾는다.
- 부모: 프로그램이 돌리는 대화는 시작 훅이 연결 파일에 `parent`를 적는다. 띄운 쪽이 준 환경 변수 `HEAD_CONTEXT_PARENT`가 먼저이고, 없으면 복사된 기록의 `forkedFrom.sessionId`(SDK 세션 복사) 또는 앞선 다른 sessionId(`--fork-session`). 새 대화가 이어받는 자리도 이 순서의 부모가 맨 앞이다.

## 현황 데이터 (추가기능용)

현황판·폰 화면 같은 코어 밖 도구는 `hosts/claude/tree.mjs`의 `claudeTree(project, {name})`로 `conversations`와 같은 데이터(Claude Code·Codex 대화 함께)를 받는다. 부를 때마다 등록 파일과 기록 끝을 읽어 만들고 저장하지 않는다.

```
{timezone, sessions:[{name, main:{last_summary,last_at}, conversations:[Row],
  branches:[{name,title,next,last_at,last_summary,conversations:[Row]}]}], loose:[Row]}
Row = {conversation_id,host:'claude'|'codex',title,address,reachable,last_at,entrypoint,kind:'person'|'copy',parent,said,task,doing,session,stem,children:[Row]}
```

- `kind:'copy'`이고 부모가 살아 있으면 부모의 `children`에만 들어간다. 부모가 없으면 자기 줄기의 맨 뒤(사람 다음)에 남는다.
- 대화마다 지금 턴이 도는지와 마지막 턴의 자기 상태 보고는 `core/self-report.mjs`의 `reportOf(project, {host, id, idleSince?})`로 읽는다(0.10.10, 아래). 동기 함수이고 예외를 던지지 않으며, 읽지 못하면 `null`이다. 보고 파일(`.head/state/report/<host>-<id>.json`)의 칸을 직접 해석하지 않는다. 그 밖의 작업 중·대기 같은 상태는 코어에 없다. 필요하면 등록 파일의 `status`를 직접 읽는다.
- `doing(row, 작업 브랜치 이름, 메인의 마지막 저장)`은 `core/sessions.mjs`에서도 내보낸다.
- 코어 밖 도구의 하위 작업 보고는 `core/state.mjs`의 `report()`(선택 칸 `child_conversation_id` 포함)로 `.head/state/subtasks/`에 남긴다. 코어는 이것을 읽지 않는다.

## 훅

`hooks/hooks.json`: SessionStart 아홉 명령(`hook.mjs core 1 2|core 2 2|session|memory|context|recent|recovery|tf|tf-radar`, `memory`는 영구기억을 따로 한 출력으로(위 「동작」, 재개·포크 제외), `tf`는 0.10.0: 관리 TF 관리자에게 관리자 지침, 구성원에게 구성원 안내. `tf-radar`는 관리자에게 레이더 3줄(표시 없음)을 따로 한 출력으로 넣고 본 것으로 남긴다. 둘 다 시작·/clear·압축·재개 때, 포크 제외. 새 시작과 /clear의 칸들은 시작 파일을 읽기만 하고 지우지 않는다), UserPromptSubmit 둘(`hook.mjs inbox`: 이 대화가 대신한 앞 대화들(다른 앱 포함)의 편지함에 남은 메시지를 9,000자 안에서 넣고 넘친 것은 다음 턴에 넣는다. 자기 편지함은 읽지 않는다. `hook.mjs radar`, 0.10.8: 관리 TF 관리자에게 현황판이 바뀐 턴에만 레이더 3줄, 하위 에이전트 제외, 실패해도 출력 없이 0으로 끝남. 0.10.10부터 턴 시작을 자기 상태 보고에 남긴다), Stop·StopFailure·Interrupt 하나씩(`hook.mjs turn-end`, 0.10.10: 턴이 어떻게 끝났는지와 답 끝 꼬리표를 자기 상태 보고에 남긴다, 출력 없음), PreCompact 하나(요약 지시, 작업 세션에 연결된 대화만), SubagentStart 하나(대화 안 작업에 안내), PreToolUse 하나(`session` 서버 도구, setup 제외), 모드 하나(`hooks/conversations.mjs`: SendMessage의 `codex:`·`antigravity:`·`claude:` 대상, 그리고 관리 TF 자리가 옮겨 간 `uds:` 대상). 하위 에이전트의 SessionStart는 건너뛴다. 파일 다시 붙이기 막기·스킬 목록 되살리기는 넣지 않았다(지금 버전에서 시험 뒤 정함).

## 파일·색인

- `sessions/<이름>/context.md`, `history.md`(메인과 모든 작업 브랜치의 기록), `todo.md`, `branches/<작업 브랜치>.md`(작업 브랜치 문서: 목표나 맡은 일, 문제, 제약, 일하는 예상 과정). 파일이 원본이다. 앞 판의 `work/<작업 브랜치>/history.md`는 읽기만 한다(아래 [단일 history.md로 변환](#단일-historymd로-변환)).
- `sessions/<이름>/contracts/<작업 브랜치>/`: 하청받은 트랙의 계약과 설명(아래 「관리 TF」의 「하청 계약」)
- `history.md` 안의 작업 브랜치: 열릴 때 선언 블록 하나(`<!-- head-context branch:1 -->`, `# <이름>`, `이름표:`·`종류:`·`시작:`·`선언:`·`갈래:`·`갈래-ID:`·`상태:`, 닫히면 `## 지금까지 요약`)가 그 자리에 들어가고, 그 기록은 제목 끝에 ` · 작업 브랜치: <이름>`이 붙는다(없으면 메인). 닫기·중단·다시 열기는 그 선언 블록만 고친다. 한 저장은 `history.md` 잠금 안에서 한 번에 쓴다. 같은 이름의 선언이 둘이면 그 작업 세션은 읽기 오류다. `이름표:`는 목표 한 줄(계속 가는 브랜치는 맡은 일의 첫 줄), `종류:`는 `목표 있음`이나 `계속 감`이고 문서가 있는 브랜치에만 있다. `선언:`은 문서 없던 브랜치에 문서를 붙인 시각이다. 문서를 먼저 쓰고 선언을 나중에 쓴다.
- `.head/index-v7.sqlite`: 원문·구조를 담는 재생성 가능한 색인(files/nodes/edges 및 파일 링크 캐시, 스키마 7). 같은 기록 위에 두 축의 간선이 있다: 브랜치 축(`next`·`fork`·`merge`)과 대화 축(`conv_next`: 같은 `대화:`의 기록을 전 작업 세션에서 시간순으로 이음, `nodes.conversation`). 손상·버전 불일치면 md 파일에서 다시 만든다. 옛 `index-v6.sqlite`·`index-v5.sqlite`·`index-v4.sqlite`·`index.sqlite`와는 분리한다.
  `linkfiles`/`links`는 files가 물을 때만 채우는 파일→파일 링크 캐시다(수정 시각·크기가 바뀐 파일만 다시 읽음, 1MB 초과·글 아닌 파일·URL·없는 파일 제외).
- 기록 한 개: `## <시각>`, `요약:`, (닫기·중단 표시 줄), `대화: <앱>:<대화 ID>`(0.9.20, save가 쓴 메인·작업 브랜치 기록과 닫기·중단이 상위에 남긴 기록), `참조파일:`(있을 때만), 본문, `다음:`(있을 때만). `대화:` 줄은 기록 머리에서만 읽는다(본문의 같은 꼴 줄은 그냥 본문). `참조파일:` 줄은 save의 files로만 쓰고(본문에 이 줄을 넣으면 거절), 경로마다 백틱으로 감싸 쉼표로 잇는다. 본문보다 앞에 두어 작업 맥락이 본문을 줄여도 남는다.
- 참조파일 경로: 그래프가 기록의 경로를 푸는 방식(`~/`, 절대경로, 작업 세션 폴더 순)으로 풀어, 홈 아래면 `~/…`로 쓴다. 파일로 풀리지 않으면 적은 그대로(홈 아래 절대경로는 `~/` 꼴로) 쓰고 save 답에 알린다. 폴더도 `~/` 꼴로 쓰지만 파일 찾기에는 걸리지 않는다고 알린다. 변환된 작업 브랜치의 옛 파일을 가리키는 경로(`work/<작업 브랜치>/history.md`)는 그 이름이 선언된 `history.md`로 푼다.
- 작업 파일 규칙: 작업 내용을 파일로 남길 때 작업 세션 폴더의 `work/YYYY-MM/YYYY-MM-DD-<이름>.md`(여러 개면 같은 이름 폴더). 서버 안내문에 있다.
- 작업 브랜치 선언의 `이름표:`·`갈래:`·`상태:` 줄은 파일 형식이라 그대로 둔다. 앞 판이 메인에 남긴 색인 줄(`이름표: … · 본문: …`)은 더 쓰지 않는다.
- 지도는 `git log --graph`처럼 저장 하나가 한 줄(짧은 ID 5자, MM-DD HH:MM, 요약), 메인이 첫 열. 시각은 `.head/config.json`의 `timezone`, 없으면 컴퓨터 시간대.
  표기도 git 관례 그대로: 줄기 끝에 `(main)`·`(이름)`, 이 대화가 있는 줄기는 `(HEAD -> 이름)`, 닫힌 작업 브랜치의 합침은 합쳐진 상위의 열에 `Merge branch '이름'`(0.6의 멈춤 합침도), 중단은 `Abandon branch '이름': 이유`. 줄기 끝에 상태 말은 붙이지 않는다.
- 기록이 가리키는 파일(points, `find(file)`, `files`의 시작점)은 `[이름](경로)`와 백틱 경로만이다(`참조파일:` 줄도 백틱 경로다). 본문에 이름만 적힌 파일은 가리킨 것이 아니다.

## 단일 history.md로 변환

앞 판(0.10.13까지)은 작업 브랜치마다 `work/<작업 브랜치>/history.md`를 두었다. 그런 파일이 남은 작업 세션은 읽기만 되고, 저장·branch·닫힌 브랜치 다시 열기는 변환 명령을 알리며 거절한다. 할 일·기억은 그대로 쓴다. 옛 파일이 없는 작업 세션은 변환이 필요 없다.

1. 쓰는 앱을 모두 새 판으로 올리고 열린 대화를 다시 시작한다. 앱 밖에서 이 패키지를 불러 쓰는 프로그램도 다시 시작한다.
2. 미리 보기: `node scripts/migrate-single-history.mjs <프로젝트 절대 경로> --dry-run`(설치된 플러그인 폴더의 스크립트, 거절 문구에 전체 경로가 나온다).
3. 변환: 같은 명령을 `--dry-run` 없이.

- 먼저 모든 작업 세션을 메모리에서 변환하고 변환 전후의 기록 그래프(기록 ID·짧은 ID·내용·작업 브랜치·계보·참조파일·합침)를 전부 대조한다. 하나라도 다르면 아무것도 바꾸지 않는다.
- 그다음 작업 세션마다 잠그고 다시 대조한 뒤, 원본을 `.head/backup/single-history-<UTC>/`에 복사해 바이트를 확인하고 바꾼다. 비게 된 작업 브랜치 폴더만 지우고, 다른 파일이 있는 폴더는 남기고 알린다.
- 메인에 겹쳐 적힌 색인 줄은 빠지고, 그 줄을 가리키던 갈래는 바로 앞의 메인 기록으로 옮긴다. 브랜치가 없는 색인 줄은 기록으로 남는다.
- 도중에 멈추면 같은 명령을 다시 돌린다. 변환 뒤 옛 판이 작업 브랜치를 새로 열었을 때도 다시 돌리면 합쳐진다. 할 일이 없으면 아무것도 바꾸지 않는다.
- 되돌리기: 새 저장을 하기 전에, 백업의 작업 세션 폴더를 `sessions/<이름>/`에 덮어 복사한다.

## 0.6에서 올릴 때 (한 번)

0.6은 마켓 `head-local`(GitHub `plugin-root` 브랜치)이었다. 0.7부터는 main의 마켓 `head-agent-core`다. 마켓 이름이 달라 자동으로 넘어가지 않으니 이 순서로 바꾼다.

1. 예전 판 떼기: `/plugin uninstall head-context@head-local`, `/plugin marketplace remove head-local`. 프로젝트·사용자 settings에 `head-local`이 남아 있으면(`extraKnownMarketplaces`, `enabledPlugins`) 지운다.
2. 새 판 설치: 아래 [배포·업데이트](#배포업데이트)의 설치 명령.
3. 기록 정리: 아래 스크립트를 미리 보기로 돌려 보고 `--apply`. 스크립트는 설치된 플러그인 폴더(`~/.claude/plugins/cache/head-agent-core/head-context/<판>/scripts/`)에 있다.
4. 자동 업데이트 붙이기: 0.6에서 초기설정을 마친 프로젝트는 초기설정을 다시 묻지 않는다. Claude Code를 다시 연 뒤 모델에게 `setup`(action=setup)을 한 번 부르게 한다. 이미 있는 것은 그대로 두고 빠진 것(마켓 `autoUpdate`, 플러그인 켜기, 기본 포크 env)만 더한다.
5. 한 번 더 다시 연다. 0.8부터 코어 지침은 시작 훅이 새 판 그대로 넣는다(`.head/core.md`는 다른 도구가 읽는 사본).

작업 기록(`.head/sessions/` 등)은 그대로 읽힌다. 지우지 않는다.

`node scripts/migrate-0.7.mjs <절대 프로젝트> [--apply]` — 미리 보기가 기본이고, 지우지 않고 `.head/state/_0.6/`으로 옮긴다.

- 옛 상태 파일 `activity/`·`pending-load/`(0.7은 읽지 않음). `subtasks/`는 코어 밖 도구가 아직 써서 둔다.
- 저장 없는 0.6 자동 브랜치(`branch-<시각>-<16진>`, 열림·멈춤, 다른 브랜치가 갈라져 나오지 않은 것). 그 브랜치를 가리키던 대화는 메인으로.
- 이름표에 ` (fork)`가 반복되면 하나만 남긴다.
  다시 돌려도 더 할 일이 없다.

## Antigravity CLI·ACP 포장 (0.9.18)

Google Antigravity CLI 1.5.13의 `agy acp`로 만들었고, 0.9.21의 훅·터미널 깨우기는 1.5.24(Linux·Windows)에서 확인했다. Claude·Codex와 같은 프로젝트 기록을 읽고 쓴다.
루트 `plugin.json`, `hooks.json`, `mcp_config.json`만 Antigravity가 읽고, 기존 `skills/`를 공유한다.
HEAD_CORE는 rules가 아니라 시작 훅으로만 넣으며 프로젝트 초기설정 동의를 그대로 따른다.

```bash
agy plugin validate /절대/경로/head-agent-core/packages/context
agy plugin install /절대/경로/head-agent-core/packages/context
# GitHub 하위 폴더
agy plugin install https://github.com/Won6314/head-agent-core/tree/main/packages/context
```

- SessionStart는 코어 지침, 서버 안내문, 작업 세션/연결 안 됨(+첫 실행 안내), 작업 맥락을 각각 `injectSteps` 시스템 메시지로 넣는다.
- PreInvocation은 작업 세션에 연결된 대화의 `/compact`에 공용 `compactInstruction()`을 넣고(연결 판단이 실패하면 넣지 않는다), 기록의 새 CHECKPOINT가 있으면 코어·작업 세션·작업 맥락·복원 블록·최근 주고받기 5번 원문을 한 번 되살린다. 연결되지 않은 대화는 agy의 요약이 그대로 남고, 새 CHECKPOINT 뒤에는 코어와 연결 안 됨 한 줄만 넣는다(0.9.24). 새 프로세스 `session/load`는 새 CHECKPOINT가 없으면 아무것도 다시 넣지 않는다.
- 매 도구 호출의 `_meta`의 `antigravity.google/conversation_id`가 대화 ID(ACP sessionId)다. `root_conversation_id`가 다르면 부른 대화의 프로젝트를 쓰고 기록 쓰기는 거절한다.
- `invoke_subagent`로 뜬 서브에이전트는 대화 안 작업으로 다룬다. 훅 입력의 `rootConversationId`가 `conversationId`와 다르면 서브에이전트다(0.12.0, 등록된 값보다 먼저 본다). 그 값이 없거나 같으면 훅 입력 `artifactDirectoryPath`의 `.system_generated/messages/`에 다른 대화가 보낸 `Message from Parent Agent` 메시지가 있으면 서브에이전트다. 서브에이전트에는 시작과 새 CHECKPOINT 뒤에 Claude·Codex 하위 에이전트와 같은 읽기만 안내 하나만 넣는다. 코어 지침, 서버 안내문, 작업 맥락, 최근 원문, `/compact` 지시는 넣지 않고, 작업 세션에 붙이거나 시작 파일을 건드리지 않으며, presence를 쓰지 않는다. 편지함은 사람 대화와 같게 넣는다. 이 판정은 공개되지 않은 agy 내부 파일에 기대므로, 찾지 못하면 사람 대화로 다룬다.
- 주소는 **`antigravity:<ACP sessionId>`**, 앱 표시는 **`antigravity`**다. Antigravity 보내기의 delivery는 `started`(그 대화를 쥔 ACP client가 깨우기를 맡았거나, 깨우기 등록을 마친 터미널 대화를 바로 깨움), `queued`(다음 입력 때 받음)다. `started`는 깨우기가 맡겨졌거나 신호가 수락됐다는 뜻이지 메시지 처리가 끝났다는 확인은 아니다. 일하는 중이면 다음 단계에서 받는다. 깨우는 client가 없는 ACP 대화·등록 안 된 터미널 대화·화면에서 떠난 대화·데스크톱 앱·살아 있지 않은 대화·깨우기 실패는 `queued`다.
- 먼저 inbox에 넣는다. 터미널 대화는 그 대화를 쥔 살아 있는 agy 프로세스에만 깨우기 열쇠 기록으로 깨우기 신호를 보낸다. 다른 프로세스로 대신 보내지 않고, 신호가 실패해도 inbox 저장은 성공으로 남는다(`queued`). 이 신호는 공개되지 않은 agy 내부 통로에 기댄다. ACP client(`agy acp`)가 쥔 대화에는 core가 신호를 보내지 않고 그 client가 깨운다(0.10.11, 아래 규격의 `woken_by`).
- **터미널 깨우기 등록(0.9.18)**: 터미널에서 띄운 `agy`는 프로세스마다 무작위 CSRF 토큰을 요구하고, 그 값은 모델이 돌리는 셸 명령에만 주어진다. 그래서 사람 대화의 PreInvocation 훅은 그 agy 프로세스에 한 번, 답하기 전에 `node "<플러그인>/scripts/antigravity-wake-register.mjs"`를 돌리라고 넣는다(ACP·print 모드·`--remote-agent`·서브에이전트·`/compact` 턴 제외). 이 명령은 `~/.gemini/antigravity-cli/plugin_data/head-context/wake/<pid>-<시작 시각 해시>.json`(0600)에 LS 주소와 토큰을 남기고 한 줄만 낸다. 같은 판의 PreToolUse 훅(`run_command`, 0.12.0부터 `write_file`도)은 이 명령과 글자까지 같은 호출에만 `auto_approve`, `.head`가 있는 프로젝트에서 계획 아티팩트를 쓰는 `write_file`에는 `deny`(0.12.0), 그 밖에는 `allow`(기본 정책에 맡김)를 돌려준다. 세 훅 명령은 `node scripts/…` 상대 경로다(0.9.21). agy 1.5.24는 훅을 플러그인 폴더에서 실행하고(Linux·Windows 확인), Windows에서는 셸 없이 실행하며 명령 글의 `${PLUGIN_ROOT}`를 풀지 않는다(실측). 1.5.13(Linux)은 훅을 `sh -c`로 띄웠고, 1.5.24 이전 판에서 상대 경로 훅은 확인하지 않았다. 이 훅이 실패하면(node·진입을 못 찾음·시간 초과) agy는 그 셸 명령을 거절한다(1.5.15·1.5.24 Linux 측정). 사용자 확인·차단 규칙, `--sandbox`, 관리자 정책이 있으면 허락 창이 뜰 수 있고, 거절하면 그 턴이 멈춘다. 같은 프로세스에는 다시 요청하지 않는다. 등록이 든 첫 턴은 몇 초 늦어질 수 있다. 보내기는 그 대화를 쥔 프로세스가 agy 내부 잠금 파일 `~/.gemini/antigravity-cli/presence/<ID>.lock`을 열어 둔 때(= 지금 화면의 대화)만 신호를 보낸다(Linux `/proc/<pid>/fd`, Mac `lsof`, Windows 내장 Restart Manager 조회). Windows agy는 등록 명령을 샌드박스에서 돌려 agy의 이름·시작 시각을 읽지 못하므로, 등록 명령은 부모 사슬(최대 8단계, 고리마다 시작 시각을 읽을 수 있으면 함께)을 따라가 PreInvocation 훅이 남긴 요청 표식이 있는 가장 가까운 조상을 agy로 본다. 시작 시각을 읽은 고리는 표식의 시작 시각이 같을 때만 센다. Linux(1.5.15)와 Windows(1.5.24, PowerShell 5.1)에서 확인했고 Mac은 확인하지 않았다. agy를 기본이 아닌 앱 데이터 폴더로 띄우면 터미널 깨우기는 `queued`가 된다. 이 길도 공개되지 않은 agy 내부 통로에 기댄다.

### 클라이언트가 쓰는 대화별 시작 작업 세션 파일

한 `agy acp` 프로세스에 여러 대화를 두는 클라이언트(모바일챗 등)는 `session/new` 응답의 ID를 받아 **첫 `session/prompt` 전에** 다음 파일을 완성한다(임시 파일을 쓴 뒤 rename 권장).

`<project>/.head/state/start/antigravity-<ACP sessionId>.json`:

```json
{"session": "agy-시험-0911", "branch": "이어갈-작업", "previous": "<이 대화가 대신하는 대화 ID>", "previous_host": "claude"}
```

- `session`은 이미 있는 작업 세션 이름, `branch`는 이미 있는 작업 브랜치 이름(`session`과 함께, 생략하면 기존 시작 연결 규칙), `previous`는 이 대화가 대신하는 앞 대화의 ID(호스트 접두사 없이, 0.9.25)다. `previous_host`(`claude`·`codex`·`antigravity`)는 앞 대화가 돌던 앱이며 `previous`와 함께만 주고, 생략하면 이 대화와 같은 앱이다. `session`과 `previous` 가운데 하나는 있어야 한다. branch는 기존 `load`와 같게 처리한다: 닫힌 브랜치는 다시 열고, 중단한 브랜치는 거절한다.
- `previous`(클라이언트의 /clear, 0.9.25): Claude Code /clear와 같다. 새 대화가 앞 대화의 작업 세션·작업 브랜치를 이어받고(앞 대화에 자리가 있으면 `session`·`branch`보다 앞선다), 연결 기록에 `previous`를 남기고, 「/clear 뒤 먼저 할 것」·「이 대화가 남긴 기록」과 앞 대화의 최근 주고받기 5번 원문을 넣는다. 이 파일이 있으면 agy 입력 기록(`history.jsonl`)의 `/clear` 줄은 보지 않는다.
- 다른 앱으로 넘기기(`previous_host`): 세 앱 사이 어느 방향이든 /clear와 같게 이어받는다(작업 세션·작업 브랜치·기억 범위·복원 블록·앞 대화가 남긴 기록·최근 주고받기 5번 원문·자기 상태 보고·관리 TF 자리·받지 못한 메시지). 연결 기록의 `previous`·`cleared`에는 앞 대화가 다른 앱이면 `"<앱>:<ID>"`, 같은 앱이면 `"<ID>"`로 남아, 여러 번 넘겨도 사슬이 이어진다. 앞 대화 원문은 `hosts/recent-any.mjs`가 그 앱의 기록 파일에서 읽는다.
- `<project>`는 훅 stdin의 `cwd`를 기존 `locations()` 규칙으로 해석한 프로젝트 경계다. `sessions_dir` 설정은 이 state 경로를 옮기지 않는다.
- 첫 `SessionStart`에서 작업 세션 이름은 `HEAD_CONTEXT_SESSION` 환경변수가 우선이고, 없으면 이 파일을 쓴다. 변수가 있어도 파일의 올바른 `branch`(파일의 `session`이 변수와 다르면 제외)·`previous`·`previous_host`·`tf_slot`·`memory`는 함께 쓰고, 잘못된 칸은 조용히 버린다. 둘 다 없으면 기존처럼 연결되지 않은 상태다. 작업 세션·작업 맥락과 연결 기록을 모델의 `load` 호출 없이 같은 훅에서 만든다.
- 읽은 파일은 즉시 지운다(환경변수가 우선한 파일도 버린다). 잘못된 JSON/필드, 없는 작업 세션·브랜치는 기존 훅 오류 경계에서 `head-context: 작업 맥락을 넣지 못했습니다: …` 한 줄로 알린다. 실패한 요청도 남기지 않는다.
- 사람이 연 대화의 매 `SessionStart`에서 같은 start 폴더의 `antigravity-*.json` 중 수정 시각이 1일 넘은 미소비 파일을 지운다. `PreInvocation`과 재개에는 시작 파일을 소비하지 않는다. 서브에이전트는 시작 파일을 읽거나 지우지 않는다.
- Codex도 같은 모양의 `<project>/.head/state/start/codex-<thread ID>.json`을 읽는다(0.9.25, 아래 Codex 포장). Claude Code도 `claude-<대화 ID>.json`을 읽는다: 시작 훅 칸들이 순서 없이 나란히 돌므로 어느 칸도 지우지 않고(1일 지난 것만 지운다), 잘못된 파일은 `session` 칸이 한 줄로 한 번 알린다.

### 클라이언트가 대화를 놓을 때

ACP 클라이언트는 `session/close`로 대화를 놓을 때 그 대화의 `<project>/.head/state/presence/antigravity-<ACP sessionId>.json`을 지운다(이미 없으면 성공으로 취급한다). 한 agy 프로세스에 여러 대화가 있으므로 프로세스 생존만으로 개별 대화의 close를 알 수 없다. 다른 대화의 presence나 작업 세션·연결 기록은 지우지 않는다. 같은 대화를 `session/load`로 다시 열고 턴을 보내면 PreInvocation 훅이 현재 agy 프로세스의 presence를 다시 쓴다.

### ACP client가 읽고 쓰는 presence·inbox 규격

프로젝트 쪽에 두어 다른 앱도 별도 agy 환경변수 없이 읽고 쓴다. 경로는 실제 프로젝트 경계(`.head`가 있는 폴더) 아래다. 모바일챗 엔진처럼 `agy acp`로 대화를 쥔 client는 이 규격에 맞춘다.

`<project>/.head/state/presence/antigravity-<ACP sessionId>.json`:

```json
{
  "host": "antigravity",
  "conversation_id": "<ACP sessionId>",
  "cwd": "<작업 폴더 절대 경로>",
  "pid": 12345,
  "start": "<프로세스 시작 식별값>",
  "transcript_path": "<transcript_full.jsonl 절대 경로>",
  "said": "<마지막 일반 사용자 입력 한 줄>",
  "at": "2026-11-20T10:00:00.000Z"
}
```

사람이 연 대화는 SessionStart 및 매 PreInvocation에 원자적으로 갱신한다. 서브에이전트의 presence는 쓰지 않고, 이미 있으면 플러그인이 지운다. `pid`는 셸 부모를 넘어 찾은 실제 agy 프로세스 번호다. `agy acp --process-per-session`에서는 대화마다 뜨는 worker(명령줄에 `acp`와 `--worker`가 함께 있는 agy)를 건너뛰고 그 위의 front(client에 대화를 내주는 `agy acp`)를 적는다(0.10.12). 그래서 worker가 내려가도 front가 살아 있는 동안 대화는 살아 있다. front를 찾지 못한 worker는 그 worker를 적는다. 자기 상태 보고의 턴 주인(`active.ownerPid`)은 presence가 아니라 가장 가까운 agy(pps에서는 그 턴을 도는 worker)이며, 턴 도중 worker가 죽으면 그 턴은 `error`로 읽힌다. `start`는 Linux `/proc/<pid>/stat`의 starttime, 다른 Unix는 `ps lstart`, Windows는 프로세스 StartTime의 UTC ticks이며, 구하지 못하면 생략하고 pid만 쓴다. agy 부모를 찾지 못하면 pid도 쓰지 않는다. 살아 있음은 pid가 살아 있고, start가 있으면 현재 시작 식별값과 같은 것이다. pid 없는 옛 presence는 살아 있지 않으며 파일은 그대로 둔다. 7일 기준은 없다. `at`는 마지막 활동·정렬에만 쓴다. `transcript_path`, `said`는 해당 값이 있을 때만 있으며, 사람 말이 아닌 입력(슬래시 명령, 아래 알림 고정 문구·agent-task 머리 줄, 모바일챗의 복원 전용 자동 입력 등 `core/instruction.mjs` `instructionLine`이 거르는 것)은 앞 `said`를 덮지 않는다(0.10.11). `title`이 있으면 목록에 쓴다.

- `woken_by`(선택, 0.10.11): `{"pid": <정수>, "start": "<시작 식별값>"}`. 이 대화를 쥔 ACP client가 쉬는 동안 깨우기를 맡는다는 표시다. client는 이 칸을 직접 쓰지 않고 이 플러그인의 `hosts/antigravity/threads.mjs` `markWoken(project, id)`를 부른다(부른 프로세스 자신이 기록된다. presence가 없으면 쓰지 않고 `false`를 돌려준다). 그 대화의 inbox를 지켜보며 깨울 준비가 된 때만 부르고, 대화를 놓을 때는 지금처럼 presence를 지운다. 훅의 presence 쓰기는 이 칸을 지킨다. 보내기는 owner가 `agy acp`이고 이 pid가 살아 있으며 시작 식별값이 같을 때만 `started`로 답한다. 아니면 `queued`다. core는 ACP 대화에 신호를 보내지 않는다.

`<project>/.head/state/inbox/antigravity-<ACP sessionId>/<ISO시각의 콜론·점을 하이픈으로 바꾼 값>-<같은 밀리초 안 6자리 순번>-<UUID>.json`:

```json
{
  "from": "claude:<발신 대화 ID>",
  "from_name": "<발신 표시 이름, 선택>",
  "text": "<보낸 말 원문>",
  "at": "2026-11-20T10:00:00.000Z"
}
```

- 이름순이 도착순이다. 이름은 `core/inbox.mjs` `inboxName`이 정한다(같은 밀리초에 이미 있는 파일보다 큰 순번).
- 쓰기: 임시 파일에 쓴 뒤 최종 이름으로 rename한다. **임시 파일 이름은 `.json`으로 끝나면 안 된다**(가져가기가 `.json`으로 끝나는 것을 모두 가져간다). 가장 쉬운 길은 이 플러그인의 `hosts/antigravity/threads.mjs` `queue(project, id, {from, from_name, text})`를 불러 쓰는 것이다(`<최종>.<uuid>.tmp` → rename, `at` 자동).
- `from`: 보낸 대화의 주소(`claude:`·`codex:`·`antigravity:`). 대화가 아닌 쓰는 쪽도 이 규격을 지키면 쓸 수 있다. 지금 허용된 것은 `from: "agent-task"`(`from_name: "agent-task"`) 하나다: 그 대화를 쥔 client가 agent-task 결과를 넣는다. `text` 첫 줄은 작업 결과이며 답장할 대화가 아님을 드러내야 한다(예: `[quick task 결과]`).
- 읽기·옮기기·지우기는 이 플러그인의 PreInvocation 훅만 한다. 쓰는 쪽은 자기가 쓴 파일도 옮기거나 지우지 않는다. 기다리는 메시지 = 폴더 바로 아래 `*.json`(점으로 시작하는 폴더 제외).
- 가져가기: 매 PreInvocation(압축 호출 제외)에서 오래된 것부터 시스템 메시지(`<cross-session-message from=… from-name=…>`)로 넣는다(턴 도중 들어온 깨우기도 다음 invocation에서 처리). 원문은 이 inbox 경로로만 전달한다. `.taking-<pid>-<UUID>/`로 rename하여 가져갈 권리를 잡고 출력 뒤 지운다. 가져간 프로세스가 죽거나 10분 지난 것은 다음 가져가기가 제자리로 되돌린다(출력 직후 지우기 전에 죽으면 한 번 더 갈 수 있다). 깨진 JSON은 `.broken/`에 두고 대화에 알린다.
- 압축 호출(`/compact` 입력의 압축 단계: 입력이 `/compact`이고 대화 기록의 마지막 사용자 입력 뒤에 CHECKPOINT가 아직 없음, 0.10.11)에서는 가져가지 않는다. 메시지는 압축 뒤 다음 호출에 들어간다.
- `/clear`로 대신한 대화(시작 파일 `previous` 또는 같은 agy 프로세스의 `/clear` 줄, 0.10.11): 새 대화의 SessionStart가 플러그인 등록 파일(`PLUGIN_DATA/conversations/<ID>.json`)에 `replaces`(같은 앱이면 `"<ID>"`, 다른 앱이면 `"<앱>:<ID>"`)로 남기고, 새 대화가 가져갈 때 대신한 대화들의 폴더도 사슬을 따라(다른 앱의 연결 기록 `previous`까지) 함께 가져가 도착 시각 순으로 넣는다. client는 옛 폴더를 옮기지 않는다. 시작 파일 없이 `session/new`로 연 대화는 앞 대화를 알 길이 없어 잇지 않는다.
- 사람 말이 아닌 입력(0.10.11): client가 쉬는 대화를 깨우려고 여는 알림 턴의 입력은 고정 문구 `다른 대화에서 메시지가 도착했습니다.` 한 줄이고(메시지 본문은 훅이 넣는다), agent-task 결과를 입력으로 넣을 때 첫 줄은 `[quick task 결과]`·`[포크 결과]`·`[작업 알림]` 가운데 하나다. 이 플러그인은 그런 입력을 사람 지시로 세지 않는다(presence `said`를 덮지 않고, 최근 대화 복원에는 `다른 대화 메시지 알림`·`agent-task 결과` 머리로 넣는다). 자기 상태 보고에서 알림 턴은 일반 턴이다(그 턴에서 한 일이 마지막 보고가 된다). 문구는 `core/protocol.mjs` `PEER_WAKE_TEXT`·`AGENT_TASK_HEADS`와 이 절이 정본이며, client는 글자 그대로 맞추고 바꿀 때는 두 쪽을 함께 바꾼다.

## Codex 포장

- `.codex-plugin/plugin.json`이 스킬(`skills/`), 도구 서버(`.codex-mcp.json`, 상대 경로 `scripts/codex-mcp.mjs` — Codex는 도구 서버 인자의 `${CLAUDE_PLUGIN_ROOT}`를 풀지 않는다), 훅(`hooks/codex-hooks.json`)을 가리킨다. Codex는 `hooks` 필드의 파일만 읽어서 Claude용 `hooks/hooks.json`과 섞이지 않는다.
- SessionStart 한 명령(`codex-hook.mjs start`, 출력 상한 끔, 0.9.26): 한 프로세스가 아홉 칸을 이 순서로 이어 붙여 하나로 넣는다 — `person`(0.12.0, `.head/config.json`의 `person_instructions` 파일. 시작·/clear·압축에만), `core`(코어 지침 전체), `instructions`(서버 안내문. Codex는 서버 안내문을 시작 때 모델에 주지 않는다), `session`(대화 등록, 작업 세션 + 첫 실행 안내), `pins`(0.12.0, 고정 문서), `memory`(영구기억), `context`(작업 맥락), `recovery`(압축 뒤·이어받은 /clear 뒤 복원 블록), `tf`(0.10.0, 관리 TF 관리자 지침과 레이더 또는 구성원 안내. 재개에도 넣고 포크에는 넣지 않는다). 한 칸이 실패하면 그 자리에 한 줄(`head-context: 이 훅(<칸>)이 작업 맥락을 넣지 못했습니다: …`)로 알리고 다른 칸은 그대로 들어간다. `source`가 fork면 아무것도 넣지 않고, resume이면 재개 블록(0.12.0)과 `tf` 칸만 넣는다. 칸 이름을 인자로 주면 그 칸만 돈다(시험·그래프 실행용, 훅 설정은 `start`만 가리킨다). 0.9.25까지는 다섯 명령이 따로 돌았다.
- 대화 ID: 도구 서버가 도구 호출마다 오는 `_meta.threadId`·`_meta.sessionId`를 읽는다(훅으로 인자를 바꾸지 않는다). 연결 파일은 `.head/state/conversations/codex-<대화ID>.json`.
- 프로젝트: Codex는 도구 서버를 플러그인 폴더에서 띄우고 프로젝트를 알려 주지 않는다. 시작 훅이 대화 ID와 작업 폴더(cwd)를 플러그인 데이터 폴더의 `threads/<대화ID>.json`에 남기고, 도구 서버가 그것으로 프로젝트를 찾는다. 데이터 폴더는 두 쪽 모두 설치 경로(`<home>/plugins/cache/<마켓>/<플러그인>/<판>` → `<home>/plugins/data/<플러그인>-<마켓>`)에서 구한다.
- /clear: Codex는 /clear 전 대화를 확정할 단서를 남기지 않아, Codex 안에서 친 /clear는 이어받지 않는다(연결 안 됨 한 줄). 새 대화를 직접 여는 클라이언트(모바일챗)는 `thread/start`가 돌려준 ID로 **첫 `turn/start` 전에** `<project>/.head/state/start/codex-<thread ID>.json`을 쓴다(Antigravity 시작 파일과 같은 모양 `{session?, branch?, previous?, previous_host?}`, 0.9.25). Codex SessionStart는 첫 턴에서 돈다. `source`가 startup·clear인 시작에서 `start`가 이 파일을 한 번 읽고, 지우지 않는다(칸 하나만 따로 돌려도 같은 파일을 읽는다)(1일 지난 `codex-*.json`만 시작 때 지운다). `previous`가 있으면 `recovery` 칸이 「/clear 뒤 먼저 할 것」·「이 대화가 남긴 기록」과 앞 대화 기록 파일(연결 기록이나 등록 파일의 `transcript_path`)의 최근 주고받기 5번 원문(UserMessage와 AgentMessage 글, 마지막 압축 뒤 구간. `previous_host`가 다른 앱이면 그 앱의 기록)을 넣는다. 잘못된 파일은 `session` 칸이 한 줄로 알리고 대화는 파일 없이 시작한다. 압축 뒤: Codex가 사용자 말 원문을 남기므로 최근 대화를 넣지 않고, 요약 지시(PreCompact)도 쓰지 않는다(Codex 서버 압축은 그 출력을 쓰지 않음).
- UserPromptSubmit 한 명령(`codex-hook.mjs inbox`): 바로 깨우지 못한 동안 쌓인 메시지와 이 대화가 대신한 앞 대화들(다른 앱 포함)의 편지함에 남은 메시지를 입력과 함께 넣는다. 관리 TF 관리자에게는 메시지 뒤에 레이더(현황판이 바뀐 턴에만, 0.10.8)를 붙인다. 레이더가 실패해도 메시지는 들어간다. 0.10.10부터 턴 시작을 자기 상태 보고에 남긴다.
- Stop 한 명령(`codex-hook.mjs stop`, 0.10.10): 턴 끝의 답과 꼬리표를 자기 상태 보고에 남긴다. 출력은 없다.
- 도구 서버는 Codex가 띄우는 동안만 돌고, 플러그인이 따로 띄우는 상주 프로그램은 없다. Codex 설정 파일은 쓰지 않는다.
- 하위 에이전트(spawn_agent, 포크든 새 컨텍스트든): Codex는 도구 호출마다 부른 스레드(`_meta.threadId`)와 그 트리의 뿌리(`_meta.sessionId`, 뿌리 스레드 자신의 ID)를 준다. 둘이 다르면 대화 안 작업이다. 대화는 뿌리, 작업은 그 스레드(agent)이고 기록은 읽기만 된다. SubagentStart 한 명령(`codex-hook.mjs subagent`)이 Claude와 같은 안내를 넣는다. Codex는 하위 에이전트에서 SessionStart를 돌리지 않으므로 등록·목록에 따로 오르지 않는다(Claude의 대화 안 작업과 같다). 그 안의 입력 훅은 부른 대화의 편지함을 비우지 않는다.
- 설치: `codex plugin marketplace add Won6314/head-agent-core` → `codex plugin add head-context@head-agent-core` → 아래 훅 신뢰.
- Codex가 설치하는 폴더는 `packages/context-codex/`다(저장소의 `.agents/plugins/marketplace.json`이 가리킨다. Codex는 이 파일이 있으면 `.claude-plugin/marketplace.json` 대신 이것만 읽는다). Codex가 실행하거나 읽는 파일만 담은 생성 사본이며 손으로 고치지 않는다(`node packages/context/scripts/build-codex.mjs --from <커밋>`, 아래 배포). Claude Code·Antigravity는 그대로 `packages/context`를 쓴다.
  - 담는 것: Codex 매니페스트·도구 서버 설정·훅(`.codex-plugin/plugin.json`, `.codex-mcp.json`, `hooks/codex-hooks.json`), 진입 `scripts/codex-hook.mjs`·`scripts/codex-mcp.mjs`와 경로로 띄우는 `hosts/codex/query.mjs`·`scripts/tf.mjs`·`scripts/app-turn.mjs`(0.10.0), 이들이 상대 경로로 import하는 파일 전부, 코어 지침(`instructions/HEAD_CORE.md`), 관리자 지침(`instructions/TF_MANAGER.md`)과 현황판(`assets/tf-board.html`), 스킬(`skills/`).
  - 빠지는 것: README, `.claude-plugin`, Claude·Antigravity 훅과 그쪽만 쓰는 코드, 시험, 설정 파일. 심볼릭 링크는 쓰지 않는다(Codex는 설치할 때 링크를 뺀다).
  - 어느 원본으로 만들었는지는 폴더 밖 `packages/context-codex.source.json`(`commit`, `tree` = 그 커밋의 `packages/context` 트리, `version`)에 있다. 폴더 안에 두면 Codex의 내용 해시에 들어간다.
  - 원본 `packages/context`의 `.codex-plugin` 등은 그대로 둔다. `.agents` 마켓 파일을 지우면 Codex는 예전처럼 `packages/context` 통째로 설치한다(되돌리는 길).
- 훅 신뢰: Codex는 플러그인 폴더의 파일이 하나라도 바뀌면 그 플러그인의 훅을 모두 다시 확인하게 한다. 확인 전에는 묻지 않고 건너뛴다. 그래서 처음 설치한 뒤와, Codex 쪽 파일이 바뀐 판으로 업데이트된 뒤에 한 번씩 신뢰한다. Codex는 설정된 마켓을 스스로 올리기도 해서, 업데이트를 모르는 사이에 훅이 꺼질 수 있다.
  - 터미널 Codex: 새로 열 때 뜨는 `Hooks need review — N hooks are new or changed`에서 `Trust all and continue`. 상태는 `/hooks`에서 본다.
  - Codex 앱: 왼쪽 아래 프로필 → 설정 → 맨 아래 `코딩` → `Hook` → `플러그인에서 제공` 아래 `Head Context` → `모두 신뢰`. 같은 화면의 `설정에서 → 사용자 구성`은 사용자 설정의 훅이라 이 플러그인과 무관하다.
  - 신뢰하기 전에는 도구는 보이지만 코어 지침·안내·작업 맥락·초기설정 질문·편지함이 들어가지 않는다. 신뢰한 뒤 새 대화를 연다.
  - 훅 4개가 하는 일(화면에는 이름 없이 번호로만 보인다. 0.10.9까지는 `stop`이 없는 3개):

    | 때                   | 훅               | 하는 일                                                                                                                           |
    | -------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
    | 세션 시작            | 훅 1 `start`     | HEAD 코어 지침(초기설정한 프로젝트만), 플러그인 안내, 대화 등록(도구 서버가 이 대화의 프로젝트를 찾는 근거)·연결 상태·첫 실행 안내, 작업 맥락, 압축·/clear 뒤 복원 블록 |
    | 사용자 프롬프트 제출 | 훅 1 `inbox`     | 바로 깨우지 못한 동안 다른 대화가 보낸 메시지(대신한 앞 대화의 것 포함), 관리 TF 관리자에게 현황판이 바뀐 턴의 레이더(0.10.8)                               |
    | 하위 에이전트 시작   | 훅 1 `subagent`  | 하위 에이전트에게 "기록은 읽기만" 안내                                                                                            |
    | 중지                 | 훅 1 `stop`      | 턴 끝 자기 상태 보고(턴이 어떻게 끝났는지와 답 끝 꼬리표, 0.10.10). 모델에 넣는 글은 없다                                       |

  - 신뢰 전에 도구를 부르면 도구 결과가 처음 설치인지 업데이트 뒤인지와 이 신뢰 경로를 알려 준다(모델이 사용자에게 전한다, `hosts/codex/trust.mjs`). 도구 서버가 Codex 설치 폴더(`<home>/plugins/cache/<마켓>/head-context/<판>`)에서 돌 때만 그 Codex의 `<bin> app-server`(엔진 실행 파일, 없으면 PATH의 `codex`)를 `CODEX_HOME=<home>`으로 잠깐 띄워 `hooks/list`를 읽기만 한다(신뢰 설정은 쓰지 않는다). head-context 훅이 하나라도 `modified`면 업데이트 뒤, 모두 `untrusted`면 처음 설치, 모두 `trusted`면 신뢰·업데이트 전에 열린 대화로 알린다. 물을 수 없거나(설치 폴더 밖, 실행 파일 없음, 3초 넘음, 오류, 훅 없음·섞임) 판정이 안 되면 데이터 폴더 `threads/`에 다른 대화가 있는지로 '업데이트 뒤일 가능성'·'처음 신뢰일 가능성'을 말한다. 결과는 도구 서버 안에 1분 둔다. Windows에서 PATH의 `codex`가 npm `.cmd`면 띄우지 못해 뒤의 판정으로 간다.
- Codex 판: Codex 폴더는 'Codex 판'을 낼 때만 새로 만든다(아래 배포). 그래서 Codex에서 보이는 판은 Claude Code의 판보다 낮을 수 있다. 그 사이 판은 Codex에 새 판으로 오지 않고, 다시 신뢰할 일도 없다. 사이 판의 Codex 사용자는 이전 Codex 판의 코드로 같은 프로젝트 기록을 읽고 쓴다.

## 대화 간 메시지 (Claude Code ↔ Codex ↔ Antigravity)

LLM은 자기 앱의 보내기 도구에 대화 목록(`conversations`)의 보낼 곳을 그대로 준다. 세 앱(Claude Code·Codex·Antigravity)의 대화가 한 목록에 함께 나온다. Antigravity로 보내고 받는 길은 위 「Antigravity CLI·ACP 포장」 절에 있다.

| 보내는 쪽   | 도구                                 | 받는 쪽                | 가는 길                                                                                                                                                                                                                                                                    |
| ----------- | ------------------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | 원래 SendMessage(to)                 | Claude (`uds:…`)       | 원래 그대로                                                                                                                                                                                                                                                                |
| Claude Code | 원래 SendMessage(to)                 | Codex (`codex:<ID>`)   | 모드(`hooks/conversations.mjs`)가 가로채 `scripts/relay.mjs`로 넘기고 원래와 같이 보냄으로 답한다                                                                                                                                                                          |
| Claude Code | 원래 SendMessage(to)                 | Claude (`claude:<ID>`) | 모드가 가로채 relay로 넘긴다(0.10.0). 살아 있으면 아래 Codex→Claude와 같은 소켓 길, 끝난 터미널 대화면 아래 받기 갈래                                                                                                                                                     |
| Codex       | 이 플러그인의 send(threadId, prompt) | Claude (`claude:<ID>`) | Claude의 받은 편지함 소켓(등록 파일 `messagingSocketPath`)에 Claude끼리 보내는 모양으로 넣는다(`hosts/claude/deliver.mjs`). 받는 대화가 써 둔 인증 키(`sessions/<pid>.<경로 해시>.key`)로 인증 줄을 먼저 보낸다(Windows는 필수). 받았다는 확인은 오지 않아 결과는 `sent`다 |
| Codex       | 이 플러그인의 send                   | Codex (`codex:<ID>`)   | 아래 받기                                                                                                                                                                                                                                                                  |

- 옮겨 간 주소: 관리 TF 관리자·구성원의 자리를 다른 대화가 이어받은 뒤(다른 앱으로 넘기기, /clear) 옛 주소로 보내면 새 주소로 바꿔 전한다(열린 TF만, `core/tf.mjs resolveMovedAddress`). Codex·Antigravity의 `send`와 `scripts/relay.mjs`의 답에 `redirected_from`(준 주소)과 `note`(옮겨 간 새 주소)가 붙는다. 바뀐 주소가 보낸 대화 자신이면 거절한다. Claude의 `uds:<소켓>` 주소는 relay가 옮겨 갔는지만 확인하고, 옮겨 가지 않았으면 `{"passthrough": true}`로 답해 Claude Code가 원래대로 보낸다. 옮겨 간 것이 확인되면 새 주소 전달이 실패해도 옛 대화로 되돌려 보내지 않는다. 전할 곳을 찾지 못하면 거절하고, 새 대화로 넘어간 대화면 그 주소를 알린다(0.16.0). Claude Code는 모드의 보내기 답으로 보냄 여부만 받으므로 Claude 모델에게 `note`는 보이지 않는다.
- 대신한 대화의 편지함: 새 대화의 첫 입력 때 앞 대화들의 `.head/state/inbox/<앱>-<ID>/`에 남은 메시지를 도착 순으로 한 번 넣는다(`core/inbox.mjs takeChain`). Claude는 한 출력이 9,000자까지라 넘친 메시지는 편지함에 두었다가 다음 입력 때 넣고, 혼자 9,000자를 넘는 메시지는 전문을 `.head/state/inbox/.overflow/`에 두고 앞부분과 그 경로를 넣는다.
- Codex에서 받기(`hosts/codex/deliver.mjs`): 받는 대화가 공용 엔진(`codex app-server --listen unix://`, 터미널 Codex가 스스로 띄우고 붙는다)에서 돌면 그 엔진에 `turn/start`를 보내 바로 깨운다. Codex 원래 send_message_to_thread와 같은 위임 모양이라 화면에 "Sent by Codex from task <보낸 곳>"이 뜬다. 데스크톱 앱 대화는 Codex 대기열로 넣는다(0.9.4 절). 창 안에서 엔진이 도는 창은 바깥에서 깨울 문이 없어 편지함(`.head/state/inbox/codex-<ID>/`)에 두고, 다음 입력 때 넣는다. 편지함은 이름 바꾸기로 가져갈 권리를 잡아 한 메시지를 한 번만 준다(가져간 쪽이 넣은 직후 지우기 전에 죽거나 10분 넘게 멈추면 한 번 더 들어갈 수 있다).
- Codex의 원래 send_message_to_thread는 Codex 대화로만 가고, 플러그인이 끌 수 없다(끄려면 사용자 설정 파일을 고쳐야 한다). 그래서 남겨 두고, Codex 안내문에서 대화 간 메시지는 send를 쓰라고 안내한다.
- 대화 목록의 Codex 대화: 시작 훅이 `.head/state/presence/codex-<ID>.json`에 어느 엔진에서 도는지 남기고, 입력 훅이 갱신한다. 살아 있음은 목록을 그릴 때 본다: 공용 엔진은 엔진이 들고 있는 대화(창을 닫아도 엔진이 30분쯤 들고 있다), 창 안 엔진은 그 프로세스, 데스크톱은 기록이 7일 안에 바뀐 것.
- 실행 중이 아닌 Claude 대화(데스크톱이 내린 대화)는 Codex 목록에 "지금은 받지 못함"이 붙고, 보내면 거절한다. 거절하는 글은 세 앱이 같고, 그 대화가 어떤 상태인지(넘어감·닫음·이상 종료·확인 안 됨)와 일을 이을 길을 알린다(0.16.0, `core/conversation-state.mjs` `refusal`). 터미널에서 돌다 끝난 Claude 대화는 아래 받기 갈래로 한 턴 이어 돌린다(0.10.0).
- **받기 갈래 — 끝난 터미널 대화에 한 턴 이어 돌리기(0.10.0, `core/app-turn.mjs`).** 받는 대화가 터미널(CLI)에서 돌던 대화이고 그 프로세스가 끝나 있고 대화 파일이 있으면(`wakesByTurn`), 보내기가 메시지를 그 대화 편지함에 넣고 `scripts/app-turn.mjs`를 분리 실행한 뒤 `resumed`로 답한다. 실행기는 그 앱 명령줄로 한 턴 돌려 편지함의 말을 넣는다. 데스크톱 앱·모바일챗·ACP처럼 앱이 쥔 대화는 지금 동작(대기열·편지함·실패)을 그대로 둔다. 닫았거나 새 대화로 넘어간 대화에는 터미널 대화여도 이어 돌리지 않고 거절한다(0.16.0).

  | 받는 앱 | 이어 돌리는 때(터미널 대화 + 끝남) | 명령줄 | 앱 대화(그대로) |
  | --- | --- | --- | --- |
  | Claude | 연결 파일에 `client`가 없고 `entrypoint`(연결 파일, 없으면 기록 파일 첫 64KB)가 `cli`·`sdk-cli`·`sdk-ts`·`sdk-py`이고 데스크톱 목록에 없음 + 실행 중인 대화가 없음 | `claude -p --resume <ID> --output-format json [--permission-mode <기록의 마지막 permissionMode>] -- <말>` | `claude-desktop`·편집기·`client` 있음·알 수 없음 |
  | Codex | presence `mode`가 `shared`(엔진 소켓 없음) 또는 `embedded`(그 codex 프로세스 없음) | `codex exec resume --skip-git-repo-check --json [--dangerously-bypass-approvals-and-sandbox] <ID> <말>`(마지막 `turn_context`가 전체 허용일 때만 붙임, `-s`는 받지 않음) | `mode: app` |
  | Antigravity | presence `run`이 `terminal`·`print` + 쥔 agy 없음 | `agy -p <말> --conversation <ID> --output-format json [--dangerously-skip-permissions]`(관리 TF 참여자이고 TF 권한이 full일 때) | `run: acp`·`remote`·없음(0.10.0 전 presence) |

  - 실행기는 리눅스에서 user systemd가 있으면(`systemd-run`이 있고 `--user --scope`가 되는지 프로세스마다 한 번 시험) `systemd-run --user --scope --collect`로 자기 scope에서 돈다. 그래서 보낸 대화가 쥔 프로세스 묶음(그 대화의 systemd 유닛)이 멈춰도 이어 돌리는 턴은 끊기지 않는다. 없으면 분리 실행만 한다(0.10.3).
  - 편지함 파일 이름은 들어온 시각, 같은 밀리초 안 순번, 무작위 순이라 들어온 순서대로 넣는다(세 앱 같음, `core/inbox.mjs inboxName`, 0.10.3).
  - 한 대화에 명령줄 턴은 하나다(턴 잠금 `.head/state/turn/<앱>-<ID>.lock/`, 주인이 죽으면 정리). 우리 턴이 도는 Claude 대화로 온 메시지는 소켓 대신 편지함(`.head/state/inbox/claude-<ID>/`)에 넣고 `queued`로 답한다. 실행기는 편지함이 빌 때까지 한 턴씩 돌고, 놓은 뒤 들어온 말이 있으면 다시 뜬다.
  - Antigravity를 `agy -p --conversation`으로 이어 돌린 턴에는 SessionStart가 돌지 않아 시작 안내(관리 TF `tf` 칸 포함)를 다시 넣지 않는다. 그 대화가 이미 쥐고 있고, /clear·압축 때는 훅이 넣는다.
  - 턴마다 다른 프로세스가 그 대화를 쥐었는지 먼저 본다(Claude 등록 파일, Codex·Antigravity presence). 쥐었으면 남은 말은 이어 돌리지 않는 보내기로 넘기고 멈춘다. Codex가 `active writer`로 거절하면 같은 말을 엔진·편지함으로 넘기고 멈춘다.
  - 턴에 넣는 말은 머리 줄 `다른 대화에서 온 메시지:` 다음에 편지함의 메시지들을 봉투(`<cross-session-message …>`)로 이은 것이다(세 앱 같음). Claude Code 2.1.340은 `bypassPermissions` 대화의 `-p --resume` 입력이 봉투로 시작하면 `No messages returned from query`로 끝내므로 머리 줄을 둔다.
  - 턴에 넣을 말은 명령줄을 띄운 직후 편지함에서 지운다. 10분 넘게 도는 턴에도 앱의 편지함 훅이 같은 말을 다시 넣지 않는다.
  - 이어 돌린 턴은 원래 대화의 종류를 지킨다: 사람 대화(연결 파일 `person: true` 또는 `entrypoint: cli`)만 `HEAD_CONTEXT_PERSON=1`, 포크·워커 사본은 읽기만으로 남는다. 띄운 쪽의 `HEAD_CONTEXT_*`·`CLAUDE_CODE_*`·`CODEX_THREAD_ID`·`ANTIGRAVITY_*`는 넘기지 않는다.
  - 실패(종료 코드, `is_error`, Antigravity `status`), 권한 거절(`permission_denials`, `denied_actions`, 빈 응답)이면 메시지마다 보낸 대화(`claude:`·`codex:`·`antigravity:` 주소)에 `head-context`로 "`<앱>:<ID 8자>` 대화에 메시지를 넣지 못했습니다: <이유>. 전하지 못한 말: <원문>"을 보낸다. 보낸 대화도 끝난 터미널 대화면 같은 갈래로 한 턴 돈다.
  - 턴마다 `.head/state/turn/<앱>-<ID>.jsonl`에 `{since, ended, result: ok|failed|denied, error?, notified}` 한 줄(500줄까지).
  - 실행 파일: `HEAD_CONTEXT_BIN_CLAUDE`·`HEAD_CONTEXT_BIN_CODEX`·`HEAD_CONTEXT_BIN_AGY`(시험용) → PATH → (Claude) `~/.local/bin/claude`, (Codex) 이 프로젝트 Codex presence의 최근 `bin`.
  - 결과 값: `sent`·`started`·`app-queued`·`queued`에 `resumed`(명령줄 한 턴을 띄움)가 더해졌다. 처리가 끝났다는 확인은 아니다.
- Antigravity presence의 `run`(0.10.0): 시작·입력 훅이 쥔 agy의 명령줄로 적는다 — `acp`, `-p`/`--print`/`--prompt` → `print`, `--remote-agent` → `remote`, 그 밖 → `terminal`. 명령줄을 읽지 못하면 적지 않는다.
- Claude 등록 파일과 기록은 `CLAUDE_CONFIG_DIR`을 따른다(없으면 `~/.claude`). Codex 도구 서버에는 `.codex-mcp.json`의 env_vars로 넘긴다.
- 화면 없이 띄운 Claude 대화(`claude -p`)를 띄운 쪽이 `HEAD_CONTEXT_PERSON=1`로 띄우면 포크·워커가 아니라 사람 대화로 센다(기록 쓰기도 됨).

## 관리 TF (0.10.0)

관리자 대화 하나가 구성원 대화들에게 일을 전하고 보고를 모아 현황판을 고치는 묶음이다. 사용자는 관리자 대화와 옆의 현황판으로 TF 일을 보고 정한다.

- **명단의 한 줄은 트랙(작업 세션/작업 브랜치)이다.** 대화는 일하거나 쉬는 동안 붙어 있다. 같은 작업 브랜치는 열린 관리 TF 전체에서 한 줄에만 있고, 관리자가 있는 작업 브랜치는 트랙이 되지 않는다. 트랙은 끝이 있는 일이고 관리 TF는 끝이 없어도 된다. `다음`과 작업 todo는 줄에 복사하지 않고 그 작업 세션의 기록과 `todo.md`에서 읽는다(`core/tf-track.mjs`, 읽기만).
- **끝난 트랙:** 작업 브랜치가 마감(또는 중단)되면 줄이 명단에서 빠지고 `recent`에 마감 요약과 기록 ID가 남아 관리자의 레이더에 `end:`로 한 번 나온다. 붙어 있던 대화는 그 턴이 끝난 뒤 닫힌다. 저장이 명단에 알리지 못했거나 옛 버전의 코어로 마감했으면 관리자의 다음 턴이나 `status`에서 맞춘다. 저장은 관리 TF 때문에 실패하지 않는다.
- **쉬는 트랙(`wait`):** 답이나 날짜를 기다리면 대화를 휴면으로 두고(`tf_rest`) 줄은 기다림으로 남는다. 말을 보내면 켜지고, 다시 일하면 기다림이 저절로 풀린다. 휴면이 없는 앱이거나 프로젝트에 `tf_rest`가 없으면 대화를 닫고 줄만 남긴다. 기한이 되면 레이더(`/due`, 대화가 없으면 `~due`)·`status`·현황판에 이어 갈 때로 나온다. 대화가 없으면 관리자가 새 대화를 붙인다(`spawn --role`). 대화가 없는 트랙의 옛 주소로 온 메시지는 관리자에게 간다.
- **구성원이 여는 TF(0.15.0):** 구성원도 `promote`해 자기 트랙 아래에 관리 TF를 연다. 그 대화는 위 TF에서는 구성원, 아래 TF에서는 관리자이고, 층은 더 겹칠 수 있다. 위 관리자에게는 그 트랙이 지금처럼 한 줄로 보인다.
  - 아래 TF의 `tf.json`에 `under: {tf, session, branch}`가 있다. 위 TF가 열려 있는 동안 **그 줄에 앉은 대화가 아래 TF의 관리자다.** `manager`는 바깥에서 읽도록 줄에 맞춰 두는 값이라 잠깐 늦을 수 있다. 줄이 비었거나 뜨는 중이면 아래 TF는 관리자 없이 기다리고, 관리자에게 온 말은 위 관리자에게 간다. 다음에 그 줄에 앉는 대화(`spawn --role`, `join`, `add`, `/clear` 등)가 이어받는다. `under`가 없거나 위 TF가 닫혔으면 `manager`가 관리자다.
  - 아래 TF의 권한은 위 TF의 것을 물려받고 더 넓힐 수 없다(E66). 닫힌 TF를 다시 열 때 `--permission`이 없으면 원래 권한과 위 TF의 권한 가운데 좁은 쪽이다.
  - 아래 TF가 열려 있으면 그 트랙의 마감 저장, `abandon`, `remove --close`, 위 TF의 `close --close`, 쉬는 줄 빼기, 줄 옮기기(`add`)를 거절하고 무엇을 먼저 닫을지 알린다(E67). `--keep`은 받고, 아래 TF는 그 대화의 독립한 TF가 된다. 아래 줄에 대화가 붙어 있거나(E68) 아래의 기한이 더 이르거나 지났으면(E71) 쉬지 못한다.
- **영입(0.17.0):** 열린 TF를 닫지 않고 다른 TF의 트랙 아래로 넣는다. 위 관리자가 `add --with-tf --expects`로 요청하고(위 `tf.json`의 `requests`), 아래 관리자가 `accept --doing`으로 수락하거나 `decline`으로 거절한다. 요청은 TF의 이름으로 남고, 어느 한 TF의 `manager.since`보다 앞선 것은 없는 것으로 본다. 수락하면 위 줄에 `adopted: {tf, at, expects, doing}`이 생기고 요청이 지워지며 아래 TF에 `under`가 적힌다. 줄이 기준이라, 사이에서 끊겨 줄만 있으면 다음 `withTf`가 `under`를 채운다. 계약은 맺지 않는다. 아래 관리자가 있는 브랜치는 상시이거나 `--whole-tf`를 준 것이어야 하고, 계약 파일이 있으면 받지 않는다. 떼기는 `remove --keep`이다.
- **닫는 때와 닫지 않는 때:** 구성원의 턴 끝 훅이 닫기 프로세스(`app-turn.mjs --close <프로젝트> <TF> <키>`)를 띄우고, 관리자의 턴마다 남은 것을 다시 해 본다. 다른 TF의 관리자이거나 그 뒤 다른 작업 브랜치에서 일하는 대화는 그대로 두고 줄만 지운다(자기 트랙 아래의 TF를 둔 채 쉬는 대화는 닫고, 아래 TF는 줄과 함께 기다린다). 마지막 저장 뒤에 저장하지 않은 일이 있거나 있는지 알 수 없음, 백그라운드 일이 돎, 다른 앱이나 터미널이 쥠, 턴을 돌고 있음이면 닫지 않고 까닭을 남긴다(`tf.json` 줄의 `closing.why`, 레이더 `close:`·`rest:`, `status`와 현황판의 「닫거나 쉬게 하지 못한 대화」). 작업 브랜치가 다시 열리면 줄이 명단으로 돌아온다.
- **대화의 상태(0.16.0, `core/conversation-state.mjs`):** 켜짐, 휴면, 새 대화로 넘어감, 닫음, 이상 종료, 확인 안 됨. 명단·현황판·레이더·거절하는 글이 같은 이름을 쓴다. 프로젝트에 `tf_state`가 있으면 그 답을 그대로 보이고, 없으면 프로세스와 이력으로 정한다. 답을 받지 못하면 확인 안 됨이고, 이상 종료로 짐작하지 않는다.
- **내보내기(0.16.0):** 끝나지 않은 트랙을 빼는 것은 관리자가 정한다(`remove --close --end`). 브랜치를 관리자의 이름으로 끝내고 대화를 닫고 줄을 뺀다. 3일 넘게 저장도 턴도 없고 다시 볼 날짜도 없는 줄은 「내보낼지 볼 것」(레이더 `/stale`)으로 뜬다. 명단에 들어온 때도 움직임으로 친다.
- **이력과 불러오기(0.16.0):** 트랙에 있었던 일은 `history.jsonl`에 남는다(`core/tf-history.mjs`). 명단을 저장할 때 앞의 명단과 견줘 적으므로, 옛 판이 바꾼 것도 다음 저장 때 들어간다. 내보냈거나 닫힌 대화도 `history`로 찾아 `recall`로 다시 부른다. 켜지는 동안 시작 훅은 자리를 다시 정하지 않고 다시 부르는 중이라는 한 줄만 준다(`comingBack`). 불러온 대화는 바뀐 것을 먼저 받고, 이해한 것을 답한 뒤 관리자의 답을 기다리지 않고 일한다. 계약을 새로 맺으면 합의 전에는 만들지 않는다.
- **옮겨 온 줄(`legacy`):** 이 규칙 전의 구성원은 연결된 작업 브랜치가 줄에 적히고(메인에 있으면 다음 저장 때 연 것이 적힌다) 자동으로 빠지거나 닫히지 않는다. 처음 옮길 때 `tf.json`을 `.head/backup/`에 복사하고 이미 풀린 줄을 지운다.

- **하청 계약(0.15.0):** 하청마다 아웃풋, 인풋(사용자 말씀과 아직 모르는 것), 하지 않을 것을 양쪽이 각자 적고 합쳐 합의한다. 같은 일을 서로 다르게 이해한 것을 만들기 전에 드러내려는 것이다. 포크와 새 에이전트에는 없다.
  - 순서: 맡긴 쪽이 적음(`spawn`·`add`, `join`이면 들어온 뒤 `contract --role`) → 맡은 쪽이 냄(`branch` `create`) → 두 글이 보임 → 맡은 쪽이 합침(`merge`) → 맡긴 쪽이 번호로 답함(`--agree`·`--disagree`). 맡은 쪽이 내기 전에는 도구가 맡긴 쪽의 글을 보이지 않는다. 파일을 직접 열면 볼 수 있다.
  - 자리: 작업 세션 폴더의 `contracts/<브랜치>/contract.json`(원본. 각자 적은 글, 합친 글의 판, 답, 물음), `briefing.md`(설명), 마감한 뒤 다시 맡기면 앞의 것은 `contract-<차례>.json`. 이때 `briefing.md`는 새 설명이 맨 앞이고 앞의 것은 "끝난 일의 설명" 줄 아래로 간다. 문서의 옛 칸은 합칠 때까지 "끝난 일의 아웃풋(지금 것이 아님)"처럼 이름을 달고(옛 값은 `contract.json`의 `again`에도 "끝난 일의 문서(지금 것이 아님)"로 남는다), 맡은 쪽은 과정(`course`)을 새로 내야 하고, 두 글을 보일 때 맡긴 쪽이 이번에 적은 것이 지금 것이라고 알린다(0.16.0). 브랜치 문서에는 지금의 계약, `계약:` 상태 줄, `## 물음`이 들어간다. 계약이 있는 브랜치에서 파일을 지우면 계약이 없는 것이 된다.
  - 합의가 풀리는 때: 합의 뒤 `merge`를 다시 부름, `--reopen`, 문서의 아웃풋·사용자 말씀·하지 않을 것을 직접 고침(되돌리면 다시 합의된 것). 아직 모르는 것, 볼 자료, 과정은 풀지 않는다.
  - 합의 전에는 마감하지 못하고, 한 번도 합의하지 않았으면 새 하청도 거절한다(E74). 줄에 다른 대화가 앉아 있으면 그 대화가 아닌 대화의 `create`·`merge`·`ask`, 마감, `abandon`도 거절한다(중간 저장은 받는다. 관리자가 그만두게 하려면 `remove --close R --end 그만둠`이다). 맡은 대화의 `abandon`과 쉬기, 관리자의 `remove`는 합의 전에도 된다. 줄이 명단에서 풀리거나 TF가 닫히면 계약의 거절도 없다.
  - 계약은 새 줄이 생길 때 만든다. 이미 있던 브랜치면 문서의 아웃풋을 맡긴 쪽의 글로 친다. 마감되지 않은 계약이 남아 있으면 이어 가고, 있던 줄에 대화를 다시 붙이는 것은 새 하청이 아니다.
  - 보이는 곳: 구성원 안내문, `status`의 `계약:`, 레이더 `/contract`(맡긴 쪽이 할 일이 있음), 현황판의 「합의 전」·「물음 n」(`board.js` `rows[].contract`: `{stage, turn, questions}` 또는 null).

- **참여는 작업 세션에 연결된 대화만 한다.** /clear 따라가기가 연결된 대화에서만 되기 때문이다. 연결 안 된 대화의 `promote`·`join`, 연결 안 된 대상의 `add`는 등록하지 않고 "작업 세션을 먼저 불러오세요"를 낸다. `spawn`은 처음부터 작업 세션에 연결해 띄운다.
- **스킬 `tf-manager`는 안내서다.** 관리자가 되려는 대화도 구성원이 되려는 대화도 읽는다. 읽는 것만으로는 아무것도 등록되지 않는다. 관리 TF의 개념, 트랙과 에이전트로 일을 나누는 법, 다음 일을 줄 때 대화를 이어 쓸지 고르는 법, 명령 설명은 이 스킬에만 있다. 시작 때 들어가는 관리자 지침(`instructions/TF_MANAGER.md`)에는 스킬을 먼저 읽으라는 것과 레이더 읽는 법만 두고, 관리자의 「컴팩트 뒤·/clear 뒤 먼저 할 것」도 스킬 읽기로 시작한다.
- **관리 스크립트 `scripts/tf.mjs`**(스킬 폴더 기준 `../../scripts/tf.mjs`): 앱의 셸에서 `node <절대경로> <동작> [--키 값]`. 부른 대화는 조상 프로세스 중 가장 가까운 앱(claude·codex·agy)과 그 앱이 셸에 준 대화 ID(`CLAUDE_CODE_SESSION_ID`·`CODEX_THREAD_ID`·`ANTIGRAVITY_CONVERSATION_ID`)로 안다. 프로젝트는 그 앱이 이 대화에 기록한 작업 폴더(시작 훅·도구 서버가 쓰는 것: Claude는 `CLAUDE_PROJECT_DIR` 또는 세션 등록 파일의 `cwd`, Codex·Antigravity는 시작 훅의 등록 파일)이고, 기록이 없을 때만 실행 폴더에서 위로 처음 만나는 `.head/config.json`이다(0.10.1). 그래서 어느 폴더에서 실행해도 된다. 연결 안 됨 거절(E24)은 어느 프로젝트를 어떻게 찾았는지 덧붙인다. 출력은 글, 실패는 stderr 한 줄 + 종료 코드 1.

  | 동작 | 하는 일 |
  | --- | --- |
  | `promote --name N [--title T] [--goal G] [--permission full\|project]` | 이 대화를 관리자로 등록한다(승격). 출력으로 관리자 지침(`instructions/TF_MANAGER.md`)과 레이더, 현황판 경로가 들어온다. 같은 관리자가 다시 하면 그대로, 닫힌 TF면 다시 연다. 권한(기본 full, 구성원이 열면 위 TF의 권한)은 이 TF에서 명령줄로 도는 구성원 턴의 권한. 구성원이 열면 그 트랙 아래의 TF가 되고, 이미 다른 TF의 관리자면 거절한다(E2). Codex에서 project로 승격할 때 `codex sandbox -- true`가 실패하면 경고를 붙인다 |
  | `join --name N [--role R]` | 구성원이 되려는 대화가 스스로 들어간다(`how: joined`). 출력된 관리자 주소로 알린다. 관리자는 원치 않으면 `remove`. `add`와 같이 문서가 있는 자기 작업 브랜치에 있어야 한다(E80). 새 줄이 생기면 계약도 생기고, 관리자는 자기 글을 `contract --role`로 적는다 |
  | `add --conversation <보낼 곳> [--role R] [--output O] --words W --unknown U --exclusions X` | 관리자가 있는 대화를 그 대화의 작업 브랜치로 묶는다(메인에 있거나 브랜치에 문서가 없으면 거절). 새 줄이면 뒤의 넷이 맡긴 쪽의 계약이다. 문서에 아웃풋이 있으면 `--output`은 빼도 된다. 이 TF의 대화 없는 트랙이면 그 줄에 붙고, 그때나 남은 계약이 있으면 넷을 받지 않는다. 출력의 안내를 그 주소로 보낸다 |
  | `contract --role R` · `… --output O`(와 `--words`·`--unknown`·`--exclusions` 가운데 몇) · `… --agree N` · `… --disagree <무엇이 다른가>` · `… --answer N --text <답>` · `… --reopen <무엇이 바뀌나>` | 맡긴 쪽이 트랙의 계약을 읽고 답한다(아래 「하청 계약」). 한 번에 하나만 한다. 그 줄이 있는 TF의 지금 관리자만 부른다. 맡은 쪽이 글을 내기 전에는 자기 글만 보이고 고칠 수 있다. 합의는 읽은 번호로 한다(그사이 다시 합쳤으면 E77) |
  | `remove --close R --end 끝남\|흡수됨\|그만둠 --reason X [--into <트랙이나 일>] [--discard]` · `remove --keep R [--reason X]` · `remove --role R --end …` | 끝나지 않은 트랙을 뺀다. 대화가 있으면 닫을지(`--close`) 남길지(`--keep`)를 반드시 준다(E30). `--close`: 브랜치를 관리자의 이름으로 끝내고, 아래 「구성원 대화 닫기」로 대화를 닫고, 줄을 뺀다. `흡수됨`에는 `--into`가 있어야 하고, `--end`나 `--reason`이 없으면 쓰는 법을 알리며 거절한다(E81). 턴이 돌거나(E61), 저장하지 않은 일·백그라운드 일이 있거나(E82, `--discard`면 버리고 한다), 기한 지난 작업 todo가 있으면(E83, `그만둠`은 된다) 거절하고 아무것도 바꾸지 않는다. 대화를 닫지 못하면 브랜치는 끝난 채 줄이 「닫거나 쉬게 하지 못한 대화」에 남고 관리자의 다음 턴에 다시 닫는다. 내보내는 사이 구성원이 그 브랜치에 저장했으면 끝내지 않고 줄을 되돌린다. 다른 TF의 관리자이거나 그 뒤 다른 곳에 저장한 대화는 닫지 않고 답에 까닭과 보낼 풀림 안내를 적는다. 띄우다 3분 넘게 멈춘 줄도 뺄 수 있다. `--keep`: 명단에서만 풀고 대화와 브랜치는 그대로 둔다. 출력의 풀림 안내를 그 주소로 보낸다. `--role`: 대화가 없는 줄. `<작업 세션>/<작업 브랜치>`로 주면 닫지 못한 대화도 정한다 |
  | `spawn --session S --branch B (--goal G \| --ongoing D) --problem X --output O --words W --unknown U --exclusions X [--constraints C] [--role R] [--parent P] --prompt T [--model M] [--effort E]` · `spawn --role R --prompt T [--model M] [--effort E]` | 앞은 새 트랙(작업 브랜치를 선언하고 줄을 만든다. `--output`부터 `--exclusions`까지 넷은 맡긴 쪽의 계약이고, 비면 거절한다(E79). `--prompt`는 설명으로 `contracts/<브랜치>/briefing.md`에도 남는다. `--input`은 받지 않는다(E73). 과정은 맡은 대화가 채운다. `--parent`가 없으면 메인 아래에, 부른 대화가 구성원이고 자기 트랙과 같은 세션이면 그 트랙 아래에 연다. 이미 선언된 것은 그대로 쓰거나 다시 열며 목표·문제가 없어도 되고, 문서에 아웃풋이 있으면 `--output`도 뺄 수 있다. 선언과 다른 목표를 주면 거절한다. 문서 없는 것은 목표·문제까지 받아 문서를 붙인다. 부른 대화가 구성원이고 자기 트랙의 계약이 한 번도 합의되지 않았으면 거절한다(E74). 중단한 것은 거절. 거절되거나 목표가 되돌려지면 명단과 작업 브랜치는 그대로다), 뒤는 대화 없는 트랙 이어 가기다. 관리자 앱의 새 대화를 그 작업 브랜치에서 띄운다(일반 대화: Claude는 `HEAD_CONTEXT_PERSON=1`). `HEAD_CONTEXT_SESSION=S`·`HEAD_CONTEXT_TF_SLOT=<TF>/<slot>`으로 첫 턴을 돌리고, 첫 시작 훅이 명단의 빈 자리를 자기 ID로 채운다. 프로젝트가 그 앱의 띄우기 명령을 주면(`.head/config.json` `"tf_spawn": {"<앱>": ["<프로그램>", "<인자>"…]}`) 명령줄 대신 그 명령을 요청 파일을 마지막 인자로 붙여 부르고 끝나기를 기다린다(2분). 요청에는 `project`·`slot`·`env`(위 두 변수)와 `start`(`{session, tf_slot: "<TF>/<slot>"}`, 시작 파일에 그대로 쓸 내용, 0.10.3)가 더 실린다. 그 명령은 대화를 띄우고 첫 지시를 넣고 0으로 끝나거나(자리는 env로 주거나, 대화 ID를 안 뒤 첫 입력 전에 `start`를 시작 파일 `.head/state/start/<앱>-<ID>.json`으로 써서 준다. 대화별 env를 줄 수 없는 Codex·Antigravity 엔진은 시작 파일로), 못 띄우면 마지막 stderr 줄에 이유를 내고 0이 아닌 값으로 끝난다(그러면 명단을 되돌리고 그 이유로 거절). 앱마다 따로이고, 없는 앱은 명령줄 그대로. 첫 실행 질문이 남은 프로젝트에서는 거절한다. `--model`·`--effort`(0.10.5): 그 모델·추론 강도로 띄우고 구성원 줄에 남긴다. 주지 않으면 그 앱의 기본(아래 「0.10.5에서 바뀐 것」) |
  | `board --part goal\|ask\|move\|answer\|row\|done …` | 현황판 한 줄(목표, 정할 것 올리기·내리기·자리 옮기기(`move --key K [--to N]`, N은 1부터, 빼면 맨 위, 0.10.3), 구성원 줄 상태·다음, 끝난 일). 정할 것은 짧은 제목 `--title`(20자 이하)과 짧은 추천 `--recommend`(12자 이하)가 반드시 있고, 추천대로 하면 정해지는 것 `--settles`와 모르는 것 `--unknown`(없으면 "없음")도 하나 이상 있어야 한다(E70, 하나에 한 가지씩 여러 번). 보고 승인할 것은 `--target "[라벨\|]경로"`, 승인 범위 밖의 세부는 `--ref`다. 물음 `--text`·기다리는 일 `--waiting`은 상세다. 답하면(`answer`) 안건 전체와 답을 `answered/`에 남긴다. 구성원 줄의 `--next`는 30자 이하이고 긴 설명은 `--detail`. 상한은 글자 수로 세고, 넘으면 상한과 상세 칸을 알리며 거절한다(0.10.1) |
  | `board --part checkpoint --member R … [--title T]` · `board --part raise [--text X] [--early 까닭]` | 체크포인트(0.10.4, 아래 「모아 올리기」). 이번에 누구의 결과물이 모이면 사용자에게 올리는지 정하고(구성원 하나 이상, `--member` 여러 번), 다 돌아오면 올림을 표시한다. 안 돌아온 구성원이 있으면 그 이름을 대며 거절하고(E37) `--early <까닭>`으로만 먼저 올린다. 올린 체크포인트는 다시 올리지 않는다(E36, 다음 것은 새 `checkpoint`) |
  | `board --part must (--key K \| --role R) --text <조건> [--check-at <시각>]` · `… --off` · `board --part due (--key K \| --role R) [--text X]` · `board --part ask … --must <조건> [--check-at <시각>]` | 필수 확인 표시(0.10.4). 사용자가 꼭 확인해야 한다고 직접 짚은 일에만 붙인다. 사용자가 말한 알릴 조건을 글 그대로 적고 붙인 때가 남는다. 조건 글은 반드시 있고(E39) 기본값은 없다. `--check-at`은 사용자가 시각을 말했을 때만(`YYYY-MM-DD HH:MM`은 이 컴퓨터 시간, 아니면 시간대가 붙은 ISO, E38). `due`: 시각이 아닌 조건이 됐다고 관리자가 본 때 |
  | `wait --for T` · `wait --role R [--for T]` | 쉬기. 앞은 구성원 자신(이 대화의 마지막 저장에 `다음`이 있고, 그 뒤에 한 일이 없고, 기한 지난 것 없이 날짜가 있는 작업 todo가 있어야 한다)이고 턴이 끝난 뒤 쉰다. 뒤는 관리자가 쉬고 있는 대화를 바로 휴면으로 둘 때다(턴·백그라운드 일이 돌거나 저장하지 않은 일이 있으면 거절). 휴면으로 두지 못하면 까닭을 알리고 관리자의 다음 턴에 다시 한다(E87) |
  | `vacate --role R [--discard]` | 줄의 대화를 닫아 다음 대화(`spawn --role`)에 자리를 낸다(0.16.0). 거절하는 때는 `wait --role`과 같다. `--discard`는 못 쓰게 된 대화를 떼는 길이다. 턴이 도는지만 보고 닫으며 저장하지 않은 일은 버려진다. 줄과 아래 TF는 남는다 |
  | `history [--name N] [--role R \| --conversation <주소> \| --track <ID 앞부분>] [--all]` | 트랙마다 마지막 대화와 그 상태, 기록, 불러오는 법. 하나를 고르면 있었던 일을 시간순으로 모두 보인다(0.16.0). 이 프로젝트의 어느 대화든 읽고, 닫힌 TF도 읽는다 |
  | `recall (--conversation <주소> \| --role R \| --track <ID>) --why X [--prompt T] [--force] [--branch <새 이름>] [--output … --words … --unknown … --exclusions …]` | 옛 대화를 그 트랙에 다시 앉히고 켠 뒤(`tf_resume`) 바뀐 것을 첫 메시지로 보낸다(0.16.0). 100초까지 걸린다. 끝난 트랙이면 새 하청이라 계약의 네 칸이 필요하고, 그만둔 트랙이면 `--branch`도 필요하다. 다른 대화가 맡고 있거나(E86), 다시 켤 수 없거나, 새 대화로 넘어갔거나(`--force`면 켠다), 일한 브랜치를 모르면(E85) 까닭과 다음 할 일을 알리며 거절한다. 켜지 못하면 명단을 되돌린다. 첫 메시지는 전할 때까지 줄에 남아(`untold`), 전하지 못했거나 그 전에 끊겼으면 같은 `recall`이 다시 보낸다 |
  | `history-fill [--name N] [--dry-run]` | 이력이 없던 때의 일을 지금 줄, 백업, `recent`, 브랜치 기록에서 찾아 채운다(0.16.0). 다시 불러도 더해지지 않는다. 채운 것은 `history`에 "나중에 채움", 근거로 미룬 것은 "짐작"이라고 나온다 |
  | `status` · `address <R\|관리자>` | 현황, 보낼 주소(`<앱>:<ID>`). 대화가 없는 트랙이면 이어 가는 법을 알리며 거절한다 |
  | `marks [--name N]` · `told --name N (--key K \| --role R) [--via X]` | (0.10.4, 이 프로젝트의 어느 대화든) 열린 관리 TF에서 필수 확인 표시가 붙은 채 사용자 답을 기다리는 일 목록 / 그 일을 사용자에게 알렸음을 남김(한 번. 이미 있으면 "이미 알렸습니다") |
  | `close (--close R \| --keep R)… [--all close\|keep] [--reason X]` | TF 닫기. 대화가 있는 줄마다 `--close`·`--keep`을 주거나 `--all`로 나머지를 같게 정한다(0.10.4). 정하지 않은 구성원이 있으면 그 이름을 대며 거절한다(E31). 닫을 구성원 중 명령줄 턴을 도는 것이 있으면 아무것도 닫지 않고 거절한다. 닫다가 하나라도 못 닫으면 닫은 구성원만 명단에서 빠지고 나머지와 TF는 열린 채로 그 까닭으로 거절한다. 다 되면 명단은 비고 현황판은 닫힘으로 남는다. 열린 채 남는 작업 브랜치를 답에 적는다. 남긴 구성원의 풀림 안내와 주소를 출력한다 |

- 모아 올리기(0.10.4): 사용자를 기다리는 곳을 관리자 대화 하나로 모은다.
  - 구성원 안내(묶일 때·띄울 때·재개 때 들어가는 글): 사용자 결정이 필요하면 관리자에게 넷(무엇을 정해야 하나 / 선택지와 추천 / 이 답을 기다리는 일 / 답 없이도 할 수 있는 일)을 적어 올리고 할 수 있는 일을 계속한다. 사용자에게 직접 묻거나 질문 창을 띄우지 않는다. 끝냈거나 더 할 것이 없으면 그때까지의 결과와 정할 것을 관리자에게 내놓는다(그 구성원의 결과물).
  - 관리자 지침 「사용자에게 올리기」: 방법의 선택은 관리자가 정해 답하고, 결과·방향을 바꾸는 선택·되돌리기 어려운 일·밖으로 나가는 일만 정할 것으로 묶어 올린다. 일을 맡길 때 체크포인트(누구의 결과물이 모이면 올리나)를 정하고, 그 사이 돌아온 것은 현황판에 쌓기만 하며, 다 돌아오면 정리해 한 번 올린다(`raise`). 사용자가 한꺼번에 답하면 구성원별로 나눠 전한다.
  - 돌아옴: 체크포인트를 정한 뒤 그 구성원 줄이 끝남·기다림으로 바뀌었거나(구성원 줄은 상태가 바뀐 때 `status_at`을 지닌다) 명단에서 빠졌으면(마감 포함) 돌아온 것이다. 정할 것을 올리고 계속 일하는 구성원은 진행이다.
  - 기록: `tf.json`의 `checkpoint: {title?, roles, set_at, raised_at, raised_text?, early?}`. 올림 때 최근에 `올림` 한 줄. 정할 것·구성원 줄의 `must: {text, at, check_at?, due_at?, due_text?, told_at?, told_via?}`. 정할 것은 처음 올린 때 `since`를 지녀 다시 써도 기다린 시간이 이어진다.
  - 현황판: 맨 위 체크포인트 상자(이름·돌아옴 n/m·모으는 중|올림 시각, 구성원마다 ✓). 필수 확인이 붙은 정할 것·구성원 줄에 표시와 기다린 시간(정할 것은 처음 올린 때부터, 구성원 줄은 기다림이 된 때 또는 붙인 때부터. 1분마다 다시 셈), 펼치면 조건 글·붙인 때·확인 시각·조건 됨·알렸음.
  - 알림·디스코드는 코어에 없다. 대화를 쥔 환경이 `tf.json`을 읽어 구성원의 알림을 거르고 `raised_at`이 바뀔 때 한 번 알리거나, `check_at`·`due_at`이 된 표시를 사용자에게 한 번 전하고 `told`로 남긴다.
- 구성원 대화 닫기(0.10.4): 강제하지 않는다. 차례로 본다.
  1. 그 대화에 이 코어의 명령줄 턴이 돌고 있으면(턴 잠금, 띄우는 첫 턴 포함) 닫지 않는다.
  2. 프로젝트가 그 앱의 닫기 명령을 주면(`.head/config.json` `"tf_close": {"<앱>": ["<프로그램>", "<인자>"…]}`) 요청 파일(`{op:"close", project, tf, role, host, id, by}`, `by`는 `manager` 또는 `tool`)을 마지막 인자로 붙여 부르고 끝나기를 기다린다(1분). 그 명령은 자기가 쥔 대화를 닫고 stdout에 `{"closed":true}`, 쥐지 않은 대화면 `{"held":false}`를 내고 0으로 끝난다. 닫지 못하면(턴을 돌고 있음 등) 마지막 stderr 줄에 이유를 내고 0이 아닌 값으로 끝난다. 그러면 닫지 않는다. 대화를 쥔 환경(모바일챗 등)이 자기 닫기로 닫는 길이다. `held:false`를 받고 이미 닫힌 것을 확인하면 닫음 표시를 남기도록 같은 명령을 `op:"closed"`로 한 번 더 부른다(0.16.0).
  3. 다른 프로세스(터미널, 데스크톱 앱, 닫기 명령이 없는 환경)가 그 대화를 쥐고 있으면 닫지 않는다. 이 스크립트는 남의 프로세스를 끄지 않는다.
  4. 아무것도 쥐고 있지 않으면(턴 사이의 명령줄 대화) 끌 프로세스가 없다. 닫힌 것으로 본다. 닫은 대화에는 안내를 보내지 않는다.
- 상태 묻기, 휴면, 다시 켜기(0.16.0): `tf_close`와 같은 꼴로 `.head/config.json`에 적는다. 요청 파일을 마지막 인자로 붙여 부르고, 답은 stdout의 JSON 한 줄, 실패는 0이 아닌 종료 값과 stderr의 까닭 한 줄이다. 종료 코드 2는 요청은 닿았는데 답을 받지 못한 것이다. 2, 제한 시간을 넘긴 것, 읽지 못한 답은 `tf_close`까지 모두 거절이 아니라 "확인하지 못함"으로 알린다. 다시 켜기에서는 상태를 한 번 물어 켜져 있으면 이어 간다.
  - `tf_state`: `{op:"state", project, conversations:[{host, id}]}` → `{ok:true, states:[{host, id, state, since, moved_to, closed, resumable, why}]}`. 명령이 같은 앱은 한 번에 묻는다. 관리자의 턴과 시작 때는 1.5초, 명령과 보내기에서는 5초를 기다린다.
  - `tf_rest`: `{op:"rest", project, tf, role, host, id}` → `rested:true`(`already:true`면 이미 휴면), 휴면이 없는 앱이면 `supported:false`, 쥔 대화가 아니면 `held:false`. 뒤의 둘이면 닫는다. 90초를 기다린다.
  - `tf_resume`: `{op:"resume", project, tf, role, host, id, force?}` → `resumed:true` 또는 `already:true`. 100초를 기다린다.
  - 없는 프로젝트에서는 터미널·명령줄 대화만 휴면으로 보이고(말을 보내면 한 턴 이어 돌린다), 쉬게 하면 닫는다.
- 한 대화가 관리하는 열린 TF는 하나, 구성원으로 속한 열린 TF도 하나다. 둘을 함께 가지는 것은 자기 트랙 아래에 연 TF뿐이고(0.15.0), 자기가 관리하는 TF의 구성원은 되지 못한다. 이때 관리 명령은 관리하는 TF에, `wait --for`와 `address 관리자`는 구성원으로 속한 TF에 듣는다. 닫힌 TF에 대한 관리 동작은 "닫혀 있습니다" 하나로 거절한다.
- 기록: `.head/tf/<이름>/tf.json`(지우지 않는다. 빠진 줄은 지우고 `recent`에 한 줄이 남는다), 이력 `history.jsonl`(덧붙이기만 한다, 0.16.0), 현황판 `board.html`(`assets/tf-board.html` 사본)과 `board.js`(`tfBoard(<JSON>);`), 답한 정할 것 `answered/<때>-<key>.js`(`tfAnswered(<JSON>);`, 0.15.0. `recent` 줄의 `ask`가 파일 이름). `board.html`은 그 틀을 마지막으로 바꾼 판을 `<meta name="head-tf-board" content="<판>">`으로 지니고, 코어는 자기보다 높은 판의 틀은 덮지 않는다(표시 없는 틀은 가장 낮은 판, 0.10.3). 모든 쓰기는 `.head/tf/.all.lock` 안에서 `core/tf.mjs`만 한다. 현황판은 `board.js`를 2초마다 스크립트로 다시 읽어 `file://`로 열어도 보이고, "도는 중"(그 대화의 명령줄 턴 잠금 주인이 살아 있음)을 보인다.
- 현황판 화면(0.10.1): 한눈에 보는 곳이다. 머리는 제목·목표 한 줄·상대 시각("8분 전 갱신")만 보인다. 정할 것은 한 줄에 번호·짧은 제목·추천 배지이고 눌러야 물음·정해지는 것·승인할 것·모르는 것·기다리는 일·세부가 펼쳐진다. 구성원은 한 줄에 이름·상태 배지·짧은 다음이고, 앱·작업 세션·상세는 툴팁과 펼침에 있다. 최근 끝난 일은 접혀 있고 펼치면 최근 5개이며, 답한 정할 것의 줄을 누르면 답과 안건 전체가 열린다(0.15.0). 데이터가 바뀔 때만 다시 그려 펼친 것을 그대로 둔다.
- 들어가기(0.10.1): 구성원 줄 전체가 들어가기다. 감싼 화면(iframe) 안이면 부모에게 `postMessage({type:'head-tf-open', host, id}, '*')`를 보내고, 부모가 0.5초 안에 `{type:'head-tf-open-ack', id}`를 돌려주면 끝이다(부모가 그 대화를 연다). 답이 없거나 감싼 화면 밖이면 그 줄을 펼쳐 터미널에서 그 대화를 이어 쓰는 명령을 보이고 복사하게 한다: `cd "<프로젝트>" && claude --resume <ID>` / `codex resume <ID>` / `agy --conversation <ID>`(세 앱 실측. 다른 폴더에서 열면 Claude는 그 폴더에서 이어 쓰고, Codex는 폴더를 묻고, Antigravity는 그 폴더 신뢰를 묻는다).
- 시작 훅 `tf` 칸(세 앱): 시작·/clear·압축·재개 때 관리자에게 관리자 지침 전문과 레이더 3줄(표시 없음, 본 것으로 남겨 첫 턴에는 레이더가 오지 않음)을 넣고, 구성원에게 구성원 안내(그때의 관리자 주소 포함)를 넣는다. 둘 다인 대화는 구성원 안내, 관리자 지침, 레이더를 모두 받는다. 현황 본문은 넣지 않는다(`status`, `status --key/--role`로 연다). 지침과 레이더는 한 예산을 나눠 쓰지 않는다: Claude는 두 출력(`tf`·`tf-radar`), Antigravity는 두 단계, Codex는 한 칸(출력 상한 꺼짐)에 이어 붙인다. 레이더 행은 줄이지 않는다. 포크·하위 에이전트에는 넣지 않는다. /clear·이어짐·다른 앱으로 넘기기(시작 파일 `previous`·`previous_host`)로 바뀐 대화는 명단의 자기 자리를 이어받는다(옛 ID는 `previous`, 다른 앱의 것은 `<앱>:<ID>`. 앱이 바뀐 구성원의 모델·추론 표시는 지운다).
- 관리자·구성원 사이 보내기는 대화 간 메시지 그대로다. 받는 쪽이 끝난 터미널 대화면 받기 갈래가 한 턴 이어 돌린다. 닫은 대화로 보낸 말은 거절하고 까닭과 이을 길을 알린다(0.16.0).
- Codex 앱 안에서 직접 친 /clear 뒤에는 그 대화가 관리자·구성원 자리를 잃는다(Codex가 앞 대화를 알려 주지 않음). 모바일챗처럼 시작 파일 `previous`를 쓰는 클라이언트를 거치면 이어진다. 다시 묶어야 한다.
- project 권한 TF: Claude 구성원 턴에는 `--allowedTools "Bash(node <플러그인>/scripts/tf.mjs:*)"`를 더한다.

## 0.17.0에서 바뀐 것

- **열린 관리 TF를 닫지 않고 영입한다**(위 「영입」). 두 관리자가 한 줄씩 적고, 두 줄은 `status`와 두 관리자의 시작 글에 나온다. 답하지 않은 요청은 두 TF의 `status`에 나온다.
- 레이더에 `/below<n>`이 붙는다. 그 트랙 바로 아래 TF의 열린 정할 것 수다. `status`의 줄에도 나오고, `status --role`은 그 안건 전체를 보인다. 구성원이 `promote`로 연 TF에도 같다.
- 명단 여러 개를 한 번에 저장하다 하나를 쓰지 못하면 앞서 쓴 것도 되돌린다.
- 옛 판과 함께 쓸 때: 0.15.0과 0.16.0은 `requests`와 `adopted`를 모르지만 남기고, 두 자리를 바르게 읽는다. 요청, 두 줄, `/below<n>`은 새 판에서만 보인다.

## 0.16.0에서 바뀐 것

- **대화의 상태를 여섯 이름으로 보인다**(위 「대화의 상태」). 명단, 현황판, 레이더, 거절하는 글이 같은 이름을 쓴다. 받을 수 없는 대화로 보내면 까닭과 이을 길을 알린다.
- **쉬는 구성원은 닫지 않고 휴면으로 둔다.** 말을 보내면 켜져 이어 간다. 대화를 바꾸려고 닫는 것은 `vacate --role R`이다. `wait --role R --discard`는 없어졌고, 부르면 `vacate --role R --discard`를 알려 준다.
- **끝나지 않은 트랙을 관리자가 내보낸다.** `remove --close`에 `--end`와 `--reason`이 필요하고, 브랜치를 관리자의 이름으로 끝낸다. 전에는 브랜치가 열린 채 남았고 저장하지 않은 일을 보지 않았다. 연 채로 빼려면 `remove --keep`이다. 3일 넘게 멈춘 줄은 「내보낼지 볼 것」으로 뜬다.
- **트랙의 이력이 남고 옛 대화를 다시 부른다**(`history`, `recall`). 설치한 뒤 `history-fill`을 한 번 돌리면 지난 일이 채워진다.
- **끝난 일을 다시 맡기면 옛 설명과 옛 아웃풋에 표시가 붙는다**(위 「하청 계약」). 이미 있는 `briefing.md`는 다음에 다시 맡길 때부터 바뀐다.
- **대화를 쥔 환경이 줄 명령이 셋 늘었다**(`tf_state`, `tf_rest`, `tf_resume`). 없어도 돈다. `tf_close`의 요청에 `by`와 `op:"closed"`가 더해졌다. 옛 명령은 `op:"closed"`를 몰라도 되고, 그 답은 쓰지 않는다.
- **0.15.0과 섞여 있는 동안:** 0.15.0이 바꾼 줄은 이 판의 다음 저장 때 이력에 "나중에 채움"으로 들어간다. 까닭과 때는 줄에 남은 만큼만 안다. 휴면인 줄은 0.15.0 관리자에게 대화가 붙은 기다림으로 보이고, 기한이 돼도 `~due`가 나오지 않는다.
- **0.15.0으로 되돌릴 때:** 옮기거나 지울 자료는 없다. 휴면인 줄은 말을 보내면 켜지고, 0.15.0의 `wait --role`로 닫힌다.
- **`tf.json`을 읽는 프로그램:** 쉬는 줄에도 대화 ID가 있다. `rest.of`가 그 줄의 `<앱>:<ID>`와 같으면 쉬는 줄이다.
- 서버 안내문은 바뀌지 않았다.

## 0.15.0에서 바뀐 것

- **작업 브랜치를 열 때 일하는 예상 과정이 필요하다.** `branch create`에 `output`(끝나면 나와 있을 것), `input`(사용자의 말 원문, 볼 자료, 아직 모르는 것), `course`(일이 어떻게 흘러갈지)를 모두 준다. 하나라도 비면 `goal`이든 `ongoing`이든 열리지 않는다. 바로 끝나는 일은 브랜치 없이 하고 메인에 기록한다.
  - 이미 있는 브랜치와 문서는 고칠 것 없이 전처럼 저장되고 닫힌다.
- **하청할 때 양쪽이 각자 적고 합치는 계약을 맺는다**(위 「하청 계약」). `spawn`과 `add`는 `--output`·`--words`·`--unknown`·`--exclusions`를 받고 `spawn --input`은 거절한다. 맡은 대화는 `branch` `create`로 자기 글과 과정을 낸 뒤 `merge`로 합치고, 관리자는 `contract --role`로 답한다. 물음은 `branch` `ask`로 남긴다.
  - 합의하고 물음에 모두 답이 있어야 마감되고, 한 번은 합의해야 다시 하청할 수 있다. 중간 저장은 자기 글이나 물음이 하나라도 있으면 된다.
  - 이 판 전에 맡긴 줄에는 계약이 없고 전처럼 저장되고 닫힌다. 그 줄을 뺐다가 다시 맡기면 새 하청이라 계약이 생긴다.
  - 떠 있던 0.14.0 대화의 도구는 계약의 칸을 모른다. 그런 대화를 `add`로 들이면 다시 연 뒤에 자기 글을 낼 수 있다. 0.14.0 관리자는 답에 적힌 전체 경로의 명령을 그대로 부르면 된다.
- **구성원도 자기 트랙 아래에 관리 TF를 열 수 있다**(위 「관리 TF」). 구성원이 `promote`하면 되고, 그 대화는 위 TF의 구성원이면서 아래 TF의 관리자다. 줄의 대화가 바뀌면 다음 대화가 두 자리를 함께 이어받는다.
  - 아래 TF가 열려 있으면 그 트랙은 마감하거나 닫을 수 없다. 거절하는 답이 무엇을 먼저 닫을지 알려 준다.
  - 못 쓰게 된 대화는 `wait --role R --discard`로 뗀다. 저장하지 않은 일은 버려지고 줄과 아래 TF는 남는다.
  - `tf.json`을 읽는 프로그램은 한 대화가 두 TF에 나올 수 있다고 보아야 한다. 아래 TF의 관리자는 `under`가 가리키는 줄로 정한다.
- **정할 것에 필수 칸이 둘 늘었고, 답한 안건이 남는다.** `board --part ask`에 `--settles`(추천대로 하면 정해지는 것)와 `--unknown`(모르는 것, 없으면 "없음")이 있어야 올라간다. 보고 승인할 것은 `--target`으로 준다. 답한 안건은 올린 그대로 `.head/tf/<이름>/answered/`에 남고, 현황판의 최근 줄을 누르면 답과 함께 열린다. 이미 올라온 안건은 지금 모습 그대로이고, 같은 key로 다시 올릴 때 새 칸이 필요하다.
- **일을 맡기는 기준을 세 물음으로 다시 썼다**(HEAD 코어, `start-job` 4절, `tf-manager`). 중간 과정을 알아야 판단할 수 있으면 직접 하고, 아웃풋만 필요하면 맡긴다. 단계가 이어지며 그 일만의 맥락이 쌓이면 하청(전담 대화의 트랙)이다. 한 번에 돌아오는 일은 이 대화의 인풋이 있어야 하면 포크, 없어야 하면(개발, 리뷰, 서로 모르게 하는 조사) 새 에이전트에게 위임하고, 어느 쪽이어도 되면 포크한다. 위로 올릴 때는 맡은 아웃풋에, 있을 때는 반드시 스스로 정한 것, 확인하지 않은 짐작, 결론을 뒤집을 수 있는 사실, 숫자를 센 방법을 더한다.
- **0.14.0과 섞여 있는 동안:** 떠 있던 대화는 다시 열 때까지 0.14.0으로 돈다. 기록과 새 칸은 0.14.0이 지우지 않는다.
  - 0.14.0의 관리자에게는 위의 거절이 없어, 아래 TF가 있는 줄도 지운다. 지운 뒤에는 그 관리자가 같은 작업 브랜치에 트랙을 다시 띄울 수 없다(E49). 그 관리자 대화를 0.15.0으로 다시 연 뒤 같은 브랜치에 `spawn`하면 새 대화가 아래 TF를 이어받는다. 아래 TF의 관리자 대화가 살아 있으면 그 대화의 다음 턴부터 독립한 TF로 계속 관리한다. 줄이 남아 있으면(쉬는 줄) 0.14.0의 `spawn --role`로도 이어진다.
  - 0.14.0이 띄운 트랙에는 과정 표시가 없어 과정 없이도 저장된다.
- **0.14.0으로 되돌릴 때:** 구성원이면서 관리자인 대화가 있으면 그 아래 TF를 먼저 닫고 되돌린다. 0.14.0은 한 대화의 자리를 하나만 보므로 나머지 자리의 명령과 안내가 끊긴다.
- 서버 안내문 길이는 Claude Code 3,672 / Codex 3,769 / Antigravity 3,770자다.

## 0.14.0에서 바뀐 것

- 작업 브랜치는 선언으로만 열린다(위 「동작」). `branch create`가 `problem`과 `goal`이나 `ongoing`을 필수로, `constraints`를 선택으로 받아 작업 브랜치 문서 `branches/<이름>.md`를 쓰고, 작업 맥락 대신 그 문서를 답으로 준다. `save`는 없는 이름을 거절하고 `goal`을 받지 않는다.
- 시작·/clear·압축·`load` 때 이 대화의 작업 브랜치 문서 전체가 들어가고, 최근 기록 위에 목표 한 줄이 붙는다. 열린 작업 브랜치 줄에는 목표가 나오고, 남의 `다음`은 메인의 대화와 `read overview`에만 나온다. 재개에는 문서가 바뀌었을 때만 전체를 넣고 목표 한 줄은 언제나 넣는다. Claude의 작업 세션 출력이 9,000자를 넘으면 문서(3,000자까지), context.md 순으로 줄인다(위 「작업 맥락」).
- `history.md`의 선언에 `종류:`와 `선언:` 줄이 더해졌다. 0.13.0은 모르는 줄을 건너뛰고 보존하므로 함께 써도 된다. 앞 판이 연 문서 없는 브랜치는 그대로 쓰고, 다시 선언하면 문서가 붙는다.
- 관리 TF의 `spawn`이 `--ongoing`·`--problem`·`--constraints`를 받는다. 새 작업 브랜치에는 `--goal`이나 `--ongoing`, 그리고 `--problem`이 있어야 하고, 이미 선언된 브랜치에 다른 목표를 주면 띄우기 전에 거절한다.
- 프로젝트가 선언 확인 명령을 줄 수 있다(`.head/config.json` `branch_check`, 위 「동작」).
- 목표가 있는 브랜치에서는 턴 시작과 저장을 합쳐 20번째마다 목표를 다시 넣는다. 문서 없는 브랜치에 저장하면 문서를 붙이라는 안내가 대화마다 한 번 나온다. 다른 프로그램이 `.head/state/branch-notice/`에 넣은 알림을 그 브랜치의 대화나 적힌 대화가 턴 시작이나 저장의 답에서 한 번 받는다(위 「동작」). 세 앱이 같다.
- 서버 안내문 길이는 Claude Code 3,775 / Codex 3,725 / Antigravity 3,765자다.

## 0.13.0에서 바뀐 것

- 관리자 지침을 스킬 `tf-manager`로 옮겼다(위 「관리 TF」). 시작 때 들어가는 지침은 스킬을 읽으라는 것과 레이더 읽는 법만 남고, 「먼저 할 것」이 관리자에게는 스킬 읽기로 시작한다. 구성원 안내문에 일을 나눠 맡기는 것과 일 단위가 끝나면 저장하고 보고하는 것이 더해졌다.
- 관리 TF의 명단이 대화가 아니라 트랙(작업 세션/작업 브랜치)이다(위 「관리 TF」). 띄우기는 작업 브랜치를 받아 그 자리에서 시작하고(`--branch` 없으면 거절), 마감 저장이 줄을 빼고 대화를 닫으며, `wait`로 쉬고 `spawn --role`로 이어 간다. 레이더에 `~`·`~due`·`(작업 todo)`·`/away`·`/closed`·`/unread` 표시와 `end:`·`close:` 줄이 더해졌다. `tf.json`의 `version`은 1 그대로이고 필드만 늘었다.
- 할 일이 작업 todo와 백로그로 나뉘고 제한도 따로다(위 「동작」).
- `read`에 `branch`가 필수다(위 「도구」). 빠지면 이유와 고치는 법을 알리며 거절한다. 계통의 정의는 `core/lifecycle.mjs` `lineageOf` 한 곳이고, 코드에서 `inspect()`를 직접 부르는 곳은 그대로다.
- 작업 브랜치에 있는 대화의 시작·재개 지도는 자기 계통만 보인다. 할 일은 계통의 작업 todo와 백로그로 나눠 보이고 다른 브랜치의 것은 건수만 보인다. 메인은 전과 같이 전부다.
- 턴 끝 보고(`.head/state/report/`)에 도는 백그라운드 일(`background`)이 더해졌다.
- `todo-due.mjs --json`에 `branch`, 관리 TF 트랙의 것이면 `tf`·`role`·`manager`·`vacant`·`seen`이 더해졌다. 그 일은 관리자가 처리한다.

## 0.12.3에서 바뀐 것

- 닫힌 Codex 대화의 기록 읽기(`hosts/codex/recent.mjs` `rolloutAt`): Codex는 대화를 보관하면 기록 파일을 `sessions/YYYY/MM/DD/`에서 `archived_sessions/`로 옮긴다. 적힌 경로에 파일이 없으면 보관 폴더의 같은 파일을 읽어, 앞 대화를 먼저 닫는 다른 앱으로 넘기기와 /clear 뒤에도 최근 대화가 들어간다(`hosts/recent-any.mjs`). 중단된 턴을 기록에서 판정할 때도 같다(`hosts/codex/turn.mjs` `turnClosed`).
- 기록 색인은 그대로 `VERSION = 7`이다.

## 0.12.2에서 바뀐 것

- 시작 파일 통일 및 교차 호스트 복원(`core/start.mjs`, `core/storage.mjs`, `core/sessions.mjs`, `core/conversation-map.mjs`, `core/self-report.mjs`, `hosts/recent-any.mjs`):
  - 시작 파일에 선택 필드 `previous_host`(`claude`·`codex`·`antigravity`)를 추가하고, `HEAD_CONTEXT_SESSION` 설정 시에도 시작 파일의 유효한 `branch`·`previous`·`previous_host`·`tf_slot`·`memory`가 함께 읽히도록 확장했다(`previous_host` 생략·기존 bare ID 연결 기록과 100% 하위 호환).
  - Claude Code `SessionStart` 모든 파트가 `consume: false`(24시간 정리)로 시작 파일을 정식 소비해 세션·브랜치·메모리·`recovery`·`recent`·`tf`·`tf-radar`를 병렬 경합 없이 일원화했다.
  - 3종 호스트 공용 최근 대화 원문 디스패처(`hosts/recent-any.mjs`, `node:sqlite` 비의존)를 추가해 6방향 및 다단 연속(`Claude → Antigravity → Codex`) 복원을 지원하고, Antigravity `recentPart`의 `beforeCheckpoint` 옵션 분리로 과거 컴팩트(`CHECKPOINT`) 이후 턴이 클리어·넘기기에서 잘리지 않도록 수정했다.
- 관리 TF 교차 호스트 승계·옛 주소 자동 포워딩·인박스 선이관(`core/tf.mjs`, `core/inbox.mjs`, `core/app-turn.mjs`, `hosts/{claude,codex,antigravity}/*`, `hooks/{hooks.json,conversations.mjs}`, `scripts/relay.mjs`):
  - 관리자·구성원이 다른 호스트로 넘어갈 때 `tf.json`의 `host`·`id` 갱신, 기존 bare `previous`의 호스트 정규화, 구성원 이전 호스트 `model`/`effort` 정리, `board.js` 재렌더 및 `tf-seen` 새 호스트 레이더 초기화를 수행한다.
  - 실행 중인 구성원·관리자가 옛 주소(`<host>:<id>` 및 살아 있는 Claude `uds:<socket>`)로 보낸 메시지를 `resolveMovedAddress`로 새 호스트에 자동 포워딩한다(재합류·신규 TF 승격으로 현역 자리를 다시 점유한 대화는 직접 전달).
  - 승계 `SessionStart` 시점에 이전 대화 인박스의 미수신 메시지를 승계자 인박스(Claude는 `handoff-claude-<id>`, Codex/Antigravity는 자기 인박스)로 선이관(`migrateInbox`)하고, 프롬프트 드레인 시 현역 TF 자리(`activeTfSeats`)는 건너뛰어 재합류 후 오탈취와 백로그 역류를 모두 차단한다. Claude는 `UserPromptSubmit` `inbox` 훅을 `radar`와 분리하고 `HOOK_BUDGET`(9,000자) 분할 전달 및 단일 초과 건 `.overflow/` 전문 보존으로 유실 0건을 보장한다.
- 기록 색인은 그대로 `VERSION = 7`이다.

## 0.12.1에서 바뀐 것

- 코어 지침(`HEAD_CORE.md`): 제안·결과물에 대한 지적·질문·의견을 받으면 바뀐 계획을 먼저 맞춘 뒤 실행한다는 독립 원리(`Align a revised proposal before executing.`)를 신설하고, `Use separate contexts for detailed work.`를 출처 위치 포함 요약 조사 위임 + 필요 시 원문 직독 분업 기준으로 보정했다(`How context works` 중복 어구 압축 포함, ≤ 9,000자).
- 서버 안내문·도구(`core/mcp.mjs`, `core/recovery.mjs`, `core/sessions.mjs`, `hosts/claude/hook.mjs`):
  - 미연결 대화의 단순 1회성 질문·조회에는 `start-job`·`list` 로드를 강제하지 않게 좁혔고, `memory`는 단독 상시 교정·확정 선호는 즉시 기록하되 검토 중인 초안·제안 지적은 수정 초안에 먼저 반영하고 합의 뒤 기록하게 구분했다.
  - Antigravity 전용 안내에 핵심 4도구(`read`·`list`·`save`·`todo`) 인자 요약을 넣어 첫 호출 전 스키마 `.json` 개별 읽기 왕복을 없앴다(세 앱 안내문 모두 ≤ 3,800자).
  - `list` 기본 출력을 4,500자 이하로 제한하고(`그 외 N개 — list(all: true)`) `all: true`로 전체 조회를 지원해 Antigravity ~6KB 파일 빠짐 2왕복을 해소했다.
  - 시작 주입 `context.md` 본문에 `## context.md (전체)` 헤더를 붙여(잘림 시 `## context.md (일부)`) 짧은 세션의 동일 파일 재읽기를 막았다.
- 스킬(`research`, `start-job`, `tf-manager`):
  - `research/SKILL.md`: 다중 파일·로그 탐색·요약 조사는 출처 위치(`파일:줄`·절·기록 ID)를 붙여 순정 서브에이전트에 위임하고, 요약이 부실·의심스럽거나 결정이 걸린 구절 및 요약 시 요점을 잃는 대상은 직접 읽도록 개편했다.
  - `start-job/SKILL.md`: 미연결 단발 질문 예외, 세션 제안 교정 시 문구 재확인, 순정 에이전트 우선·이종 성향 교차 호출·다중 트랙 자율 관리 TF 기준을 반영했다.
  - `tf-manager/SKILL.md`: 다중 지속 트랙의 관리 TF 자율 승격(`promote`) 및 통합 완료 구성원 자율 종료(`remove --close`)를 명시했다.
- 기록 색인은 그대로 `VERSION = 7`이다.

## 0.12.0에서 바뀐 것

- 컨텍스트 알림: 마지막 저장이나 알림 뒤로 컨텍스트가 10만 토큰 넘게 늘면 다음 턴 시작에 저장을 권한다(`core/turn-tail.mjs`, `.head/state/turn-tail/`). 늘지 않은 턴에는 아무것도 넣지 않는다.
- `context.md`와 복원: `context.md` 맨 앞 메타의 `pins`에 적은 문서를 시작·/clear·압축·`load` 때 함께 넣는다. Antigravity는 큰 도구 답을 파일로 빼므로 `load`·`create` 답에는 넣지 않고 바로 다음 PreInvocation이 한 번 넣는다. 재개 때는 마지막으로 받은 뒤 바뀐 것만 넣는다. 복원 블록은 첫 기록을 읽으라고 하지 않고 `context.md`를 먼저 보게 한다.
- 선택형 위키(`core/wiki.mjs`): `wiki/root.md`를 만든 작업에서만 연다. 정본은 마크다운이고 색인은 `~/.local/share/head/<h>/head.sqlite`에 둔다. 위키가 없으면 색인 파일도 만들지 않는다.
- 할 일: `todo add`에 `due`와 `kind`가 필수다. 기한 지난 할 일이 있으면 작업 브랜치를 닫는 저장과 새 할 일을 막고, `defer`·`drop`으로 정리한다. `scripts/todo-due.mjs`는 전 작업 세션의 기한 된 할 일을 읽기 전용으로 낸다.
- 관리 TF: `status`와 현황판의 구성원 줄에 앱 프로세스가 살아 있는지, 컨텍스트 크기, 마지막 오류, 자동 컴팩트가 꺼졌다는 경고를 보인다(모르는 값은 뺀다). 현황판 글과 사용자에게 올리는 글의 기준을 "그동안의 일을 모르는 사용자가 읽고 정할 수 있게"로 바꾸고, 정할 것은 대화에서 한 주제씩 묻는다.
- 자기 상태 보고: 복원만 한 턴은 꼬리표가 무엇이든 앞 보고를 남긴다(오류·중단, 실제 행동, 앞 보고 없음은 새 보고). `/clear`로 새 ID가 된 대화는 앞 대화의 마지막 보고를 이어받는다(연결 파일의 `cleared`, Antigravity 등록의 `replaces`).
- 사람 대화용 지침: `.head/config.json`의 `"person_instructions": {"file": "<프로젝트 안 상대 경로>", "hosts": ["codex", "antigravity"]}`. 그 앱의 시작 훅이 사람이 연 대화에만 넣는다. Codex는 시작·/clear·압축에, Antigravity는 시작·압축 뒤와 아직 받지 않은 대화의 다음 턴에 한 번 넣는다(`AGENT_TASK_WORKER=1`이면 넣지 않음). 프로젝트 밖 경로나 절대 경로면 설정 오류로 멈춘다. Claude Code에는 넣지 않는다.
- Antigravity: 서브에이전트를 `rootConversationId`로 먼저 가린다. `.head`가 있는 프로젝트에서 계획 아티팩트(`ArtifactMetadata`가 있거나 아티팩트 폴더 바로 아래 `.md`)를 쓰면 거절하고 작업 세션 문서로 안내한다. `HEAD_CONTEXT_OFF=1`이면 훅이 입력을 읽지 않고 끝나 아무것도 등록하지 않는다.
- 서버 안내문: Antigravity의 `swarm` 안내를 없애고 `invoke_subagent`(기본)와 `fork_run`을 적었다. Codex에는 위임을 미리 요청한다는 한 줄을 더했다. 길이는 Claude Code 3,702 / Codex 3,652 / Antigravity 3,781자.
- 코어 지침: "living outline" 문단을 작업 세션·작업 브랜치·저장으로 긴 일을 잇는 문단과, 지금 상태를 한 곳에 두는 문단으로 바꿨다.
- 기록 색인은 그대로 `VERSION = 7`이다.

## 0.11.1에서 바뀐 것

- 이중 축 기록 그래프: 색인이 `.head/index-v7.sqlite`(`VERSION = 7`)다. `nodes`에 `conversation` 열과 `nodes_conversation`·`edges_kind` 인덱스를 더하고, 같은 대화의 기록을 작업 세션·작업 브랜치를 넘어 시간순으로 잇는 `conv_next` 간선을 바뀐 대화만 다시 잇는다. 원본은 `history.md` 그대로다.
- `read`에 `conversation`(대화 → 거친 자리와 기록)과 `branch`(작업 브랜치 → 참여 대화와 기록, 작업 세션·`all: true` 전체 현황)를 더했다. 출력은 `limit=0`이어도 30,000자까지이고, 뺀 수를 마지막 줄에 적는다.
- 연결 파일의 `moves`(0.11.0)를 없앴다. 거친 자리는 기록의 `대화:` 줄만으로 정하고, `/clear` 앞뒤는 다른 대화다.
- 작업 브랜치를 닫거나 중단할 때 상위에 남는 기록에도 `대화:` 줄을 쓴다.

## 0.11.0에서 바뀐 것

- 단일 `sessions/<이름>/history.md` 통합(위 「동작」·「파일과 색인」·「단일 history.md로 변환」): 작업 브랜치마다 `work/<작업 브랜치>/history.md` 폴더를 새로 만들지 않고 세션당 `history.md` 하나에 메인과 모든 작업 브랜치의 선언 블록(`<!-- head-context branch:1 -->` + `# <이름>`)과 기록(제목 끝 ` · 작업 브랜치: <이름>`)을 함께 쌓는다.
  - `fromBranch`의 `../../` 상대경로 치환을 없앴다(`history.md`가 세션 폴더에 있으므로 세션 폴더 기준 경로와 `~/` 경로가 그대로 맞는다). 브랜치가 폴더를 만들지 않으므로 달 꼴(`YYYY-MM`) 이름 금지도 없앴다.
  - 파생 SQLite 색인은 `.head/index-v6.sqlite`(`VERSION = 6`)다. 테이블과 열은 같고 한 파일에서 stem별 노드를 나눈다. 업데이트 과도기에 재시작 전인 옛 대화(`index-v5.sqlite`)와 서로 색인을 지우지 않는다.
  - 아직 변환하지 않은 작업 세션(`work/<이름>/history.md`에 표지 줄이 남은 세션)은 읽기는 그대로 되고, 기록 쓰기(`save`, `branch`, 닫힌 브랜치를 다시 여는 `load`)는 실행할 `--dry-run`·변환 명령을 알리며 거절한다(`todo`·`memory`·`create`는 그대로 쓴다).
- `save` 필수 인자(`branch`, `files`)와 도구·안내문 정합화:
  - `save`는 매번 `branch`(작업 브랜치 이름 또는 JSON `null` — 작업 브랜치 없이 메인에 남길 때만 `null`; 문자열 `'main'`·`'메인'`·`'null'`과 빈 이름은 거절)와 `files`(`~/` 경로 배열 — 참조·수정한 파일이 없을 때만 `[]`)를 필수로 받는다. 없는 브랜치 이름이면 별도 `branch create` 없이 현재 열린 브랜치(없으면 메인) 아래에 바로 열어 옮겨 가며, 선택 인자 `goal`로 한 줄 목표(이름표)를 준다. 있는 이름이면 그 브랜치로 옮겨 기록한다(끝남·멈춤은 다시 열고, 중단은 거절).
  - `branch` 도구는 기록 없이 브랜치를 다룰 때만 쓴다(`create`에 `goal` 추가, 이름으로 준 `parent`가 닫혀 있으면 거절). `list`는 세션 전체 최신 기록 요약을 보여 주고, `read map`의 `branch` 필터는 그 가지의 최상위 조상부터 모든 후손과 이 대화가 거친 브랜치까지 보여 준다.
  - `start-job` 스킬과 서버 안내문을 새 흐름에 맞췄다. 세 앱 안내문 길이는 Claude Code 3,627 / Codex 3,342 / Antigravity 3,718자(상한 3,800자 시험 통과).
- 다중 브랜치 대화 그래프(`core/trail.mjs`)와 상위 브랜치 복귀:
  - 작업 브랜치를 닫거나(`next` 없이 `recap`) 중단하면 무조건 메인이 아니라 갈라져 나온 상위 브랜치 가운데 가장 가까운 열린 브랜치(`openAt`, 없으면 메인)에 합침·중단 기록과 `merge` 간선을 남기고 대화 자리도 그리로 돌아간다. `renderMap`이 상위 브랜치 열로 합쳐지는 선을 그린다.
  - 대화 연결 파일(`.head/state/conversations/<앱>-<ID>.json`)에 자리 이동 이력 `moves`를 남기고, 기록의 `대화:` 줄과 부모-자식 계보를 묶어 작업 맥락(`contextPart`)에 「이 대화가 거쳐 온 작업 브랜치」를 넣는다(시간순 `이동:` 한 줄과 브랜치마다 1줄 노드 — 열림은 다음, 끝남은 결론, 중단은 이유; 기본 20개, `FIT_STEPS` 예산 축소 때 12→8→5→3개). 복원(`recoveryText`)의 「이 대화가 남긴 기록」은 위 목록에 접힌 브랜치 기록을 빼고 보여 준다.
- 기존 사용자용 1:1 무손실 변환기 `scripts/migrate-single-history.mjs`(`core/single-history.mjs`, Codex 설치 폴더에도 포함):
  - `node scripts/migrate-single-history.mjs <프로젝트 절대 경로> [--dry-run]`. 1단계에서 전 세션을 메모리에서 변환하고 내장 SQLite 그래프 동치 검증(기록 수·ID와 순서·5자리 짧은 ID `matchShort` 해석·필드와 본문·브랜치 머리말/상태/recap·계보·`points`·`merge` 간선·오류 0건)을 통과할 때만, 2단계에서 세션마다 잠그고 `.head/backup/single-history-<UTC>/<세션>/`에 바이트 대조 백업한 뒤 원자 교체한다. 비게 된 `work/<브랜치>/` 폴더만 지우고 다른 파일이 든 폴더는 보존·보고한다. 도중 멈춘 뒤 재실행과 변환 뒤 옛 판이 연 브랜치의 갈래 보정도 지원한다.
- 관리 TF 현황판 가독성 개편 및 작성 지침(`assets/tf-board.html` 판 표기 `0.11.0`, `core/tf.mjs`, `instructions/TF_MANAGER.md`, `skills/tf-manager/SKILL.md`):
  - `board --part ask`에 구조화 선택지 `--option <라벨: 설명>`(여러 번)과 단일 확인 `--item <항목>`(여러 번, 둘은 배타 E44~E46), 그리고 `ask`·`row`에 근거 경로 칩 `--ref <경로>`를 더했다. `ask --text`와 `row --detail`의 줄바꿈을 보존하며 `status` 출력도 블록으로 보여 준다(새 칸이 없는 기존 `tf.json`도 그대로 읽고 그린다).
  - 현황판 화면을 최소 카드 디자인으로 정돈하고 구성원 카드를 2줄 레이아웃(1줄 굵은 역할 이름 `.mem-role`, 2줄 상태 `.badge` + `.mem-next`)으로 바꿨으며 근거 경로를 칩으로 표시하고 라이트·다크 색상을 다듬었다(`window.tfBoard`, `head-tf-open`·ack, `.badge`, `.report[data-report-kind]`, `data-role/host/id` 계약 유지).
  - 관리자·구성원 작성 지침을 결정 전용 현황판 규격에 맞춰 다듬고 중복 문구를 정리해 관리자 시작 지침을 `HOOK_BUDGET`(9,000자) 안으로 유지했다.
- 0.10.13, `head-method 0.2.5`, 에이전트 역할 경계(`be0b787`)를 포함한다.
- 적용·전환: 쓰는 앱을 모두 0.11.0으로 올리고 열린 대화를 다시 시작한 뒤(Codex는 훅을 한 번 다시 신뢰), `--dry-run`으로 확인하고 변환기를 한 번 실행한다.

## 0.10.13에서 바뀐 것

- 영구기억 층(`core/memory.mjs`, 위 「동작」): 새 대화가 검색 없이는 틀릴 것(사용자의 정정·정한 취향, 검토하고 버린 안과 이유, 드러나지 않는 함정, 오래 갈 정본 입구)을 짧게 남겨 다음 대화에 넣는다.
  - 파일 둘과 상한: 작업 세션의 `sessions/<이름>/memory.md`(12항목·총 2,500자·항목당 300자), 프로젝트의 `.head/memory.md`(8항목·총 1,200자·항목당 250자, 0건이 정상). 상한은 저장된 줄 전체를 코드포인트로 센다. 넘는 add는 쓰지 않고 Memory Full로 거절하며(지금 목록과 함께) 아무것도 자르지 않는다. 사람이 손으로 상한을 넘긴 파일은 상한 안 앞쪽만 넣고 한 줄로 알린다.
  - `memory` 도구: `add`(text·evidence 필수, 날짜는 자동)·`remove`(id)·`list`, scope `session`(기본, 이 대화의 작업 세션)·`global`(프로젝트). 답에는 늘 지금 목록과 남은 용량이 붙는다. add·remove는 쓰기라 대화 안 작업(fork·하위 에이전트)과 `claude -p` 워커에서는 거절된다. 안내문 공용 부분에 Memory 절(넣을 때: 사용자가 바로잡거나 취향을 정할 때, 안이 버려지거나 함정이 드러날 때)을 더했고 세부 기준은 도구 설명에 있다. 세 앱 안내문 길이는 Claude Code 3,634 / Codex 3,349 / Antigravity 3,725자(3,800 시험 안).
  - 넣는 때: 시작·압축·/clear에 독립 부분으로 넣는다(Claude는 SessionStart 새 명령 `hook.mjs memory`, Codex는 시작 부분 `session` 다음, Antigravity는 별도 systemMessage 한 단계). `load` 도구 답에는 세션 층만 붙는다(create·branch 답에는 없음). 연결 없는 대화의 시작에는 전체 층만, 연결 없는 `claude -p` 실행본·재개·포크·하위 에이전트에는 넣지 않는다. 기억 파일이 없으면 넣는 글도 머리말도 없어 시작 글은 0.10.12와 같다. 45일이 지난 항목에는 `(N일 지남)`이 붙는다.
  - 범위 스위치: 환경 변수 `HEAD_CONTEXT_MEMORY`(`all` 기본·`session`·`none`, Codex 도구 서버는 `.codex-mcp.json` `env_vars`로 받음)와 시작 파일 `.head/state/start/<앱>-<ID>.json`의 `memory` 칸. 시작 훅이 칸 값을 대화의 연결에 적어 압축·/clear 뒤에도 유지하고, 넣기·`load` 답·도구는 그 가운데 가장 좁은 값을 쓴다. `session`이면 전체 기억을 넣지도 읽지도 고치지도 않는다(모바일챗 동료 탭용). 모르는 값은 `session`으로 본다.
- 진짜 앱 확인 절차 `scripts/e2e/memory/`를 더했다.
- 0.10.12와 head-method 0.2.4를 포함한다.
- 적용: 기억 넣기는 훅이 디스크에서 돌므로 설치본을 갱신하면 다음 시작·압축·/clear부터, `memory` 도구와 Memory 절은 각 대화의 도구 서버가 다시 뜰 때(새 대화)부터다. Codex: Codex 판 0.10.13, 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.12에서 바뀐 것

- 서버 안내문 잘림 고침: Claude Code(2.1.352 실측)는 서버 안내문을 UTF-16 4,096단위 뒤에서 자른다. 0.10.9부터 공용 부분이 4,047자여서 Claude Code 앱 부분(「Tools in this app (Claude Code)」 — SendMessage·포크·에이전트 줄과 포크 권장 기준)이 모델에 닿지 않았다.
  - 공용 부분을 2,623자로 줄였다. 도구 설명이나 `start-job`에 같은 내용이 있는 규칙은 공용에서 되풀이하지 않고 그쪽을 가리킨다(`next`·`recap` 규칙과 living outline 갱신 시점은 save 도구 설명, 목록에서 작업 세션 이름 고르기·받아들이면 load·create·바깥 사실은 출처로는 `start-job`). 앱 부분은 0.10.11 그대로다.
  - 세 앱 길이: Claude Code 3,462 / Codex 3,177 / Antigravity 3,553자. `scripts/instructions.test.mjs`가 앱마다 `instructionsFor(앱)`이 3,800자를 넘으면 실패한다.
- Antigravity 대화별 프로세스(`agy acp --process-per-session`)에서 presence 주인:
  - presence `pid`는 대화마다 뜨는 worker(명령줄에 `acp`와 `--worker`가 함께 있는 agy)를 건너뛰고 그 위의 front를 적는다. 그래서 쉬는 대화의 worker가 내려가도 front가 살아 있는 동안 대화가 목록에 남고(`heldNow` 참), 보내기는 `woken_by`가 살아 있으면 `started`로 답한다. front를 찾지 못한 worker(고아)는 그 worker를 적는다.
  - 자기 상태 보고의 턴 주인(`active.ownerPid`)은 presence 값이 아니라 가장 가까운 agy(pps에서는 그 턴을 도는 worker)다. 턴 도중 worker가 죽으면 그 턴은 `error`로 읽힌다.
  - pps가 아닌 실행(단일 `agy acp`, `agy -p`, 터미널)은 0.10.11과 같은 값이다.
- Antigravity 프로그램 이름: macOS Homebrew 설치는 `antigravity`로 돈다(`agy`는 symlink). presence 주인 판별(`hosts/antigravity/process.mjs` `AGY`)이 `agy`와 `antigravity`를 모두 알아보고, 관리 TF의 앱 판별(`scripts/tf.mjs`)도 같은 패턴을 쓴다. 전에는 Mac에서 presence에 pid가 없어 살아 있는 대화가 목록에서 빠졌다.
- 진짜 앱 확인 절차 `scripts/e2e/instructions-pps/`(안내문이 실제 요청에 끝까지 들어가는지, pps presence 주인)를 더했다.
- 0.10.11과 head-method 0.2.3을 포함한다.
- 적용: Claude는 새 대화부터 줄인 서버 안내문을 받는다. Codex·Antigravity는 다음 시작 훅부터 받는다. presence 주인과 프로그램 이름 판별은 훅이 디스크에서 돌므로 설치본을 갱신하면 다음 훅부터 적용되고, 보내기·목록 판정은 각 대화의 도구 서버가 다시 뜰 때부터 적용된다. Codex: Codex 판 0.10.12, 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.11에서 바뀐 것

- Antigravity 깨우기 정리:
  - ACP 대화에 core가 깨우기 신호를 보내지 않는다(ACP 로그의 LS 포트로 보내던 신호와 그 로그 읽기를 지웠다). 그 대화를 쥔 ACP client가 깨운다. client가 이 플러그인의 `markWoken(project, id)`(`hosts/antigravity/threads.mjs`)를 부르면 presence에 `woken_by: {pid, start}`가 남고, 보내기는 owner가 `agy acp`이고 그 pid·시작 식별값이 살아 있을 때만 `started`, 아니면 `queued`로 답한다. 훅의 presence 쓰기는 `woken_by`를 지킨다. 터미널 대화 깨우기(0.9.18)는 그대로다(agy 1.6.0에서 동작 확인).
  - `/compact` 압축 호출(입력이 `/compact`이고 대화 기록의 마지막 사용자 입력 뒤에 CHECKPOINT가 아직 없음)에서는 inbox를 가져가지 않는다. 메시지는 압축 뒤 다음 호출에 들어간다. 압축이 메시지를 삼키던 빈틈이 닫혔다.
  - `/clear`로 대신한 대화의 inbox: 새 대화의 SessionStart가 플러그인 등록 파일에 `replaces`(시작 파일 `previous` 또는 같은 agy 프로세스의 `/clear` 줄)를 남기고, 새 대화가 가져갈 때 대신한 대화 사슬의 폴더도 함께 도착 순으로 가져간다. 등록 파일의 `replaces`는 값이 있을 때만 둔다.
  - 규격 절 이름이 「모바일챗이 읽는 presence·inbox 규격」에서 「ACP client가 읽고 쓰는 presence·inbox 규격」으로 바뀌었다. `woken_by`, 실제 inbox 파일 이름(6자리 순번 포함), 임시 파일 이름 규칙, `from: "agent-task"` 쓰는 쪽, 압축 호출·`/clear` 규칙, 알림 턴 고정 문구·agent-task 머리 줄을 적었다.
  - 사람 말이 아닌 입력(알림 턴 고정 문구 `다른 대화에서 메시지가 도착했습니다.`, agent-task 머리 줄 `[quick task 결과]`·`[포크 결과]`·`[작업 알림]`, 복원 전용 자동 입력)은 `instructionLine`이 거른다. 세 앱 모두 presence `said`(「최근 지시」)를 덮지 않고, Antigravity 최근 대화 복원에는 `다른 대화 메시지 알림`·`agent-task 결과` 머리로 들어간다. 문구는 `core/protocol.mjs` `PEER_WAKE_TEXT`·`AGENT_TASK_HEADS`가 정본이다.
  - `maintenanceInput`이 `core/instruction.mjs`로 옮겨졌다(`core/self-report.mjs`가 그대로 다시 export하므로 소비처는 바뀌지 않는다).
- fork 안내 정리:
  - `start-job` 4절(앱 공통): 몇 개 명령으로 끝나고 결과가 짧은 실행(작은 수정, 스크립트 한 번 돌리기 포함)은 이 대화에서 직접 한다. Tier 0 수정도 같은 규칙이다. 기본 포크 행은 무엇인지(이 대화의 컨텍스트를 이어받아 브리프 없이 이 대화의 결정을 쓰는 하위 에이전트, 정해지지 않은 결정에서 멈추고 돌려줌)만 적고, 실행에 언제 포크를 쓰는지는 앱 안내(「Tools in this app」)에 둔다. 반환 형식은 결과 한 줄에, 판단을 바꿀 수 있는 것이 있을 때만 둘째 줄을 더한다(`Evidence` 줄은 없어졌다).
  - 포크를 권하는 기준은 Claude Code 앱 안내에만 있다: 여기서 하면 중간 출력이 많이 들어오는 실행(최종 결과만 중요한 긴 고치고-다시-돌리기, 판단에 쓰지 않을 많은 단계, 스크립트로 줄일 수 없는 큰 원본 출력)을 포크하고, 포크 호출마다 이 대화 컨텍스트 전체를 다시 읽으므로 수만 토큰을 밖에 둘 때만 남는다.
  - Antigravity 앱 안내에는 포크 방법만 있다: `swarm`(action `"add"`, fork `"coordinator"`, 반환 형식을 담은 명령은 `brief`), 같은 턴 안에서 답을 기다림(`schedule` → `read_board`), swarm 포크에는 MCP 서버가 없어 MCP가 필요한 일은 이 대화에 두거나 에이전트에 맡김. Codex 앱 안내는 그대로다.
- 알려진 한계:
  - 깨우기 표시를 남기는 client가 없으면 ACP 대화로 보낸 메시지는 늘 `queued`로 답한다(client가 깨우므로 전달은 같다). 모바일챗 엔진이 `markWoken`을 부르기 전까지 그렇고, 엔진이 새로 연 대화는 첫 턴이 끝나야 `woken_by`가 생긴다.
  - 시작 파일 없이 `session/new`로 연 대화를 `/clear`하면 앞 대화를 알 길이 없어 옛 inbox를 잇지 않는다(client가 `previous`를 담은 시작 파일을 쓰면 이어진다).
  - 압축 뒤 터미널 깨우기로 열린 턴은 다른 `/compact` 판정(압축 지시 다시 넣기, 자기 상태 보고의 maintenance 세기)에서 여전히 압축 호출로 보인다. 가져가기만 바르게 고쳤다.
  - Codex에서 `/clear` 뒤 옛 대화 inbox를 잇는 것은 아직 없다.
  - 처음 입력부터 사람 말이 아닌 대화(예: 첫 턴이 알림 턴)는 `said`가 없다(목록 「(아직 지시 없음)」).
  - 터미널 깨우기·작업공간 플러그인으로 한 진짜 agy 확인(`scripts/e2e/agy-wake/`)은 agy 1.6.0 Linux에서 관찰한 동작에 기댄다.
- 0.10.10(자기 상태 보고·관리자 시작 안내)을 포함한다.
- 적용: Claude는 새 대화부터 바뀐 서버 안내문(포크 줄)을 받고, `start-job`은 다음에 불러올 때부터 바뀐다. Codex: Codex 판 0.10.11(Antigravity 깨우기 파일이 Codex 설치 폴더에도 들어 있다). 업데이트 뒤 훅을 한 번 다시 신뢰한다. Antigravity: 설치본을 갱신하면 훅 쪽(압축 호출, `replaces`, `said` 거름)은 다음 호출부터, 보내기(`started` 판정)는 각 대화의 도구 서버가 다시 뜰 때부터 적용된다. 섞여 있는 동안 깨지는 조합은 없다.

## 0.10.10에서 바뀐 것

- 자기 상태 보고: 하위 에이전트가 아닌 대화가 턴마다 시작과 끝을 `.head/state/report/<host>-<id>.json`에 남긴다(`.head`가 있는 프로젝트만, 30일 안 바뀐 파일은 새 대화 시작 때 지운다). 끝에는 결과(`ok`·`error`·`interrupted`)와, 답 마지막 줄의 꼬리표 `[[status: ask|wait|report|done | <한 줄>]]`가 있으면 그 종류와 한 줄을 적는다. 꼬리표를 쓰라는 지침은 이 판의 플러그인 지침에 없고 프로젝트가 넣는다. 지침이 없으면 종류가 비고(`kind:null`) 나머지 동작은 지금과 같다.
  - 남기는 훅: Claude `UserPromptSubmit`(시작)과 새 `Stop`·`StopFailure`·`Interrupt`(`hook.mjs turn-end`), Codex `inbox`(시작)와 새 `Stop`(`codex-hook.mjs stop`), Antigravity PreInvocation(시작)과 새 `head-context-stop`(`Stop`). 복원만 하는 자동 입력 턴(`(자동 입력 · `으로 시작하고 `복원만 해라`를 담은 입력, Antigravity는 `/compact`도)은 마지막 보고를 덮지 않는다.
  - 읽기: `core/self-report.mjs`의 `reportOf`·`parseStatusFooter`(소비처용, import만으로 부작용 없음). 끝 훅 없이 끝난 턴은 앱 기록(Codex rollout의 `turn_aborted`·`task_complete`, Antigravity 대화 기록의 `CANCELED`, Claude 등록 파일의 유휴)과 주인 프로세스 생존으로 풀어 `last.derived`(`closed`·`dead`·`stale`)로 답한다. `idleSince`를 주면 훅이 돌지 않은 턴 뒤의 옛 보고를 `stale`로 바꾼다.
  - 관리 TF: 레이더·`status`·현황판이 구성원의 마지막 보고를 보인다. 레이더는 그 행이 바뀐 뒤 들어온 보고를 `/report`·`/ask`·`/done`으로 붙이고(`/ask`는 `!`도), 현황판과 `status`는 `자가보고: [<종류>] <한 줄>`을 보인다. 범례 한 구절이 관리자 지침에 더해졌다.
- 관리 TF 관리자의 시작 안내는 「관리자 지침 전문 + 레이더 3줄(표시 없음)」이다. 현황 본문(정할 것·구성원 상세)은 넣지 않고 `status`, `status --key/--role`로 연다. 지침과 레이더는 한 글자 예산을 나눠 쓰지 않는다: Claude는 SessionStart 두 출력(`tf` = 지침, 새 `tf-radar` = 레이더), Antigravity는 두 단계, Codex는 한 칸(출력 상한 꺼짐)에 이어 붙인다. `promote` 출력은 지침 + 레이더 + `현황판:` 줄이다. 시작 안내의 레이더가 본 것을 맞추므로 첫 턴에는 레이더가 오지 않는다. 레이더 행은 줄이지 않는다.
- 관리자 지침(`instructions/TF_MANAGER.md`)을 영문으로 옮겼다(8,432자, 한국어 본문과 규칙 대조). 0.10.9의 「관리자 지침은 한국어 그대로」는 이 판에서 풀렸다: 지침과 현황을 따로 넣게 되어 9,000자 안에서 현황 자리를 다툴 일이 없어졌다. 머리 2줄과 스크립트가 쓰는 한국어 값은 그대로다.
- 0.10.8·0.10.9에서 바뀌는 동작:
  - 시작 훅의 관리자 글이 9,000자를 넘을 때 정할 것 본문·구성원 상세를 접던 동작(0.10.8)이 없어졌다. 본문이 시작 안내에 들어가지 않기 때문이다.
  - 명령줄 턴 잠금만으로 구성원이 `run`↔`run>`로 바뀐 것은 레이더를 다시 넣지 않는다(`>`를 빼고 비교한다).
  - Codex 훅이 3개에서 4개가 된다.
- 알려진 한계:
  - Antigravity에서 `session/cancel`로 턴을 취소해도 대화 기록에 `CANCELED` 행이 생기지 않는 경우가 있다(agy 1.6.0, 취소된 셸 도구 행이 `RUNNING`으로 남음). 그러면 `reportOf`가 다음 턴이 시작될 때까지 도는 중으로 답하고, 레이더에 그 구성원의 `>`가 남을 수 있다. 소비처는 앱이 유휴인데 도는 중이면 보고가 없는 것으로 다룬다.
  - Claude `Interrupt` 훅은 유휴 전환 약 14ms 뒤에 기록된다. 그 틈에 읽으면 중단이 끝 기록 실패로 보일 수 있다.
  - `idleSince`를 주는 소비처에서, 사람이 터미널에서 `/compact`만 하고 멈춘 경우(Claude·Codex는 그 명령 턴에 훅이 없음)는 `stale`로 읽힌다.
  - Codex·Antigravity는 한 번이라도 돈 폴더에 `.head`를 만들므로 그 폴더에도 보고 파일이 생긴다.
  - Claude 두 시작 출력이 들어오는 순서는 정해져 있지 않다(실측 네 번은 모두 지침 → 레이더). 모델이 받는 첨부에서는 따로 있다.
  - 지침 출력은 약 8,630~8,710자다(설치 경로 길이에 따라). 지침이 약 1,300자 더 늘면 Claude `tf` 출력이 10,000자 상한에 닿는다.
- 현황판 틀 판 0.10.10(구성원 줄에 자가보고).
- 0.10.9(영문 지침·탑다운 목차·포크 기본)를 포함한다.
- Claude: 새 훅(`tf-radar`, `Stop`·`StopFailure`·`Interrupt`)이 붙으므로 열린 대화는 다시 시작해야 두 출력 시작 안내와 자기 상태 보고가 동작한다. 그 전까지 떠 있는 대화는 보고 파일을 쓰지 않는다(파일 없음 → 지금 동작). Codex: Codex 판 0.10.10. 훅이 하나 늘었으므로 업데이트 뒤 훅을 한 번 다시 신뢰한다. Antigravity: 설치본을 갱신하고 떠 있는 엔진·대화는 다시 띄운다(새 `Stop` 훅이 떠 있는 엔진에 붙는지는 게시 뒤 확인).

## 0.10.9에서 바뀐 것

- 모델이 읽는 지침을 영문으로 옮겼다: 스킬 셋(`start-job`·`research`·`tf-manager`), 서버 안내문(`core/mcp.mjs`의 `INSTRUCTIONS`·`APP_INSTRUCTIONS`), 도구·인자 설명, 하위 에이전트 안내 두 문구(`SUBAGENT_NOTICE`·`FORK_WRITE_REFUSED`). 규칙·조건·예외·이유는 한국어 본문과 같고 언어만 바뀌었다(한국어 원문과 문장 단위로 두 번 대조했다). 한국어 본문을 읽은 모델이 억지 순우리말 낱말을 따라 쓰는 일을 줄이려는 것이다.
  - 그대로인 것: 도구 이름·인자·열거값, 도구가 돌려주는 글(작업 맥락, 현황, 오류 문구), 기록 파일의 꼴. 영문 지침은 스크립트가 쓰는 한국어 값(`진행|막힘|기다림|끝남`, `정할 것`, `필수 확인`, '작업 세션 폴더' 줄)을 그대로 인용한다. `start-job`이 사용자에게 건네는 제안 문장도 한국어 그대로다.
  - 관리자 지침(`instructions/TF_MANAGER.md`)은 한국어 그대로다(0.10.10에서 영문화). 영문으로 옮기면 본문이 4,414자에서 약 8,200자가 되어, 시작 훅 9,000자 안에서 현황에 남는 자리가 약 4,400자에서 약 600자로 줄기 때문이다. 관리자 지침과 현황을 따로 넣게 된 뒤에 옮긴다.
  - 서버 안내문이 길어졌다: 공용 부분 1,668자 → 4,047자(아래 목차 문구 포함), 앱별 부분 Claude 241 → 414자·Codex 337 → 552자·Antigravity 274 → 479자, 도구 설명 합계 3,824자 → 8,241자. 모든 대화의 시작 컨텍스트가 그만큼 커진다.
- 탑다운 목차: 여러 부분으로 된 결과물이나 오래 가는 일에서는 살아 있는 목차(문서 하나의 뼈대 또는 `work/…/README.md` 색인)를 먼저 세우고 고친 뒤 세부를 채우며, 이어 갈 때와 압축 뒤에는 그 목차부터 읽는다(`HEAD_CORE.md`, `start-job`, `research`, 서버 안내문의 Read·Save·Living outline 줄).
- 포크 기본: `start-job` 4절이 실행과 변경(스크립트·운영 명령·파일과 문서 고치기·데이터 작업)을 기본 포크로 보내고, 이 대화에는 사용자와의 대화·판단의 근거 읽기·기록·맡기고 확인하기를 둔다. 내용이 이미 정해진 변경 하나나 있는 도구 한 번 돌리기는 직접 한다. 포크 지시 끝에 붙이는 반환 형식(Result / Output / Could change the decision / Evidence)과 멈추고 돌려주는 규칙을 더했다. `Could change the decision` 줄의 범주 맨 앞에 `constraints found`를 두었다(한국어 본문의 "판단이 달라질 수 있는 제약·예외·불확실한 점" 가운데 제약이 빠져 있었다).
- 0.10.8(관리 TF 레이더)을 포함한다.
- Claude: 열린 대화는 다시 시작해야 영문 안내문과 도구 설명을 받는다(스킬은 다음에 불러올 때부터). Codex: Codex 판 0.10.9. 업데이트 뒤 훅을 한 번 다시 신뢰한다. Antigravity: 설치본을 갱신한다(훅 설정은 그대로).

## 0.10.8에서 바뀐 것

- 관리 TF 레이더: 관리자 대화의 턴 앞에, 지난번 본 뒤 현황판이 바뀌었을 때만 초저해상도 3줄을 넣는다. 안 바뀐 턴에는 아무것도 넣지 않는다.
  - 꼴: `[tf:<이름> cp:<돌아옴>/<모을 수>|done]` · `ask: <key>…`(열린 정할 것, 필수 확인은 `!must`) · `mem: <맡은 일>=<상태>…`(이름의 공백은 `_`). 상태어는 `run`·`wait`·`block`·`done`·`err`이고, `*` 지난번 본 뒤 바뀜 · `>` 지금 턴 도는 중 · `!` 경고가 붙는다. 범례 3줄은 관리자 지침(`TF_MANAGER.md`)에 있다.
  - 본 것: `.head/state/tf-seen/<TF>.json`. 시작 훅의 관리자 글, 관리자의 `board`·전체 `status`·`promote`가 맞춘다. 그래서 시작 직후 첫 턴과 관리자 본인이 board로 고친 직후 턴에는 들어가지 않는다.
  - 넣는 곳: Claude `UserPromptSubmit`(`hook.mjs radar`, 새 훅), Codex `inbox`(메시지 뒤), Antigravity PreInvocation(시작·복원·`/compact` 호출 제외). 하위 에이전트·구성원·관리 TF가 없는 프로젝트에는 넣지 않는다. 레이더가 실패해도 턴과 메시지는 그대로 간다.
- `board`는 저장했으면 `ok(<part>) [tf:… | n ask | 상태별 수]` 한 줄로 답한다. `status --key <key>`·`status --role <맡은 일>`로 한 항목만 전 해상도로 연다.
- 맡은 일 이름은 공백 대신 `_`로 줘도 된다(`row`·`checkpoint`·`remove`·`close`·`address`·`status --role`). 저장은 원래 이름으로 한다. 새 맡은 일 이름에는 `= * > ! : [ ]`를 쓸 수 없다.
- 시작 훅의 관리자 글이 9,000자를 넘으면 정할 것 본문·구성원 상세를 먼저 접고(`status --key/--role` 안내), 그래도 넘칠 때만 줄을 뺀다. 전에는 줄부터 빠져 구성원이 `(0)`으로 보이는 일이 있었다.
- Claude: 새 `UserPromptSubmit` 훅이 붙으므로 열린 대화는 다시 시작해야 레이더와 범례가 들어간다. Codex: Codex 판 0.10.8. 업데이트 뒤 훅을 한 번 다시 신뢰한다. Antigravity: 설치본을 갱신한다(훅 설정은 그대로).

## 0.10.7에서 바뀐 것

- 기록 읽기(`read`)를 덜 헛돌게 했다(11-23~12-15 HEAD 대화에서 read 호출의 Claude 21%·Antigravity 11%가 빈 결과·오류였고 대부분 find에서 났다).
  - `find`는 낱말별로 찾는다. query를 공백으로 나눈 낱말이 모두 든 기록을 돌려준다(한 낱말은 전과 같음).
  - 찾은 범위에 없고 다른 작업 세션에 있으면 `(없음)` 대신 어느 작업 세션에 몇 건 있는지와 `name`으로 다시 찾는 법을 알린다.
  - 결과 줄 맨 앞에 `entry`에 바로 줄 짧은 ID(흐름 지도의 ID)를, 그 아래에 낱말이 든 본문 한 줄(80자)을 보인다. 여러 작업 세션에 걸친 결과는 `작업세션/짧은ID`다.
  - `entry`는 짧은 ID·전체 ID에 더해 시각만, `브랜치@시각`, `작업세션/짧은ID`로도 열린다. 여럿이면 후보를 알린다.
  - `map`은 어떤 `limit`(0 포함)든 30,000자 안에 든다. 잘랐으면 끝 줄에 find → entry를 안내한다.
  - 도구 설명에 찾는 방식과 범위를 적었고, 서버 안내문·start-job의 '기록부터' 문구를 지난 일·지금 일 찾기로 좁혔다.
  - Claude: `read`에만 `_meta` `anthropic/alwaysLoad`를 달아 첫 호출 전에 스키마가 준비된다.
- 기록 파일의 꼴과 저장 동작은 그대로다.
- Codex: Codex 판 0.10.7. 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.6에서 바뀐 것

- Antigravity 대화 깨우기 신호를 Node `fetch()` 대신 `node:http`로 보낸다. 언어 서버는 OS가 주는 아무 포트나 받는데, `fetch()`는 WHATWG가 막은 포트(6000, 6665~6669, 10080 등)를 거절해서 그 포트를 받은 대화는 깨우지 못하고 메시지가 다음 턴까지 대기열에만 있었다(Windows agy가 6000을 받은 제보). 주소·본문·CSRF 헤더·3초 제한은 그대로다.
- Codex: Codex 판 0.10.6. 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.5에서 바뀐 것

- 관리 TF 구성원을 고른 모델·추론 강도로 띄운다: `spawn … [--model M] [--effort E]`. 주지 않으면 지금처럼 그 앱의 기본으로 뜬다. 코어는 모델 이름 목록을 갖지 않고 받은 이름을 그대로 넘긴다(모양만 본다: 영문·숫자·`._:/[]-` 80자 이하, 아니면 E43).
  - 띄우기 명령이 있는 프로젝트(`tf_spawn`, 모바일챗): 요청 파일에 `model`·`effort`가 실린다. 띄우기 명령은 그 앱이 고를 수 있는 이름인지 보고, 모르는 이름이면 띄우지 않고 까닭(고를 수 있는 이름들)을 마지막 stderr 줄로 내며 0이 아닌 값으로 끝난다(명단은 되돌림, E15). 떴으면 답 줄 `{ok, conversationId, model?, effort?}`에 그 대화가 실제로 도는 모델·강도를 싣는다. 명단에는 그 값이 남는다(별칭 `haiku`는 `claude-haiku-5-5`처럼). 답에 `model`이 없는 띄우기 명령(0.10.5 전)은 모델을 받지 않은 것이므로 그 앱의 기본으로 떴다고 출력하고 명단에는 남기지 않는다.
  - 띄우기 명령이 없는 프로젝트(명령줄): 첫 턴과 받기 갈래로 이어 도는 턴마다 앱 명령줄에 넘긴다(Claude `--model M --effort E`, Codex `-m M -c model_reasoning_effort="E"`, Antigravity `--model M --effort E`). 명단의 값은 준 이름 그대로다. 앱이 그 이름을 모르면(Claude·Codex는 대화를 열고 첫 턴에서 실패, Antigravity는 열기 전에 거절) 띄우기 실패로 명단에서 빠지고 관리자에게 까닭이 간다. 모델을 주었을 때는 첫 턴 실패를 띄우기 실패로 본다(주지 않았을 때는 지금처럼 자리를 둔다).
- 구성원 줄(`tf.json` members)에 `model`·`effort`가 생긴다(준 것만). `status`와 시작 훅 현황 줄에 `모델 M · 추론 E`, 현황판 구성원 줄에 모델 표시가 보인다(현황판 틀 판 0.10.5).
- 관리자 지침·스킬: 일의 무게에 맞게 고르고, 사용자가 모델을 말했으면 그대로 따르고, 판단이 서지 않으면 주지 않는다(특정 모델 이름은 적지 않는다).
- Codex: Codex 판 0.10.5. 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.4에서 바뀐 것

- 관리 TF 구성원을 풀 때 그 대화를 닫을지(`remove --close R`) 남길지(`remove --keep R`) 반드시 정한다. 기본값은 없고, 빠지면 두 선택과 결과를 알리며 거절한다. `--role R`만 주던 옛 부름도 거절된다. 닫기는 턴이 돌거나 다른 곳이 쥔 대화를 강제로 닫지 않고, 닫지 못하면 명단을 그대로 둔다. TF 닫기(`close`)도 구성원마다 같은 선택을 받는다(`--all close|keep`).
- 프로젝트가 앱마다 구성원 대화 닫기 명령을 줄 수 있다(`.head/config.json` `tf_close`). 대화를 쥔 환경(모바일챗)이 자기 닫기로 닫는다.
- 풀린 구성원 줄에 `left: closed|kept`가 남는다.
- 관리 TF 모아 올리기: 구성원은 사용자 결정이 필요하면 관리자에게 넷을 적어 올리고 계속하며, 더 할 것이 없으면 결과와 정할 것을 내놓는다. 관리자는 거르고 묶어 체크포인트(`board --part checkpoint`)에 모이면 한 번 올린다(`board --part raise`). 필수 확인 표시(`board --part must`, 사용자 말 그대로의 조건과 붙인 때, 사용자가 말한 시각 `--check-at`), 시각이 아닌 조건이 됨(`board --part due`), 프로젝트의 어느 대화든 쓰는 `marks`·`told`. 현황판에 체크포인트와 표시·기다린 시간이 보인다(현황판 틀 판 0.10.4). 스크립트 키에 `-`가 들어갈 수 있다(`--check-at`), `--off`는 값을 받지 않는다.
- Codex: Codex 판 0.10.4. 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.3에서 바뀐 것

- 관리 TF 구성원 띄우기가 세 앱에서 같다. 띄우기 명령의 요청에 시작 파일 내용 `start`(`session`, `tf_slot`)가 실리고, 세 앱 시작 훅이 시작 파일의 `tf_slot`으로 자리를 채운다. 그래서 대화별 env를 줄 수 없는 Codex·Antigravity 엔진(모바일챗)에서도 구성원이 그 엔진의 대화로 뜬다(`tf_spawn.codex`·`tf_spawn.antigravity`).
- 같은 순간에 편지함에 들어온 메시지의 순서가 바뀌던 것을 고쳤다(Claude·Antigravity 편지함 이름에 같은 밀리초 순번이 없었다).
- 명령줄 이어 돌리기·띄우기 실행기가 user systemd가 있으면 자기 scope에서 돈다. 보낸 대화를 다시 띄워도 받는 대화의 턴이 끊기지 않는다.
- 현황판 틀에 판 표시를 둔다. 낮은 판 코어가 더 높은 판의 틀을 덮지 않고, 표시 없는 옛 틀(0.10.0~0.10.2)은 다시 그릴 때 이 판 틀로 되살린다.
- 정할 것 자리 옮기기(`board --part move --key K [--to N]`).
- Codex: Codex 판 0.10.3. 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.2에서 바뀐 것

- 관리 TF 띄우기가 거짓 "띄우기 실패: null"을 내던 것을 고쳤다. `verbose`가 켜진 폴더(설정 `"verbose": true`)에서 `claude -p --output-format json`은 결과 객체가 아니라 메시지 목록(배열)을 낸다. 이제 그 목록의 마지막 `type: "result"` 요소를 답으로 읽는다. 이어 돌린 턴의 성공·실패·권한 거절 판정도 같다.
- 띄운 첫 턴이 대화 ID 없이 끝나면, 관리자 알림과 명단의 `removed_reason`에 원인을 적는다. 원인은 읽은 이유, 종료 코드, stdout·stderr 끝 몇 줄이다. 같은 내용을 `.head/state/turn/`에 한 줄 남긴다(Claude는 그 대화의 결과 파일, 다른 앱은 `new-<slot>.jsonl`). 첫 턴 동안 그 Claude 구성원에게 온 메시지는 다음 보내기를 기다리지 않고 곧바로 받기 갈래로 간다.
- 프로젝트가 앱마다 구성원 띄우기 명령을 줄 수 있다(`.head/config.json` `tf_spawn`, 위 표의 `spawn`). 없으면 명령줄 그대로다.
- Codex: Codex 판 0.10.2. 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.1에서 바뀐 것

- 현황판을 한눈에 보는 꼴로 줄였다(위 「현황판 화면」). 정할 것에 짧은 제목 `title`(20자)·짧은 추천 `recommend`(12자)가 반드시 있고, 구성원 줄 `next`는 30자, 긴 글은 `text`·`waiting`·`detail`이다. 0.10.0 꼴의 정할 것(제목 없음)은 물음을 제목 자리에 보인다. `board.js`에서 관리자 ID·권한을 빼고 프로젝트 폴더(`folder`)를 넣었다.
- 들어가기: 부모의 `head-tf-open-ack`를 기다리고, 없으면 이어 쓰기 명령을 보인다.
- 관리 스크립트가 부른 대화의 프로젝트를 앱 기록의 작업 폴더로 찾는다(어느 폴더에서 실행해도 됨).
- 구성원 안내에 "하던 일은 그대로 이어 간다", 관리자의 작업 세션/작업 브랜치, 두 주소 꼴(대화 목록의 보낼 곳·`claude:<ID>`)과 고르는 법을 넣었다. 관리자 지침·스킬에 짧게 쓰기, 두 주소 꼴, 끝남 줄이 최근에 저절로 남는 것, 권한 full·project의 뜻을 적었다.
- Codex: Codex 판 0.10.1. 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.10.0에서 바뀐 것

- 관리 TF(위 절): 안내서 스킬 `tf-manager`, 관리 스크립트 `scripts/tf.mjs`(promote·join·close·add·remove·spawn·board·status·address), 관리자 지침 `instructions/TF_MANAGER.md`, 현황판, 세 앱 시작 훅의 `tf` 칸.
- 대화 간 메시지의 받기 갈래: 터미널에서 돌다 끝난 대화로 보내면 그 앱 명령줄로 한 턴 이어 돌려 넣는다(`resumed`). 앱이 쥔 대화는 그대로다. Claude Code의 SendMessage도 `claude:<ID>` 주소를 플러그인이 가로챈다.
- Antigravity presence에 `run`, Claude 연결 파일에 `client`(모바일챗이 `HEAD_CONTEXT_CLIENT`로 줌)를 남긴다.
- Codex: Codex 판 0.10.0(사본에 `scripts/tf.mjs`·`scripts/app-turn.mjs`·`instructions/TF_MANAGER.md`·`assets/tf-board.html`·`skills/tf-manager`). 업데이트 뒤 훅을 한 번 다시 신뢰한다.

## 0.9.26에서 바뀐 것

- Codex는 `packages/context-codex`를 설치한다(Codex가 실행하거나 읽는 파일만 담은 생성 사본, 저장소의 `.agents/plugins/marketplace.json`이 가리킴). 이번 업데이트 뒤 훅을 한 번 다시 신뢰해야 한다. 플러그인 이름(`head-context@head-agent-core`)·데이터 폴더·등록·작업 기록은 이어진다. 그 뒤로는 Codex 폴더가 바뀌는 판(Codex 판)에서만 다시 신뢰한다. README·Claude 전용·Antigravity 전용 변경만 있는 판은 Codex에 오지 않는다.
- Codex 시작 훅 다섯(`core`·`instructions`·`session`·`context`·`recovery`)을 한 명령 `codex-hook.mjs start`로 합쳤다. Codex 훅은 7개에서 3개(시작·입력·하위 에이전트)가 되고, 신뢰 화면에도 3개가 보인다. 넣는 내용과 순서, source별 동작은 그대로다. 한 칸이 실패해도 나머지 칸은 들어간다.
- 훅이 돌지 않은 Codex 대화에서 도구를 부르면, 결과가 Codex에 물은 훅 상태로 '업데이트되어 다시 신뢰'·'처음 신뢰'·'새 대화를 열기'를 가려 알려 준다(물을 수 없으면 이 설치에서 훅이 돈 적이 있는지로). Codex 포장 절.
- 도구 서버의 판(serverInfo)은 있는 매니페스트(`.claude-plugin` → `.codex-plugin` 순)에서 읽는다.
- Codex 매니페스트·Claude 마켓 설명에 설치·업데이트 뒤 훅 신뢰 안내를 더했다.
- Claude Code·Antigravity의 설치와 동작은 바뀌지 않았다.

## 0.9.25에서 바뀐 것

- 모바일챗처럼 새 대화를 직접 여는 클라이언트가 /clear할 때 앞 대화를 알려 주면, Antigravity·Codex 새 대화도 Claude Code /clear처럼 이어진다. 시작 파일(`.head/state/start/<host>-<ID>.json`)에 `previous`(앞 대화 ID)를 적으면, 새 대화가 앞 대화의 작업 세션·작업 브랜치를 이어받고, 연결 기록에 `previous`를 남기고, 「/clear 뒤 먼저 할 것」·「이 대화가 남긴 기록」과 앞 대화의 최근 주고받기 5번 원문을 넣는다.
- Codex도 시작 파일을 읽는다(`codex-<thread ID>.json`, 첫 `turn/start` 전에 씀). 모델이 `load`를 부르지 않아도 첫 턴에 작업 세션·작업 브랜치에 붙는다.
- 시작 파일은 `session` 없이 `previous`만 있어도 된다. `branch`는 `session`과 함께 준다.
- 시작 파일 `tf_slot`(`"<관리 TF 이름>/<자리>"`, 0.10.3): 관리 TF가 띄운 구성원의 자리. 세 앱 시작 훅의 tf 부분이 `HEAD_CONTEXT_TF_SLOT`과 같게 그 자리를 채운다. `HEAD_CONTEXT_SESSION`이 있는 대화(모바일챗 Claude)는 작업 세션을 그 변수로 정하고 시작 파일의 나머지 칸은 함께 쓴다(Claude는 시작 훅 칸들이 읽고 지우지 않는다).
- 압축·/clear 뒤 복원 블록에 「최근 경과」 단계를 더했다. 작업 브랜치면 첫 기록(`read entry`) 다음에 `read recent`로 최근 기록 본문을 읽고, 메인이면 「이 대화가 남긴 기록」의 맨 위 기록부터 `read entry`로 읽는다. 그다음이 「지금 할 일」이다(세 앱 같음).

## 0.9.24에서 바뀐 것

- 작업 세션에 연결되지 않은 대화는 압축 때 호스트의 요약을 그대로 쓴다(Claude Code·Antigravity·Codex). 연결 여부는 압축·/clear하는 그 순간의 연결(`locate`)로 가린다.
  - 요약을 한 줄 포인터로 바꾸는 지시(Claude PreCompact, Antigravity `/compact`)를 내지 않는다. 연결 판단이 실패해도 내지 않는다(요약을 잃지 않는 쪽).
  - 압축 뒤 「컴팩트 뒤 먼저 할 것」 복원 블록과 최근 대화 원문을 넣지 않는다. Claude Code 수동 /clear 뒤 앞 대화 원문도 넣지 않는다(Antigravity와 같게).
  - 코어 지침과 "이 대화는 아직 작업 세션에 연결되지 않았습니다" 한 줄은 그대로 넣는다.
  - node:sqlite를 쓸 수 없는 옛 Node는 전처럼 지시 없이 호스트 요약, 원문은 넣는다. Claude Code `recent`에서 연결 판단이 실패하면 원문을 넣는다.
- 작업 세션에 연결된 대화의 동작은 바뀌지 않았다.

## 0.9.23에서 바뀐 것

- 플러그인 폴더에서 OpenCode용 코드(`hosts/opencode/`)를 지웠다. 이 코드는 포장(manifest)에 들어 있지 않았고 지금 쓰는 곳이 없다.
- Claude Code·Codex·Antigravity 세 앱의 동작과 도구, 서버 안내문은 바뀌지 않았다.

## 0.9.22에서 바뀐 것

- start-job 3절 끝에 「착수 성격을 가른다」를 더했다. 방법이나 합격 품질 기준을 아직 모르는 탐색·품질 연구는 채점 방식(감각 품질은 후보 샘플을 나란히 놓고 사람이 판정), 접근 후보 2~3개(열린 탐색은 조사 스킬 2절), 새 에이전트의 입구 점검 1회(더 단순한 대안·치명적 함정), 손절 조건을 먼저 세운 뒤 본 작업으로 넘긴다. 제품·코드 변경은 고장 났을 때의 피해와 구조 복잡도로 0단 단순·1단 일반·2단 고위험을 정하고 개발 스킬(`development`, head-method)을 따른다.
- start-job 4절: 에이전트에게 맡길 때 원천 자료(코드·문서·데이터) 열람은 막지 않고, 앞 단계의 길어진 대화와 뒤집힌 초안(대화 편향)만 걸러 확정 산출물과 배경 요약을 넘긴다. 양면 독립 추출·배포 전 변경 분석처럼 양쪽을 따로 뽑아 맞대어 보는 과업에서만 맞은편 산출물을 보지 않는 조건을 적는다.
- 코드와 도구는 바뀌지 않았다. research 스킬도 그대로다.

## 0.9.21에서 바뀐 것

- Windows 터미널 `agy`도 깨운다. 전에는 등록 명령이 Windows 경로를 받지 못하고 지금 화면 대화를 가리지 못해 늘 `queued`였다.
  - 등록: 등록 명령을 `node "C:/…/scripts/antigravity-wake-register.mjs"`처럼 `/`로 적고, 드라이브 절대 경로만 받으며 cmd·PowerShell이 풀어 쓰는 글자(`%`, `!`, `^`, `&`, `|`, `<`, `>`, `;` 등)가 든 경로는 받지 않는다. PreToolUse는 이 글과 글자까지 같은 호출에만 `auto_approve`한다.
  - 샌드박스 안 등록: Windows agy는 모델의 셸 명령을 샌드박스에서 돌려 프로세스 목록(CIM)과 agy의 이름·시작 시각을 읽지 못한다. 등록 명령은 부모 사슬을 따라가 훅이 남긴 요청 표식이 있는 가장 가까운 조상을 agy로 본다. 시작 시각을 읽은 고리는 표식과 시작 시각이 같아야 하므로, 끝난 agy의 pid를 물려받은 셸이 옛 표식으로 잘못 등록되지 않는다. 표식이 없거나 같은 고리에 여럿이면 등록하지 않고 한 줄만 낸다.
  - 지금 화면 대화 판정: 그 agy가 잠금 파일을 열어 두었는지 Windows 내장 Restart Manager로 조회만 한다(외부 프로그램·관리자 권한 없음). 실패하면 `queued`다.
  - 프로세스 식별: 시작 시각은 프로세스 목록 한 번에 함께 읽고, 깨우기와 열쇠 정리처럼 정체가 중요한 때는 새로 읽는다. 시작 시각을 잠시 못 읽은 살아 있는 열쇠는 지우지 않는다.
  - Windows 실제 확인(agy 1.5.24, PowerShell 5.1): 첫 턴 등록(허락 창 없음), 쉬는 대화 깨우기 `started`, `/clear`로 떠난 대화 `queued`, agy 재시작 뒤 다시 등록과 옛 열쇠 정리, Claude Code와 agy 양방향 메시지(`started`·`sent`와 답장).
- Antigravity 훅 명령을 `node scripts/antigravity-hook.mjs`·`node scripts/antigravity-pretool.mjs` 상대 경로로 바꿨다. Windows agy는 훅 명령의 `${PLUGIN_ROOT}`를 풀지 않아 훅이 진입 파일을 찾지 못했다. 셸이 있어야 도는 `|| echo` 대체는 뺐다(PreToolUse 훅이 실패하면 agy가 그 셸 명령을 거절한다).
- 먼저 할 일: Windows에서는 `agy`가 떠 있으면 `agy plugin install` 갱신이 실패한다(쓰이는 플러그인 폴더를 옮기지 못함). agy를 모두 끈 뒤 갱신하고 다시 띄운다.

## 0.9.20에서 바뀐 것

- 압축·/clear 뒤 복원에 「이 대화가 남긴 기록」 지도를 넣는다. 메인을 여러 대화가 번갈아 써도 이 대화가 저장한 기록만 모인다. 모델이 도구를 부르지 않고 훅이 넣는다. Claude Code(압축·/clear), Codex(압축), Antigravity(압축, 터미널 /clear)에서 된다.
- save가 기록 머리에 `대화: <앱>:<대화 ID>` 한 줄을 남긴다. 이 줄이 없는 앞 판의 기록은 Claude Code·Antigravity 대화 기록 파일의 save 호출에서 찾아 맞춘다(기록 파일은 고치지 않는다).
- /clear 뒤 대화는 연결 기록에 앞 대화(`previous`)를 남겨, 그 뒤 압축해도 앞 대화의 기록이 지도에 이어진다.
- 메인 대화의 복원 블록은 "메인의 최근 기록을 읽는다" 대신 "메인의 다른 기록은 다른 대화 것일 수 있다. 할 일은 이 대화가 남긴 기록과 최근 대화에서 찾는다"고 말한다. /clear 뒤에는 「/clear 뒤 먼저 할 것」(사용자가 이으라고 하면 복원, 새 일을 말하면 그 일)이 들어간다.
- 복원 블록은 작업 세션 출력 끝이 아니라 따로 나온다(Claude Code·Codex `recovery`). Codex의 압축 뒤 작업 세션 출력은 시작 때와 같다(자르지 않음).
- Antigravity 터미널에서 /clear하면 새 대화가 앞 대화의 작업 세션·작업 브랜치를 이어받는다. agy 입력 기록의 `/clear` 줄이 가리키는 대화가 같은 agy 프로세스에서 돌았을 때만이다. ACP(모바일챗)·Codex의 /clear는 그대로다.
- 먼저 할 일: 살아 있는 대화는 다시 시작해야 새 훅이 돈다. 이 판 전에 한 /clear의 앞 대화와는 이어지지 않는다(그 대화 자신의 기록은 다 잡힌다).

## 0.9.19에서 바뀐 것

- 조사 스킬(`research`)을 더했다. 찾을 것이 정해진 조사는 직접 읽는 것을 기본으로 하고 양이 많을 때만 에이전트 하나에게 맡긴다. 무엇이 나올지 모르는 탐색(해결책, 구현 방법, 원인 후보)은 자료 양과 상관없이 서로 모르는 여러 에이전트에게 따로 맡긴다. 결과는 항목마다 확인한 위치를 달아 받고 원본과 대조한다.
- 코어 지침: 다른 컨텍스트로 보내는 것을 만들기·검수로 좁히고, 판단에 쓸 원본 읽기는 HEAD가 직접 한다. 남이 요약한 조사 결과는 출처를 따라갈 수 있는 만큼만 근거라는 문장을 더했다.
- start-job: 프로젝트 자료는 프로젝트가 정한 조사 시작점(제품 그래프 같은 것)부터 찾고, 사실 읽기는 조사 스킬을 따른다. 맡김의 예시에서 사실 조사를 빼고 '만드는 법·해결책을 여럿에게 따로 찾게 하기'를 넣었다.
- 첫 실행: 초기설정 뒤 같은 마켓의 방법론 애드온(head-method, 개발·기획 방법론 스킬 둘)을 켤지 한 번 묻는다. Claude Code는 프로젝트 설정에 켜기 한 줄을 넣고, Codex·Antigravity는 설치 명령을 알려 준다. 이미 초기설정된 프로젝트는 다음 시작에 한 번 묻는다.

## 0.9.18에서 바뀐 것

- 터미널에서 띄운 Antigravity 대화도 다른 대화가 보낸 메시지로 깨어난다. agy 프로세스마다 한 번, 첫 호출에 모델이 등록 명령을 돌려 깨울 주소와 열쇠를 남기고, 플러그인 PreToolUse 훅이 그 명령에만 자동 승인을 준다. 그 밖의 명령 허락은 바뀌지 않는다. ACP 깨우기, 데스크톱 앱, Claude·Codex는 그대로다. 터미널 깨우기는 Linux에서 확인했고 Mac은 확인하지 않았다.

## 0.9.17에서 바뀐 것

- 작업 세션에 연결되지 않은 사람 대화는 첫 말에 답하면서 남길 작업 세션을 제안한다(목록에 맞는 것이 있으면 그 이름, 없으면 새 이름). 이어 갈 일인지는 사용자가 정한다. 작업 세션의 뜻을 '다음 대화에서 이어 가거나 계속 쓰일 일의 묶음'으로 고쳤고, 서버 지침과 start-job을 HEAD Core 기준으로 맞췄다.
- 서버 지침에 '읽기' 절을 넣었다: 지금 하는 일이나 지난 일을 찾을 때는 read부터(find, 없으면 recent) 하고 파일·코드는 그다음에 본다.
- 화면 없이 띄운 Claude 프로그램 실행(sdk-*, `HEAD_CONTEXT_PERSON` 아님)은 연결되지 않았을 때 연결 안 됨 안내와 첫 실행 안내를 받지 않는다.
- 컴팩트 뒤 사람 대화의 시작 안내 끝에 「컴팩트 뒤 먼저 할 것」이 붙는다: 작업 브랜치를 시작한 목적을 읽을 `read entry` ID와 마지막 기록의 다음. 사용자가 정하지 않은 계획은 잇기 전에 확인하게 한다. Claude·Codex에 해당하고, Antigravity는 그대로다.

## 0.9.16에서 바뀐 것

- 대화마다 '사람이 마지막으로 한 말'(현황 데이터의 said, 대화 목록의 '최근 지시')을 길이와 상관없이 고른다. 전에는 10자 이하 첫 줄을 버려서 "그래. 그렇게 하자" 같은 짧은 답 대신 그 앞의 긴 지시가 보였다. 이제 "응"·"ㅇㅋ" 같은 맞장구도 마지막 말로 나온다.

## 0.9.10에서 바뀐 것

- 기록 사이의 선(다음·갈래·합침)과 참조파일 선도 추가·변경·삭제된 기록만 기준으로 고친다. 작업 세션 전체를 다시 긋는 일은 없다.
  - 다음 선: 바뀐 파일의 이전 기록 순서와 새 순서의 이웃 쌍을 비교해 없어진 쌍만 지우고 새 쌍만 넣는다. 끝에 기록 하나를 덧붙이면 선 하나다.
  - 갈래 선: 머리말이 바뀐 브랜치, 첫 기록이 바뀐 브랜치, 조상 줄기에서 기준 기록(anchor)이 추가·삭제·순서 변경된 브랜치와 그 하위 브랜치만 다시 긋는다.
  - 합침 선: 추가·변경된 메인 기록과, 새로 생기거나 사라진 브랜치를 가리키는 메인 기록만 본다. 판정에 쓰는 기록의 브랜치·기록 경로·상태를 색인 칸에 두어 본문을 다시 나누지 않는다.
  - 참조파일 선: 추가되거나 내용이 바뀐 기록만 다시 확인한다. 그래서 예전 기록이 가리킨 파일이 나중에 생기거나 사라지면, 그 선은 그 기록이 바뀌거나 색인을 새로 만들 때 반영된다.
- 색인 칸이 늘어 `.head/index-v5.sqlite`(스키마 5)를 쓴다. `index.sqlite`·`index-v4.sqlite`는 읽지도 지우지도 않아, 옛 판 대화가 떠 있어도 서로 색인을 다시 만들지 않는다.
- 관계 오류(예: 갈래의 기준 기록 없음)는 그 브랜치가 다시 계산되는 호출의 목록 끝에 나온다.
- 저장 한 번(중앙값, 실제 기록 복사본): 메인 기록 357개 56→34ms, 452개 83→43ms, 2,127개 208→81ms, 4,200개(합성) 390→129ms(0.9.9 → 0.9.10). 남은 비례 비용은 바뀐 파일 하나를 통째로 다시 나누고 기록마다 해시를 비교하는 일이다.

## 0.9.9에서 바뀐 것

- 기록 색인을 `.head/index-v4.sqlite`(스키마 4)로 옮겼다. 기록·브랜치 머리말·context.md 원문을 색인에 함께 두고, 조회는 md 파일을 다시 열지 않고 색인에서 읽는다. 옛 `.head/index.sqlite`는 읽지도 지우지도 않는다. 그래서 옛 판 대화가 아직 떠 있어도 서로의 색인을 다시 만들지 않는다. 새 판의 첫 호출이 md에서 색인을 한 번 만든다.
- 바뀐 기록 파일은 통째로 다시 나누되, 색인에는 기록 단위로 달라진 것만 넣고·고치고·지운다. 기록 사이의 선(다음·갈래·합침)은 바뀐 작업 세션에서만 다시 긋는다. 작업 세션 51개의 실제 기록에서 저장 한 번이 0.9.8 대비 351→55ms(head-core), 412→96ms(maintenance), 413→237ms(charchat_image). 색인을 처음 만드는 호출은 787→1,302ms로 늘었다(원문을 함께 저장하므로).
- 저장·닫기·중단·다시 열기·새 작업 세션·새 작업 브랜치는 자기가 바꾼 파일을 색인에 반영하고 커밋한 뒤 성공을 답한다. 자기 파일 반영이 실패하면 색인을 되돌리고 그 오류를 답한다(md에는 남고 다음 호출이 다시 반영한다). 다른 대화가 바꾼 파일의 반영이 실패하면 그 파일만 이전 색인을 지키고 오류 목록에 넣는다.
- 새 작업 브랜치를 만들 때 색인 잠금 안에서 기록 파일 잠금을 잡지 않는다(기록 잠금을 놓은 뒤 색인 잠금, 한 방향).
- 잠금 폴더 지우기가 일시 오류(EBUSY·EPERM·ENOTEMPTY)로 실패하면 50ms 간격으로 다시 지우고, 끝내 안 되면 옆 이름으로 옮기고, 그것도 안 되면 stderr에 한 줄 남긴다. 잠금 해제 실패가 저장·조회의 결과를 덮지 않는다.
- 찾기(find)에서 같은 시각의 기록은 작업 세션·작업 브랜치·차례 순으로 나온다(전에는 정해지지 않았다).
- 관계 오류(예: 갈래의 기준 기록이 없음)는 그 작업 세션이 다시 반영되는 호출(그 세션 파일이 바뀌거나 색인을 새로 만들 때)의 목록 끝에 나온다. 전에는 프로젝트 어디든 파일이 바뀐 호출에서 나왔다.

## 0.9.8에서 바뀐 것

- 기록 파일을 기록 단위로 나눌 때(`parseHistory`) 기록마다의 바이트 위치를 앞 기록부터 이어서 센다. 전에는 기록마다 파일 처음부터 다시 세어 비용이 기록 수 × 파일 크기였다. 2.64MB·2,122기록 파일에서 한 번에 5.6초 → 13ms, 저장 한 번 11~13초 → 0.3초. 저장이 색인 잠금을 10초 넘게 쥐어 다른 대화가 "잠금을 얻지 못했습니다"로 실패하던 일의 원인이다. 나누는 결과(기록 경계·위치·칸)는 그대로다.

## 0.9.7에서 바뀐 것

- save가 `files`(참조파일 목록)를 본문과 따로 받는다. 기록에 `참조파일:` 줄로 쓰고, 홈 아래 절대경로와 기록 파일 폴더·작업 세션 폴더 기준 경로는 `~/` 전체 경로로 바꿔 쓴다. 파일로 풀리지 않는 경로는 적은 그대로 남기고 save 답에 알린다(저장은 한다). 비우면 줄을 쓰지 않는다. 도구 인자 검사가 문자열 목록(array)을 받는다.
- 저장 안내(서버 안내문의 저장 부분, save 설명)는 기록이 무엇을 위한 것인지(다음에 이 일을 이어 갈 대화가 읽는다)와 칸 규격만 말한다. 무엇을 남길지는 저장하는 쪽이 정한다. 본문에 무엇을 넣지 말라는 줄과 "작업 내용이 파일에 없으면 먼저 파일로 남긴다"를 뺐다. 파일 경로는 `~/` 전체 경로로 적는다는 규격과, 작업 파일을 만들 때의 자리 규칙은 둔다. 최근 기록 3개만 본문까지 나온다는 것은 사실로 적었다.
- 옛 기록의 상대 경로는 그대로 읽는다(고쳐 쓰지 않는다).
- node:sqlite를 쓸 수 없는 Node(22.13 미만, 플래그 없는 23.0~23.3)로 띄워도 도구 서버와 훅이 죽지 않는다. 기록 색인용 node:sqlite를 처음 쓸 때 불러온다(`core/platform.mjs` `sqlite()`). 판본 숫자가 아니라 실제로 불러와지는지로 가린다.
  - 도구 서버: initialize·tools/list에 그대로 답하고, 모든 도구 호출에 "node:sqlite를 쓸 수 있는 Node(22.13 이상)가 필요합니다. 지금 node(<버전>, <실행 파일>)는 node:sqlite를 불러오지 못합니다"를 오류로 답한다.
  - 시작 훅: 이 안내를 session 칸에 한 줄만 넣는다. 작업 맥락(context 칸)은 비운다. 코어 지침, 압축·/clear 뒤 최근 대화 원문(recent 칸), Codex 안내문은 node:sqlite가 필요 없어 전처럼 들어간다.
  - 압축 직전 훅(PreCompact): 아무것도 내지 않는다. 한 줄 요약 지시는 압축 뒤 작업 맥락이 다시 들어온다는 것에 기대는데, 옛 Node에서는 그것이 들어오지 않기 때문이다. 그래서 호스트의 요약이 남고, 그 뒤에 최근 대화 원문이 붙는다.
  - 전에는 옛 Node에서 도구 서버가 시작하다 죽었고, Claude Code가 그 실패를 계정 전체에 기억해 잠시 동안 새로 여는 모든 대화에서 이 도구를 건너뛰었다.

## 0.9.6에서 바뀐 것

- 시작·/clear·압축 때 들어가는 작업 맥락이 9,000자를 넘어도 끝을 자르지 않는다. 최근 기록·본문·흐름 지도를 줄인 뒤에도 넘치면 각 줄을 짧게 하고 흐름 지도를 빼고, 그래도 넘치면 열린 작업 브랜치(이 대화의 것은 늘)와 기한 임박 할 일을 앞의 몇 개만 보이고 나머지 수를 적는다. 열린 작업 브랜치, 할 일, 마지막 다음은 늘 남는다.
- 작업 맥락 맨 위, 작업 세션 이름 아래에 `작업 세션 폴더: <절대 경로>` 줄이 나온다. 작업 파일을 둘 자리를 찾지 않아도 된다.
- `work/` 안의 달 폴더(`work/YYYY-MM/`)와 작업 브랜치 기록 폴더(`work/<작업 브랜치>/`)가 섞이지 않게 했다. 달 꼴(`2026-11`) 이름은 새 작업 브랜치 이름으로 받지 않는다(전에 만든 달 꼴 작업 브랜치는 그대로 읽는다). 안내문에 작업 브랜치 이름 폴더에는 작업 파일을 두지 않는다고 적었다.
- save 설명에 파일을 `[이름](경로)`나 백틱 경로로 적어야 read의 find·files에 나온다는 것과, 상대 경로는 작업 세션 폴더 기준이라는 것을 적었다.
- 초기설정: 설정 파일(`.claude/settings.json`)을 잠그고 고친다. 이미 초기설정된 프로젝트에서 다시 승인하면 그렇다고 알린다(거의 같이 연 두 대화가 둘 다 묻는 것은 그대로다).
- Codex: 시작 훅이 대화 정보(presence)를 남기지 못한 대화(훅을 대화 시작 뒤에 신뢰했거나 시작 때 엔진 판별이 실패한 경우)나 그 파일이 깨진 대화는, 그 대화의 다음 입력 때 새로 써서 대화 목록과 메시지에 다시 나온다.
- 짧은 ID 오류 문구를 실제 규칙(16진수 4자 이상)에 맞췄다.

## 0.9.5에서 바뀐 것

- 깨진 파일 때문에 일이 멈추지 않는다. 기계적으로 고칠 수 있으면 고치고, 못 고치면 모델에게 알린다.
  - 플러그인 자기 기록(대화 연결, 하위 작업 보고, 기록 폴더 안 파일)이 깨지면 `<파일>.broken-<시각>`으로 옮기고 없는 것으로 읽는다. 다음 훅 출력이나 도구 답에 옮긴 경로를 한 줄로 알린다.
  - `.head/config.json`은 사람이 고치는 설정이라 깨지면 전처럼 멈춘다(계속하면 기록이 엉뚱한 곳에 쓰인다). 대신 어느 파일이 왜 문제인지 알린다.
  - 시작·입력 훅이 실패하면 stderr에만 쓰지 않고 대화에 한 줄을 넣는다.
  - Codex 대화 기록(presence) 하나가 깨져도 목록 전체가 비지 않고 그 대화만 빠진다.
  - Codex 편지함의 깨진 메시지는 지우지 않고 편지함의 `.broken/`으로 옮긴 뒤, 그 대화의 다음 입력 때 알린다.
- 앱 사이 전달·Codex 엔진 연결의 오류 문구를 한국어로 바꿨다(Codex가 준 원문은 안에 남긴다).
- 코드 정리(동작 변화 없음): OS 차이는 `core/platform.mjs`, 두 앱이 같이 쓰는 메시지 봉투·훅 출력은 `core/protocol.mjs`, 잠금은 `core/lock.mjs`, 상태 JSON 읽기와 파일 끝 읽기는 `core/storage.mjs` 한 곳으로 모았다. 두 앱 포장은 도구 서버에서 서로를 직접 부르지 않고 입구(`scripts/mcp.mjs`, `scripts/codex-mcp.mjs`)가 이어 붙인다. 코드 모양은 Prettier로 맞췄다.
- 확인: 시험 89/89. f2 실제 실행(깨진 파일 다섯 경우, Codex 공용 엔진 깨우기, Codex→Claude 보내기)과 Windows 실제 실행(프로세스 목록, Codex 앱 엔진 판별, 인증 줄을 붙인 Claude 보내기). Mac은 이번 판에서 다시 돌리지 않았다.

## 0.9.4에서 바뀐 것

- Codex 데스크톱 앱 대화로 가는 메시지를 Codex 자체 대기열로 넣는다(`codex queue --thread <ID> --message <글>`, 앱 엔진의 실행 파일과 CODEX_HOME으로 실행). 전에는 편지함에 두고 사용자가 다음에 입력할 때 넣었다.
  - 앱의 엔진은 10초마다 대기열을 보고, 자기가 들고 있는 대화가 쉬고 있으면 턴을 연다. 사용자가 최근까지 쓰던 대화는 몇 초 안에 받고, 그렇지 않은 대화는 그 대화를 여는 순간 받는다(입력은 필요 없다). 진행 중인 턴은 끊지 않고 끝난 뒤 받는다.
  - Mac은 넣은 뒤 `codex://threads/wake/<ID>`를 배경으로 열어(`open -g`) 앱이 그 대화를 바로 집게 한다. 화면은 옮기지 않는다. Windows 앱(26.930)에는 이 링크가 없어 대화를 열 때 받는다.
  - 대기열은 사용자 메시지로만 받으므로 Codex 자체 위임 모양(`<codex_delegation>`)으로 싸서 넣는다.
  - 대기열에 넣지 못하면(앱 엔진 실행 파일을 모름, 명령 실패) 전처럼 편지함에 둔다. 0.9.4 전에 기록된 앱 대화는 실행 파일 경로가 없으므로, 그 대화를 새로 열 때까지 편지함으로 간다.
  - Codex send와 중계의 결과에 `app-queued`가 더해졌다.
- Mac 실제 확인(ChatGPT 앱 26.1027, 번들 codex 0.166): 앱을 켠 직후 들고 있지 않던 대화로 보낸 메시지가 6초 만에 턴으로 열려 답했고 편지함은 비어 있었다.

## 0.9.3에서 바뀐 것

- Windows에서 터미널 Codex 대화(공용 엔진)를 메시지로 바로 깨운다. 전에는 실행 환경을 `ps`로만 읽어서 Windows에서는 판별하지 못했고, 메시지가 다음 입력 때까지 편지함에 머물렀다.
  - 실행 환경: Windows에서는 PowerShell로 프로세스 목록(부모 번호, 실행 명령)을 한 번 받아 공용 엔진·창·앱을 가린다.
  - 엔진 연결: Windows의 공용 엔진은 AF_UNIX 소켓을 쓰는데 Node는 Windows에서 이 소켓에 직접 붙지 못한다(EACCES). 그래서 엔진의 실행 파일로 `codex app-server proxy --sock <소켓>`을 띄워 그 입출력으로 붙는다. Mac·Linux는 그대로 소켓에 바로 붙는다.
  - 소켓 확인: Windows의 AF_UNIX 소켓 파일은 소켓으로 보이지 않으므로 파일이 있으면 된 것으로 본다.
- 도구 서버가 알리는 판 번호를 플러그인 판과 맞췄다(0.9.2에서 0.9.1로 남아 있었다).
- Windows 실제 확인(Codex 0.160, Claude Code 2.1.314): Claude 쪽 중계로 보낸 메시지에 Codex 대화가 입력 없이 바로 깨어나 답했고, Codex send로 보낸 메시지를 Claude 대화가 인증을 거쳐 받았다.

## 0.9.2에서 바뀐 것

- Windows에서 Codex가 Claude 대화로 보낸 메시지가 들어가지 않던 문제를 고쳤다. Windows의 Claude Code는 첫 줄로 인증을 받은 연결의 메시지만 받는데, 플러그인이 인증 없이 보내고 연결이 닫힌 것을 성공으로 알렸다. 이제 받는 대화가 써 둔 인증 키로 인증 줄을 먼저 보낸다(Mac·Linux에서도 키가 있으면 보낸다). Windows에서 키를 찾지 못하면 보내지 않고 실패를 알린다.
- Codex send의 Claude 쪽 결과를 `delivered`에서 `sent`로 바꿨다. 받는 쪽이 같은 연결로 받았다는 답을 주지 않으므로 보낸 것까지만 말한다.

## 0.9.1에서 바뀐 것

- Codex 훅 신뢰 안내: 설치 안내에 신뢰 경로와 훅 6개가 하는 일을 적었다. 훅이 돌지 않은 Codex 대화에서 도구를 부르면 결과가 신뢰 경로를 알려 준다(전에는 "대화를 새로 시작하거나 다시 열어 주세요"만 나왔다).

## 0.9.0에서 바뀐 것

- 도구 서버 이름을 `context`에서 `session`으로, 도구 이름에서 `session_`·`project_` 머리를 뗐다(`load`, `save`, `branch`, `todo`, `list`, `read`, `create`, `conversations`, `setup`). 플러그인 이름은 그대로다. 옛 이름을 적어 둔 권한 설정·지침은 고쳐야 한다. 업데이트 전에 열려 있던 대화는 옛 이름을 기억하고 있어 옛 이름으로 부르면 '알 수 없는 도구'가 난다. 새 대화로 열면 새 이름과 새 지침으로 시작한다. Codex에서 옛 대화를 이어 열기(resume)는 시작 지침을 다시 넣지 않으므로, 그 대화의 옛 지침은 그대로 남는다(도구는 새 이름으로 바뀐다). 옛 이름 별칭은 두지 않는다.
- 대화 간 메시지(위 절), 두 앱 통합 대화 목록, 화면 없는 Claude 사람 대화 표시.
- 지침을 공용 부분과 앱별 부분으로 나눴다. 공용 지침·start-job·도구 설명에는 앱의 도구 이름이 없고, 각 앱은 "이 앱에서 부르는 도구"로 자기 앱 도구만 받는다.

## 0.8.1에서 바뀐 것

- 프로젝트 경로와 그 위쪽의 심볼릭 링크를 허용합니다(Mac `/tmp` 등). 저장 경로를 계산할 때 프로젝트 경계만 실제 경로로 바꾸며, `.head`·기록 폴더·기록 파일의 링크는 계속 거절합니다.
- 호스트의 프로젝트 cwd와 Codex 대화 등록 형식은 바꾸지 않습니다. 0.8.0의 작업 세션·대화 연결을 그대로 이어 읽습니다.

## 0.8.0에서 바뀐 것

- 코어 지침을 두 앱 모두 시작 훅으로 넣는다. 초기설정은 CLAUDE.md를 건드리지 않는다. 0.7 프로젝트의 import 줄은 다음 시작에 빠진다.
- Codex 포장(위).
- 도구 서버가 호출마다 프로젝트를 받을 수 있다(`serve({projectOf})`).

## 0.7.1에서 바뀐 것

- `claude -p`로 도는 대화: 띄운 대화 아래 하위로 묶고, 쓰기를 거절한다. 부모는 `HEAD_CONTEXT_PARENT` 또는 복사된 기록의 `forkedFrom`.
- `conversations`: 하위 묶기, 메인 대화의 하는 일에 메인의 마지막 저장. 현황 데이터 `claudeTree()`·`doing()`을 내보냄.
- 작업 브랜치 저장의 상대 링크가 브랜치 파일에서도 열림.
- 서버 안내문: 작업 세션은 사용자에게 물은 뒤 만든다.
- `report()`: `child_conversation_id`, 이전 `kind` 유지.

## 배포·업데이트

설치(Claude Code 2.1.275 이상, `PATH`에서 먼저 잡히는 `node`가 node:sqlite를 쓸 수 있는 Node 22.13 이상), 앱이나 대화 안에서:

```
/plugin marketplace add Won6314/head-agent-core
/plugin install head-context@head-agent-core
```

터미널에서는 한 줄로 `claude plugin install head-context --marketplace Won6314/head-agent-core`. 그다음 첫 대화에서 초기설정에 동의하면 프로젝트에 자동 업데이트까지 적힌다.

공개 GitHub `Won6314/head-agent-core`의 마켓 `head-agent-core`(저장소 이름과 같음)로 낸다. Claude Code는 `.claude-plugin/marketplace.json`(→ `packages/context`), Codex는 `.agents/plugins/marketplace.json`(→ `packages/context-codex`)을 읽는다. 초기설정이 프로젝트 settings에 이 마켓을 `autoUpdate: true`로 적으므로 앱이 시작할 때 새 판을 받는다. 태그는 달지 않는다(판 올림 커밋이 그 판이다).

판마다 Codex 판을 낼지 정한다. Codex 판은 Codex 폴더 내용이 바뀌는 판이라 Codex 사용자에게 훅 재신뢰가 한 번 뜬다.

- Codex 판을 낸다: Codex 사용자에게 필요한 기능·수정이 있을 때, 그리고 **공유 기록 형식을 바꾸는 판**(`.head/` 상태 파일 모양, 색인 판 `core/graph.mjs` `VERSION`과 색인 파일 이름, 시작 파일·presence·inbox 규격, 기록 파일 모양)일 때는 반드시. 색인 판 차이와 시험이 돌리는 경로의 깨짐은 `build-codex.mjs --check`와 `scripts/codex-compat.test.mjs`(원본과 Codex 폴더가 서로 쓴 기록·색인·시작 파일·presence·inbox를 읽음)가 잡는다. 뜻만 바뀌어 시험에 걸리지 않는 변경(같은 칸의 다른 의미 등)은 배포하는 사람이 이 항목으로 확인한다.
- Codex 판을 내지 않는다(사이 판): 생성기를 돌리지 않는다. Codex 폴더와 `source.json`은 그대로이고, `--check`가 그대로임을 확인한다.

차례:

1. 동작·문서 커밋(「<판>에서 바뀐 것」 포함. 사이 판이면 그 절에 "Codex: <Codex 판> 그대로(다시 신뢰 없음)"를 적는다).
2. 판 올림 커밋: `plugin.json` 세 곳(`.claude-plugin`, `.codex-plugin`, 루트)과 README 제목.
3. Codex 판이면: 2의 커밋으로 `node packages/context/scripts/build-codex.mjs --from <2의 커밋>` → `packages/context-codex/`와 `packages/context-codex.source.json`을 커밋한다(그래프 커밋과 같이 넣어도 된다). 생성기는 판 번호 말고 내용이 같으면 Codex 판을 내지 않고(거절), 내용이 바뀌었는데 판이 지금 Codex 판과 같아도 거절한다(아직 게시하지 않은 판을 그 판의 고침으로 다시 만들 때만 `--same-version`을 붙인다).
4. 시험(아래)을 돌린다. `--check`가 Codex 폴더를 손으로 고쳤거나 기록 없이 다시 만든 것을 잡는다.
5. [`graph/build/head-context/README.md`](../../graph/build/head-context/README.md)의 차례로 2의 커밋의 제품 그래프(`graph/head-context-<판>/`)를 다시 만들어 같은 main에 넣는다. 그래프는 `packages/context`(Claude 판)를 그리므로, 그래프 결과 README에 "이 판에서 Codex에 배포된 것: Codex 판 X(원본 커밋 Y, `packages/context-codex.source.json`)"를 한 줄 남긴다.
6. main에 합친다.

## 시험

```bash
HEAD_CONTEXT_TEST_ROOT=<짧은 절대 시험 폴더(소켓 경로 길이 제한)> node --test scripts/*.test.mjs
node scripts/map.mjs <절대 프로젝트> <작업 세션> 30
```

`codex-folder.test.mjs`(생성기 `--check`, Codex 폴더에서 도구 서버·훅 3개 실행, 담긴 파일)와 `codex-compat.test.mjs`는 저장소 안에서 돈다(`--check`가 git 이력에서 원본을 꺼낸다).

## 코드 모양

Prettier 기본에 작은따옴표·한 줄 120자(`.prettierrc.json`)로 맞춘다. 외부 패키지는 두지 않으므로 고친 뒤 이렇게 돌린다.

```bash
npx prettier@3 --write "**/*.mjs"
```
