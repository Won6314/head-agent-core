# 자기 상태 보고 — 진짜 앱 확인(E0~E5) 다시 돌리기

턴 끝 꼬리표 `[[status: ask|wait|report|done | <한 줄>]]`를 훅이 `.head/state/report/<host>-<id>.json`에 남기고(`core/self-report.mjs`), 관리 TF 레이더·status·현황판이 그것을 읽는 흐름을 진짜 Claude Code·Codex·Antigravity로 확인한다. 단위 시험(`scripts/self-report.test.mjs`)은 소비처 계약과 진짜 앱으로 다시 만들기 어려운 것만 본다. 나머지는 여기서 본다. 판을 올릴 때마다 다시 돌린다.

이 폴더의 스크립트는 `node --test scripts/*.test.mjs`에 걸리지 않는다(이름이 `.test.mjs`로 끝나지 않고, 하위 폴더에 있다). 진짜 앱을 띄우므로 모델 사용량이 든다.

## 공통 준비

- `PKG` = 확인할 플러그인 패키지 폴더(이 저장소의 `packages/context` 작업 사본). `OUT` = 운영 프로젝트 **밖**의 빈 임시 폴더(예: `~/work/self-report-e2e/<id>` 또는 `/tmp/…`). 단계마다 새 폴더를 쓴다.
- 운영 쪽에 쓰지 않는다: 설치본(`~/.claude/plugins/cache`, `~/.codex/plugins/cache`, `~/.gemini/config/plugins`), 운영 설정(`~/.claude/settings.json`, `~/.codex/config.toml`, agy 설정), 운영 프로젝트의 `.head`를 고치지 않고, 떠 있는 엔진·대화를 다시 띄우지 않는다. 앱이 스스로 남기는 대화 기록(Claude `~/.claude/projects/…`, Codex rollout, agy brain)은 남아도 된다.
- 설치된 head-context는 끄고 이 판만 싣는다:
  - Claude: `--plugin-dir "$PKG" --settings '{"enabledPlugins":{"head-context@head-agent-core":false}}'`
  - Codex: `-c hooks.<이벤트>=[…]`로 이 판 `scripts/codex-hook.mjs`를 붙이고 `--dangerously-bypass-hook-trust`(설치본 훅도 함께 돌지만 무해하다)
  - Antigravity: 임시 프로젝트의 `.agents/hooks.json`에 이 판 `scripts/antigravity-hook.mjs`를 붙인다
- 첫 실행 안내가 꼬리표 없는 답을 부르지 않게, 임시 프로젝트에 `.head/config.json`을 둔다: `{"first_run":{"setup":"never_ask","method":"never_ask","survey":"never_ask"}}`(없으면 모델이 「초기설정 해도 될까요?」로만 답해 `kind:null`이 된다. 그것도 맞는 기록이다).
- 가짜 API 주소가 필요하면 OS가 고른 빈 포트(포트 0으로 listen해 받은 번호)만 쓴다. 정한 번호를 쓰지 않는다.
- 결과에 앱 판을 적는다: Claude는 stream init의 `claude_code_version`, `codex --version`, `agy --version`.

### 보는 곳

- 보고 파일 `$OUT/project/.head/state/report/<host>-<id>.json` = `{host, id, active, last}`.
  - `active`: 도는 턴 `{startedAt, ownerPid, ownerStart, maintenance}` 또는 `null`.
  - `last`: `{at, outcome: ok|error|interrupted, kind, line}` 또는 `null`.
- 해석한 상태(`reportOf`, 파일을 쓰지 않음):

  ```sh
  node --input-type=module -e "const { reportOf } = await import(process.argv[1]); console.log(JSON.stringify(reportOf(process.argv[2], { host: process.argv[3], id: process.argv[4] })))" \
    "$PKG/core/self-report.mjs" "$OUT/project" <claude|codex|antigravity> <대화 ID>
  ```

  돌려주는 값 `{running, maintenance, last}`. 끝 훅 없이 끝난 턴은 `last.derived`(`closed`: 앱 기록으로 끝남 확인, `dead`: 주인 프로세스 사망)로 나온다.

## E0 — 플러그인 훅이 거부되지 않는다 (가장 먼저)

```sh
mkdir -p "$OUT/proj/.head" && cd "$OUT/proj"
claude -p --plugin-dir "$PKG" --settings '{"enabledPlugins":{"head-context@head-agent-core":false}}' \
  --output-format stream-json --verbose --debug hooks \
  "Reply with exactly: hi. Then on the last line write: [[status: done | e0 check]]" > "$OUT/stream.jsonl"
```

- 기대:
  - stream에 SessionStart 훅들이 있다.
  - debug 로그(`~/.claude/debug/<session>.txt`)에 「Registered … hooks」가 있고, `UserPromptSubmit … hook.mjs radar`와 `Stop … hook.mjs turn-end`가 status 0이다. hooks.json 거부·스키마 경고가 없다.
  - 보고 파일 `last = {outcome:'ok', kind:'done', line:'e0 check'}`, `active:null`.
- 새 이벤트(`Stop`·`StopFailure`·`Interrupt`) 때문에 플러그인 `hooks.json` 전체가 거부되면 여기서 멈춘다.

## E1 — Claude stream-json(모바일챗 홀더와 같은 인자)

```sh
node "$PKG/scripts/e2e/self-report/drive-claude-e1.mjs" "$OUT" "$PKG"
```

한 프로세스(`-p --input-format stream-json --output-format stream-json --verbose --dangerously-skip-permissions --session-id <uuid> --model haiku`)에 차례로 입력하고, 단계마다 보고 파일을 `$OUT/steps.jsonl`(`snap`)에 남긴다.

| 단계 | 입력 | 기대(보고 파일) |
| --- | --- | --- |
| T1 | 꼬리표 `[[status: wait \| e1 first turn]]` 턴 | `active:null`, `last={ok, wait, 'e1 first turn'}` |
| T4 | `sleep 30` 턴 → 9초 뒤 control `interrupt` | `last={interrupted, null, null}` |
| T6 | 복원 전용 입력(모바일챗 `IDLE_COMPACT_INPUT` 글 그대로) | `last` 그대로(at까지), 파일 mtime만 새로워짐 |
| T7 | `/compact`, `/clear` | 파일 불변(명령 턴에 훅 없음) |
| T1(새 id) | 꼬리표 `[[status: report \| e1 new id]]` 턴 | 새 id 파일 `last={ok, report, 'e1 new id'}`, 옛 id 파일 불변 |

stream의 init에 첫 id와 `/clear` 뒤 새 id가 나온다.

## E2 — Claude TUI ESC 중단

```sh
mkdir -p "$OUT/project/.head" && cd "$OUT/project"
tmux new-session -d -s sre2 -x 200 -y 50 -c "$OUT/project" \
  "claude --plugin-dir '$PKG' --settings '{\"enabledPlugins\":{\"head-context@head-agent-core\":false}}' --model haiku --dangerously-skip-permissions"
```

- 폴더 신뢰 확인이 뜨면 이 임시 폴더만 「Yes」(`Down`, `Enter`).
- `tmux send-keys -t sre2 -l 'Run the bash command: sleep 40 && echo finished. Then report the output.'` → `Enter`.
- 약 9초 뒤 보고 파일에 `active`가 있다(`ownerPid` = TUI 프로세스).
- `tmux send-keys -t sre2 Escape`. 몇 초 뒤 `active:null`, `last={interrupted, null, null}`(T4).
- `tmux capture-pane -p -t sre2 -S -200 > "$OUT/screen.txt"`로 화면을 남기고 `/exit`.

## E3 — Codex TUI: 정상, ESC, `/compact`

```sh
mkdir -p "$OUT/project/.head" "$OUT/data"
echo '{"first_run":{"setup":"never_ask","method":"never_ask","survey":"never_ask"}}' > "$OUT/project/.head/config.json"
cat > "$OUT/run.sh" <<EOF
cd "$OUT/project" && PLUGIN_DATA="$OUT/data" exec codex --dangerously-bypass-hook-trust --dangerously-bypass-approvals-and-sandbox \
  -c 'hooks.SessionStart=[{hooks=[{type="command",command="node $PKG/scripts/codex-hook.mjs start"}]}]' \
  -c 'hooks.UserPromptSubmit=[{hooks=[{type="command",command="node $PKG/scripts/codex-hook.mjs inbox"}]}]' \
  -c 'hooks.Stop=[{hooks=[{type="command",command="node $PKG/scripts/codex-hook.mjs stop"}]}]'
EOF
tmux new-session -d -s sre3 -x 200 -y 50 "bash $OUT/run.sh"
```

- 업데이트 안내가 뜨면 「Skip」. `-c` 때문에 embedded 모드가 되고(경고 2개는 정상), 훅의 주인은 그 codex 프로세스다.

| 단계 | 입력 | 기대 |
| --- | --- | --- |
| 정상 | `Reply with exactly: hello there. Then on the last line write: [[status: done \| e3 greeted]]` | 보고 파일 T1 `last={ok, done, 'e3 greeted'}` |
| ESC | `sleep 40` 턴 → 약 12초 뒤 `Escape` | 파일에 `active`가 **남는다**(Codex는 중단에 끝 훅이 없음, T5). `reportOf` → `{running:false, last:{outcome:'interrupted', derived:'closed'}}`(rollout `turn_aborted`) |
| `/compact` | `/compact` (`Enter` 두 번) | 파일 불변. rollout에는 `turn_aborted` 뒤 컴팩트의 `task_complete`가 생기지만 `reportOf`는 그대로 `interrupted`(처음 끝 사건) |

- rollout 경로는 `$OUT/project/.head/state/presence/codex-<id>.json`의 `transcript_path`.

## E4 — Antigravity ACP: 정상, `session/cancel`, `/compact`, 꼬리표 없는 턴

```sh
mkdir -p "$OUT/project/.head" "$OUT/project/.agents" "$OUT/data"
echo '{"first_run":{"setup":"never_ask","method":"never_ask","survey":"never_ask"}}' > "$OUT/project/.head/config.json"
cat > "$OUT/project/.agents/hooks.json" <<EOF
{ "self-report-e4": {
  "SessionStart": [{"type":"command","command":"node $PKG/scripts/antigravity-hook.mjs","timeout":20}],
  "PreInvocation": [{"type":"command","command":"node $PKG/scripts/antigravity-hook.mjs","timeout":20}],
  "Stop": [{"type":"command","command":"node $PKG/scripts/antigravity-hook.mjs","timeout":10}]
} }
EOF
node "$PKG/scripts/e2e/self-report/drive-agy-e4.mjs" "$OUT" "$PKG"
```

스크립트가 `agy acp --dangerously-skip-permissions`(환경 `PLUGIN_DATA=$OUT/data`)를 띄우고 단계마다 보고 파일과 `reportOf`를 `$OUT/steps.jsonl`(`snap`)에 남긴다.

| 단계 | 기대 |
| --- | --- |
| 꼬리표 턴 | T1 `last={ok, done, 'e4 greeted'}` |
| 긴 턴 도는 중(15초) | `active` 있음, `reportOf.running:true` |
| `session/cancel` 뒤 | `reportOf.last = {outcome:'interrupted', derived:'closed'}`. 대화 기록 마지막 행이 `CANCELED`일 때만이다(아래 알려진 한계 1) |
| `/compact` | `active:null`, `last` 그대로(at까지), 파일 mtime 새로워짐(T6, `TERMINAL_CUSTOM_HOOK`) |
| 꼬리표 없는 턴 | T2 `last={ok, null, null}` |

- `drive-agy-e4b.mjs`(같은 준비, 새 `$OUT`): 취소 뒤 다음 턴 없이 40초 동안 대화 기록 마지막 행과 `reportOf`를 찍는다. 취소 뒤 `CANCELED` 행이 생기는지 따로 볼 때 쓴다. 모델이 명령을 백그라운드로 돌려 취소 전에 턴을 끝내면(Stop `ok`) 「턴 도중 취소」 조건이 아니다. `steps.jsonl`의 `before`·`after` 행으로 가린다.

## E5 — 관리자 + 구성원(둘 다 진짜 Claude), 레이더 주입 수

```sh
node "$PKG/scripts/e2e/self-report/e5.mjs" "$PKG" "$OUT"
```

- 스크립트가 하는 준비:
  - 임시 TF를 만든다: 작업 세션 `s1`, `tf.mjs promote`·`add`를 관리자 id로 실행하는 대역.
  - 관리자와 구성원을 각각 오래 사는 stream-json Claude(haiku, `--plugin-dir`)로 띄운다.
  - `~/.local/bin/claude`를 쓴다.
- 관리자 대화 기록의 턴별 레이더 주입 수:

```sh
node -e "const rows=require('fs').readFileSync(process.argv[1],'utf8').trim().split('\n').map((l)=>JSON.parse(l));let n=0;const t=[];for(const r of rows){if(r.type==='user'&&typeof r.message?.content==='string')t[++n]=[];const a=r.type==='attachment'?r.attachment:null;if(n&&a?.type==='hook_additional_context'&&a.hookEvent==='UserPromptSubmit')t[n].push(...a.content.filter((c)=>/^\*?\[tf:/.test(c)));}t.forEach((x,i)=>console.log('턴',i,'레이더',x.length,x.length?JSON.stringify(x):''))" "$OUT/manager.transcript.jsonl"
```

| 관리자 턴 | 그 앞에 일어난 일 | 기대 주입 |
| --- | --- | --- |
| 1, 2 | — | 0, 0(시작 훅 tf 파트가 본 것으로 남김) |
| 3 | 구성원 `[[status: report \| 결과 보고 올림]]` | 1: `*가_나=run/report` |
| 4 | — | 0 |
| 5 | 구성원 `[[status: wait \| 관리자 답 대기]]` | 1: `*가_나=run`(`wait`는 투영하지 않음) |
| 6 | — | 0 |
| 7 | 구성원이 `sleep 50` 턴을 도는 중 | 0(`>`만 바뀜) |
| 8 | 정할 것 q1 올림(밖에서 `boardLine`) | 1: `ask: *q1` / `mem: 가_나=run>`(`>`가 보이되 `*` 없음) |
| 9 | — | 0 |
| 10 | 구성원 턴 끝(`>` 사라짐) | 0 |

`$OUT/steps.json`에는 턴마다 구성원의 `reportOf`와 관리자가 본 레이더(`tf-seen`)가 있다.

## 알려진 한계 (결과를 읽을 때)

1. **Antigravity 취소 뒤 `CANCELED` 행이 안 생길 수 있다.**
   - agy 1.6.0에서 `session/cancel` 뒤 취소된 도구 행이 `GENERIC RUNNING`으로 남고 `CANCELED`가 생기지 않은 적이 있다(2026-12-18 E4). 기획 실측 때는 `CANCELED`였다.
   - 그러면 R-A(`hosts/antigravity/turn.mjs` `turnClosed`)가 끝남을 찾지 못하고, 다음 턴 시작까지 「도는 중」으로 읽힌다.
   - Antigravity 끝 훅이 실패한 턴도 같은 모양이다.
2. **Claude `Interrupt`는 유휴 전환 약 14ms 뒤에 기록된다.** 그 틈에 `reportOf`를 읽으면 레지스트리 idle로 `ok`(closed)가 나올 수 있다.
3. Claude·Codex는 `/compact`·`/clear` 명령 턴에 훅이 돌지 않는다(파일 불변). 사람이 터미널에서 `/compact`만 치고 멈춘 대화는 `idleSince`를 준 소비처에서 stale로 읽힌다.
4. Codex·Antigravity는 presence가 `.head`를 만들기 때문에, `.head` 없던 폴더도 그 앱이 한 번 돌면 다음 기록부터 보고 파일이 생긴다(받아들인 동작).
5. 떠 있는 Claude 대화는 시작할 때의 판 경로를 쥐므로, 다시 뜰 때까지 새 판의 훅이 돌지 않는다. Codex app-server 모드와 떠 있는 mc-agy-engine의 Stop 등록은 게시 직후 따로 확인한다.

## 지난 결과

- 2026-12-18 (0.10.8 바탕, Claude Code 2.1.352, codex-cli 0.177.4, agy 1.6.0): E0·E1·E2·E3·E5 통과. E4는 `session/cancel`만 기대와 달랐다(한계 1). 나머지 단계는 통과.
