# head-method

HEAD가 일하는 방식을 더하는 애드온 플러그인이다. 코어 플러그인 `head-context` 위에 얹어 쓴다. 애드온은 코어의 `start-job`(일 시작)·`research`(조사) 스킬을 가리키고, 코어는 이 애드온에 기대지 않는다.

강제 장치(훅·통과 검사)는 없다. 일의 방향이 정해졌을 때 모델이 읽는 범용 제품·개발 방법론 스킬 셋이고, 항목마다 배경(왜)·지침(무엇을)·적용 범위(어디에 쓰고 안 쓰나)를 둔다. `SKILL.md` 본문에는 늘 쓰는 핵심만 두고, 특정 단계·상황에서만 필요한 상세 절차는 스킬 안 `references/*.md`로 나눠 본문에서 조건과 함께 가리킨다.

| 스킬 | 언제 읽나 | 담은 것 | 조건부 상세 절차 |
|---|---|---|---|
| `product-planning` | 제품·서비스를 기획하거나 PRD를 쓰거나 지표·계측을 정할 때 | 사용자 관점 출발(문제 → 가치 → 유저플로우) / 사람이 결정할 주제와 이유만 쓰는 PRD 4주제 / 관찰 목적 → 지표 정의 → 측정 수단(DB 우선, DB에 남지 않는 구간만 계측 이벤트) / 결정 문서와 변경 정본(그래프 패치) 분리 | `references/zero-to-one.md`: 코드 없는 새 제품의 초기 구축 5순서 |
| `development` | 코드를 쓰거나 고치기 전, 개발을 계획하거나 맡기기 전, 개발 계획·배포 후보를 검수할 때 | 필요한 것만 만든다 / 업무 규칙과 검사는 한곳에서 / 같은 데이터는 한 곳에만 저장 / 결정과 미룬 이유는 주석이 아니라 정본에 / 되풀이되는 실수는 자동 검사나 구조로 / 실제 환경 증거로 완료 확인 / 위험·복잡도 0·1·2단에 맞춘 개발기획 / 독립 검수는 구현 직전 계획 리뷰와 배포 전 대조 두 관문에 | `references/change-planning.md`: 1·2단의 독립 개발기획, 상세 변경 계획(약식·정식), 백지 계획 리뷰, 구현 위임 |
| `product-graph` | 제품 그래프가 있는 앱에서 기획을 시작하거나 내부를 조사할 때 | 제품 그래프의 의의 / 눈높이 3층과 시간축 운영 그래프, 두 조회 줄기 / 원본 우위 단방향 색인 / 그래프로 시작하고 원본으로 확인 | `references/release-sync.md`: 배포 전후 대조와 스냅샷 교체. `references/post-hoc-restore.md`: 기존 제품의 사후 복원 |

포장은 head-context와 같다. Claude Code는 `.claude-plugin/plugin.json`, Codex는 `.codex-plugin/plugin.json`(`skills: ./skills`), Antigravity는 루트 `plugin.json`을 읽고 셋이 `skills/`를 같이 쓴다. 도구 서버와 훅은 없다.

## 0.2.4에서 바뀐 것

- `product-graph/SKILL.md` §2: 「경험 → 구현」 조회 줄기를 해상도 순서로 적었다(1층 목차: 제품코어·유저저니·IA와 운영 그래프의 진행 중인 일 → 2층 유저 활동·화면·화면요소·정책·핵심 설계 묶음 ↔ 3층 기능 → 모듈·코드 → DB·데이터·외부 연결). 범위가 아직 열린 기획·조사·백지 검수는 1층 목차로 들어가 필요한 절과 영역만 열고, 대상 노드를 이미 아는 조회·변경은 그 노드의 층으로 바로 가서 그 노드가 속한 영역·활동·진행 중인 일을 확인한다. 다른 줄은 바꾸지 않았다.

## 0.2.3에서 바뀐 것

- `development/SKILL.md` · `references/change-planning.md`: 변경 흐름 검증을 저장소 E2E·통합 시나리오 중심으로 일원화하고 해당 흐름이 덮는 기존 유닛테스트를 함께 지우며, 유닛테스트는 조용히 틀리면 피해가 큰 순수 규칙(돈·쿼터·권한·데이터 무결성)에만 쓰도록 정리했다. 1단 개발 방향의 배포 순서·롤백·데이터 이관은 스키마·영속 데이터·배포 순서가 실제로 바뀔 때만 적고, 백지 계획 리뷰의 과설계 판정 대상에 불필요한 호환·방어 분기와 중복 유닛테스트를 포함했다.

## 0.2.2에서 바뀐 것

- 스킬 셋(`product-planning`·`development`·`product-graph`)과 `references/` 네 문서의 본문을 영문으로 옮겼다. 규칙·조건·예외·이유는 0.2.1 한국어 본문과 같고 언어만 바뀌었다(한국어 원문과 문장 단위로 두 번 대조했다). 한국어 본문을 읽은 모델이 억지 순우리말 낱말을 따라 쓰는 일을 줄이려는 것이다.
- 용어는 한 가지로 맞췄고 파일마다 첫 등장에 한국어 정본 이름을 붙였다: core design bundle(`핵심 설계 묶음`), meaning files(`뜻 파일`), graph patch(`그래프 패치`)·canonical change record(변경 정본), dev direction(개발 방향)·dev planning(개발기획)·detailed change plan(상세 변경 계획), blind plan review(백지 계획 리뷰), pre-deploy diff(배포 전 대조), screen element(`화면요소`).
- 스킬 설명(frontmatter `description`)도 영문이다. `plugin.json` 설명과 이 README는 한국어 그대로다.

## 0.2.1에서 바뀐 것

- `product-graph/references/release-sync.md` · `development/SKILL.md`: 화면·안내·유저 활동에 영향이 있는 배포(및 주기적 판 갱신)에서는 배포 전 대조 3·4번에 코드·패치 미수령 새 맥락의 **바뀐 화면·흐름 유저 입장 점검**과 **유저 시선 ↔ 코드·정책 대조** 축을 함께 돌리도록 추가했다(순수 내부·백엔드 변경은 생략).

## 0.2.0에서 바뀐 것

- `product-planning` 스킬을 이 애드온으로 옮겼다(전에는 코어 저장소의 `packages/skills/product-planning`). 사람 결정용 PRD 4주제, 관찰 → 지표 → 측정 도출 사슬, 결정 문서와 그래프 패치 분리, `0→1` 초기 구축 절차를 더했다.
- `development`: 3절에 새 테이블은 이유를 밝혀 사람 승인을 받는다는 줄, 5절에 자동 검사로 막을 수 없는 기준은 예외 줄 대신 상위 기준을 포괄 문장으로 다시 쓴다는 줄을 더했다. 7절을 위험·복잡도 0/1/2단 분기로, 8절을 독립 검수 두 관문(구현 직전 백지 계획 리뷰 1회, 배포 전 변경 정본 ↔ 후보 코드 대조 1회)으로 바꿨다.
- `product-graph`: 눈높이 3층(1층 지표 정의, 2층 화면 밖 접점을 포함한 화면요소와 핵심 설계 묶음, 3층 보조 원본)과 운영 그래프 8노드의 맞물림, 원본 우위 단방향 색인(그래프 직접 편집 금지)으로 다시 썼다. 배포 전후 대조와 사후 복원 절차를 `references/`로 더했다.

## 설치

head-context와 같은 마켓(`Won6314/head-agent-core`)에 있다.

```
/plugin install head-method --marketplace Won6314/head-agent-core
agy plugin install https://github.com/Won6314/head-agent-core/tree/main/packages/method
```
