# head-context 제품 그래프

head-context 플러그인 전체를 하나의 지도로 만든 것입니다. AI가 이 플러그인을 고치거나 설명할 때, 파일을 하나씩 뒤지지 않고 이 지도에서 필요한 곳을 먼저 찾게 합니다.

## 왜 그래프를 쓰나

AI에게 "이 기능 고쳐 줘"라고 하면, AI는 보통 파일을 하나씩 열어 가며 관련 코드를 찾습니다. 이 방식에는 문제가 셋 있습니다.

- 찾는 동안 열어 본 파일이 대화를 채웁니다. 정작 필요한 내용이 그 사이에 묻힙니다.
- 코드만 보고는 지금 동작이 일부러 그렇게 만든 것인지, 실수인지 알 수 없습니다.
- 한 곳을 고치면 어디가 같이 바뀌는지 놓치기 쉽습니다.

그래프는 이것들을 미리 이어 둡니다.

- 유저가 하는 일(예: 기록 남기기) → 그때 유저가 받는 글 → 그 글을 내는 기능 → 그 기능의 코드(파일과 줄)
- 정해 둔 규칙 → 그 규칙을 지키는 기능과 코드

AI는 그래프에서 필요한 곳을 먼저 찾고, 그 파일과 줄만 엽니다. 대화에는 지금 판단에 필요한 것만 들어갑니다. "이건 정해 둔 규칙인가"도 그래프에서 확인합니다.

## 이 폴더에 있는 것

| 파일 | 무엇 |
|---|---|
| `USER.md` | 내 AI에 이 그래프를 넣는 법 |
| `LLM.md` | AI가 읽는 조회 안내 |
| `head-context-0.9.26.sqlite` | 그래프 (노드 893, 연결 2,434) |
| `hc_graph.py` | 조회 스크립트 (Python 3 표준 라이브러리만, 읽기 전용) |

## 어떻게 만들었나

**이 판에서 Codex에 배포된 것: Codex 판 0.9.26(원본 a863847).** Codex 사용자는 Codex 설치 폴더 `packages/context-codex/`(원본 `packages/context`의 생성 사본, `packages/context-codex.source.json` = `{commit a863847, tree 402aa16, version 0.9.26}`)를 설치합니다. 이 그래프는 원본 `packages/context`(Claude Code·Antigravity가 설치하는 것)를 그렸습니다. 0.9.26에서는 Codex 폴더가 commit a863847의 `packages/context`(tree 402aa16)와 같은 내용이라, Codex 사용자가 도는 코드도 이 그래프의 코드입니다(그래프 실행 R433~R435가 같은 tree로 46개 파일을 만들고 `--check` 통과). 뒤 판에서 Codex 판을 내지 않으면 Codex 사용자는 이 줄이 가리키는 판의 코드를 계속 돕니다. 그때 Codex 쪽 문제는 이 줄의 원본 커밋으로 엽니다.

0.9.25 그래프를 만든 묶음([`../build/head-context/`](../build/head-context/))을 「새 판을 낼 때의 차례」대로 다시 돌렸습니다. 0.9.26은 Codex 훅 재신뢰를 줄인 판입니다. Codex 전용 마켓 파일(`.agents/plugins/marketplace.json`)이 생성 사본 `packages/context-codex/`를 가리켜, Codex가 보지 않는 변경만 있는 판에서는 Codex 폴더(곧 Codex의 훅 신뢰)가 그대로입니다('Codex 판만 갱신'). Codex 시작 훅 다섯이 한 명령 `codex-hook.mjs start`가 되어 Codex 훅이 7개에서 3개가 됐습니다. 시작 훅이 돌지 않은 대화의 도구 호출은 Codex app-server의 hooks/list로 이 플러그인 훅의 상태를 읽어 네 가지 안내(업데이트 뒤 다시 신뢰 / 처음 설치 / 신뢰됨 — 새 대화 / 판정 못 함)를 돌려줍니다. 도구 서버 판(`core/mcp.mjs` VERSION)은 있는 매니페스트(`.claude-plugin` → `.codex-plugin`)에서 읽습니다.

- **코드**: head-agent-core commit `f147263`(head-context 0.9.26, Codex 폴더 다시 만든 커밋. `packages/context`는 a863847과 같음)에서 스크립트로 처음부터 다시 뽑았습니다. 같은 commit이면 몇 번을 만들어도 결과가 같습니다(sqlite sha256 `9d07b0ef…`, 세 번 같음). 0.9.25에 견주어 노드 53개가 더해지고 7개가 없어졌습니다. 기능: Codex SessionStart 다섯 칸 기능(`hook:codex:SessionStart:core`·`instructions`·`session`·`context`·`recovery`)이 기능 하나 `hook:codex:SessionStart:start`가 됐고(기능은 hooks/codex-hooks.json 명령 하나에 하나), 생성기 `cli:build-codex`가 더해졌습니다. 코드: `hosts/codex/trust.mjs` 16개, `scripts/build-codex.mjs` 24개, `hosts/codex/hook.mjs`의 `START_PARTS`·`failed`·`startPart`·`startState`·`startState.shared`, `core/mcp.mjs#manifest`; `register.mjs#UNREGISTERED`는 없어졌습니다(줄이 밀려 `serveCodex.options.live@66`은 `@67`로 바뀜). 바깥 칸 3개를 더했습니다: 「Codex app-server(훅 신뢰 상태 hooks/list)」(trust.mjs `hookTrust`가 `codex app-server` 프로세스를 띄움), 생성기가 쓰는 「Codex 설치 폴더(packages/context-codex)·원본 기록」과 「git 저장소(원본 커밋 트리)」. trust.mjs `seenBefore`는 「Codex 플러그인 데이터 폴더(대화 등록)」를 읽습니다. 빌드 규칙(`build_graph.py`): Codex SessionStart 범위를 `start` 분기로 바꾸고(칸 이름 인자 갈래는 Codex가 돌리지 않아 뺌), 주입 둘(`serve`의 `unknownProject(request)` → `trust.mjs#remembered`, `startPart`의 `s.shared()` → `startState.shared`)과 저장소 메서드 손 연결(`startPart`가 구조 분해로 받은 `store.start·parts·locate·recovery·connection`)을 더했습니다. 손 연결 전에는 실행 대조(`runs/coverage.json`)에서 Codex start가 실제로 돈 15개 정의(`sessions.start` 등)가 그래프 범위 밖이었고, 더한 뒤 0개입니다. 시험 도우미 `scripts/codex-tree.mjs`는 시험 파일처럼 뺐습니다(`extract_js.mjs`).
- **유저가 받는 글**: 플러그인을 임시 폴더에 설치하고 tool과 hook을 돌려 받은 출력 437건에서 가져왔습니다. 0.9.25의 412건은 번호 그대로 다시 돌렸고, 그중 402건이 0.9.25 기록과 같습니다. 다른 10건(R78·R94~R102)은 모두 Codex 등록 안 된 대화의 도구 결과가 새 문구(판정 못 함 — 이 설치에서 훅이 돈 적 있음)가 된 것입니다. 실행은 PATH 맨 앞에 가짜 `codex`(app-server 대역)를 두어 실제 Codex를 부르지 않고 결정적으로 돕니다. 0.9.26 동작을 보는 실행 R413~R437을 뒤에 더했습니다: Codex `start` 한 명령(시작 파일 session·branch R413, 압축 R414 — 복원 블록이 끝, 재개 R415 — 빈 출력, 시작 파일 previous R416·R417, 옛 Node R418, 칸 실패 R419 — session·context 자리에 한 줄씩), 등록 안 된 대화의 도구 결과(3 modified R420, 같은 서버 60초 기억 R421, 6 modified + 1 untrusted R422, 3 untrusted R423, 3 trusted R424, 섞임·JSON-RPC error·곧 끝남·PATH에 codex 없음 R425~R428, 가짜 app-server가 받은 CODEX_HOME·cwd R429, threads 없는 다른 설치 R430, 원본 폴더 서버 R431·R432), 임시 git 저장소의 생성기(`--from HEAD` 46개 파일 R433·R434, `--check` R435, 같은 원본 다시 만들기 거절 R436, 사용법 R437). 같은 실행 스크립트를 0.9.25 코드(`c781863`)에 돌리면 437건 중 32건이 다르고, 모두 위 R78·R94~R102와 새 실행의 0.9.26 동작 차이입니다.
- **유저가 받는 글의 설명과 규칙**: 정책 `pol.codex-start-one-hook`(한 명령·칸 차례·한 출력·칸 실패 한 줄)을 더했습니다. `pol.codex-needs-hook-trust`(네 문구와 판정 규칙)를 다시 썼고, `pol.codex-start-file`·`pol.start-file-previous`·`pol.compact-recovery`·`pol.recent-after-compact-clear`·`pol.old-node-keeps-serving`·`pol.hook-failure-says`를 고쳤으며, Codex 시작 칸을 지키던 정책 9개는 이제 `hook:codex:SessionStart:start`를 지킵니다. 출력설계서는 ERR-03을 네 문구(요소 #4~#7)로 다시 썼고, STA-01#3(Codex 한 출력의 차례), ERR-04#1(Codex 칸 실패 한 줄), STA-05·ERR-05의 상태를 고쳤으며, 내는 기능 줄의 Codex 칸 기능을 `start`로 바꿨습니다. 유저 활동 `ua.first-run`(Codex 네 안내)과 저니 2단계를 고쳤습니다. 절은 37, 규칙은 89, 기능은 36입니다.
- **검수**: 별도 독립 검수는 하지 않았습니다(HEAD가 병합 전에 재확인). 세 번 빌드 sha256 일치(커밋한 파일과도), `problems 0`, 검사 목록(B-5 29 그대로, 출력 없는 기능 4 → 5: `cli:build-codex`), 그래프 비교(`compare_sqlite.py`), 실행 비교(0.9.25 기록, 같은 스크립트로 0.9.25·0.9.26 코드), 실행 대조(Codex start 범위 밖 실행 0)로 확인했습니다.

같은 방법으로 내 앱의 그래프를 만들려면 [`../build/`](../build/)를 봅니다. 그래프에 무엇을 담는지(정의)와 어떤 차례로 만드는지(순서)가 있습니다. 이 그래프를 만든 스크립트·문서·실행 기록은 [`../build/head-context/`](../build/head-context/)에 있고, 플러그인 새 판을 낼 때 그곳의 차례로 다시 만듭니다.

## 알아 둘 것

- 0.9.26 기준입니다. 그 뒤에 바뀐 코드는 들어 있지 않습니다. 0.9.21 그래프는 독립 검수를 반영했고 재확인을 통과했습니다. 0.9.23은 지운 것만, 0.9.24는 바뀐 컴팩트 동작만, 0.9.25는 시작 파일 previous·Codex 시작 파일·「최근 경과」만, 0.9.26은 Codex 시작 훅 한 명령·등록 안 된 대화의 네 안내·생성기만 비교로 확인했습니다.
- 0.9.26 Codex 훅 상태는 실제 Codex가 아니라 가짜 app-server(hooks/list 답을 파일로 정함)로 본 것입니다. 실제 codex-cli 0.166 app-server로 본 것은 구현 실측(`2026-12-09-codex-재신뢰/구현결과.md` 5·9.4절)입니다. 3초 무응답 갈래는 실행 기록에 없고 코드·시험으로만 이었습니다. 생성기는 원본만 담은 임시 git 저장소에서 돌렸습니다(실제 저장소의 `source.json` 커밋 a863847이 아니라 그 저장소의 커밋이지만 `packages/context` tree는 같은 402aa16).
- 0.9.25 클라이언트 /clear는 모바일챗 없이 시작 파일을 실행 스크립트가 직접 써서 본 것입니다. Codex rollout은 Codex 앱이 쓴 실제 파일이 아니라 `item_completed`·`compacted` 꼴로 만든 파일입니다. Codex `source: clear` 시작과 `HEAD_CONTEXT_SESSION`이 시작 파일보다 먼저인 갈래는 실행 기록에 없고 코드로만 이었습니다.
- 0.9.24의 연결 판단 실패 갈래(Claude PreCompact·Antigravity `/compact` 실패 → 지시 없음, Claude recent 실패 → 원문 넣음)는 실행 기록에 없습니다. 색인 잠금 같은 실패를 일으키지 않았고, 코드로만 이었습니다. Claude·Codex·Antigravity 자동 컴팩트는 수동 압축과 같은 훅 입력으로 대표했습니다.
- 0.9.22에서 start-job 스킬에 더한 글(3절 끝 「착수 성격을 가른다」, 4절 맡길 때 원천 자료 열람)은 출력설계서 SRV-03에 아직 들어 있지 않습니다.
- Codex·Antigravity 쪽은 실제 앱으로 써 보지 않았습니다. 출력은 앱 없이 훅과 도구 서버를 직접 돌려 받았습니다. Antigravity 깨우기의 `started`는 ACP 쪽은 실행 기록에 없고, 터미널 쪽은 가짜 agy 프로세스로 본 것입니다(실제 터미널 agy 확인은 0.9.18 실제 확인). Antigravity /clear 이어받기(R342)도 이름이 agy인 대역 프로세스 아래에서 본 것입니다. Windows 등록(R345~R350)은 Windows 없이 부모 사슬 출력과 windows 플랫폼을 주입해 본 것이고, R345~R349의 출력 줄은 주입 드라이버가 registerWake와 같은 조건으로 만든 것입니다. 실제 Windows 확인(agy 1.5.24)에서 샌드박스 안 등록과 왕복은 0e31f4c(부모 사슬 pid만 대조)로 했고, 963961f의 시작 시각 대조는 샌드박스 밖 Windows 실행과 시험으로만 확인했습니다.
- `code:core/platform.mjs#refreshWindowsProcesses`에서 나가는 연결이 없습니다. `windowsProcess.refresh()`처럼 함수에 붙인 속성을 부르는 호출은 추출기가 잇지 못합니다(실제로는 `windowsProcessReader.list`를 부름). 지금은 processBirth·processOf 길로 같은 기능에 닿아 impact 결과는 같지만, 이 꼴의 호출은 그래프에 연결이 빠질 수 있습니다. research 스킬 본문은 앱이 파일을 그대로 싣는 글이라 실행 기록이 없고, 그 출력 부분은 스킬 파일 글로 적었습니다.
- 유저가 하는 일(처음 쓰는 사람 시험)은 0.9.5에서 한 것입니다.
- 그래프는 찾아가는 지도입니다. 최종 답은 그래프가 가리킨 코드와 글을 읽고 냅니다.
