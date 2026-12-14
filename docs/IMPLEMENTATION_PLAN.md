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

## Phase 4 — 사용자 서비스 (완료, 2026-12-03)

공통 계약: `docs/phase4/P4-CONTRACT.md` v1.2(로컬 Supabase 스택, `app` schema, RLS, 서명 URL, 공유), `shared/schemas/generation-job.schema.json`(요청 v2)

| Task | 담당 | 명세 | 산출물 |
|---|---|---|---|
| P4-BACKEND | Backend Engineer (Codex) | `docs/phase4/P4-BACKEND.md` | `supabase/`(마이그레이션·RLS·버킷), 인증·소유권·공유 API, RLS·격리 테스트 |
| P4-GPU | AI Engineer (Codex) | `docs/phase4/P4-GPU.md` | 요청 v2, Storage·DB 게시, VRAM 반납 측정, `docs/benchmarks/PHASE4_GPU_WORKER.md` |
| P4-WEB | Frontend Engineer (Codex) | `docs/phase4/P4-WEB.md` | 로그인·세션, 업로드 권리 확인, 공유 대화상자, 읽기 전용 뷰어 |
| P4-INT | Frontend Engineer (P4-WEB Worker 연속) | `docs/phase4/P4-INT.md` | 로컬 `integration/phase4`에서 두 사용자·익명 사용자 실서비스 E2E, `docs/benchmarks/PHASE4_INT_REPORT.md` |

의존성: P4-BACKEND 1단계(스택·마이그레이션) → P4-GPU·P4-WEB 실스택 검증. 코드 작업은 셋이 병렬로 한다. → P4-INT

### Phase 4 종료 기준
근거 보고서는 `docs/benchmarks/PHASE4_GPU_WORKER.md`(GPU 작업기)와 `PHASE4_INT_REPORT.md`(통합)다. 원본은 `.data/phase4/`에 있다.

- [x] 로컬 Supabase 스택(Auth·DB·Storage)이 127.0.0.1에만 열리고, 마이그레이션으로 처음부터 재현됨
  - Supabase CLI(2.122.1, 3.5.0)는 Windows에서 0.0.0.0에 게시해서 쓰지 않았다. 대신 버전을 고정한 self-hosting Compose를 127.0.0.1에 게시한다(계약 §0 v1.1).
  - P4-INT가 `scripts/start-supabase.ps1 -Reset`으로 처음부터 다시 만들었다. 마이그레이션 1개가 적용됐다.
  - 54321·54322·6379·8000·5173이 모두 127.0.0.1에만 열려 있었다. 서비스를 끈 뒤 남은 54321·54322·6379는 Coordinator가 `netstat`으로 다시 확인했다.
- [x] 가입·로그인·로그아웃 동작, 토큰이 없거나 틀리거나 만료되면 `401`
  - 실서비스 E2E에서 가입, 새로고침 뒤 세션 유지, 로그아웃, 보호 경로 복귀, 토큰 변조 뒤 재로그인을 확인했다.
  - API에 토큰 없음, 서명 위조, 만료 토큰으로 호출하면 모두 `401 UNAUTHORIZED`였다.
- [x] 사용자 B가 사용자 A의 Asset·World·Job·파일에 API·Data API·Storage 어느 경로로도 접근 불가 (RLS 테스트 포함 자동 테스트)
  - B가 A의 Asset·World·Job·공유를 호출한 13건이 모두 `404`였다.
  - B가 A의 Asset을 참조하는 World 저장은 `422`로 거부됐다.
  - B의 직접 Storage 읽기·서명·업로드 4건은 거부됐다. 목록은 0개였다.
  - Data API와 GraphQL 경로는 `404`였다(게이트웨이에 없음).
  - RLS 테스트 19개를 포함한 backend 105개가 통과했다.
- [x] 로그인 없이 공유 링크로 읽기 전용 월드 열람, 참조 Asset만 접근 가능, 폐기 후 404
  - 익명 응답에는 참조 Asset 2개만 있었다. 소유자 필드와 이메일은 0건이었다.
  - 익명의 World `PUT`과 Asset `GET`은 `401`이었다. 폐기한 뒤에는 화면과 API 모두 `404`였다.
  - 알려진 제약(계약 v1.2, ARCHITECTURE D10): 서명 URL 경로에 소유자 UUID가 들어간다. 폐기 전에 발급된 서명 URL은 만료(600초)까지 유효하다.
- [x] 로그인 사용자 기준으로 생성 → 미리보기 → 월드 편집·저장·복원 실서비스 E2E 통과
  - 실제 Idol 생성 4건(작업당 약 68.8초)을 했다. 웹 업로드는 생성 클릭부터 첫 픽셀까지 70.97초였다. 내려받은 PLY의 SHA-256이 Asset 응답과 일치했다.
  - 월드에 3개를 배치·변환·저장했다. 문서, API 응답, DB 행이 순서까지 일치했다. 새로고침 뒤 변환 오차는 0이었다.
  - 두 탭 저장 충돌은 `409 WORLD_CONFLICT` 안내 뒤 최신본으로 복구됐다. `If-Match`가 없으면 `422`였다.
  - 첫 실행에서 정수와 실수가 섞인 변환 배열 저장이 `500`이 되는 버그를 찾았다. 수정(`3cbb404`)한 뒤 처음부터 다시 실행했다.
- [x] Service Role Key·DB 접속 문자열·JWT 비밀값이 프론트엔드 번들과 Git에 없음
  - `-Reset` 전후 두 벌의 비밀값을 모두 값으로 대조했다. `origin/main..integration/phase4` 변경, 추적 파일, `web/dist`, `.data/phase4` 로그에서 모두 0건이었다(Coordinator 재검사).
  - 번들에는 공개 키만 들어 있다. 공개 키 자리에 비공개 키를 넣으면 빌드가 거부한다.
- [x] GPU 작업기가 자유 경로를 받지 않음(입력 경로 문제 해소), VRAM 반납 측정과 결정
  - 요청 v2는 `ownerId`(uuid)와 `inputExt`만 받는다. 작업기가 Storage 키를 직접 계산한다. `inputPath`는 스키마에서 거부된다.
  - 작업이 끝날 때 쓰지 않는 CUDA 캐시를 반납하는 것을 기본값으로 정했다. 세 번째 작업 뒤 전용 VRAM이 7,395에서 5,249 MiB로 2,146 MiB 줄었다. 다음 작업 시간은 늘지 않았다.
  - P4-INT 실행에서는 작업기 대기 중 4,574 MiB였다(1회 표본).
- 테스트:
  - backend 105, gpu_worker·ai CPU 59, web Vitest 47, engine Vitest 20이 통과했다.
  - 실제 스택 GPU 4와 Phase 1 GPU 4가 통과했다.
  - headed Chrome은 web Mock 14, engine 14, 실서비스 E2E 1개 시나리오(§3-1~7)가 통과했다.

### Phase 5로 넘기는 사항
- **(공개 서비스 전 필수) 공유 링크 재검토:** 서명 URL 경로의 소유자 UUID와 폐기 뒤 기존 서명의 유효 기간이 남아 있다. 공유 파일을 backend를 거쳐 내려주거나 Storage 경로에서 소유자 접두사를 빼는 방안을 검토한다(ARCHITECTURE D10).
- **업로드 원본 보관 정책:** Phase 4에서도 정하지 못했다. 지금은 `uploads`의 원본이 생성 뒤와 Asset 삭제 뒤에도 남는다. 보관 기간과 삭제 시점을 정한다.
- **Storage·DB 보상 정리:** 둘 사이에 공동 트랜잭션이 없다. 저장소 장애가 계속되거나 작업기가 강제 종료되면 게시 파일이 남을 수 있다. 남은 파일을 정리하는 작업을 검토한다.
- **테스트 안정성:**
  - 2초 서명 URL 만료 테스트가 한 번 `200`을 받아 실패했다(104/105). 재실행에서는 통과했다.
  - 그 실패 출력의 로컬 로그에 DB 접속 문자열이 찍혔다. 로그는 가렸다. 테스트 실패 출력에 접속 문자열이 나오지 않게 한다.
- **VRAM·FPS 재측정:** 캐시 반납 기본값에서 에디터 FPS와 VRAM을 다시 잰다(Phase 5 계획과 함께).
- **화면 다듬기:** Phase 3에서 넘긴 항목(환경 형상, 그리드, 기본 배치 겹침)과 웹 청크 크기 경고(2.2 MB), Starlette 경고가 남아 있다.

## Phase 5 — 최적화·통합 테스트 (완료, 2026-12-07)
GPU 메모리·FPS 재측정, SOG 압축 검토(`splat-transform`), 작업 큐 안정성, 오류 처리, 브라우저 호환성, UI 완성도, README·Windows 실행 스크립트. Phase 4에서 넘긴 사항을 모두 포함한다.

공통 계약: `docs/phase5/P5-CONTRACT.md`, `shared/schemas/generation-job.schema.json`(`WORKER_LOST` 추가)

| Task | 담당 | 명세 | 산출물 |
|---|---|---|---|
| P5-BACKEND | Backend Engineer (Codex) | `docs/phase5/P5-BACKEND.md` | 공유 파일 프록시, 취소 시 원본 삭제, `WORKER_LOST` 판정, 정리 명령, `503 SERVICE_UNAVAILABLE`, 테스트 안정성, `scripts/setup.ps1`·`start-pocketverse.ps1`·`stop-pocketverse.ps1` |
| P5-GPU | AI Engineer (Codex) | `docs/phase5/P5-GPU.md` | 성공·실패 시 원본 삭제, 재시작 복구, lease 확인, 작업기 중단 실검증, `docs/benchmarks/PHASE5_GPU_WORKER.md` |
| P5-ENGINE | 3D Engine Engineer (Codex) | `docs/phase5/P5-ENGINE.md` | 환경·그리드·배치 다듬기, WebGL2 미지원 오류, Edge·Firefox 확인, `PHASE5_ENGINE.md`, `PHASE5_SOG_REVIEW.md` |
| P5-WEB | Frontend Engineer (Codex) | `docs/phase5/P5-WEB.md` | 상태 화면, 라이브러리 검색, 새 오류 문구, 공유 뷰어 경로, 엔진 지연 로딩, 세 브라우저 Mock 스위트 |
| README | Coordinator | 루트 `README.md` | 설치·실행 문서 (P5-BACKEND 스크립트 병합 후) |
| P5-INT | Frontend Engineer (P5-WEB Worker 연속) | `docs/phase5/P5-INT.md` (병합 후 작성) | 새 워크트리에서 README대로 처음부터 실행, 세 브라우저 실서비스 E2E, 중단·정리·원본 삭제 확인, 성능 재측정, `docs/benchmarks/PHASE5_INT_REPORT.md` |

의존성: P5-BACKEND ∥ P5-GPU ∥ P5-ENGINE ∥ P5-WEB(실제 API·엔진 연결은 병합 후) → README → P5-INT

결정 (2026-12-04):
- **업로드 원본 (사용자 결정):** 작업이 끝나면(성공·실패·취소·작업기 중단) 바로 지운다(계약 §2).
- **공유 링크 (D10 재검토, Coordinator):** 공유 파일은 backend를 거쳐 내려준다. 소유자 UUID가 응답에서 빠지고, 폐기하면 바로 `404`다(계약 §1).
- **SOG (Coordinator):** 이번 Phase에서는 측정과 권고까지만 한다. 도입 여부는 사전에 정한 기준(계약 §11)으로 결정한다.
  - **결정 (2026-12-04): 도입 보류.** 로컬 첫 프레임 기준에 미달했다. 근거와 다시 검토할 조건은 ARCHITECTURE D8에 있다.

진행 (2026-12-04): 네 Worker의 결과를 리뷰한 뒤 로컬 `integration/phase5`에 병합했다. 순서는 WEB `8fdd8ad`, GPU `fced1df`, BACKEND `3f11dd6`, ENGINE `3264fb9`이다. 그다음 루트 README와 `P5-INT.md`를 썼다.

진행 (2026-12-04~07): P5-INT가 Docker 냉기동에서 시작 스크립트의 Auth 확인 실패를 찾았다. 수정을 `e762d3c`로 병합했다. 리뷰에서 다음 세 가지를 다시 시켰다.
- Firefox 방 화면이 비어 보인 문제: 캡처 시점 문제였다. 엔진의 렌더링 준비 신호를 기다린 뒤 픽셀 비교로 검사한다.
- 에디터 계층 패널의 가로 넘침을 고쳤다.
- Firefox Mock 불안정이 코드 탓인지 A/B로 확인했다.

결과는 `b302379`로 병합했다.

### Phase 5 종료 기준
근거 보고서는 `docs/benchmarks/PHASE5_INT_REPORT.md`(통합), `PHASE5_GPU_WORKER.md`, `PHASE5_ENGINE.md`, `PHASE5_SOG_REVIEW.md`다. 원본은 `.data/phase5/`에 있다.

- [x] 공유: 응답과 파일 요청 어디에도 소유자 UUID·Storage 경로가 없음. 폐기 직후 파일 요청이 `404`. 받은 바이트의 SHA-256이 원본과 일치
  - 공유 월드는 Medium 3개와 Ultra 1개(17,826,208바이트)였다. 네 PLY의 SHA-256과 `Content-Length`가 원본과 일치했다.
  - 뷰어는 프록시로만 4건을 요청했다. Storage로 직접 간 요청은 0건이었다.
  - 소유자 UUID·`owner_id`·이메일·Storage 경로 검색은 0건이었다.
  - 폐기 직후 PLY·preview·thumbnail 요청이 모두 `404`였다.
- [x] 업로드 원본: 성공·실패·취소·작업기 중단 네 경우 모두 끝난 뒤 `uploads`에 원본이 없음 (실서비스)
  - 성공 6건, `JOB_TIMEOUT` 1건, 대기 중 취소 1건, 작업기 중단 1건 모두 원본이 0개였다.
- [x] 작업기 중단: 작업 중 작업기를 강제 종료하면 60초 안에 화면과 API가 `WORKER_LOST` 실패를 보임. 재시작 뒤 대기 작업이 처리됨
  - 강제 종료 뒤 UI는 26.901초, API는 26.926초에 `WORKER_LOST`를 보였다. 재시작 뒤 원본과 staging이 정리됐고, 대기 중이던 Low 생성이 끝났다.
- [x] 정리 명령: 고아 원본과 고아 Asset 파일을 dry-run으로 찾고 `--apply`로 지움. 진행 중인 작업의 파일은 남김
  - dry-run이 3건을 찾았고 `--apply`가 지웠다. 진행 중인 작업의 원본은 남았다. 다시 실행한 dry-run은 0건이었다.
- [x] 오류: Redis·DB·Storage 장애가 `503 SERVICE_UNAVAILABLE`과 웹 문구로 보임. 실패 출력과 로그에 접속 문자열·키가 없음
  - 세 서비스를 하나씩 멈췄을 때 각각 `details.service`가 `queue`·`storage`·`database`인 `503`과 안내 문구가 나왔다. 서비스를 다시 켜자 정상 응답으로 돌아왔다.
  - 비밀값 검사는 0건이었다(Coordinator가 값으로 대조했다).
  - 알려진 제약: 장애 당시 backend 로그는 12-07 재기동 때 덮어써져서 다시 대조할 수 없다.
- [x] 테스트 안정성: 서명 URL 만료 테스트 30회 연속 통과. Starlette 경고 없음
  - `.data/phase5/backend/expiry-30-final.log`에서 30개가 통과했다. backend 112개는 `-W error::StarletteDeprecationWarning`을 켜고도 통과했다.
- [x] 성능: 1080p, 실제 Medium 5개, GPU 작업기 상주(캐시 반납 기본값)에서 환경 3종 × 3회 모두 1% low ≥ 55 FPS, GPU p95 ≤ 10 ms. 에디터 렌더링 중·작업기 대기 중 VRAM 기록 (계약 §7 재측정 규칙)
  - 판정 회차 중앙값(1% low FPS / GPU p95 ms): 방 59.46 / 1.282, 책상 59.41 / 1.689, 전시장 59.52 / 1.618
  - 방 1회차(1% low 1.64)는 화면 갱신이 느려진 탓이었다. 계약 §7에 따라 방만 5회 다시 쟀고 모두 통과했다.
  - VRAM은 작업기 대기 중 5,325 MiB, 렌더링 중 5,168~5,639 MiB였다.
- [x] 브라우저: Chrome 실서비스 E2E 전체, Edge·Firefox 핵심 흐름과 렌더링 화면 통과. Safari는 미검증으로 기록
  - 세 브라우저 × 환경 3종 × 오브젝트 5개, 45번의 숨김·표시 픽셀 비교가 모두 통과했다. 엔진의 `objectLoaded`와 PlayCanvas `gsplat` `frame:ready` 신호를 기다린 뒤 캡처한다.
  - WebGL2 안내는 Chrome에서 확인했다. Safari는 미검증이다.
- [x] 화면: 환경·그리드·기본 배치 다듬기, 모든 화면의 로딩·빈 상태·오류 상태를 Coordinator가 화면으로 확인. 로그인·라이브러리·월드 목록 화면은 PlayCanvas 청크를 내려받지 않음
  - 리뷰에서 계층 패널의 가로 넘침을 찾아 고쳤다(`worlds.css`). 세 브라우저에서 `scrollWidth == clientWidth`이고, 아이콘 3개가 늘 보이는 것을 검사한다.
  - 로그인·라이브러리·월드 목록 화면에서 PlayCanvas 요청은 0건이었다.
- [x] SOG: 기준별 측정값과 권고가 있는 검토 보고서, Coordinator 결정 기록
  - 도입 보류로 결정했다(ARCHITECTURE D8).
- [x] 설치·실행: 새 워크트리에서 루트 README만 보고 `setup` → `start` → E2E → `stop`까지 성공 (PRD §7-8)
  - 다음이 모두 종료 코드 0으로 끝났다: 새 설치 547초, 기존 스택용 설치, `-IncludeDocker` 종료, 수정 뒤 Docker 냉기동 154초, 12-07 재시작 뒤 기동.
- [x] 모든 테스트 통과, 비밀값이 번들·Git·로그에 없음
  - 통과한 테스트: backend 112, gpu_worker·ai CPU 68, engine Vitest 22와 headed 14, web Vitest 56, Chrome 실서비스 회귀. 병합 결과에서 web Vitest·`tsc`·빌드를 Coordinator가 다시 실행했다.
  - 비밀값 검사: 변경 범위·증거·`web/dist`에서 0건이었다. 번들에는 공개 anon 키와 URL만 들어 있다.
  - **예외:** Mock 세 브라우저 전체 실행에서 Chrome 18/18, Edge 18/18, Firefox 17/18이었다. Firefox의 실패는 Playwright 탭 종료 멈춤이다.
    - A/B 결과: 예전 코드 `9f777f7`도 3회 중 1회 실패했다. 최종 코드는 3회 중 2회 실패했고, 마지막 회차는 18/18이었다.
    - 새 코드 없이도 실패하므로 기존 자동화 불안정으로 판정했다. 아래 넘기는 사항 1번이다.

### Phase 5 이후로 넘기는 사항
1. **Firefox 자동 테스트 불안정:** Playwright Firefox 159.0(빌드 1572)에서 클릭 대기, 컨텍스트 종료, 탭 닫기가 가끔 90초를 넘겨 멈춘다.
   - 앞선 실행에서 `Page crashed`가 2번 있었다. 원인은 확인하지 못했고, A/B 6회에서는 재현되지 않았다. minidump도 0개였다.
   - 일반 Firefox 사용자에게도 생기는지는 확인하지 않았다.
2. **성능 하네스의 1 Hz 판별이 좁다:** 995–1005 ms 프레임이 2개 이상일 때만 걸러서, 방 1회차가 걸러지지 않았다(`engine/**`).
3. **시작 스크립트가 서비스 로그를 덮어쓴다:** 재기동하면 장애 당시 로그가 사라진다. 시각을 붙인 로그 파일이나 보관을 검토한다.
4. **파이프로 출력을 받으면 시작 스크립트가 반환되지 않는다:** README에 우회 방법(파일 리다이렉션)을 적었다.
5. **작업기가 꺼졌을 때의 안내가 README와 다르다:** 작업 화면(`web/src/pages/job.tsx`)은 `gpu_worker\start.ps1` 실행을 안내한다. README의 기본 실행 방법은 `scripts/start-pocketverse.ps1`이다. 어느 쪽으로 맞출지 검토한다.
6. **에디터 테스트 훅이 엔진 내부 필드 `world['app']`을 읽는다:** 개발 서버 테스트 플래그에서만 켜진다. 엔진이 렌더링 준비 신호를 공개 API로 내보내면 그것으로 바꾼다.
7. **환경 제약:**
   - GPU 잠금 경로가 D 드라이브로 고정돼 있다(README 알려진 제약).
   - Safari는 미검증이다.
   - PlayCanvas 청크 크기 경고(2,224 kB)가 남아 있다. 에디터·미리보기에 들어갈 때만 내려받는다.
8. **SOG:** 원격 배포를 검토할 때 다시 본다(ARCHITECTURE D8).

## Phase 6 — 이월 항목 정리 (완료, 2026-12-08 ~ 2026-12-14)
Phase 5에서 넘긴 사항 중 1·2·3·5·6번을 정리한다. 4번(파이프로 받으면 시작 스크립트가 반환되지 않음), 7번(환경 제약), 8번(SOG)은 그대로 남긴다.

| Task | 담당 | 명세 | 산출물 |
|---|---|---|---|
| P6-CARRYOVER | Frontend Engineer (Codex) 1명 | `docs/phase6/P6-CARRYOVER.md` | 엔진 `frameRendered` 이벤트, 스로틀링 판별 helper, 작업기 안내 문구, 서비스 로그 보관, Firefox 설정 A/B, `docs/benchmarks/PHASE6_REPORT.md` |

Worker를 한 명만 둔다. Mock 테스트와 시작 스크립트가 같은 포트(5173)를 쓰기 때문이다.

결정 (2026-12-08, Coordinator):
- **엔진 렌더링 신호:** `WorldEvents`에 `frameRendered: { frame, splatsReady, loadingCount }`를 추가한다. 웹 테스트 훅은 엔진 내부 필드 대신 이 이벤트를 쓴다.
- **스로틀링 판별:** 900–1100 ms 프레임이 2개 이상이면 시도를 버린다. 다른 긴 프레임은 측정값에 남긴다.
- **작업기 안내:** README §3과 같은 `scripts/start-pocketverse.ps1` 명령을 안내한다. 이 스크립트는 꺼진 서비스만 켠다.
- **로그:** 다시 띄우기 직전에 이전 로그를 `.data/logs/archive/`로 옮기고, 서비스마다 10회분을 남긴다.
- **Firefox:** 창 가림·백그라운드 스로틀링 설정을 설치본에서 확인해 적용한다. 6회 모두 통과할 때만 채택한다.
- **작업 폴더:** `C:\Users\pro\orca\workspaces\PocketVerse`는 `D:\orca-workspaces\PocketVerse`로 연결한 junction이다(사용자 선택).
- **테스트 창 (2026-12-14 추가, 사용자 요청):** 기능 테스트를 하드웨어 GPU headless로 실행해 사용자 화면에 창을 띄우지 않는다.
  - 처음 시도한 방법은 창을 모니터 밖에 여는 것이었다. Chrome·Edge 창이 전경을 가져가서 채택하지 않았다.
  - 렌더러 검사로 소프트웨어 렌더러 결과를 막는다. `AGENTS.md` §6을 함께 고쳤다.
  - 성능 측정은 화면 안의 headed로 유지한다.

### Phase 6 종료 기준
결과는 [Phase 6 보고서](benchmarks/PHASE6_REPORT.md)에 있다. 병합 커밋은 로컬 `integration/phase6`에 있다. Worker 브랜치는 `taehoon1223/phase6-carryover`, 마지막 커밋은 `6c201dc`이다.

- [x] 웹 테스트 훅이 엔진 내부 필드를 읽지 않음. 캡처 콜백 검사가 Mock 세 브라우저에서 통과
  - `web/src`에서 `world['app']` 접근은 0건이다. 훅은 엔진의 새 `frameRendered` 이벤트를 쓴다.
  - 준비된 프레임에서 오브젝트를 숨기기 전과 후를 캡처해 픽셀 차이를 검사한다. Chrome·Edge·Firefox에서 통과했다.
- [x] 스로틀링 판별: Phase 5 회차 파일에서 방 1회차만 버림으로 바뀌고, §7 판정에 쓴 회차는 그대로임
  - 48개 회차 파일 중 `env.room-1-attempt-2`만 유지에서 제외로 바뀌었다.
- [x] 작업기가 꺼진 화면이 README와 같은 명령을 안내함
  - `scripts/start-pocketverse.ps1` 명령을 안내한다. 세 브라우저 Mock에서 확인했다.
- [x] 다시 시작해도 이전 서비스 로그가 남음(실제 시작·종료 2회)
  - 시작 2회와 종료 2회가 모두 종료 코드 0이었다.
  - 보관본 2개의 SHA-256이 첫 종료 직후 로그와 같았다. Coordinator가 다시 계산해 확인했다.
- [x] Firefox Mock 6회 연속 통과. 미달이면 결과와 다음 조치를 기록
  - headed에서 `layout.throttled_frame_rate=60`을 쓴 후보는 4/6이어서 채택하지 않았다.
  - Phase 5의 가설도 틀렸다. 창 가림 추적과 백그라운드 우선순위 하향 설정은 Playwright Firefox에서 이미 꺼져 있었다.
  - 하드웨어 GPU headless에서는 6/6회, 108/108개가 통과했다. 컨텍스트 종료 시간 초과와 강제 종료는 0건이었다.
- [x] 기능 테스트가 하드웨어 GPU headless로 실행됨(세 브라우저, 렌더러 검사, 전경 전환 0건). 성능 측정 창은 화면 안 유지
  - 렌더러 검사 helper는 `scripts/tests/hardware-webgl.ts` 하나다. 엔진·웹 브라우저 스펙 13개가 이 검사를 쓴다.
  - Chrome·Edge: `UNMASKED_RENDERER_WEBGL`이 RTX 5060 D3D11이다.
  - Firefox: 렌더러 문자열이 일반화되어 OS에서 확인했다. 테스트 Firefox의 자식 프로세스가 RTX 5060 어댑터(LUID 대조)에서 전용 메모리를 최대 93 MiB 쓰고 3D 엔진을 사용했다. Coordinator가 원본 카운터를 다시 집계해 확인했다.
  - 전경 창 표본에서 테스트 브라우저가 전경이 된 경우는 0건이다.
  - `benchmark*` 설정은 headless를 쓰지 않고 화면 안 headed를 유지한다. 디버깅용 `POCKETVERSE_TEST_HEADED=1`은 엔진·웹 README에 적었다.
- [x] 엔진·웹 테스트와 Mock 세 브라우저 전체 통과, 비밀값 0건
  - Coordinator가 `6c201dc`에서 창 없이 다시 실행했다.
    - 엔진: Vitest 27개, 타입 검사, 빌드, Phase 3 브라우저 검사 14개
    - 웹: Vitest 56개, `tsc`, 빌드
    - Mock 세 브라우저: Chrome·Edge·Firefox 각 18개, 54/54
  - 비밀값 검사: 브랜치 이력에서 `.env` 값과 일치한 것이 0건이다. Coordinator가 값으로 대조했다.
  - 실서비스 스펙(`real-*`)은 같은 headless 설정을 따르게 바꿨지만, 다시 실행하지 않았다.

### Phase 6 이후로 넘기는 사항
1. **headed Firefox 멈춤의 원인:** 원인은 확인하지 못했다. headless에서는 재현되지 않아 기능 테스트에는 영향이 없다. 일반 사용자 환경에서 생기는지는 확인하지 않았다.
2. **실서비스 스펙 재실행:** `real-*` 스펙은 headless 설정으로 실행한 적이 없다. 다음 실서비스 검증 때 함께 확인한다.
   - `real-worlds.spec.ts`는 HUD FPS 값을 기록한다. headless 값은 성능 측정값으로 쓰지 않는다.
3. **Phase 5에서 그대로 남긴 항목:**
   - 4번: 파이프로 출력을 받으면 시작 스크립트가 반환되지 않는다.
   - 7번: 환경 제약(GPU 잠금 경로 D 드라이브 고정, Safari 미검증, PlayCanvas 청크 크기 경고).
   - 8번: SOG.
