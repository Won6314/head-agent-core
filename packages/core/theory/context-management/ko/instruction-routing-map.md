# HEAD 지침 라우팅 지도

[작업 지침 글로 돌아가기](01-instructions-on-demand.md) · [English](../instruction-routing-map.md)

이 지도는 광고된 Skill이 top-level workflow를 선택하고, Skill 본문이 현재 조건에 맞는 reference나 procedure 하나를 읽는 흐름을 보여 준다. `HEAD_CORE.md`는 안정적인 ownership과 판단 원칙을 제공하며 파일이나 workflow를 라우팅하지 않는다.

## 지침 표면

```text
항상 읽는 원칙
└── packages/core/head/HEAD_CORE.md

광고되는 workflow 표면
├── packages/context/skills/*/SKILL.md      (head-context: start-job, research)
├── packages/method/skills/*/SKILL.md       (head-method: product-planning, development, product-graph)
└── packages/skills/*/SKILL.md              (delegate-once, agent-reply)

조건에 따라 읽는 상세 표면
├── packages/method/skills/*/references/*.md
└── packages/procedures/**/*.md
```

## 전체 라우팅

```mermaid
flowchart TD
    R["사용자 요청"] --> SJ["start-job/SKILL.md"]
    SJ --> KIND{"일의 성격"}
    KIND -->|"방법이나 품질 기준을 아직 모름"| EXPLORE["탐색·품질 연구<br/>(채점 방식, 접근 2~3개, 입구 점검, 손절 조건)"]
    KIND -->|"제품·코드 변경"| DEV["development/SKILL.md<br/>위험·복잡도 0/1/2단"]
    KIND -->|"그 밖의 일"| M{"실행 ownership 선택"}
    DEV -->|"1단 또는 2단"| CP["development/references/change-planning.md"]
    M -->|"실행이 HEAD context와 계속 연결됨"| DIRECT["Direct HEAD 실행"]
    M -->|"bounded result 하나가 한 번 반환 가능"| ONCE["delegate-once/SKILL.md"]
    CP --> ONCE
    ONCE --> WORKER["정확한 delegate-once worker branch 하나"]
```

## head-method 내부 라우팅

```mermaid
flowchart TD
    PP["product-planning/SKILL.md"] -->|"코드 없는 새 제품"| Z["references/zero-to-one.md"]
    DEV["development/SKILL.md"] -->|"1·2단 변경"| CP["references/change-planning.md"]
    PG["product-graph/SKILL.md"] -->|"배포 전 대조·배포 뒤 스냅샷 교체"| RS["references/release-sync.md"]
    PG -->|"문서가 없거나 낡은 기존 제품"| PH["references/post-hoc-restore.md"]
    CP -->|"1단 구현 또는 개발기획"| DW["procedures/delegate-once/workers/developer.md"]
    CP -->|"2단 확정 명세 구현"| CW["procedures/delegate-once/workers/coder.md"]
```

변경은 단일 결과 하나씩 나아간다: 독립 개발기획 → HEAD 확정 → 백지 계획 리뷰 1회 → 구현. 단계마다 따로 한 번 위임하고, HEAD가 그 결과를 재통합한 뒤 다음으로 간다.

## 역할 인덱스

| 지침 표면 | 역할 | 선택 조건 |
|---|---|---|
| `packages/context/skills/start-job/SKILL.md` | 문제 → 목표 → 조건, 일의 성격, 진행 방식 | 해결책을 내놓거나 만들기 전 |
| `packages/method/skills/product-planning/SKILL.md` | 사용자 관점 기획, 결정용 PRD, 관찰 → 지표 → 측정 | 제품·서비스·사용자용 시스템을 기획할 때 |
| `packages/method/skills/development/SKILL.md` | 개발 기준, 위험·복잡도 단계, 독립 검수 두 관문 | 코드 변경을 쓰거나 계획·위임·검수하기 전 |
| `packages/method/skills/product-graph/SKILL.md` | 그래프로 시작하고 원본으로 확인 | 제품 그래프가 있는 앱을 기획·조사할 때 |
| `packages/skills/delegate-once/SKILL.md` | 정해진 일 한 종류를 워커 하나에게 | bounded result 하나가 한 번 반환 가능 |
| `packages/procedures/delegate-once/workers/` | 워커 실행 계약(`developer`, `coder`) | `delegate-once`가 그 워커를 고를 때 |

## 읽는 양

```text
항상 읽는 것 = Core와 project base instructions
광고되는 것 = genuine top-level Skill
조건에 따라 읽는 것 = Skill body 하나 + 정확한 reference나 procedure 하나 + 해당 동작을 바꿀 authority/evidence만
```

해결책을 내놓거나 만들기 전에 `start-job`을 거친다. start-job이 탐색과 제품 변경을 가르고 직접 작업·`delegate-once`를 고른다. 작업 컨텍스트가 커진 뒤에는 always-on Core가 대체물이 아니다. Core를 system prefix에 다시 넣지 않는다.
