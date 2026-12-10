---
name: tf-manager
description: 관리 TF(관리자 대화 하나가 구성원 대화들을 맡아 굴리는 TF)를 만들거나, 관리자가 되거나, 구성원으로 일할 때 읽는다. 관리 스크립트 쓰는 법이 있다.
---

# 관리 TF 안내

관리 TF는 관리자 대화 하나가 구성원 대화들에게 일을 전하고 보고를 모아 현황판을 고치는 TF다. 사용자는 관리자 대화와 옆의 현황판으로 TF 일을 보고 정한다. 이 스킬을 읽는 것만으로는 아무것도 등록되지 않는다.

관리 스크립트: 이 SKILL.md가 있는 폴더 기준 `../../scripts/tf.mjs`. 이 앱의 셸에서 `node <그 절대경로> <동작> [--키 값]`으로 부른다. 스크립트가 이 대화와 그 작업 폴더(프로젝트)를 스스로 알아보므로 어느 폴더에서 불러도 된다. 관리 TF에는 작업 세션에 연결된 대화만 참여한다. 연결돼 있지 않으면 먼저 작업 세션을 불러온다.

## 관리자가 되려면
- 사용자가 이 대화에 관리 TF 관리자를 맡겼을 때만 승격한다: `promote --name <폴더 이름(영문·숫자·한글·._-)> --title <제목> --goal <목표 한 줄> [--permission full|project]`. 권한은 이 TF에서 명령줄로 도는 구성원 턴의 권한이고, 사용자가 말하지 않았으면 full이다. full = 이 TF가 띄우거나 이어 돌리는 구성원 턴을 확인 창 없이 돌림(Claude `--permission-mode bypassPermissions`, Codex `--dangerously-bypass-approvals-and-sandbox`, Antigravity `--dangerously-skip-permissions`). project = Codex·Antigravity는 그 앱의 기본 권한, Claude는 `--permission-mode dontAsk`에 관리 스크립트 실행만 허락.
- 승격하면 그 출력으로 관리자 지침과 현황이 들어온다. 그 지침을 따른다. 압축·/clear·재시작 뒤에는 시작 안내가 같은 지침과 현황을 다시 넣는다.

## 관리자의 동작 (요약 — 자세한 것은 승격 때 들어오는 지침)
- `status` 현황 읽기 · `board --part goal|ask|move|answer|row|done …` 현황판 한 줄 고치기(`move --key K --to N`: 정할 것을 N번째 자리로, 빼면 맨 위). 현황판은 한눈에 보는 곳이라 짧게 쓰고 상세는 상세 칸에 쓴다(정할 것 `--title` 20자·`--recommend` 12자, 구성원 줄 `--next` 30자 이하)
- `spawn --role <맡은 일> --session <작업 세션> --prompt <첫 지시>` 같은 앱 새 대화를 구성원으로 띄우기
- `add --role <맡은 일> --conversation <대화 목록의 보낼 곳>` 있는 대화 묶기 · `remove --role <맡은 일> [--reason <까닭>]` 풀기
- `address <맡은 일>` 구성원 주소 · `close [--reason <까닭>]` TF 닫기

## 구성원이 되려면
- 구성원은 관리자가 묶거나(add) 띄워서(spawn) 되고, 스스로 `join --name <TF> --role <맡은 일>`로 들어갈 수도 있다. 스스로 들어가면 출력된 주소로 관리자에게 알린다.
- 묶이면 관리자가 구성원 안내를 보내고, 시작·압축·/clear 뒤에도 안내가 들어온다.
- 보고는 관리자에게 보낸다. 주소는 대화 목록의 보낼 곳(uds:…)과 claude:<id> 꼴 둘 다 된다. 대화 목록의 것을 쓰고, 목록에 없으면 `address 관리자`로 받은 것(안내에도 그 시점 주소가 있다)을 이 앱의 보내기 도구에 준다. 사용자 결정이 필요하면 관리자를 거친다.
