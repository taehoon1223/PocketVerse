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

## Phase 2 — 이미지 생성 파이프라인 (완료, 2026-12-03)

공통 계약: `docs/phase2/P2-CONTRACT.md`, `shared/schemas/generation-job.schema.json`

| Task | 담당 | 명세 | 산출물 |
|---|---|---|---|
| P2-BACKEND | Backend Engineer (Codex) | `docs/phase2/P2-BACKEND.md` | `backend/`, `infra/`, Redis·backend 실행 스크립트, `.env.example`, `backend/openapi.json` |
| P2-GPU | AI Engineer (Codex) | `docs/phase2/P2-GPU.md` | `gpu_worker/`, 필요한 `ai/` 변경, `docs/benchmarks/PHASE2_GPU_WORKER.md` |
| P2-WEB | Frontend Engineer (Codex) | `docs/phase2/P2-WEB.md` | `web/`, 엔진 미리보기 API |
| P2-INT | Frontend Engineer (P2-WEB Worker 연속) | `docs/phase2/P2-INT.md` | 로컬 `integration/phase2`에서 실제 업로드 → 생성 → 미리보기 E2E, 실패 경로, `docs/benchmarks/PHASE2_INT_REPORT.md` |

의존성: P2-BACKEND ∥ P2-GPU ∥ P2-WEB (계약으로만 연결) → P2-INT

### Phase 2 종료 기준
근거 보고서는 `docs/benchmarks/PHASE2_GPU_WORKER.md`(GPU Worker)와 `PHASE2_INT_REPORT.md`(통합)다. 원본은 `.data/phase2/`에 있다.

- [x] 브라우저에서 실제 사진 업로드 → 실제 Idol 생성 → 360° 미리보기까지 동작 (headed Playwright E2E)
  - 입력은 `real` 모드, Medium이다. 클릭부터 첫 렌더링 픽셀까지 113.5초였다(모델 로드 직후 첫 작업, 컴파일 포함).
  - PLY의 SHA-256이 API 본문, `X-Content-SHA256` 헤더, `meta.json`, 디스크 파일에서 모두 일치했다.
  - 정면 화면에서 오브젝트가 똑바로 서서 입력 시점을 향하는 것을 Coordinator가 확인했다(normalization v2).
- [x] 실패 경로(잘못된 이미지, 대기 취소, GPU 오류)가 사용자 문구로 표시되고 성공처럼 보이지 않음
  - 실서비스에서 확인한 것: `IMAGE_INVALID_FORMAT`, 대기 작업 취소, 실제 `JOB_TIMEOUT` 뒤 같은 PID로 복구, Worker 꺼짐 안내와 재시작 후 대기 작업 처리
  - `GPU_OOM` 복구는 P2-GPU 실제 GPU 테스트가 근거다.
- [x] API·GPU Worker·Web 테스트 통과, Worker 경로의 생성 시간·VRAM 측정
  - 테스트: backend 42, gpu_worker CPU 18, ai CPU 24, GPU 4, web Vitest 27, engine Vitest 12, Playwright 실서비스 6 + 회귀 9가 모두 통과했다.
  - Medium 웜 중앙값은 70.03초(Phase 1은 70.18초)다.
- [x] 모든 서비스가 127.0.0.1에만 바인딩, 비밀값·업로드·생성물이 Git에 없음
  - 6379·8000·5173 LISTEN이 모두 127.0.0.1이었다.
  - 추적 파일 검사에서 업로드·PLY·토큰·가중치는 0개였다. 이미지는 Phase 1의 절차적 픽스처 벤치마크 PNG 3개뿐이다.

### Phase 3로 넘기는 사항
- **VRAM 여유가 작다:** Worker가 상주하면 생성 중 GPU 전용 메모리는 7,542 MiB, 미리보기 중은 7,410 MiB다(총 8,151 MiB). 에디터에서 여러 오브젝트를 렌더링할 때 Worker 상주 상태로 측정하고, 부족하면 저VRAM 모드나 Worker 정지 안내를 검토한다.
- **Worker 시작 비용:** 모델 로드에 약 95~104초가 걸리고, 시작 후 첫 작업은 컴파일 때문에 약 111초다. UI의 "모델 불러오는 중" 안내가 이를 전제로 한다.
- **미리보기 화면 맞춤:** 미리보기에서 오브젝트가 작게 보인다. 바깥쪽 Gaussian 때문에 경계가 커진 탓으로 보인다(미확인). 에디터 카메라 작업 때 함께 다룬다.
- **입력 경로 검증:** GPU Worker는 `inputPath`가 `storage/uploads/local` 아래인지 확인하지 않는다. Phase 4 다중 사용자 전에 고친다.
- **업로드 원본 보관:** 업로드 원본은 지워지지 않고 쌓인다. 보관 정책은 Phase 4 저장소 전환 때 정한다.
- **실행 환경:** 이제 Redis는 Compose(`pocketverse-redis-1`)로 실행한다. Docker Desktop이 꺼진 상태에서 `start-redis.ps1`이 Docker를 켜는 경로는 아직 실검증하지 않았다.
- **경고 (Phase 5 정리 대상):** 웹 빌드의 엔진 청크 크기 경고(2.2 MB, gzip 567 kB)와 Starlette의 httpx 사용 중단 경고

## Phase 3 — 월드 에디터 (완료, 2026-12-03)

공통 계약: `docs/phase3/P3-CONTRACT.md`, `shared/environments.json`, `shared/schemas/world.schema.json`

| Task | 담당 | 명세 | 산출물 |
|---|---|---|---|
| P3-ENGINE | 3D Engine Engineer (Codex) | `docs/phase3/P3-ENGINE.md` | 환경 3종, Undo/Redo, 오브젝트 속성·배치 API, `docs/benchmarks/PHASE3_ENGINE.md` |
| P3-BACKEND | Backend Engineer (Codex) | `docs/phase3/P3-BACKEND.md` | World CRUD, Asset 참조 무결성, OpenAPI 갱신 |
| P3-WEB | Frontend Engineer (Codex) | `docs/phase3/P3-WEB.md` | 월드 목록, 에디터(라이브러리·계층·Inspector·도구·상태 막대) |
| P3-INT | Frontend Engineer (P3-WEB Worker 연속) | `docs/phase3/P3-INT.md` | 로컬 `integration/phase3`에서 실서비스 에디터 E2E와 성능 측정, `docs/benchmarks/PHASE3_INT_REPORT.md` |

의존성: P3-ENGINE ∥ P3-BACKEND ∥ P3-WEB(엔진 API가 필요한 부분은 P3-ENGINE 병합 후) → P3-INT

### Phase 3 종료 기준
근거 보고서는 `docs/benchmarks/PHASE3_ENGINE.md`(엔진)와 `PHASE3_INT_REPORT.md`(통합)다. 원본은 `.data/phase3/`에 있다.

- [x] 환경 3종에서 실제 Idol Asset 5개 이상을 배치·이동·회전·크기 변경·복제·삭제 (headed Playwright, 실서비스)
  - 실제 Medium Asset 6개를 생성했다.
  - 세 환경 모두 오브젝트가 똑바로 서서 바닥·책상·받침대 위에 놓인 것을 Coordinator가 화면으로 확인했다.
- [x] 모든 편집 명령의 Undo/Redo
  - 10단계 편집을 모두 Undo한 뒤 다시 Redo했고, 각 단계의 변환 오차가 0이었다.
- [x] 저장 → 새로고침 → 복원 시 변환 오차 ≤ 1e-4, 이름·환경·설정 유지
  - 오차는 0이었다. 엔진 문서, HTTP 응답, 디스크 레코드가 일치했다.
  - 빠진 Asset을 참조하는 월드는 사용자가 확인한 뒤에만 그 오브젝트를 빼고 연다.
- [x] 사용 중인 Asset 삭제 시 `409 ASSET_IN_USE`와 사용처 안내
  - 참조를 제거하고 저장한 뒤에는 삭제(`204`)가 성공했다.
- [x] 1080p, 실제 Medium 5개 + 환경, GPU Worker 상주 상태에서 1% low ≥ 55 FPS, GPU p95 ≤ 10 ms, VRAM 기록
  - 최초 9회 중 전시장 1회가 1% low 18.79 FPS였다. 150 ms와 100 ms 프레임이 한 번씩 있었다.
  - 사전에 정한 재측정에서 Worker 상주 5회가 모두 1% low 58.94~59.52 FPS였고, 100 ms를 넘는 프레임은 없었다.
  - GPU p95는 전 회차 2.03 ms 이하였다.
- [x] backend·engine·web 테스트 통과
  - backend 75, gpu_worker CPU 18, ai CPU 24, web Vitest 41, engine Vitest 20이 통과했다.
  - headed Chrome은 web Mock 11, engine 14, 실서비스 E2E 6이 통과했다.

### Phase 4로 넘기는 사항
- **(Phase 4 전 필수) GPU Worker 입력 경로 검증:** `inputPath`가 `storage/uploads/{ownerId}` 아래인지 확인하지 않는다. 다중 사용자 전에 고친다(Phase 2에서 이월).
- **생성 뒤 VRAM:** 생성을 마친 Worker가 상주하면 에디터 렌더링 중 GPU 전용 메모리가 최대 7,743/8,151 MiB(95%)까지 찼다. 모델만 로드한 상태는 약 5,490 MiB였다.
  - 최초 측정의 지연이 페이징 때문이었는지는 배제하지 못했다.
  - 작업이 끝날 때 CUDA 캐시를 반납하는 방안을 검토한다. 효과와 다음 작업의 속도 영향은 측정으로 확인한다.
- **World 동시 편집:** World 저장은 마지막 저장이 이긴다. 여러 기기에서 쓰는 Phase 4에서 버전 확인(예: `If-Match`)을 검토한다.
- **업로드 원본 보관 정책:** Phase 2에서 이월했다. Phase 4 저장소 전환 때 정한다.
- **화면 다듬기 (Phase 5):**
  - 환경 형상이 단순하다.
  - 바닥 위 그리드가 촘촘하게 겹쳐 보인다.
  - 방의 기본 배치 지점에서 오브젝트가 겹친다.
  - 웹 엔진 청크 크기 경고(2.2 MB)와 Starlette 경고가 남아 있다.

## Phase 4 — 사용자 서비스 (진행 중, 2026-12-03 시작)

공통 계약: `docs/phase4/P4-CONTRACT.md`(로컬 Supabase 스택, `app` schema, RLS, 서명 URL, 공유), `shared/schemas/generation-job.schema.json`(요청 v2)

| Task | 담당 | 명세 | 산출물 |
|---|---|---|---|
| P4-BACKEND | Backend Engineer (Codex) | `docs/phase4/P4-BACKEND.md` | `supabase/`(마이그레이션·RLS·버킷), 인증·소유권·공유 API, RLS·격리 테스트 |
| P4-GPU | AI Engineer (Codex) | `docs/phase4/P4-GPU.md` | 요청 v2, Storage·DB 게시, VRAM 반납 측정, `docs/benchmarks/PHASE4_GPU_WORKER.md` |
| P4-WEB | Frontend Engineer (Codex) | `docs/phase4/P4-WEB.md` | 로그인·세션, 업로드 권리 확인, 공유 대화상자, 읽기 전용 뷰어 |
| P4-INT | Coordinator 지시 | 세 작업 완료 후 작성 | 로컬 `integration/phase4`에서 두 사용자·익명 사용자 실서비스 E2E |

의존성: P4-BACKEND 1단계(스택·마이그레이션) → P4-GPU·P4-WEB 실스택 검증. 코드 작업은 셋이 병렬로 한다. → P4-INT

### Phase 4 종료 기준
- [ ] 로컬 Supabase 스택(Auth·DB·Storage)이 127.0.0.1에만 열리고, 마이그레이션으로 처음부터 재현됨
- [ ] 가입·로그인·로그아웃 동작, 토큰이 없거나 틀리거나 만료되면 `401`
- [ ] 사용자 B가 사용자 A의 Asset·World·Job·파일에 API·Data API·Storage 어느 경로로도 접근 불가 (RLS 테스트 포함 자동 테스트)
- [ ] 로그인 없이 공유 링크로 읽기 전용 월드 열람, 참조 Asset만 접근 가능, 폐기 후 404
- [ ] 로그인 사용자 기준으로 생성 → 미리보기 → 월드 편집·저장·복원 실서비스 E2E 통과
- [ ] Service Role Key·DB 접속 문자열·JWT 비밀값이 프론트엔드 번들과 Git에 없음
- [ ] GPU 작업기가 자유 경로를 받지 않음(입력 경로 문제 해소), VRAM 반납 측정과 결정

## Phase 5 — 최적화·통합 테스트
GPU 메모리·FPS 재측정, SOG 압축 검토(`splat-transform`), 작업 큐 안정성, 오류 처리, 브라우저 호환성, UI 완성도, README·Windows 실행 스크립트.
