# 영구기억 층 — 진짜 앱 확인 다시 돌리기

기억 파일 둘(`sessions/<이름>/memory.md`, `.head/memory.md`)이 세 앱의 시작·압축·/clear 때 모델에 닿는지, 상한을 넘는 add와 대화 안 작업·워커의 쓰기가 거절되는지, 범위 `session`인 대화에 전체 기억이 들어가지도 고쳐지지도 않는지(환경 변수, 시작 파일 `memory` 칸), 긴 `context.md`에서도 잘리지 않는지, 기억 파일이 없으면 시작 글이 앞 판과 같은지를 진짜 Claude Code·Codex·Antigravity로 본다. 단위 시험(`scripts/memory.test.mjs`)은 상한·형식·범위 사슬(Codex compact, Antigravity CHECKPOINT, /clear, 도구 거절)·쓰기 거절·시작 글 자리를 본다. 이 폴더의 스크립트는 `node --test scripts/*.test.mjs`에 걸리지 않는다. 모델 사용량이 든다.

## 공통

- `PKG` = 확인할 `packages/context` 작업 사본. `ROOT` = 운영 프로젝트 **밖**의 빈 임시 폴더(예: `/tmp/<이름>/claude`). 스크립트마다 새 폴더. 끝나면 `rm -rf "$ROOT"`(인증 복사본째 지운다).
- 모든 앱은 격리 HOME(`ROOT/home`)으로 돈다. 운영 `~/.claude`·`~/.codex`·`~/.gemini` 아래에 대화 기록이나 설정을 남기지 않는다.
  - Claude: 운영 `~/.claude/.credentials.json`의 access token만 `CLAUDE_CODE_OAUTH_TOKEN`으로 그 실행의 환경에 준다. 파일로 복사하지 않고 refresh token을 넘기지 않으므로 운영 token을 바꾸지 않는다(만료가 가까우면 운영 쪽이 새로 받은 뒤 다시 돌린다).
  - Codex: `CODEX_HOME=ROOT/codex-home`. 운영 `~/.codex/auth.json`을 복사하되 refresh token을 자리표시 값으로 바꾼다(복사본은 운영 token을 돌리지 못한다). 이 판의 시작 hook(`codex-hook.mjs start`, `additionalContextLimit=0`)과 도구 서버(이름 `session`)를 그 CODEX_HOME의 `config.toml`에 붙이고, `hooks/list`로 받은 hash로 그 hook만 그곳에서 신뢰한다.
  - Antigravity: `../instructions-pps/agy-home.mjs`가 만든 격리 HOME(이 판만 든 plugin, agy 인증 파일 복사본).
- 설치된 head-context는 끄고 이 판만 싣는다(Claude `--plugin-dir "$PKG"` + `enabledPlugins` false).
- 사람 대화로 띄운다: Claude는 `HEAD_CONTEXT_PERSON=1`(모바일챗과 같음, 없으면 `claude -p` 대화는 워커로 보고 쓰기를 거절한다), 자리는 `HEAD_CONTEXT_SESSION=s1`. Codex·Antigravity는 시작 파일 `.head/state/start/<앱>-<ID>.json`을 대화를 만든 뒤 첫 입력 전에 쓴다(모바일챗과 같음).
- 판정은 모델에 실제로 닿은 글로 한다: Claude 대화 기록의 SessionStart 첨부(`hook_success`·`hook_additional_context`), Codex rollout의 developer 메시지, Antigravity 대화 기록의 SYSTEM_MESSAGE.

## 돌리기

```sh
node claude.mjs "$PKG" "$ROOT1"                    # 1·2·3·4 (Claude). E2E_LONG_CONTEXT=<긴 context.md> 로 4의 context.md를 준다
node codex.mjs "$PKG" "$ROOT2"                     # 1·2·3 (Codex app-server)
node ../instructions-pps/agy-home.mjs "$PKG" "$ROOT3" && node agy.mjs "$ROOT3"     # 1·3 (Antigravity ACP)
git archive <앞 판 커밋> packages/context | tar -x -C "$ROOT4/base"
node same.mjs "$ROOT4/base/packages/context" "$PKG" "$ROOT4"                        # 5
```

결과는 `ROOT/out/<앱>.jsonl`(단계마다 한 줄, `judge` 줄의 `pass`)과 대화 기록 사본.

| # | 스크립트 단계 | 통과 |
| --- | --- | --- |
| 1 | `claude.mjs 1 judge` | 대화 A에서 모델이 `memory add`(session·global 각 1)를 하고, 새 대화 B의 시작·`/compact` 뒤·`/clear` 뒤 시작마다 머리말(`# 기억`)·두 항목이 1회. memory는 session과 다른 출력. 압축 요약은 PreCompact가 시킨 한 줄 그대로 |
| 1 | `codex.mjs 1 judge` | 새 thread B의 시작, `thread/compact/start` 뒤, /clear(새 thread, 시작 파일 `previous: B`)의 developer 메시지에 머리말·두 항목이 1회, `# 작업 세션` 뒤 |
| 1 | `agy.mjs 1 judge` | 새 대화 B의 시작, `/compact` 뒤 다음 입력(CHECKPOINT 복원), /clear(새 대화, 시작 파일 `previous: B`)의 SYSTEM_MESSAGE에 머리말·두 항목이 1회. 첫 턴에 도구 서버가 아직 안 떠 모델이 도구가 없다고 답하면 add를 다시 시킨다(최대 3번) |
| 2 | `claude.mjs 2 judge` | 13번째 add가 `Memory Full: 작업 세션 기억의 항목 수 12개 …`와 목록, `memory.md` sha 그대로. Agent 하위 작업과 `claude -p` 워커(`HEAD_CONTEXT_PERSON` 없음)의 add는 `FORK_WRITE_REFUSED`, list는 됨 |
| 2 | `codex.mjs 2 judge` | `spawn_agent` 작업의 add는 `FORK_WRITE_REFUSED`, list는 됨, sha 그대로 |
| 3 | `claude.mjs 3 judge` | `HEAD_CONTEXT_MEMORY=session` 대화의 시작에 `## 전체 기억` 없음·세션 층 있음, `scope:"global"` list·add 거절(목록 없음) |
| 3 | `codex.mjs 3 judge` | 시작 파일 `memory:"session"` thread의 시작과 압축 뒤에 `## 전체 기억` 없음, global list·add 거절, 전체 파일 그대로 |
| 3 | `agy.mjs 3 judge` | 시작 파일 `memory:"session"` 대화의 시작, `/compact` 뒤 복원, 그 대화의 /clear(시작 파일 `previous`만)에 `## 전체 기억` 없음, 연결 `memory`가 둘 다 `session`, global list·add 거절, 전체 파일 그대로 |
| 4 | `claude.mjs 4 judge` | 긴 `context.md`, 열린 작업 브랜치, 첫 실행 안내, 두 층 꽉 참(날짜 120일 전): session 출력에 `…(context.md 뒷부분 생략` 없음, memory 출력이 모든 줄을 담고 `HOOK_BUDGET` 이하, 받은 글에 `Output too large` 없음 |
| 5 | `same.mjs 5 claude` | 기억 파일 없는 같은 프로젝트(같은 자리에 같은 사본)를 앞 판과 이 판으로 시작·`/compact`·`/clear`: ID·날짜·시각을 가리면 모든 SessionStart 출력이 같고 이 판의 memory 출력이 없다 |
| 5 | `same.mjs 5 codex/antigravity (hook level)` | 같은 입력을 두 판의 시작 hook script에 준다(앱 없음). 안내문은 Memory 절이 일부러 더해졌으므로 앞 판의 안내문을 이 판 것으로 바꿔 놓고 비교한다 |

- 안내문이 바뀌므로 `../instructions-pps`의 K1~K3도 다시 돌린다. 격리 HOME에서 돌리려면 K1은 `env -i PATH=… HOME=<빈 폴더> CLAUDE_CODE_OAUTH_TOKEN=<access token>`, K2는 `env -i PATH=… HOME=<빈 폴더> CODEX_HOME=<auth.json 복사본(refresh 자리표시)만 든 폴더>`로 띄운다.
- 확인하지 않는 것: Antigravity 하위 에이전트의 `memory` 호출(swarm fork에는 MCP 서버가 없다, `APP_INSTRUCTIONS.antigravity`). 하위 에이전트가 root 대화의 범위로 거절되는 것은 단위 시험이 도구 서버로 본다.

## 남는 것

- `ROOT`를 지우면 없다(격리 HOME·CODEX_HOME의 대화 기록과 인증 복사본 포함).
