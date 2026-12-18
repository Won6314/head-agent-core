# 관리 TF 관리자 시작 안내(지침 + 레이더) — 진짜 Claude Code 확인 다시 돌리기

관리자 대화의 시작·/clear 안내가 Claude SessionStart 두 출력(`hook.mjs tf` = 머리 + 영문 지침 전문, `hook.mjs tf-radar` = 레이더 3줄, 표시 없음)으로 들어가고, 레이더를 낸 출력이 본 것으로 남겨 첫 턴에 레이더가 다시 들어가지 않는 것을 진짜 Claude Code로 확인한다. 판을 올리거나 `core/tf.mjs` `hookParts`·`hooks/hooks.json`·`instructions/TF_MANAGER.md`를 바꾸면 다시 돌린다.

이 폴더의 스크립트는 `node --test scripts/*.test.mjs`에 걸리지 않는다(이름이 `.test.mjs`로 끝나지 않고, 하위 폴더에 있다). 진짜 앱을 띄우므로 모델 사용량이 든다(haiku, 약 7턴).

## 준비

- `PKG` = 확인할 플러그인 패키지 폴더(이 저장소의 `packages/context` 작업 사본). `OUT` = 운영 프로젝트 **밖**의 빈 임시 폴더(예: `~/work/tf-start-e2e/<id>`). 돌릴 때마다 새 폴더를 쓴다.
- 운영 쪽에 쓰지 않는다: 설치본·운영 설정·운영 프로젝트의 `.head`를 고치지 않고, 떠 있는 대화를 다시 띄우지 않는다. 설치된 head-context는 끄고 이 판만 싣는다(`--plugin-dir "$PKG" --settings '{"enabledPlugins":{"head-context@head-agent-core":false}}'`, 스크립트가 넣는다). Claude가 스스로 남기는 대화 기록(`~/.claude/projects/…`)은 남아도 된다.
- `~/.local/bin/claude`를 쓴다. 결과에 stream init의 `claude_code_version`을 적는다.

## 돌리기

```sh
node "$PKG/scripts/e2e/tf-start/run.mjs" "$PKG" "$OUT"        # 셋째 인자로 모델(기본 haiku)
for f in "$OUT"/*.transcript.jsonl; do node "$PKG/scripts/e2e/tf-start/count.mjs" "$PKG" "$f"; done
```

`run.mjs`가 하는 것:

1. `$OUT/project`에 `.head`(첫 실행 안내 끔)와 작업 세션 `s1`을 만들고, 관리자 ID로 `tf.mjs promote`(TF `tfe`)·`add`(구성원 `가 나`, 띄우지 않은 연결된 대화)를 대역(`$OUT/bins/claude`)으로 실행한다. 정할 것 `q1`(본문에 `BODY-MARK-7319`)을 바깥에서 올린다.
2. promote가 남긴 본 것(`.head/state/tf-seen`)을 지운다 — 첫 턴 레이더가 0이면 시작 안내가 본 것을 남긴 것이다.
3. 관리자를 오래 사는 stream-json Claude로 띄워 차례로 입력한다(아래 표). `/clear` 뒤 새 ID가 관리자 자리를 이어받는다.
4. 대화 기록(처음 ID, /clear 뒤 ID)을 `$OUT/<id>.transcript.jsonl`로, 단계 기록을 `$OUT/steps.json`, ID와 마지막 관리자를 `$OUT/ids.json`에 남긴다.

`count.mjs`가 대화 기록에서 세는 것: `sessionStart` = `tf`·`tf-radar` 명령마다 출력 글자 수·stderr·종료 코드·지침 전문 여부·레이더, `given` = 모델이 받은 시작 안내(호스트가 10,000자를 넘는 출력을 자르면 `cut:true`), `turns` = 입력마다 UserPromptSubmit 레이더, `bash` = 모델이 돌린 명령.

| 대화 | 입력 | 기대 |
| --- | --- | --- |
| 시작(startup) | — | `sessionStart`에 `tf`(머리 + 지침 전문, 약 8,600자, `wholeBody:true`)와 `tf-radar`(`[tf:tfe]\nask: q1\nmem: 가_나=run`, `*` 없음) 두 출력, 둘 다 stderr `""`·exit 0. `given`에 `cut:false` |
| 턴 1 | `ok1` | 레이더 0 |
| 턴 2 | (바깥: `가 나` → 기다림) `ok2` | 레이더 1: `mem: *가_나=wait` |
| 턴 3 | `ok3` | 레이더 0 |
| 턴 4 | q1 본문을 열어 인용하라 | `bash`에 `tf.mjs status --key q1`, 답에 `BODY-MARK-7319` |
| /clear 뒤 시작(clear) | — | 새 ID 기록에 같은 두 출력(레이더 `mem: 가_나=wait`, `*` 없음). `ids.json`의 `manager.id` = 새 ID, `previous` = 처음 ID |
| 턴 5 | `ok5` | 레이더 0 |
| 턴 6 | (바깥: `가 나` → 끝남) `ok6` | 레이더 1: `mem: *가_나=done` |

- 시작 안내에 현황 본문이 없음: 처음 대화의 SessionStart 첨부에 `BODY-MARK-7319`·`## 정할 것`이 없다. /clear 뒤 대화에서는 `recent` 칸(직전 주고받기 원문)에 턴 4의 답이 인용한 본문이 보일 수 있다 — `tf`·`tf-radar` 출력에는 없다.
- 관리자가 아닌 대화(구성원·TF 밖·하위 에이전트 `agent_id`·포크·`.head` 없는 폴더)의 `hook.mjs tf-radar`는 stdout 0·stderr 0이다. 훅 프로세스에 SessionStart 입력을 직접 넣어 본다:

  ```sh
  echo '{"hook_event_name":"SessionStart","session_id":"<id>","source":"startup","cwd":"<project>"}' \
    | CLAUDE_PROJECT_DIR=<project> node "$PKG/scripts/hook.mjs" tf-radar
  ```

## 지난 결과

- 2026-12-18 (Claude Code 2.1.352, haiku, 두 번 — 9461bfa와 그 다음 커밋): 위 표 전부 기대대로. 시작·/clear 모두 `tf` 8,634자(잘림 없음)·`tf-radar` 29/30자, 첫 턴 레이더 0, 바깥 변경 뒤 `*` 레이더 1회, 관리자가 `status --key q1`로 본문을 열었다. 비관리자 다섯 경우 stdout 0·stderr 0.
