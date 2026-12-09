# head-context 0.9.26 제품 그래프 — LLM용 조회 안내

이 그래프는 head-context 플러그인(head-agent-core commit `f147263`, `packages/context`)을 노드와 연결로 기록한 인덱스다. 새 애드온 `packages/method`(head-method)는 들어 있지 않다. 0.9.21 그래프는 독립 검수를 반영했고 재확인을 통과했다. 0.9.23은 OpenCode용 코드(`hosts/opencode/`)를 지운 판이고, 지운 것만 앞 판 그래프·실행 출력과 비교해 확인했다. 0.9.24는 작업 세션에 연결되지 않은 대화의 컴팩트(포인터 지시·복원 블록·최근 대화 원문을 넣지 않음)만 바뀐 판이다. 0.9.25는 시작 파일 `previous`(Antigravity·Codex가 클라이언트의 /clear를 Claude /clear처럼 이어받음), Codex 시작 파일(`codex-<thread ID>.json`), 복원 블록 「2. 최근 경과」 단계가 바뀐 판이다. 0.9.26은 Codex 시작 훅 다섯이 한 명령 `start`가 되고(기능 `hook:codex:SessionStart:start` 하나, Codex 훅 3개), 시작 훅이 돌지 않은 Codex 대화의 도구 결과가 Codex app-server hooks/list로 읽은 훅 상태대로 네 가지(ERR-03 #4~#7)가 되고, Codex 설치 폴더 생성기(`cli:build-codex`)가 생긴 판이다. 세 판 모두 그 차이만 앞 판과 비교해 확인했다(별도 독립 검수 없음). 이 판에서 Codex에 배포된 것은 Codex 판 0.9.26(원본 a863847 — `packages/context` tree 402aa16, f147263과 같음)이다. Codex 사용자의 문제를 볼 때 Codex 판이 이 그래프의 판과 다르면 그 원본 커밋을 연다. 물음을 받으면 그래프로 볼 곳을 좁히고, 그래프가 가리킨 원문을 읽은 뒤 답한다.

## 시작

이 파일이 있는 폴더에서 실행한다. Python 3 표준 라이브러리만 쓰고, 읽기만 한다.

```
python3 hc_graph.py overview
```

노드 종류별 수, 출력 부분 묶음, 유저 활동 목록, 기능 목록이 나온다. 처음 한 번 보고 물음에 맞는 명령으로 내려간다.

## 노드 종류

이 플러그인에는 그림으로 된 화면이 없다. 기능 하나의 출력은 그 기능이 한 번 돌려주는 응답 하나다(상태마다 꼴이 달라도 하나). 그 출력에 담기는 글 덩어리 하나가 "출력 부분"이고, 여러 기능의 출력에 같이 담기기도 한다. 유저는 사람이거나 그 사람이 쓰는 AI agent다.

| 종류 | 이 그래프에서 무엇인가 | ID 예 |
|---|---|---|
| 제품코어 | 이 플러그인이 무엇이고 누구를 위한 것인가 | `product:head-context` |
| 유저 활동 | 유저가 한 가지 일로 받아들이는 활동과 그 차례 | `ua.record` |
| 출력 부분 | 기능의 출력에 담기는 글 덩어리 하나(tool 결과 본문, hook이 넣는 글, 오류 한 줄, 공통 머리 등). 안의 내용은 원문 글로 들어 있다 | `TOL-03` |
| 기능 | 앱이 부르는 입구 하나: MCP tool, hook, CLI 명령, MCP 요청, skill | `tool:save`, `hook:claude:SessionStart:recent`, `hook:antigravity:PreInvocation`, `tool:send@antigravity`(앱마다 처리 코드가 다른 앱 도구는 `<도구>@<앱>`) |
| 정책 | 조건 / 주체 / 행위로 쓴 규칙 하나 | `pol.close-needs-recap` |
| 코드 | 파일·함수·메서드 등 이름 있는 코드 | `code:core/sessions.mjs#sessions.save` |
| 데이터 | 코드가 읽고 쓰는 파일·환경 변수 | `data:env:HEAD_CONTEXT_PERSON` |
| DB | 플러그인이 쓰는 SQLite 색인의 테이블과 컬럼 | `db:nodes.id` |
| 외부 연결 | 코드가 플러그인 밖을 부르는 곳(소켓, 프로세스 표 등) | `ext:Claude 수신함 소켓` |

## 물음에 맞는 명령

| 물음 | 명령 |
|---|---|
| 이 기능을 고치려면 어디를 보나 | `feature tool:save` — 처리 코드에서 call·callback·framework-invoked로 닿는 코드 트리, 줄마다 읽고 쓰는 것 |
| 이 코드를 바꾸면 무엇이 걸리나 | `impact sessions.closeBranch` — 그 코드에 닿는 기능과 그 기능의 출력 부분·정책 |
| 유저가 이 일을 할 때 무엇이 어떻게 도나 | `user ua.resume` — 유저 활동 → 출력 부분 → 기능 → 처리 코드 → 데이터 |
| 이 출력 부분은 무엇이고 어느 기능의 출력에 담기나 | `output STA-04` — 담는 기능, 표시 정책과, 출력설계서 글이 이름으로 가리킨 처리 정책(그 정책을 지키는 기능과 함께)도 보인다 |
| 무엇이 정해져 있는지 한 번에 | `checks` — 어느 기능에서도 닿지 않는 코드, 정합성 검사 목록 |
| 이 동작은 정해 둔 규칙인가 | `policy <정책 ID>`, 또는 `find <낱말> --type 정책` — 처리 정책은 지키는 기능과, 그 정책을 글로 가리키는 출력 부분을 보인다 |
| 이름만 알 때 | `find 압축` (`--type '출력 부분'`처럼 좁힐 수 있다) |
| 노드 하나의 속성과 연결 전부 | `show TOL-03` |
| 원문 읽기 | `source <ID>` — 문서 노드는 원문 글, 코드 노드는 파일·줄. `--repo <head-agent-core>/packages/context`를 주면 그 줄을 보인다 |
| 직접 SQL | `schema`로 테이블 꼴을 보고 `sql "SELECT …"` (읽기 전용) |

코드 노드는 ID, `code:`를 뗀 꼴, 함수 이름, 한정 이름 어느 것으로 줘도 된다. 이름이 겹치면 후보를 보이고 멈춘다. 결과는 글로만 나온다. 표로 받으려면 `sql "SELECT …"`를 쓴다.

## 답하는 법

1. 그래프로 관련 노드와 파일·줄을 찾는다.
2. 그 원문을 읽는다. 코드는 `git -C <head-agent-core> show f147263:packages/context/<파일>`로 읽는다. 작업 트리가 다른 판이면 줄 번호가 어긋난다.
3. 원문을 읽은 뒤에 답한다. 그래프는 찾아가는 지도이고, 지금 동작을 정하는 것은 원문이다.
4. 그래프에서 아무것도 나오지 않아도 그것이 없다는 뜻은 아니다. 원문을 직접 찾는다.

## 연결의 근거

- 코드끼리의 연결은 스크립트가 구문 트리와 TypeScript 타입 검사기로 뽑았다. 따라가는 종류는 call(부름), callback(함수를 값으로 넘김), framework-invoked(경로로 실행)다.
- 기능 → 출력 부분은 출력설계서 절의 `내는 기능` 줄을 그대로 읽어 이었다(근거 `출력설계서 내는 기능`). 이 줄은 실제 출력(`원문:`의 R번호)과 코드로 확인해 적었다. 공통 영역 부분(CMN)에 이 줄이 없으면, 그 부분을 공통 영역으로 둔 부분의 기능을 물려받는다(근거 `공통 영역: …`).
- 유저 활동의 `실제와 다름` 줄은 정해 둔 규칙을 시험 한 번에서 agent가 어긴 사실이다. 경향이 아니다. `관찰` 줄은 규칙 위반이 아닌 사실이다.

## 한계

- `impact`에 나오는 출력 부분은 그 기능의 출력에 담기는 부분 전부다. 그 코드를 바꿀 때 실제로 바뀌는 부분은 출력 부분의 그리는 코드와 코드 가지를 읽어 정한다.
- skill 본문(start-job, research)은 앱이 `skills/<이름>/SKILL.md`를 그대로 싣는 글이라 실행 기록이 없다. 그 출력 부분(SRV-03·SRV-04)은 스킬 파일 글로 적었다. 지키는지는 코드가 검사하지 않는다. 0.9.22에서 start-job에 더한 글(3절 끝 「착수 성격을 가른다」, 4절 맡길 때 원천 자료 열람)은 SRV-03에 아직 없다. 지금 글은 `skills/start-job/SKILL.md`에서 읽는다.
- 플러그인이 따로 띄우는 스크립트 안으로는 따라가지 않는다. 그 자리에서 "경계에서 멈춤"을 보인다. 0.9.26 trust.mjs가 띄우는 `codex app-server`는 외부 연결 「Codex app-server(훅 신뢰 상태 hooks/list)」로 보인다.
- Codex 시작 훅(`hook:codex:SessionStart:start`)은 기능 하나다. 어느 칸(core·instructions·session·context·recovery)의 코드인지는 `code:hosts/codex/hook.mjs#startPart` 안의 `name ===` 분기 줄로 본다. 칸 하나를 바꿔도 impact는 start 기능 전체의 출력 부분을 후보로 보인다. `startPart`가 구조 분해로 받은 저장소의 메서드(`store.start` 등)는 빌드가 손으로 이었다(build_graph.py STORE_OF).
- `cli:build-codex`는 배포 때 유지보수자가 돌리는 생성기다. 대화에서 돌지 않고, 출력 부분이 없다.
- 함수에 붙인 속성을 부르는 호출(예: `windowsProcess.refresh()` → `windowsProcessReader.list`)은 추출기가 잇지 못한다. 그래서 `refreshWindowsProcesses`에서 나가는 연결이 없다. 지금은 processBirth·processOf 길로 같은 기능에 닿아 impact 결과는 같다.
- 값을 읽기만 하는 참조(상수 읽기 등)는 잇지 않았다. 상수를 바꿨을 때의 영향은 `find`나 원문 검색으로 찾는다.
- 유저 활동은 0.9.5 때 Claude Code로 실제로 써 보고 썼고, 0.9.10·0.9.15·0.9.17·0.9.18·0.9.19·0.9.20·0.9.21·0.9.23·0.9.24·0.9.25·0.9.26에서는 다시 써 보지 않았다(뒤 판에서 바뀐 것은 해당 줄에 적었다). Codex 쪽은 실제 앱 없이 훅·도구 서버를 직접 돌린 출력과 코드로 썼다.
- Antigravity 쪽(0.9.11~)도 실제 agy 없이 훅(`scripts/antigravity-hook.mjs`)과 도구 서버를 agy가 주는 꼴의 입력으로 직접 돌린 출력(R157~R230)과 코드로 썼다. 서브에이전트는 실측(agy 1.5.13의 `invoke_subagent` self·research)에서 본 입력 꼴만 따랐다. ACP 깨우기가 `started`를 돌려주는 경우는 실제 ACP 프로세스가 있어야 해서 run에 없다. 그 연결은 코드와 시험으로만 이었다. 터미널 깨우기의 `started`(R271~R273)는 가짜 agy 프로세스로 본 것이다. 0.9.21 Windows 등록(R345~R350)은 Windows 없이 부모 사슬 PowerShell 출력과 windows 플랫폼을 주입해 본 것이고, R345~R349의 출력 줄은 주입 드라이버가 registerWake와 같은 조건으로 만든 것이다. 실제 Windows 확인은 head-core 작업 세션의 2026-12-02-agy-윈도우-깨우기/실측-1차.md다: 샌드박스 안 등록과 왕복은 0e31f4c(부모 사슬 pid만 대조)로 했고, 963961f의 시작 시각 대조는 샌드박스 밖 Windows 실행과 시험으로만 확인했다.
- Antigravity의 깨우기 신호(loopback `SendAgentMessage`)와 서브에이전트 판정(agy 대화 폴더의 부모 메시지)은 agy의 공개되지 않은 내부 통로·파일에 기댄다. agy가 꼴을 바꾸면 깨우기는 `queued`로, 서브에이전트는 사람 대화로 다뤄진다. 0.9.18 터미널 깨우기는 여기에 셋을 더 기댄다: agy가 모델 셸에만 넘기는 LS 주소·열쇠 환경 변수, agy 내부 잠금 파일(`~/.gemini/antigravity-cli/presence/<ID>.lock`)을 그 pid가 열어 두었는지(Linux `/proc/<pid>/fd`, Mac `lsof`, Windows 내장 Restart Manager — Mac 미확인), 도구 전 훅의 `auto_approve`. 깨우기 열쇠 기록과 잠금 파일 자리는 홈 아래 고정이라 agy를 다른 데이터 폴더로 띄우면 늘 `queued`다. 도구 전 훅이 뜨지 못하거나 10초를 넘기면 agy가 그 셸 명령을 거절한다(1.5.15·1.5.24 Linux 측정. 0.9.21부터 훅 명령은 상대 경로이고 셸 대체 `|| echo`가 없다. agy 1.5.24는 훅을 플러그인 폴더에서 돌리고(Linux·Windows), Windows에서는 셸 없이 돈다. 1.5.13 Linux는 sh -c로 띄웠다). Windows 등록 명령은 agy의 샌드박스에서 부모 사슬과 매 턴 훅이 남긴 요청 표식으로 agy를 찾는다(시작 시각을 못 읽는 agy 고리는 pid만으로 센다).
- Antigravity 등록 파일(`${PLUGIN_DATA}/conversations/<ID>.json`, 칸 `cwd`·`checkpoint`·`parent`)은 그래프에 데이터 칸이 없다. 읽기·쓰기가 공용 도우미(readLoose·atomicJSON)만 거쳐 「.head/ 상태·기록·색인 파일」로 보인다. 위 공용 도우미 줄과 같은 한계다.
- 전역 `fetch`는 추출기가 접근 사실로 잡지 않는다. Antigravity language server로 가는 외부 연결 둘(ACP·터미널 신호)은 빌드가 손으로 이었다(build_graph.py MANUAL_OUTSIDE).
- 깨우기 열쇠 기록을 '없을 때만 만들기'(`openSync` 'wx')는 빌드의 API 표에서 읽기로 분류된다(claimAsk의 read 연결). 같은 함수의 write 연결(mkdirSync·writeSync)이 따로 있다.
- `실행 R번호`는 0.9.26 실행 기록 번호다. R1~R412는 0.9.25와 같은 번호이고, R1~R374는 0.9.24와 같은 번호다(R1~R355는 0.9.23과도 같다). 0.9.21 실행 기록에서 OpenCode 훅을 직접 부른 2건(옛 R155·R156)을 빼, 옛 R157 뒤 번호가 모두 2씩 당겨졌다. R112까지는 0.9.5와 같은 차례의 실행이다. R113~R139는 0.9.6~0.9.10에서 바뀐 동작, R140~R156은 0.9.10 독립 검수가 짚은 출력, R157~R230는 Antigravity(0.9.11~0.9.15, 서브에이전트 포함)를 보려고 더한 실행이다(R219~R230는 독립 검수가 짚은 출력: 등록 안 된 대화의 도구 10개, 편지함 폴더를 읽을 수 없는 Antigravity·Codex). R231~R253는 0.9.16·0.9.17 변경(컴팩트 뒤 먼저 할 것, Claude 프로그램 실행의 연결 안 됨 안내 없음, 짧은 말의 said, 작업 세션 머리 자르기)을 보려고 더한 실행이다. R244은 출력이 아니라 presence를 읽은 측정값이다. R254~R297는 0.9.18 터미널 깨우기를 이름이 agy인 가짜 node 프로세스로 본 실행이다(실제 agy가 아니다. 실제 터미널 agy는 0.9.18 실제 확인 1~8). R298~R312는 0.9.19 첫 실행의 방법론 애드온 단계(세 앱의 setup `method_on`, 단계를 끝낸 뒤의 시작 훅, JSON 객체가 아닌 설정 파일, `never_ask step=method`)를 보려고 더한 실행이다(R298·R300·R303·R308·R310·R312는 설정 파일과 `.head/config.json`을 읽은 측정값). R313~R344은 0.9.20 「이 대화가 남긴 기록」 지도(연결 안 된 대화의 압축 R344 포함, 두 Claude 대화의 번갈아 저장과 옛 기록, Claude 압축·/clear·사슬, Codex 압축, Antigravity 압축과 터미널 /clear 이어받기)를 보려고 더한 실행이다(R342는 이름이 agy인 대역 node 프로세스 아래에서 돈다). R345~R355은 0.9.21 변경을 보려고 더한 실행이다: Windows 등록(R345~R349, 등록 명령의 Windows 줄 askedOwner(windowsAncestors)를 PowerShell 출력 주입으로 — 표식 있는 agy, 셸 pid의 옛 표식 건너뜀, 표식 없음·둘·사슬 조회 실패), Windows 등록 명령 글과 도구 전 훅 판정(R350, windows 플랫폼 주입), 설치본 hooks.json 세 명령 글(R351, 측정값)과 그 글을 셸 없이 플러그인 폴더에서 그대로 돌린 훅(R352~R355). R356~R374은 0.9.24 변경(작업 세션에 연결되지 않은 대화의 컴팩트)을 보려고 더한 실행이다: 연결 안 된 Claude 대화의 PreCompact와 압축 뒤 출력(R356~R362), /clear 앞 대화의 작업 세션이 있을 때(R365, 대조)와 지운 뒤(R366~R368), 연결 안 된 Codex 대화의 압축 뒤(R369~R371), 연결 안 된 Antigravity 대화의 `/compact`와 새 CHECKPOINT 뒤 복원(R372~R374). R344(연결 안 된 Claude 대화의 압축 뒤 recovery)는 0.9.24부터 빈 출력이다. R375~R412은 0.9.25 변경을 보려고 더한 실행이다: 작업 세션 cleardemo·작업 브랜치 clear-job 준비(R375~R377), Antigravity 시작 파일 session·branch(R378)와 previous만(R380, 클라이언트 /clear), session·branch와 previous(R383, 앞 대화 자리가 먼저), 자리 없는 previous(R385), branch만 있는 잘못된 파일(R386), 시작 파일 폴더와 연결 기록을 읽은 측정값(R381·R382·R384·R387), Codex 앞 대화 X7의 메인 저장과 rollout(R388~R391), 시작 파일 previous로 다섯 칸(R392~R396)과 그 뒤 측정값(R397·R398), recovery를 먼저 돌린 대화(R399~R402), previous 없는 session·branch와 하루 지난 codex 파일 정리(R403~R405), 잘못된 파일(R406~R408), Codex 압축 뒤 메인(R409), Claude /clear 작업 브랜치(R410~R412). R397·R398·R402·R405는 시작 파일 폴더·연결 기록을 읽은 측정값이다. Codex rollout은 `item_completed`·`compacted` 꼴로 만든 파일이다. R413~R437은 0.9.26 변경을 보려고 더한 실행이다: Codex 시작 훅 한 명령 `start`(시작 파일 session·branch R413, 압축 R414, 재개 R415, 시작 파일 previous R416과 연결 기록 R417, 옛 Node R418, 연결 기록 폴더가 파일이라 session·context 칸이 실패 R419), 등록 안 된 Codex 대화의 도구 결과(가짜 `codex` app-server가 `<CODEX_HOME>/fake-hooks.json`대로 답함: 3 modified R420, 같은 서버 60초 기억 R421, 6 modified + 1 untrusted R422, 3 untrusted R423, 3 trusted R424, 섞임 R425, JSON-RPC error R426, 곧 끝남 R427, PATH에 codex 없음 R428, threads 없는 다른 설치 R430, 원본 폴더에서 띄운 서버 R431, 가짜가 받은 실행 측정값 R429·R432), 임시 git 저장소에서 Codex 설치 폴더 생성기(`--from HEAD` R433·측정값 R434, `--check` R435, 같은 원본 거절 R436, 사용법 R437). 실행은 PATH 맨 앞의 가짜 `codex`로 돌아 실제 Codex를 부르지 않는다. R78·R94~R102도 이 가짜 아래의 0.9.26 문구(판정 못 함)다. R190는 세 도구 서버의 serverInfo 판이 plugin.json 판과 같은지 기록한다.
- 데이터(`data:…`) 연결은 파일 시스템 호출이 든 자리로 대상을 정한다. 한 파일 안에서 대상이 다르면 줄 단위로 나눴고(project.mjs), 호스트 대화 기록 끝을 읽는 도우미(readTail)는 부르는 쪽에 이었다. 여러 곳에 쓰는 공용 도우미(atomicText·atomicJSON·optionalRead·locked)는 나누지 않아, 설정 파일이나 CLAUDE.md에 쓰는 것도 `.head/` 데이터로 보인다.
- `source --repo`는 준 폴더의 파일이 그래프를 만든 커밋의 파일과 다르면 그렇다고 알린다. 그때 줄 번호는 믿지 말고 `git show f147263:…`로 읽는다.
