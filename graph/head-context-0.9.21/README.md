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
| `head-context-0.9.21.sqlite` | 그래프 (노드 854, 연결 2,350) |
| `hc_graph.py` | 조회 스크립트 (Python 3 표준 라이브러리만, 읽기 전용) |

## 어떻게 만들었나

0.9.20 그래프를 만든 묶음([`../build/head-context/`](../build/head-context/))을 「새 판을 낼 때의 차례」대로 다시 돌렸습니다. 0.9.21(Windows 터미널 agy 깨우기 등록·지금 화면 대화 판정·프로세스 식별, Antigravity 훅 명령의 상대 경로와 `|| echo` 대체 제거)을 넣었습니다.

- **코드**: head-agent-core commit `963961f`(head-context 0.9.21)에서 스크립트로 처음부터 다시 뽑았습니다. 같은 commit이면 몇 번을 만들어도 결과가 같습니다(sqlite sha256 `2deb3e58…`, 두 번 같음, 한 번에 1.5초). 새 코드 14개(`core/platform.mjs`의 windowsProcessReader·windowsAncestors 등, `wake-key.mjs`의 askedOwner·keyGone·windowsHoldsLock 등)가 늘고 windowsTable 하나가 빠졌습니다. `purposes.json`에서 askedOwner를 프로세스 표 칸에서 빼고(깨우기 열쇠 기록만 읽음) 프로세스 표·깨우기 열쇠 기록 칸 설명에 Windows 읽는 법을 적었습니다.
- **유저가 받는 글**: 플러그인을 임시 폴더에 설치하고 tool과 hook을 돌려 받은 출력 357건에서 가져왔습니다. 0.9.20 때와 같은 346건 뒤에 0.9.21 변경을 보는 11건(R347~R357)을 더했습니다: Windows 등록 명령의 줄 askedOwner(windowsAncestors)를 PowerShell 출력 주입으로 돌려 표식 있는 agy 고리에 등록됨(R347), 셸 pid에 남은 끝난 agy의 옛 표식은 건너뜀(R348), 표식 없음·같은 고리에 둘·사슬 조회 실패는 못 찾음(R349~R351), Windows 플러그인 폴더 꼴별 등록 명령 글과 도구 전 훅 판정(R352), 설치본 hooks.json 세 명령 글이 상대 경로이고 `${PLUGIN_ROOT}`·`||`가 없음(R353), 그 글을 셸 없이 플러그인 폴더에서 그대로 돌린 SessionStart·PreInvocation·PreToolUse(R354~R357). 앞 346건 중 343건이 글자까지 같습니다. 다른 3건 가운데 R272(hooks.json 명령 글, 진입 스크립트 없음)는 0.9.21 변경 때문입니다: allow 대신 훅 실패(종료 1, 출력 없음)가 됩니다. 바뀐 것은 둘입니다. 코드에서 hooks.json PreToolUse 명령의 `|| echo` 대체가 빠지고 상대 경로가 됐고, run_a.py(0e31f4c)가 그 글을 `sh -c` 대신 agy처럼 셸 없이 플러그인 폴더(cwd)에서 돌리게 바뀌었습니다. 둘 중 하나만 바뀌어도 새 명령 글로는 훅이 실패합니다. 나머지 R20·R107은 할 일에 찍히는 실행 날짜입니다.
- **유저가 받는 글의 설명과 규칙**: 출력설계서는 ERR-04(도구 전 훅 실패 — 셸 대체 없음), MSG-03(Windows 등록 명령 글), CLI-02(Windows 원문과 '찾지 못함' 경우), TOL-13·MSG-02(Windows 터미널 `started`)를 고쳤습니다. 절 수(38)와 `내는 기능` 줄(154)은 그대로입니다. 규칙 수는 86 그대로이고, pol.agy-owner-pid(Windows 부모 사슬·요청 표식·대소문자), pol.agy-wake-register-approve(Windows 폴더 꼴과 명령 글), pol.agy-wake-register-ask(같은 폴더 꼴), pol.agy-wake-key-record(임시 파일 정리), pol.agy-wake-key-prune(시작 시각을 못 읽으면 남김), pol.agy-wake-owner(Windows 새로 읽기·Restart Manager·Linux·Windows 확인), pol.agy-alive(Windows 시작 식별값), pol.hook-failure-says(R272 근거)를 고쳤습니다. pol.agy-wake-register-approve와 PreToolUse 기능 한 줄은 0e31f4c에서 이미 고쳐져 있었습니다. 기능은 42 그대로이고 cli:antigravity-wake-register 한 줄에 Windows 찾는 법을 더했습니다.
- **유저가 하는 일**: 메시지 보내기(`ua.message`)에 0.9.21 관찰 한 줄(Windows는 주입 실행, 실제 확인은 Windows 실측 기록)을 더했습니다. 써 보지는 않았습니다.
- **검수**: 독립 검수 반영, 재확인 통과(f08ec93, 같은 검수 파일의 「재확인(f08ec93)」 절: approve, L3은 한계로 받아들임). 독립 검수(head-core 작업 세션 2026-12-05-0.9.21-그래프-검수.md, 91a728d 대상)의 지적 M1(Windows 등록 실측 범위: 0e31f4c와 963961f 구분), L1(훅 실행 방식의 판·OS 범위), L2(R347~R351 출력 줄의 출처), L4(R272 이유 둘)를 고쳤고, L3(refreshWindowsProcesses에서 나가는 연결 없음)은 빌드 규칙을 바꿔야 해서 아래 '알아 둘 것'에 한계로 적었습니다.

같은 방법으로 내 앱의 그래프를 만들려면 [`../build/`](../build/)를 봅니다. 그래프에 무엇을 담는지(정의)와 어떤 차례로 만드는지(순서)가 있습니다. 이 그래프를 만든 스크립트·문서·실행 기록은 [`../build/head-context/`](../build/head-context/)에 있고, 플러그인 새 판을 낼 때 그곳의 차례로 다시 만듭니다.

## 알아 둘 것

- 0.9.21 기준입니다. 그 뒤에 바뀐 코드는 들어 있지 않습니다. 독립 검수를 반영했고 재확인을 통과했습니다.
- Codex·OpenCode·Antigravity 쪽은 실제 앱으로 써 보지 않았습니다. Codex·Antigravity 쪽 출력은 앱 없이 훅과 도구 서버를 직접 돌려 받았고, OpenCode 쪽은 플러그인의 훅 함수를 직접 불러 받았습니다. Antigravity 깨우기의 `started`는 ACP 쪽은 실행 기록에 없고, 터미널 쪽은 가짜 agy 프로세스로 본 것입니다(실제 터미널 agy 확인은 0.9.18 실제 확인). Antigravity /clear 이어받기(R344)도 이름이 agy인 대역 프로세스 아래에서 본 것입니다. Windows 등록(R347~R352)은 Windows 없이 부모 사슬 출력과 windows 플랫폼을 주입해 본 것이고, R347~R351의 출력 줄은 주입 드라이버가 registerWake와 같은 조건으로 만든 것입니다. 실제 Windows 확인(agy 1.5.24)에서 샌드박스 안 등록과 왕복은 0e31f4c(부모 사슬 pid만 대조)로 했고, 963961f의 시작 시각 대조는 샌드박스 밖 Windows 실행과 시험으로만 확인했습니다.
- `code:core/platform.mjs#refreshWindowsProcesses`에서 나가는 연결이 없습니다. `windowsProcess.refresh()`처럼 함수에 붙인 속성을 부르는 호출은 추출기가 잇지 못합니다(실제로는 `windowsProcessReader.list`를 부름). 지금은 processBirth·processOf 길로 같은 기능에 닿아 impact 결과는 같지만, 이 꼴의 호출은 그래프에 연결이 빠질 수 있습니다. research 스킬 본문은 앱이 파일을 그대로 싣는 글이라 실행 기록이 없고, 그 출력 부분은 스킬 파일 글로 적었습니다.
- 유저가 하는 일(처음 쓰는 사람 시험)은 0.9.5에서 한 것입니다.
- 그래프는 찾아가는 지도입니다. 최종 답은 그래프가 가리킨 코드와 글을 읽고 냅니다.
