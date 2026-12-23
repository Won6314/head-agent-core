# head-cross 0.1.0

Codex에서 Claude 또는 Gemini에 읽기 전용 검토를 한 번 요청한다. Codex 마켓의 `head-cross` 플러그인에는 [스킬](skills/head-cross/SKILL.md), CLI, 설치 시점의 모델 목록이 들어 있다. 별도 서버와 자동 재시도는 없다.

```sh
node bin/head-cross.mjs models [--json]
node bin/head-cross.mjs run --model <이름> --cwd <폴더> [--runtime claude|antigravity] \
  [--prompt-file F] [--context F] [--out F] [--timeout 초] [--json]
```

요청은 파일 또는 표준 입력으로 준다. 맥락 파일은 요청 앞의 `<context>` 블록에 들어간다. 기본 제한 시간은 1800초다. `gemini-*`는 Antigravity로, 나머지는 Claude로 보낸다. `gpt-*`와 `openai/*`는 Codex의 `spawn_agent`를 쓴다. 목록에 없는 모델은 경고 후 실행기에 넘긴다.

폴더 탐색은 Claude에 맡긴다. Gemini에는 읽어야 할 파일의 절대 경로를 요청에 적는다. 실행 파일은 `HEAD_CROSS_CLAUDE_BIN` 또는 `HEAD_CROSS_AGY_BIN`, 사용자 로컬 실행 파일 폴더(`~/.local/bin`), `PATH` 순으로 찾는다.

Claude는 읽기·검색·웹 도구만 사용한다. Gemini에는 Python 3, Linux Landlock ABI 4 이상과 기존 Antigravity 로그인이 필요하다. 호출마다 인증 토큰 사본과 임시 작업 폴더를 만들고 종료할 때 삭제한다. 사전 훅 점검이나 커널 쓰기 제한을 적용할 수 없으면 실행을 거부한다. Landlock은 네트워크를 차단하지 않는다.

기본 출력은 답이고 진단은 표준 오류로 보낸다. `--json`은 `ok`, `runtime`, `model`, `effort`, `durationMs`, `answer`, `usage`, `error`를 반환한다. `--out` 파일은 성공할 때 답으로 원자적으로 교체한다.

| 종료 코드 | 결과 |
|---|---|
| 0 | 답을 받음 |
| 2 | 잘못된 인자, 빈 요청, 지원하지 않는 모델 또는 설정 |
| 3 | CLI, 인증 또는 격리 준비 실패 |
| 4 | 실행 실패 또는 빈 답 |
| 124 | 시간 초과 |

`node --test test/run.test.mjs`는 실제 모델을 호출하지 않는다.
