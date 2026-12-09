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
| `head-context-0.9.25.sqlite` | 그래프 (노드 847, 연결 2,341) |
| `hc_graph.py` | 조회 스크립트 (Python 3 표준 라이브러리만, 읽기 전용) |

## 어떻게 만들었나

0.9.24 그래프를 만든 묶음([`../build/head-context/`](../build/head-context/))을 「새 판을 낼 때의 차례」대로 다시 돌렸습니다. 0.9.25는 모바일챗처럼 새 대화를 직접 여는 클라이언트의 /clear를 Antigravity·Codex도 Claude Code /clear처럼 이어받게 한 판입니다. 시작 파일(`.head/state/start/<host>-<ID>.json`)에 `previous`(앞 대화 ID)를 적으면 새 대화가 앞 대화의 작업 세션·작업 브랜치를 이어받고, 연결 기록에 previous를 남기고, 「/clear 뒤 먼저 할 것」·「이 대화가 남긴 기록」·앞 대화 최근 주고받기 5번 원문을 받습니다. Codex도 시작 파일(`codex-<thread ID>.json`)을 읽습니다. 세 앱의 복원 블록에는 「2. 최근 경과」 단계가 생겼고(작업 브랜치 `read recent`, 메인 「이 대화가 남긴 기록」 맨 위부터 `read entry`), 「지금 할 일」은 3번이 됐습니다.

- **코드**: head-agent-core commit `c781863`(head-context 0.9.25)에서 스크립트로 처음부터 다시 뽑았습니다. 같은 commit이면 몇 번을 만들어도 결과가 같습니다(sqlite sha256 `c14ccf80…`, 두 번 같음). 0.9.24에 견주어 노드 9개가 더해졌고 없어진 것은 없습니다: 새 파일 두 개의 코드 노드 7개(`core/start.mjs`·`readStart`·`readStart.given`, `hosts/codex/recent.mjs`·`exchanges`·`recentPart`·`texts`)와 정책 2개. `readStart`는 「.head/ 상태·기록·색인 파일」을 읽고 쓰고(앞 판 `takeStart`의 연결이 옮겨 감), `exchanges`는 「Codex 대화 기록 파일」을 읽습니다(`purposes.json`). Codex 훅이 `readStart`·`recentPart`·`registered`·`sessions.connection`·`locations`에 닿고, Codex 시작 훅 다섯 칸 모두 시작 파일을 읽는 줄을 지납니다. `build_graph.py`는 Antigravity PreInvocation에서 빼는 시작 파일 처리 블록이 `if (request?.session) {`가 된 것만 맞췄습니다(고치기 전 `problems 1`).
- **유저가 받는 글**: 플러그인을 임시 폴더에 설치하고 tool과 hook을 돌려 받은 출력 412건에서 가져왔습니다. 0.9.24의 374건은 번호 그대로 다시 돌렸고, 그중 364건이 0.9.24 기록과 같습니다(시각·짧은 ID는 맞춘 뒤). 다른 10건 중 8건(R166·R324·R325·R327·R329·R334·R341·R342)은 복원 블록에 「2. 최근 경과」 줄이 더해지고 「지금 할 일」이 3번이 된 차이이고, 2건(R20·R107)은 할 일에 찍힌 실행 날짜뿐입니다. 0.9.25 동작을 보는 실행 R375~R412를 뒤에 더했습니다: Antigravity 시작 파일 session·branch, previous만(클라이언트 /clear), session·branch와 previous(앞 대화 자리가 먼저), 자리 없는 previous, 잘못된 파일(branch만), 읽은 뒤 남지 않는 파일과 연결 기록의 previous; Codex 시작 파일 previous로 다섯 칸(session·context·recovery가 앞 대화 X7의 메인을 이어받고 rollout 원문을 넣음), recovery를 먼저 돌린 대화, previous 없는 session·branch, 하루 지난 codex 파일 정리, 잘못된 파일(previous가 자기 자신), Codex 압축 뒤 메인의 「최근 경과」; Claude /clear 작업 브랜치의 「최근 경과」. 같은 실행 스크립트를 0.9.24 코드(`e39ba93`, packages/context가 `c4584bd`와 같음)에 돌리면 412건 중 27건이 다르고, 모두 「최근 경과」 줄과 시작 파일 previous·Codex 시작 파일 동작 차이입니다.
- **유저가 받는 글의 설명과 규칙**: 정책 2개를 더했습니다 — `pol.start-file-previous`(시작 파일 previous로 앞 대화 자리 이어받기, session·branch보다 먼저, 연결 기록 previous, 복원 블록·지도·최근 원문), `pol.codex-start-file`(Codex 다섯 칸이 같이 읽고 지우지 않음, 1일 정리, 잘못된 파일은 session 칸 한 줄). `pol.agy-start-file`(previous·branch는 session과 함께·잘못된 파일 종류), `pol.compact-recovery`(「최근 경과」 단계, 클라이언트 /clear), `pol.recent-after-compact-clear`(Antigravity·Codex 시작 파일 previous, Codex rollout 읽기), `pol.clear-previous`, `pol.conversation-inherits`, `pol.agy-clear-same-process`, `pol.agy-start-prune`(근거)를 고쳤습니다. 기능 한 줄 5개(`hook:codex:SessionStart:session`·`context`·`recovery`, `hook:antigravity:SessionStart`, `hook:claude:SessionStart:recovery`)를 고쳤습니다. 출력설계서는 STA-07에 「최근 경과」 요소를 더하고(요소 번호 3, 뒤 요소는 하나씩 밀림), STA-05의 내는 기능에 `hook:codex:SessionStart:recovery`를 더했으며, STA-02·03·04·05·07·ERR-04의 상태·원문과 ERR-04 「Codex 시작 파일 알림 한 줄」 요소를 고쳤습니다. 유저 활동 `ua.resume`(클라이언트 /clear, 최근 경과 단계)과 `ua.pick-session`(Codex 시작 파일)을 고쳤습니다. 절은 37, 규칙은 88, 기능은 39입니다.
- **검수**: 별도 독립 검수는 하지 않았습니다(HEAD가 병합 전에 재확인). 두 번 빌드 sha256 일치, `problems 0`, 검사 목록 수 0.9.24와 같음, 그래프 비교(`compare_sqlite.py`), 실행 비교(0.9.24 기록, 같은 스크립트로 0.9.24·0.9.25 코드)로 확인했습니다.

같은 방법으로 내 앱의 그래프를 만들려면 [`../build/`](../build/)를 봅니다. 그래프에 무엇을 담는지(정의)와 어떤 차례로 만드는지(순서)가 있습니다. 이 그래프를 만든 스크립트·문서·실행 기록은 [`../build/head-context/`](../build/head-context/)에 있고, 플러그인 새 판을 낼 때 그곳의 차례로 다시 만듭니다.

## 알아 둘 것

- 0.9.25 기준입니다. 그 뒤에 바뀐 코드는 들어 있지 않습니다. 0.9.21 그래프는 독립 검수를 반영했고 재확인을 통과했습니다. 0.9.23은 지운 것만, 0.9.24는 바뀐 컴팩트 동작만, 0.9.25는 시작 파일 previous·Codex 시작 파일·「최근 경과」만 비교로 확인했습니다.
- 0.9.25 클라이언트 /clear는 모바일챗 없이 시작 파일을 실행 스크립트가 직접 써서 본 것입니다. Codex rollout은 Codex 앱이 쓴 실제 파일이 아니라 `item_completed`·`compacted` 꼴로 만든 파일입니다. Codex `source: clear` 시작과 `HEAD_CONTEXT_SESSION`이 시작 파일보다 먼저인 갈래는 실행 기록에 없고 코드로만 이었습니다.
- 0.9.24의 연결 판단 실패 갈래(Claude PreCompact·Antigravity `/compact` 실패 → 지시 없음, Claude recent 실패 → 원문 넣음)는 실행 기록에 없습니다. 색인 잠금 같은 실패를 일으키지 않았고, 코드로만 이었습니다. Claude·Codex·Antigravity 자동 컴팩트는 수동 압축과 같은 훅 입력으로 대표했습니다.
- 0.9.22에서 start-job 스킬에 더한 글(3절 끝 「착수 성격을 가른다」, 4절 맡길 때 원천 자료 열람)은 출력설계서 SRV-03에 아직 들어 있지 않습니다.
- Codex·Antigravity 쪽은 실제 앱으로 써 보지 않았습니다. 출력은 앱 없이 훅과 도구 서버를 직접 돌려 받았습니다. Antigravity 깨우기의 `started`는 ACP 쪽은 실행 기록에 없고, 터미널 쪽은 가짜 agy 프로세스로 본 것입니다(실제 터미널 agy 확인은 0.9.18 실제 확인). Antigravity /clear 이어받기(R342)도 이름이 agy인 대역 프로세스 아래에서 본 것입니다. Windows 등록(R345~R350)은 Windows 없이 부모 사슬 출력과 windows 플랫폼을 주입해 본 것이고, R345~R349의 출력 줄은 주입 드라이버가 registerWake와 같은 조건으로 만든 것입니다. 실제 Windows 확인(agy 1.5.24)에서 샌드박스 안 등록과 왕복은 0e31f4c(부모 사슬 pid만 대조)로 했고, 963961f의 시작 시각 대조는 샌드박스 밖 Windows 실행과 시험으로만 확인했습니다.
- `code:core/platform.mjs#refreshWindowsProcesses`에서 나가는 연결이 없습니다. `windowsProcess.refresh()`처럼 함수에 붙인 속성을 부르는 호출은 추출기가 잇지 못합니다(실제로는 `windowsProcessReader.list`를 부름). 지금은 processBirth·processOf 길로 같은 기능에 닿아 impact 결과는 같지만, 이 꼴의 호출은 그래프에 연결이 빠질 수 있습니다. research 스킬 본문은 앱이 파일을 그대로 싣는 글이라 실행 기록이 없고, 그 출력 부분은 스킬 파일 글로 적었습니다.
- 유저가 하는 일(처음 쓰는 사람 시험)은 0.9.5에서 한 것입니다.
- 그래프는 찾아가는 지도입니다. 최종 답은 그래프가 가리킨 코드와 글을 읽고 냅니다.
