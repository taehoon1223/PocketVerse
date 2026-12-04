# Phase 5 공통 계약 (Backend · GPU Worker · Engine · Web)

상태: v1 (2026-12-04, Coordinator). P5-BACKEND, P5-GPU, P5-ENGINE, P5-WEB가 함께 따르는 정본이다. 변경은 Coordinator만 한다.

Phase 4 계약(`docs/phase4/P4-CONTRACT.md` v1.2)은 그대로 유지한다. 이 문서는 다음만 바꾸거나 더한다.
- 공유 파일 전달
- 업로드 원본 보관
- 작업기 중단 처리
- 정리 작업
- 오류 코드
- 테스트·로그
- 성능·브라우저 기준
- 실행 스크립트
- 화면
- SOG 검토

기계 검증용 정본은 `shared/schemas/*`다. 이번에 `generation-job.schema.json`의 `errorCode`에 `WORKER_LOST`를 더했다.

## 0. 범위와 원칙
- **로컬 전용 유지:** 모든 서비스는 127.0.0.1에만 연다. 클라우드 서비스를 쓰지 않는다(`docs/LICENSE_REVIEW.md`).
- **로컬 Supabase 스택:** 기계에 하나만 띄우고, Phase 4 스택을 그대로 쓴다.
  - 시작·중지·초기화는 P5-BACKEND만 한다. P5-INT에서는 INT 담당이 한다.
  - `-Reset`은 다른 Worker의 데이터를 지운다. 실행하기 전에 `ask`로 Coordinator 승인을 받는다.
- **비밀값:**
  - 현재 유효한 값은 `C:/Users/pro/orca/workspaces/PocketVerse/phase4-web/.env`(루트)와 `phase4-web/web/.env.local`에 있다.
  - 필요한 변수만 자기 워크트리의 Git 제외 파일로 복사한다.
  - 값을 메시지·로그·커밋·보고서에 쓰지 않는다. 복사한 파일이 `git check-ignore`로 제외되는지 확인한다.
- **GPU:** GPU를 쓰는 테스트·headed 브라우저 측정은 GPU 잠금(`.data/locks/`) 규칙을 따른다. GPU 작업기는 한 번에 하나만 실행된다(상태 lease).
- **데이터 위치:** 로그와 측정 원본은 `D:\Side_project\PocketVerse\.data\phase5\<역할>\`에 둔다.
- **확인 원칙:** 외부 라이브러리·도구의 명령·API·옵션 이름은 설치한 버전의 소스나 공식 문서에서 확인하고, 출처를 보고서에 적는다.

## 1. 공유 파일은 backend를 거쳐 내려준다 (ARCHITECTURE D10 재검토 결과)
Phase 4의 알려진 제약 두 가지를 없앤다.
- 공유 응답의 서명 URL에 소유자 UUID가 들어간다.
- 폐기한 뒤에도 이미 발급한 서명이 600초 동안 유효하다.

**`GET /shared/{token}`** (인증 없음)
- 응답: `{ world: WorldDocument, assets: { [assetId]: { name, normalization, urls: { ply, preview, thumbnail } } } }`
- `urls`의 각 값은 backend 경로 `/api/v1/shared/{token}/assets/{assetId}/{ply|preview|thumbnail}`이다.
- 공유 항목에서는 `urlsExpireAt`을 뺀다.
- 응답 본문과 헤더 어디에도 Storage URL, Storage 경로, 소유자 UUID가 없어야 한다.

**`GET /shared/{token}/assets/{assetId}/{kind}`** (인증 없음, 신규)
- `kind`는 `ply`, `preview`, `thumbnail` 중 하나다.
- 요청마다 토큰 → World → 참조 Asset 순서로 확인한다(Phase 4 공유 조회와 같은 규칙).
  - 토큰이 없거나 폐기됐거나, 그 World가 참조하지 않는 Asset이면 `404 NOT_FOUND`다.
- 파일 바이트는 서비스 역할로 Storage에서 읽어 그대로 내려준다. 리다이렉트하지 않는다.
  - 메모리에 파일 전체를 올리지 않는 스트리밍을 권장한다. Ultra PLY는 약 18 MB다.
- 응답 헤더:
  - `Content-Type`: ply는 `application/octet-stream`, preview는 `image/png`, thumbnail은 `image/webp`
  - `Content-Length`
  - `Cache-Control: no-store`
  - ply만: `ETag`·`X-Content-SHA256` (소유자용 엔드포인트와 같은 값)
- 응답 바이트의 SHA-256이 원본과 같아야 한다.
- 오류 응답에도 Storage 경로나 소유자 UUID를 넣지 않는다.

**폐기와 소유자 경로**
- `DELETE /worlds/{id}/share`가 `204`를 준 뒤에는 다음 파일 요청부터 `404`다.
- 소유자용 Asset 엔드포인트는 Phase 4처럼 서명 URL을 쓴다. 자기 UUID이므로 문제가 없다.
- 웹 공유 뷰어(`/s/:token`)는 받은 경로를 그대로 쓴다. 개발 서버에서는 Vite 프록시 `/api`를 거친다.

## 2. 업로드 원본 보관 (사용자 결정, 2026-12-04)
**작업이 끝나면 원본 `uploads/{ownerId}/{jobId}/original.{ext}`을 바로 지운다.** 성공, 실패, 취소, 작업기 중단을 모두 포함한다.

| 끝난 방식 | 지우는 주체 | 시점 |
|---|---|---|
| 성공 | GPU 작업기 | Asset 게시(행 삽입) 뒤, 최종 상태를 기록하기 전 |
| 실패 (`GPU_OOM`, `JOB_TIMEOUT`, `INPUT_INVALID` 등) | GPU 작업기 | 실패 정리 중, 실패 상태를 기록하기 전 |
| 취소 | backend | 취소 트랜잭션이 성공한 직후 |
| 작업기 중단 (§3) | GPU 작업기 | 재시작 시 복구 단계. 재시작하지 않으면 정리 작업(§4)이 지운다. |
| enqueue 실패, 요청 스키마 오류 | 정리 작업(§4) | 다음 실행 때 |

- 삭제가 실패해도 작업 결과(성공·실패 코드)는 바꾸지 않는다. 로그만 남기고, 남은 파일은 정리 작업이 지운다.
- 로그에는 job ID와 버킷 이름만 쓴다. 서명이나 키는 쓰지 않는다.
- 웹의 업로드 권리 확인 옆에 "원본 사진은 생성이 끝나면 서버에서 삭제돼요"를 안내한다.
- '다시 시도'는 지금처럼 브라우저에 남은 사진으로 새로 업로드한다. 서버 원본에 기대지 않는다.

## 3. 작업기 중단 처리 (`WORKER_LOST`)
GPU 작업기 프로세스가 작업 중에 죽으면, 그 작업은 사용자에게 계속 "진행 중"으로 보이면 안 된다.

**판정 규칙**
- 다음 두 가지를 모두 만족하면 그 작업은 중단된 것이다.
  - RQ 상태가 `started`다.
  - 상태 키 `pocketverse:gpu-worker`가 없거나, 그 `currentJobId`가 그 작업이 아니다.
- 이 규칙은 아래 불변식에 기댄다(`gpu_worker/src/gpu_worker/worker.py`의 현재 동작). P5-GPU는 이 불변식을 테스트로 고정한다.
  - 작업기는 RQ가 작업을 `started`로 바꾸기 전에 `busy`와 `currentJobId`를 기록한다.
  - RQ가 작업을 끝낸 뒤에 `ready`로 되돌린다.
- 상태 키 TTL이 30초이므로 작업기가 죽은 뒤 약 35초 안에 판정된다. 판정까지 60초를 넘으면 안 된다.

**backend (`GET /generations/{jobId}`)**
- 판정 규칙을 만족하면 `status: failed`, `error.code: WORKER_LOST`로 응답한다.
- 이 판정은 읽기 전용이다. backend는 RQ 레지스트리나 작업 상태를 바꾸지 않는다.
- 사용자 문구: "생성 중에 GPU 작업기가 멈췄어요. 다시 시도해 주세요."

**GPU 작업기 재시작 시 복구**
- 상태 lease를 얻은 뒤, 새 작업을 받기 전에 다음을 한다.
  - 이 큐에서 `started`로 남은 작업을 모두 실패로 확정한다. meta의 오류는 `WORKER_LOST`다.
  - 그 작업들의 업로드 원본을 지운다.
  - `{DATA}/gpu-staging/` 아래에 남은 폴더를 지운다.
- lease는 작업기가 하나뿐임을 보장한다. 그래서 이 시점에 `started`인 작업은 모두 중단된 작업이다.
- 실패로 확정하는 방법은 rq 3.0.1 소스로 확인한 공개 API를 쓰고, 출처를 적는다. 참고로 `rq/registry.py`의 `StartedJobRegistry.cleanup`이 버려진 작업을 실패 레지스트리로 옮긴다.
- RQ 자체 정리가 먼저 실행돼 작업이 이미 `failed`이고 meta 오류가 없으면, backend는 RQ 실패 문자열의 `AbandonedJobError`를 보고 `WORKER_LOST`로 응답한다.

**lease를 잃은 작업기**
- 작업기가 상태 lease를 잃은 상태에서 결과를 게시하면 안 된다. 그러면 사용자에게 보인 `WORKER_LOST`가 성공으로 뒤집힌다.
- Storage 업로드를 시작하기 직전에 lease가 유효한지 확인한다.
- 유효하지 않으면 그 작업을 `WORKER_LOST`로 실패 처리하고, 작업기 프로세스를 끝낸다.

**재시도와 대기 작업**
- 중단된 작업은 자동으로 다시 실행하지 않는다.
- 작업기가 재시작되면 대기 중이던 작업은 순서대로 처리한다.

## 4. 정리 작업 (Storage·DB 보상 정리)
backend에 정리 명령을 둔다. 실행 방법은 README와 `backend/README.md`에 적는다.
- **안전 장치:**
  - 기본은 dry-run이다. `--apply`를 줄 때만 지운다.
  - 서비스 역할로 실행한다.
  - Redis에 연결하지 못하면 작업 상태를 알 수 없으므로 아무것도 지우지 않고 0이 아닌 종료 코드로 끝난다.

| 대상 | 조건 | 처리 |
|---|---|---|
| `uploads`의 원본 | 그 job이 Redis에 없거나, 끝났거나(성공·실패·취소), §3 판정으로 중단됐다. 그리고 객체가 만들어진 지 10분이 지났다. | 삭제 |
| `assets/{owner}/{asset}/` 아래 파일 | 그 `asset`의 `app.assets` 행이 없고, 가장 최근 객체가 만들어진 지 `JOB_TIMEOUT_S` + 10분이 지났다. | 삭제 |
| `app.assets` 행 | Storage 파일 5개 중 하나라도 없다. | 보고만 한다. 지우지 않는다. |

- 시간 조건은 진행 중인 작업을 보호한다. 업로드 직후 enqueue 전이거나, 게시 중 행을 넣기 전인 경우다.
- 출력은 대상별 개수와 ID 목록이다. 서명 URL, 키, 접속 문자열은 출력하지 않는다.

## 5. 오류 코드와 처리
- **새 HTTP 오류 `SERVICE_UNAVAILABLE` (503):**
  - Redis, DB, Storage에 연결하지 못하면 이 오류를 준다. 지금 Redis 장애는 `500 INTERNAL`인데, 이것을 대신한다.
  - `details.service`는 `queue`, `database`, `storage` 중 하나다.
  - 웹 문구: "잠시 서버 구성 요소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요."
- **새 작업 오류 `WORKER_LOST`:** §3을 따른다.
- **웹:**
  - 모든 오류 코드에 한국어 문구가 있어야 한다. 모르는 코드는 `INTERNAL` 문구를 쓴다.
  - 네트워크 오류와 `401`은 Phase 4 동작을 유지한다.
- **로그와 오류 응답:** DB 접속 문자열, 키, JWT, 서명 URL을 넣지 않는다. 예외 메시지를 그대로 내보내지 않는다.
- `docs/API_SPEC.md`의 오류 표는 Coordinator가 갱신한다.

## 6. 테스트 안정성과 로그
- **2초 서명 URL 만료 테스트:**
  - 한 번 `200`을 받아 실패했다(Phase 4). 원인을 찾아 고친다. 대기 시간만 늘리는 것은 원인이 확인된 경우에만 허용한다.
  - 고친 뒤 30회 연속 실행에서 실패가 0이어야 한다.
- **실패 출력의 비밀값:**
  - 테스트 실패 출력과 로그에 DB 접속 문자열과 비밀번호가 나오면 안 된다. Phase 4에서는 나왔다.
  - 연결 실패를 일부러 일으키는 테스트를 만든다. 그 테스트의 캡처 출력에 접속 문자열·비밀번호·키가 없는지 검사한다.
- **Starlette 경고(httpx 사용 중단):** 원인을 고쳐 없앤다. 경고 필터로 숨기는 것은 금지다. 상위 라이브러리 문제라면 근거와 함께 `ask`한다.
- 테스트를 지우거나 건너뛰게 바꿔서 통과시키지 않는다(AGENTS.md §6).

## 7. 성능 기준 (재측정)
Phase 3 기준을 캐시 반납 기본값(Phase 4)에서 다시 잰다.
- **조건:**
  - 1080p, headed Chrome
  - 실제 Medium Asset 5개와 환경
  - GPU 작업기 상주: 모델을 로드한 상태, 캐시 반납은 기본값(켜짐)
  - 측정 전에 생성을 1회 이상 끝낸다.
- **회차와 통과 기준:**
  - 환경 3종을 각각 3회 잰다.
  - 모든 회차에서 1% low ≥ 55 FPS, GPU p95 ≤ 10 ms여야 한다.
  - 에디터 렌더링 중과 작업기 대기 중의 GPU 전용 메모리를 기록한다.
- **사전에 정한 재측정 규칙:**
  - 기준에 못 미친 회차가 있으면 그 환경만 5회 다시 잰다.
  - 그중 하나라도 못 미치면 Phase를 닫지 않고 보고한다.
- 측정은 `engine/scripts/`의 스로틀링 회피 설정을 쓴다(Phase 1 이월).

## 8. 브라우저 호환
| 브라우저 | 기준 |
|---|---|
| Chrome (`channel: chrome`) | 필수. 실서비스 E2E 전체, 렌더링 화면 확인, FPS 측정 |
| Edge (`channel: msedge`) | 필수. 핵심 흐름(로그인, 생성 결과 미리보기, 에디터 열기·편집·저장·복원, 공유 뷰어)과 렌더링 화면 확인 |
| Firefox (Playwright firefox) | 필수. Edge와 같은 핵심 흐름과 렌더링 화면 확인 |
| Safari / WebKit | 미검증으로 기록한다. Windows에는 실제 Safari가 없고, Playwright WebKit은 Safari와 같지 않다. |

- Gaussian Splat이 Firefox에서 제대로 그려지지 않으면 우회하지 말고 `ask`한다.
- WebGL2를 쓸 수 없는 브라우저에서는 엔진 생성 실패를 잡아 안내 문구를 보여준다. 문구: "이 브라우저에서는 3D 화면을 표시할 수 없어요. 최신 Chrome, Edge, Firefox를 사용해 주세요." 빈 화면이나 영원한 로딩으로 남기지 않는다.
- FPS 측정은 Chrome만 한다.

## 9. 실행 스크립트 (Windows)
모든 스크립트는 PowerShell이다.
- **`scripts/setup.ps1` (처음 한 번):**
  - 사전 조건을 확인하고, 없으면 무엇을 설치할지 알려 준다. 대상은 Docker Desktop, Python, Node, NVIDIA 드라이버다.
  - backend·gpu_worker(ai 포함) venv를 만들고, engine·web 의존성을 설치한다.
  - `.env`가 없으면 `.env.example`을 바탕으로 만든다. Supabase 비밀값은 `start-supabase.ps1`의 생성 규칙을 따른다.
  - 모델 가중치는 내려받지 않는다. HF 캐시가 있는지만 확인하고, 없으면 받는 방법(Hugging Face 로그인, DINOv3 접근 승인)을 안내한다.
  - 토큰을 파일에 저장하지 않는다.
  - 여러 번 실행해도 안전해야 한다.
- **`scripts/start-pocketverse.ps1`:**
  - 다음을 차례로 시작한다: Supabase, Redis, backend, GPU 작업기, 웹(Vite).
  - 각 서비스가 준비됐는지 확인한 뒤 웹 주소를 출력한다.
  - 모두 127.0.0.1에만 연다.
  - 로그는 `.data/logs/`에 남긴다.
  - 이미 실행 중인 서비스는 다시 시작하지 않는다.
- **`scripts/stop-pocketverse.ps1`:**
  - 시작 스크립트가 띄운 backend, GPU 작업기, 웹을 끈다.
  - `-IncludeDocker`를 주면 Redis와 Supabase Compose도 멈춘다. 볼륨은 지우지 않는다.
- 기존 `start-*.ps1`, `gpu_worker/setup.ps1`, `gpu_worker/start.ps1`은 계속 동작해야 한다. 새 스크립트는 이것들을 호출해도 된다.
- 루트 `README.md`는 Coordinator가 이 스크립트를 바탕으로 쓴다. P5-INT가 새 워크트리에서 README만 보고 처음부터 실행해 검증한다.

## 10. 화면 (엔진·웹)
- **엔진: Phase 3에서 넘긴 다듬기 항목**
  - 환경 3종의 형상과 조명
  - 바닥 위에 촘촘하게 겹쳐 보이는 그리드
  - 방의 기본 배치 지점에서 오브젝트가 겹치는 문제
  - §7 성능 기준을 지켜야 한다.
- **웹: 엔진 지연 로딩**
  - 엔진(PlayCanvas)은 3D가 필요한 화면에서만 불러온다. 대상은 미리보기, 에디터, 공유 뷰어다.
  - 로그인, 라이브러리, 월드 목록 화면은 PlayCanvas 청크를 내려받지 않아야 한다.
  - 빌드 청크 크기 경고를 없애려고 한도만 올리는 것은 금지다.
  - 지연 로딩한 뒤에도 PlayCanvas 단일 청크 하나만 경고로 남으면, 그 청크 크기를 근거로 한도를 조정할 수 있다. 근거는 보고서에 적는다.
- **웹: 상태 화면과 기능**
  - 모든 화면에 로딩, 빈 상태, 오류 상태를 따로 설계해 넣는다(PRD §5).
  - 라이브러리 화면에 이름 검색을 넣는다(PRD §4.3). 에디터 라이브러리 패널에는 이미 있다.

## 11. SOG 검토 (도입 결정 전 측정)
ARCHITECTURE D8은 SOG 압축(`splat-transform`)을 Phase 5에서 검토하기로 했다. Coordinator가 PlayCanvas 2.24.3 빌드에 SOG 관련 코드(`GSplatSogIterator` 등)가 있는 것을 확인했다. 로더 사용법은 P5-ENGINE이 소스로 확인한다.
- **이번 Phase의 범위는 측정과 권고다.** 파이프라인에 넣는 일(GPU 작업기의 변환, Storage 파일, API, 엔진 로딩)은 Coordinator가 결과를 보고 결정한다.
  - 도입하기로 하면 이 계약을 v1.1로 고치고 후속 작업으로 지시한다.
- **원본 PLY는 그대로 정본이다(D5).** SOG는 전달용 파생 파일일 뿐이다.
- **도입 기준 (사전 결정):** 다음을 모두 만족해야 도입을 권고할 수 있다.
  - 도구 라이선스가 이 프로젝트와 맞고, 버전을 고정할 수 있다.
  - Windows 로컬에서 실제 Medium 1개를 10초 안에 변환한다.
  - 파일 크기가 PLY의 50% 이하다.
  - 같은 카메라의 렌더링 비교에서 시각 차이가 작다. 지표(예: SSIM, PSNR)와 화면 비교를 함께 낸다.
  - 브라우저 로딩 시간(내려받기부터 첫 프레임까지)이 PLY보다 길지 않다.
  - §7 성능 기준을 만족한다.
