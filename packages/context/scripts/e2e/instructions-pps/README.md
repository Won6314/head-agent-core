# 서버 안내문 길이 · Antigravity pps presence — 진짜 앱 확인 다시 돌리기 (0.10.12~)

세 앱의 모델에 서버 안내문(공용 부분 + 그 앱 부분)이 잘리지 않고 닿는지(K1~K3)와, `agy acp --process-per-session`(pps)에서 presence의 주인이 front이고 턴의 주인이 worker인지(K4), pps가 아닌 agy에서 결과가 그대로인지(K5)를 진짜 앱으로 본다. 단위 시험은 길이 상한(`scripts/instructions.test.mjs`)과 `agyOwner` 사슬(`scripts/antigravity.test.mjs`)만 본다. 판을 올릴 때, 특히 안내문 문장이나 앱 판이 바뀔 때 다시 돌린다. 이 폴더의 스크립트는 `node --test scripts/*.test.mjs`에 걸리지 않는다. 모델 사용량이 든다.

## 공통

- `PKG` = 확인할 `packages/context` 작업 사본. `OUT`·`ROOT` = 운영 프로젝트 **밖**의 빈 임시 폴더(예: `/tmp/<이름>/…`). 단계마다 새 폴더.
- 조상 프로세스에 agy가 없는 셸에서 돌린다. 떠 있는 대화·엔진·서비스에 보내지 않는다.
- 비교가 필요하면 같은 스크립트를 앞 판 작업 사본(`PKG`)으로 한 번 더 돌린다.

## K1 — Claude Code: 실제 API 요청의 안내문

```sh
node claude.mjs "$PKG" "$OUT"
```

- `proxy.mjs`(127.0.0.1, OS가 고른 포트, header는 적지 않음)를 거쳐 `claude -p --plugin-dir "$PKG"`(설치된 head-context는 `--settings`로 이 실행에서만 끔, `--no-session-persistence`, haiku)를 한 번 돌린다.
- 통과: 첫 요청의 `## plugin:head-context:session` 블록이 `instructionsFor('claude')`와 같고(Claude Code가 `<`+글자를 `&lt;`로 보이는 것만 맞춰 비교), 바로 뒤가 다음 첨부(`\n\n`)이며 `[truncated]`가 없고, `Give the brief in prompt.`·`Fork an execution when`이 각 1회. `OUT/k1.json`의 `pass`.
- Claude Code 2.1.352는 서버 하나의 안내문을 UTF-16 4,096단위 뒤에서 자른다(0.10.12 개발기획 실측). 앱 판이 바뀌면 상한을 다시 잰다(가짜 서버에 위치 표지를 넣은 6,000자 안내문을 붙여 남은 길이를 본다).

## K2 — Codex: 시작 hook 글과 도구 목록 첫 줄

```sh
node codex.mjs "$PKG" "$OUT"
```

- `codex exec --ignore-user-config`(설치된 head-context·다른 plugin이 이 실행에서 꺼짐, 운영 `config.toml`은 그대로)에 이 판의 시작 hook(`codex-hook.mjs start`, `additionalContextLimit=0`)과 도구 서버(이름 `hcdev`)를 `-c`로 붙인다. 판정은 Codex가 운영 `~/.codex/sessions/`에 남기는 rollout에서 한다(rollout과 `state_5.sqlite` threads 행이 남는다).
- 통과: 앱 부분이 든 developer 메시지가 하나이고 그 안에 `instructionsFor('codex')` 전문이 1회(`Give the brief in message.` 1회), 도구 목록 줄이 `- mcp__hcdev: <안내문 첫 줄>`. `OUT/k2.json`의 `pass`.
- `-c 'plugins."head-context@head-agent-core".enabled=false'`만으로는 설치본 hook이 함께 돈다(0.10.12 확인). `--ignore-user-config`를 쓴다.

## K3~K5 — Antigravity (격리 HOME)

```sh
node agy-home.mjs "$PKG" "$ROOT"        # ROOT/home: 이 판만 든 plugin, 운영 agy 인증 파일 복사본(600), 신뢰 폴더
node agy-acp.mjs "$ROOT" pps            # K3 + K4
node agy-home.mjs "$PKG" "$ROOT2" && node agy-acp.mjs "$ROOT2" single     # K5 단일 agy acp
node agy-home.mjs "$PKG" "$ROOT3" && node agy-print.mjs "$ROOT3"          # K5 agy -p
node agy-home.mjs "$PKG" "$ROOT4" && node agy-terminal.mjs "$ROOT4"       # K5 터미널 agy (tmux 따로 소켓)
rm -rf "$ROOT" "$ROOT2" "$ROOT3" "$ROOT4"                                   # 인증 복사본째 지운다
```

- 모든 agy와 판정 프로세스는 `HOME=ROOT/home`으로 돈다. 운영 `~/.gemini` 아래에 아무것도 쓰지 않는다. 인증 값은 어디에도 옮겨 적지 않는다(복사만). 깨우기 열쇠는 `pid`·`start`와 token 유무만 읽는다.
- 판정은 매번 새 node 프로세스(`agy-eval.mjs`)가 격리 HOME의 plugin 사본으로 한다: 목록(`antigravityLive`), `ended`, `heldNow`, `antigravityPeer.send`(`resume:false`), `reportOf`. `markWoken`은 오래 사는 드라이버가 부른다(`woken_by` = 드라이버).
- 결과는 `ROOT/out/<mode>.jsonl`(단계마다 한 줄), ACP 원문 `acp-<mode>.jsonl`(글은 300자에서 자름), `k3-<mode>-system-message.txt`.

| # | 단계(`agy-acp.mjs pps`) | 통과 |
| --- | --- | --- |
| K3 | `K3 start instructions in transcript` | 대화 기록의 SYSTEM_MESSAGE 하나에 `instructionsFor('antigravity')` 전문 1회, 끝 문장(`… goes to an agent.`) 1회 |
| K4 | `turn X`의 `seen` | `presence` = front pid, `owner`(턴 도중 `report.active.ownerPid`) = worker pid |
| K4 | `pps 1`·`pps 2`(close로 worker가 내려간 뒤) | 둘 다 목록에 있음, `ended:false`, `heldNow:true`, `send:"started"`. `tree after close`에 front만 남음 |
| K4 | `turn owner before kill` → `pps 3b` | 턴 주인 argv `agy acp --worker`, presence argv front. worker `kill -9` 뒤 `report.last = {outcome:"error", derived:"dead"}`, 대화는 목록에 남음 |
| K4 | `pps 4`(front 종료) | 목록에서 빠짐, `ended:true`, `heldNow:false`, `queued` |
| K5 | `single`·`print`·`terminal` | presence pid = 턴 주인 = 그 agy, `run`이 `acp`·`print`·`terminal`. 앞 판으로 돌린 결과와 같은 값(pid만 다름). 터미널은 첫 턴에 깨우기 등록(열쇠 owner = 그 agy)이 되고 send가 `started`, agy가 끝난 뒤 `queued` |

- 터미널 agy는 새 HOME에서 첫 실행 화면(색 테마, 데이터 수집 동의)을 띄운다. `agy-terminal.mjs`가 테마는 기본값, 동의 칸은 끈 채로 넘긴다(agy 1.6.0 화면 문구에 기댄다. 문구가 바뀌면 `stepOnboarding`을 고친다). 모델의 `sleep` 명령 허락 창이 뜨지 않게 `--dangerously-skip-permissions`로 띄운다(`run`은 그대로 `terminal`).
- 단일 `agy acp`의 kill 단계는 agy 자체를 죽인다(그 자체가 턴 주인). 그 뒤의 값은 `error/dead`, 목록에서 빠짐이다.
- Windows·Mac에서는 돌려 보지 않았다(pps 유무와 worker argv 미확인).

## 남는 것

- Codex rollout(`~/.codex/sessions/…`)과 `state_5.sqlite` threads 행. Claude는 기록을 남기지 않는다(`--no-session-persistence`). Antigravity는 격리 HOME을 지우면 남는 것이 없다.
