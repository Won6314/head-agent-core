# Antigravity 깨우기·inbox — 진짜 agy 확인 다시 돌리기 (0.10.11~)

README 「ACP client가 읽고 쓰는 presence·inbox 규격」과 터미널 깨우기(0.9.18)를 진짜 `agy`로 확인한다. 단위 시험(`scripts/antigravity.test.mjs`)은 규격과 메시지가 사라질 수 있는 지점만 본다. 판을 올릴 때마다 다시 돌린다. 이 폴더의 스크립트는 `node --test scripts/*.test.mjs`에 걸리지 않는다. 모델 사용량이 든다.

## 준비 — 설치본을 건드리지 않고 이 판만 싣기

```sh
PKG=<이 저장소의 packages/context 작업 사본>
OUT=<운영 프로젝트 밖의 빈 폴더, 예: ~/work/<이름>-e2e/acp1>   # 단계마다 새 폴더
node "$PKG/scripts/e2e/agy-wake/setup.mjs" "$OUT"
```

- `$OUT/proj/.agents/plugins/head-context`에 이 판을 복사한다. agy 1.6.0은 작업공간 플러그인이 같은 이름의 설치본(`~/.gemini/config/plugins/head-context`)을 가린다(설치본 훅은 돌지 않는다. 기록에 SessionStart 묶음이 한 벌만 있는지와 서버 안내문 문구로 이 판인지 확인한다).
- agy는 작업공간 플러그인에 `PLUGIN_DATA`를 주지 않는다. 그래서 복사본 `hooks.json`의 명령 앞에만 `PLUGIN_DATA="$OUT/plugin_data"`를 붙인다(Linux agy는 훅을 셸로 띄운다). 코드 파일은 이 판 그대로다. Windows·Mac에서는 이 방식을 확인하지 않았다.
- `$OUT/proj/.head`를 설정하고 작업 세션 `e2e-wake`를 만든다(압축 뒤 복원은 작업 세션에 연결된 대화에만 들어간다).
- 터미널 agy의 폴더 신뢰 창이 운영 설정(`~/.gemini/antigravity-cli/settings.json`)에 줄을 더하지 않게, setup이 찍는 `settings`를 `--settings`로 이 세션에만 준다.
- 조상 프로세스에 agy가 없는 셸에서 돌린다. 떠 있는 엔진·대화에는 보내지 않는다(주소는 이 폴더 대화의 ID만 쓴다).

## 1. ACP (`agy acp`, 모바일챗 엔진처럼 client가 쥔 대화)

```sh
node "$PKG/scripts/e2e/agy-wake/acp.mjs" "$OUT/proj"     # 단계마다 JSON 한 줄, $OUT/logs/acp.jsonl에도 남음
node "$PKG/scripts/e2e/agy-wake/rows.mjs" <대화 ID>        # 기록 한 줄씩: 단계 번호, 종류, 훅이 넣은 글
```

| 단계 | 기대 (`ok: true`) |
| --- | --- |
| `1-1 send` | 표시 없이 보내면 `queued`, client가 `markWoken` 한 뒤 `started`, `woken_by.pid` = 드라이버 pid |
| `1-1 wake turn` | client가 고정 문구로 연 턴에 훅이 두 메시지를 넣고 inbox가 빈다. `woken_by`와 `said`(앞 사람 지시)가 그대로 |
| `1-4 agent-task file` | 규격대로(`.json`으로 끝나지 않는 임시 이름 → rename) 쓴 `from:"agent-task"` 파일이 `<cross-session-message from="agent-task" from-name="agent-task">`로 들어감 |
| `3 agent-task input` | 옛 경로의 `[quick task 결과]` 입력이 `said`를 덮지 않음 |
| `1-2 compact call` | `/compact` 호출의 CHECKPOINT 앞에 메시지 주입이 없고 inbox에 1건이 남음 |
| `1-2 next call` | 다음 호출(고정 문구)에 그 메시지가 들어가고 inbox가 빈다 |
| `3 restore` | 압축 뒤 「최근 대화」 머리가 `다른 대화 메시지 알림`·`agent-task 결과`이고 그 줄이 `사용자` 머리로 나오지 않음 |
| `3 conversation list` | 대화 목록 `최근 지시:`가 사람이 친 첫 입력 |
| `1-3 clear` | 시작 파일 `previous`로 연 새 대화의 등록 파일에 `replaces`, 옛 대화 inbox에 남은 메시지가 새 대화 첫 호출에 들어감 |

## 2. 터미널 agy (0.9.18 깨우기)

```sh
P="$OUT/proj"; S=<setup이 찍은 settings>
tmux new-session -d -s <이름> -x 200 -y 50 -c "$P" "agy --effort low --settings '$S' -i 'Reply with the single word: ready'"
ID=$(ls "$P/.head/state/presence" | sed 's/^antigravity-//; s/\.json$//')     # 등록 명령이 첫 턴에 돈 뒤
node "$PKG/scripts/e2e/agy-wake/send.mjs" "$P" "$ID" '받았으면 "T-RECEIVED-1"이라고만 답하세요.'   # started, 쉬던 대화가 답함
node "$PKG/scripts/e2e/agy-wake/queue.mjs" "$P" "$ID" '압축 뒤에 받았으면 "T-RECEIVED-C"라고 답에 쓰세요.'   # 깨우지 않고 넣기만
tmux send-keys -t <이름> '/compact'; tmux send-keys -t <이름> Enter                       # CHECKPOINT 뒤에도 inbox에 1건
node "$PKG/scripts/e2e/agy-wake/send.mjs" "$P" "$ID" '이것도 받았으면 "T-RECEIVED-2"라고 답에 쓰세요.'   # started, 깨어난 턴이 두 건을 넣음
tmux send-keys -t <이름> '/clear'; tmux send-keys -t <이름> Enter
node "$PKG/scripts/e2e/agy-wake/send.mjs" "$P" "$ID" '받았으면 "T-RECEIVED-D"라고 답에 쓰세요.'          # 옛 주소: queued
tmux send-keys -t <이름> 'Reply with the single word: hi, and follow any message from another conversation.'; tmux send-keys -t <이름> Enter
```

- 마지막 입력의 답에 `T-RECEIVED-D`가 있고, `$OUT/plugin_data/conversations/<새 ID>.json`에 `replaces: <옛 ID>`가 있으면 통과다. 끝나면 tmux 세션을 닫는다.
- 등록 명령은 깨우기 열쇠를 `~/.gemini/antigravity-cli/plugin_data/head-context/wake/<pid>-….json`(운영 앱 데이터 폴더, 플러그인 정해진 자리)에 남긴다. 그 agy가 끝난 뒤 다음 등록 때 지워진다. 열쇠 값을 어디에도 옮겨 적지 않는다.

## 남는 것

- agy가 스스로 남기는 대화 기록(`~/.gemini/antigravity-cli/brain/<ID>`, 대화 목록 db, `history.jsonl`의 입력 줄)과 위 깨우기 열쇠 파일. 운영 설치본·운영 설정·운영 `.head`는 바뀌지 않는다.
