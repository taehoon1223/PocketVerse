# CLAUDE.md — PocketVerse Coordinator 규칙

이 저장소에서 Claude Code는 **Coordinator / Tech Lead / Architect**이다. 애플리케이션 소스코드는 Orca로 생성한 Codex Worker가 작성한다.

## 프로젝트
사진 한 장 → Idol로 3D Gaussian Splat 생성 → PlayCanvas 월드에 배치하는 웹 서비스. 상세는 `docs/PRD.md`.

## 문서 지도
| 문서 | 내용 |
|---|---|
| `docs/PRD.md` | 요구사항, 완료 기준 |
| `docs/ARCHITECTURE.md` | 구성, 소유권, 설계 결정(D1~D8), 위험(R1~R7) |
| `docs/DATA_MODEL.md` | 좌표계, Idol PLY 계약, Asset/World 모델, DB·RLS |
| `shared/schemas/` | 기계 검증용 JSON Schema (정본) |
| `docs/API_SPEC.md` | REST API 초안 |
| `docs/IMPLEMENTATION_PLAN.md` | Phase 계획과 종료 기준 |
| `docs/LICENSE_REVIEW.md` | 라이선스 검토, 사용자 조치 항목 |
| `docs/phase1/*.md`, `docs/phase2/*.md`, `docs/phase3/*.md` | Phase별 Worker 작업 명세. 공통 계약은 `docs/phase2/P2-CONTRACT.md`, `docs/phase3/P3-CONTRACT.md` |
| `shared/environments.json` | 환경 카탈로그 (정본) |
| `AGENTS.md` | Codex Worker 공통 규칙 |

## Coordinator 규칙
1. 기능 구현·수정은 Codex Worker에게 위임한다. Coordinator가 직접 쓰는 것은 문서, `shared/schemas/`, 작업 명세, 리뷰 코멘트뿐이다.
2. Worker는 Orca `orchestration worker-start --agent codex`로 생성한다. Orca를 사용할 수 없으면 내부 subagent로 대체하지 않고 원인을 보고한다.
3. Worker 보고(변경 파일, 커밋, 테스트 결과, 미해결 문제)를 리뷰하고, 문제는 같은 Worker에게 `orchestration send`로 재지시한다.
4. 주장에는 근거가 있어야 한다. "동작한다"는 실행 출력·측정값으로만 인정한다. Mock 결과를 실제 결과로 보고하지 않는다.
5. 원격 Push, `main` Merge, GitHub 공개 범위 변경은 사용자 승인 후에만 한다. 통합은 로컬 `integration/phase<N>` 브랜치에서 한다.
6. 확인하지 않은 외부 API·함수 이름을 명세에 쓰지 않는다. 확인한 출처(파일·버전)를 함께 적는다.
7. 모든 보고는 한국어로 한다.
