# PocketVerse 구현 계획

상태: v1 (2026-12-02, Coordinator). 각 Phase 종료 시 Coordinator가 결과를 검토하고 다음 Phase 진행 여부를 결정한다.

## 진행 방식
- Coordinator(Claude Code): 설계·작업 분해·Worker 지시·코드 리뷰·검증·통합·보고. **기능 코드를 직접 작성하지 않는다.**
- Codex Worker: Orca `orchestration worker-start`로 생성. Worker마다 별도 Git worktree/브랜치. 규칙은 `AGENTS.md`.
- 브랜치: `main`(Coordinator 문서·통합 결과만), Worker 브랜치(`phase<N>-<role>` 등 Orca가 생성), 로컬 통합 브랜치 `integration/phase<N>`.
- **원격 Push와 `main` Merge는 사용자 승인 후에만** 수행한다.

## Phase 1 — 기술 검증 (현재)

목표: 8 GB GPU에서 Idol이 실제 PLY를 만들고, PlayCanvas가 여러 PLY를 동시에 표시·변환할 수 있음을 증명한다. 로그인·Supabase·복잡한 UI는 하지 않는다.

| Task | 담당 | 명세 | 산출물 |
|---|---|---|---|
| P1-AI | AI Engineer (Codex) | `docs/phase1/P1-AI.md` | `ai/` 패키지, 환경 검증, 실제 PLY, `docs/benchmarks/PHASE1_AI_BENCHMARK.md` |
| P1-ENGINE | 3D Engine Engineer (Codex) | `docs/phase1/P1-ENGINE.md` | `engine/` 패키지·sandbox, 픽스처, `docs/benchmarks/PHASE1_ENGINE_BENCHMARK.md` |
| P1-INT | Coordinator 지시 → 3D Engine Engineer | P1-AI·P1-ENGINE 완료 후 작성 | 로컬 `integration/phase1`에서 실제 Idol PLY 5개를 sandbox에 배치, 결과 보고 |

의존성: P1-AI ∥ P1-ENGINE (독립, 병렬) → P1-INT
교환 계약: `docs/DATA_MODEL.md` §2 Idol PLY 계약. 엔진은 AI 결과를 기다리지 않고 같은 형식의 절차적 픽스처로 개발한다.
공유 데이터 위치: `D:\Side_project\PocketVerse\.data\` (Git 제외). AI 결과는 `.data/phase1/ai/outputs/`에 둔다.

### Phase 1 종료 기준
- [ ] RTX 5060에서 Idol 실제 추론으로 PLY 생성 (최소 Low/Medium, 가능하면 High/Ultra)
- [ ] 품질별 생성 시간, 피크 VRAM, 파일 크기 측정표
- [ ] OOM 처리 후 다음 작업 정상 실행 확인
- [ ] PlayCanvas에서 PLY 렌더링, 5개 동시 표시, 선택·이동·회전·크기 변경 동작
- [ ] 품질별·개수별 렌더링 FPS 측정표
- [ ] 축 보정 상수와 피벗 규칙 확정 (`DATA_MODEL.md` 갱신)
- [ ] 기본 품질 프리셋 결정
- [ ] 사용자 조치: DINOv3 접근 승인 (`LICENSE_REVIEW.md` §4)

## Phase 2 — 이미지 생성 파이프라인
Backend Engineer: FastAPI(`/generations`, `/assets`), 업로드 검증, Redis + RQ, Docker Compose(Redis), `.env.example`.
AI Engineer: `gpu_worker/` (모델 1회 로드, 동시 1개, 단계별 상태, OOM 처리), 결과 저장 + `meta.json`.
Frontend Engineer: React/Vite/Tailwind/shadcn 기반, 업로드·진행 상태·360° 미리보기 화면 (엔진 패키지 사용).
종료 기준: 브라우저에서 업로드 → 생성 → 미리보기까지 실제 동작, API·Worker 테스트 통과.

## Phase 3 — 월드 에디터
3D Engine Engineer: 환경 템플릿 3종, Gizmo·Snap 완성, Undo/Redo 명령 모델, 저장/복원.
Frontend Engineer: 에디터 레이아웃(좌·중·우·상·하), 라이브러리, Hierarchy, Inspector.
Backend Engineer: World CRUD, Asset 삭제 참조 무결성.
종료 기준: 5개 이상 오브젝트 배치·편집·저장·복원, Playwright E2E.

## Phase 4 — 사용자 서비스
Supabase Auth/DB/Storage, 마이그레이션·RLS, 사용자별 데이터, 공유 링크, 읽기 전용 뷰어.
종료 기준: 타 사용자 데이터 접근 차단 테스트, 공유 링크로 참조 Asset만 접근 가능.

## Phase 5 — 최적화·통합 테스트
GPU 메모리·FPS 재측정, SOG 압축 검토(`splat-transform`), 작업 큐 안정성, 오류 처리, 브라우저 호환성, UI 완성도, README·Windows 실행 스크립트.
