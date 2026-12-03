# PocketVerse 구현 계획

상태: v1 (2026-12-02, Coordinator). 각 Phase 종료 시 Coordinator가 결과를 검토하고 다음 Phase 진행 여부를 결정한다.

## 진행 방식
- Coordinator(Claude Code): 설계·작업 분해·Worker 지시·코드 리뷰·검증·통합·보고. **기능 코드를 직접 작성하지 않는다.**
- Codex Worker: Orca `orchestration worker-start`로 생성. Worker마다 별도 Git worktree/브랜치. 규칙은 `AGENTS.md`.
- 브랜치: `main`(Coordinator 문서·통합 결과만), Worker 브랜치(`phase<N>-<role>` 등 Orca가 생성), 로컬 통합 브랜치 `integration/phase<N>`.
- **원격 Push와 `main` Merge는 사용자 승인 후에만** 수행한다.

## Phase 1 — 기술 검증 (완료, 2026-12-03)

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
근거 보고서: `docs/benchmarks/PHASE1_AI_BENCHMARK.md`(AI), `PHASE1_ENGINE_BENCHMARK.md`(엔진), `PHASE1_INT_REPORT.md`(통합).

- [x] RTX 5060에서 Idol 실제 추론으로 PLY 생성. Low부터 Ultra(262,144개)까지 입력 3장 × 4품질, 웜 48/48 성공.
- [x] 품질별 생성 시간, 피크 VRAM, 파일 크기 측정표. 권장 구성의 Medium은 70.18초, reserved 5,922 MiB, 4,456,863 B.
- [x] OOM 처리 후 다음 작업 정상 실행 확인. 상주·저VRAM 모드 모두 실제 모델 OOM 뒤 같은 러너로 재생성했다.
  - 할당기 테스트를 고친 뒤 상주 모드 GPU 전체 테스트는 다시 돌리지 않았다(저VRAM 4/4는 통과).
- [x] PlayCanvas에서 PLY 렌더링, 실제 Idol PLY 5개 동시 표시, 선택·이동·회전·크기 변경, 복제·삭제, 저장·복원(오차 ≤ 1e-4).
- [x] 품질별·개수별 렌더링 측정표. 지표는 vsync 60 Hz FPS·1% low와 GPU 타이머 p95다.
  - 1080p 5개 배치에서 Ultra 픽스처(1,310,720개)까지 1% low 59.46 FPS, GPU p95 1.90 ms로 기준을 통과했다.
  - 실제 High·Ultra 출력의 렌더링은 미측정이다.
- [x] 축 보정 상수와 피벗 규칙 확정. `DATA_MODEL.md` normalization v2(Idol PLY는 y-down, 입력 시점 정렬)이며, 실제 출력 5개로 화면 확인했다.
- [x] 기본 품질 프리셋 결정: **Medium**. 실행 설정은 `optimize=True`, `low_vram=False`, `set_per_process_memory_fraction(0.78)`(모델 로드 전)이다.
- [x] 사용자 조치: DINOv3 접근 승인 (2026-12-02 확인)

### Phase 2로 넘기는 사항
- **추론 시간:** Medium 1장에 약 70초(첫 실행은 컴파일 포함 약 100~125초)다. 진행 상태 UI와 작업 큐가 이를 전제로 해야 한다. 생성 시간은 품질과 거의 무관하다(샘플링이 대부분).
- **메모리 상한:** GPU Worker는 모델 로드 전에 메모리 상한 0.78을 적용한다. 데스크톱이 VRAM을 많이 쓰면 저VRAM 모드로 대체한다. 상한이 없으면 WDDM 공유 메모리로 넘쳐 인코딩이 느려졌다.
- **normalization v2:** 생성 시 `_camera.json`의 yaw·pitch로 계산한다(`ai/src/pocketverse_ai/metadata.py`). 기존 Asset 재계산은 `ai/scripts/update_normalization.py`를 쓴다.
- **아쉬운 점 1:** P1-INT용 PLY 생성 스크립트가 `.data`에만 있다. Phase 2의 `gpu_worker/`가 정식 생성 경로가 된다.
- **아쉬운 점 2:** Chrome 벤치마크에서 창 가림·절전으로 약 1 Hz 스로틀링이 관측됐다. 회피 설정은 `engine/scripts/`에 있다. Phase 5 재측정 때도 같은 설정을 쓴다.

## Phase 2 — 이미지 생성 파이프라인 (진행 중, 2026-12-03 시작)

공통 계약: `docs/phase2/P2-CONTRACT.md`, `shared/schemas/generation-job.schema.json`

| Task | 담당 | 명세 | 산출물 |
|---|---|---|---|
| P2-BACKEND | Backend Engineer (Codex) | `docs/phase2/P2-BACKEND.md` | `backend/`, `infra/`, Redis·backend 실행 스크립트, `.env.example`, `backend/openapi.json` |
| P2-GPU | AI Engineer (Codex) | `docs/phase2/P2-GPU.md` | `gpu_worker/`, 필요한 `ai/` 변경, `docs/benchmarks/PHASE2_GPU_WORKER.md` |
| P2-WEB | Frontend Engineer (Codex) | `docs/phase2/P2-WEB.md` | `web/`, 엔진 미리보기 API |
| P2-INT | Frontend Engineer (P2-WEB Worker 연속) | `docs/phase2/P2-INT.md` | 로컬 `integration/phase2`에서 실제 업로드 → 생성 → 미리보기 E2E, 실패 경로, `docs/benchmarks/PHASE2_INT_REPORT.md` |

의존성: P2-BACKEND ∥ P2-GPU ∥ P2-WEB (계약으로만 연결) → P2-INT

### Phase 2 종료 기준
- [ ] 브라우저에서 실제 사진 업로드 → 실제 Idol 생성 → 360° 미리보기까지 동작 (headed Playwright E2E)
- [ ] 실패 경로(잘못된 이미지, 대기 취소, GPU 오류)가 사용자 문구로 표시되고 성공처럼 보이지 않음
- [ ] API·GPU Worker·Web 테스트 통과, Worker 경로의 생성 시간·VRAM 측정
- [ ] 모든 서비스가 127.0.0.1에만 바인딩, 비밀값·업로드·생성물이 Git에 없음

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
