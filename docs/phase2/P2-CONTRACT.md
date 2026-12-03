# Phase 2 공통 계약 (Backend · GPU Worker · Web)

상태: v1 (2026-12-03, Coordinator). P2-BACKEND, P2-GPU, P2-WEB가 함께 따르는 정본이다. 변경은 Coordinator만 한다. 기계 검증용 정의는 `shared/schemas/generation-job.schema.json`과 `asset-metadata.schema.json`이다.

## 1. 프로세스와 주소 (로컬 개발 전용)

| 프로세스 | 실행 | 주소 |
|---|---|---|
| Redis 7 | `infra/docker-compose.yml` (Docker Desktop) | `127.0.0.1:6379` |
| backend | `backend/.venv`, uvicorn | `http://127.0.0.1:8000`, base `/api/v1` |
| gpu_worker | Windows 네이티브, torch가 있는 venv | HTTP 없음. Redis만 사용 |
| web | Vite dev server | `http://127.0.0.1:5173`, `/api` → `127.0.0.1:8000` 프록시 |

- 모든 서비스는 **127.0.0.1에만** 바인딩한다. `0.0.0.0` 바인딩과 외부 공개는 금지다. 공개 서비스 권한이 확인되기 전까지 로컬 전용 원칙을 지킨다.
- Docker Desktop이 꺼져 있으면 켜도 된다. Redis 데이터는 `{DATA}/redis/`에 볼륨으로 둔다.

## 2. 환경 변수

저장소 루트 `.env.example`에 둔다. 실제 `.env`는 Git에서 제외한다. HF 토큰은 env 파일에 넣지 않고 기존 Hugging Face 로그인 캐시를 쓴다.

| 이름 | 기본값 | 쓰는 곳 |
|---|---|---|
| `POCKETVERSE_DATA_DIR` | `D:\Side_project\PocketVerse\.data` | 전부 |
| `POCKETVERSE_REDIS_URL` | `redis://127.0.0.1:6379/0` | backend, gpu_worker |
| `POCKETVERSE_QUEUE_MAX` | `5` | backend. 대기 중 작업이 이 수 이상이면 `503 QUEUE_FULL` |
| `POCKETVERSE_JOB_TIMEOUT_S` | `900` | backend(enqueue 시 `job_timeout`) |
| `POCKETVERSE_GPU_MEMORY_FRACTION` | `0.78` | gpu_worker. 모델 로드 전에 적용 |
| `POCKETVERSE_GPU_OPTIMIZE` | `1` | gpu_worker |
| `POCKETVERSE_GPU_LOW_VRAM` | `0` | gpu_worker |

## 3. 저장소 레이아웃 (로컬 모드)

Phase 2~3의 소유자는 단일 로컬 사용자다. 폴더 이름은 `local`이고 meta.json의 `ownerId`는 `null`이다.

```
{DATA}/storage/uploads/local/{jobId}/original.{png|jpg}
{DATA}/storage/assets/local/{assetId}/model.ply
                                      preview.png    (배경 제거·크롭된 모델 입력, Idol _input.png)
                                      thumb.webp     (preview로 만든 256×256)
                                      camera.json    (Idol _camera.json)
                                      meta.json      (asset-metadata.schema.json)
{DATA}/storage/assets/local/.staging/{assetId}/    (게시 전 임시 폴더)
```

- **게시:** `meta.json.assetId`는 폴더 이름과 같다. `files`는 `{"ply": "model.ply", "preview": "preview.png", "thumbnail": "thumb.webp", "camera": "camera.json"}`이고, meta.json 기준 상대 경로다. gpu_worker는 `.staging/{assetId}`에 모든 파일을 쓴 뒤 폴더 이름을 바꿔 한 번에 게시한다.
- **목록:** backend는 이름이 `.`으로 시작하는 폴더를 무시한다. meta.json이 없거나 스키마 검증에 실패한 폴더도 목록에서 뺀다.
- **원본:** normalization은 DATA_MODEL v2 규칙(`pocketverse_ai.metadata`)을 따른다. 원본 PLY는 바꾸지 않고, backend는 바이트 그대로 스트리밍한다.
- **보존과 삭제:** 업로드 원본은 작업이 끝나도 보존한다(정리 정책은 Phase 4). Asset 삭제는 backend가 폴더를 지우는 방식이다(Phase 2에는 월드 참조가 없다).

## 4. 작업 큐 (RQ)

- 버전은 backend와 gpu_worker가 같은 값으로 고정한다: `rq==3.0.1`, `redis==8.2.0`. 이 조합이 맞지 않으면 바꾸기 전에 `ask`로 묻는다.
- 큐 이름은 `pocketverse-gpu`다. 양쪽 모두 직렬화기 `rq.serializers.JSONSerializer`를 쓴다.
- **backend enqueue** (rq 3.0.1 `queue.py` `parse_args`에서 확인한 인자):
  ```python
  queue.enqueue("gpu_worker.jobs.generate", kwargs=request, job_id=job_id,
                job_timeout=JOB_TIMEOUT_S, result_ttl=604800, failure_ttl=604800)
  ```
  - backend는 torch나 `gpu_worker`를 import하지 않는다. 함수 경로 문자열로만 넣는다.
- **작업 인자** `request`는 스키마 `#/$defs/request`를 따른다: `{schemaVersion: 1, jobId, ownerId: "local", inputPath(절대 경로), mode, quality, seed, name}`.
  - `seed`가 없으면 backend가 `0..2^31-1`에서 골라 기록한다.
  - `name`이 없으면 업로드 파일 이름(확장자 제외, 80자 이내)을 쓴다.
- **gpu_worker 실행:** 한 프로세스에서 모델을 한 번 로드한 뒤 `SimpleWorker`(fork 없음)로 작업을 소비한다. Windows에는 `SIGALRM`이 없어서 rq 3.0.1이 `TimerDeathPenalty`를 기본으로 쓴다(`rq/timeouts.py`).
- **진행 상태:** `job.meta["pocketverse"]`에 쓰고 `job.save_meta()`로 저장한다. 형식은 스키마 `#/$defs/progress`이고, 저장은 초당 1회 이하로 한다.
  - `stage`: `preprocessing | encoding | sampling | decoding | saving`
  - `progress`: 0~1, 전체 진행률
  - 성공하면 `assetId`를 넣는다.
  - 실패하면 `error: {code, message}`를 넣는다. `message`는 개발자용이고, 사용자 문구는 web이 `code`로 정한다.
- **결과와 실패:** 성공하면 `{"assetId": "..."}`를 반환한다. 실패하면 `error`를 기록한 뒤 예외를 다시 던져 RQ가 `failed`로 표시하게 한다.
  - 시간 초과(`rq.timeouts.JobTimeoutException`)도 잡아서 `JOB_TIMEOUT`을 기록한 뒤 다시 던진다.
  - 실패해도 가짜 결과를 만들지 않는다.

### 상태 매핑 (backend가 API 응답을 만들 때)

| RQ 상태 | 조건 | API `status` |
|---|---|---|
| `queued`, `deferred`, `scheduled` | | `queued` (`position` = `job.get_position()`) |
| `started` | meta `stage` 있음 | 그 `stage` |
| `started` | meta 없음 | `preprocessing` |
| `finished` | | `succeeded` (`assetId`는 meta 또는 결과) |
| `failed` | meta `error` 있음 | `failed` + 그 `error` |
| `failed` | `exc_info`에 `JobTimeoutException` | `failed` + `JOB_TIMEOUT` |
| `failed` | 그 외 | `failed` + `INTERNAL` |
| `stopped` | | `failed` + `INTERNAL` |
| `canceled` | | `canceled` |

- **취소:** `queued`일 때만 `job.cancel()`로 취소한다. 실행 중이면 `409 JOB_NOT_CANCELABLE`이다.
- **대기열 상한:** `queue.count >= POCKETVERSE_QUEUE_MAX`이면 enqueue하지 않고 `503 QUEUE_FULL`을 반환한다.

## 5. GPU Worker 상태 키

- Redis 키 `pocketverse:gpu-worker`에 JSON 문자열을 둔다. 형식은 스키마 `#/$defs/workerStatus`, TTL은 30초이고 10초 이하 간격으로 갱신한다.
  - 작업 중에도 갱신해야 하므로 별도 스레드에서 갱신한다.
- `state`는 `loading`(모델 로드 중), `ready`, `busy`(작업 중, `currentJobId`), `error`(로드 실패 등, `error`) 중 하나다. 키가 없으면 backend는 `offline`으로 보고한다.
- **단일 인스턴스:** 시작할 때 다른 pid의 키가 아직 유효하면 즉시 종료한다. GPU Worker는 하나만 실행한다.
- `loading` 동안에는 작업을 소비하지 않는다. 작업은 대기열에 남는다.

## 6. HTTP API (Phase 2 범위)

`docs/API_SPEC.md`를 따르되 Phase 2에서 구현하는 것은 아래다. 구현 후 `GET /api/v1/openapi.json`이 정본이고, backend가 그 스냅샷을 `backend/openapi.json`에 커밋한다.

| 메서드·경로 | 응답 |
|---|---|
| `POST /generations` (multipart: `image`, `mode`=real, `quality`=medium, `seed`?, `name`?) | `202 {jobId, status: "queued", position}` |
| `GET /generations/{jobId}` | `{jobId, status, stage, progress, position, params: {mode, quality, seed, name}, assetId, error, queuedAt, startedAt, finishedAt}` |
| `DELETE /generations/{jobId}` | `204`. 실행 중이면 `409 JOB_NOT_CANCELABLE` |
| `GET /assets?limit=50` | `{items: [{assetId, name, createdAt, quality, gaussianCount, fileSizeBytes, thumbnailUrl}]}` (최신순, limit ≤ 200) |
| `GET /assets/{assetId}` | `{asset: <meta.json>, urls: {ply, preview, thumbnail}}` |
| `PATCH /assets/{assetId}` `{name}` | 갱신된 `{asset, urls}`. meta.json의 `name`만 바꾼다 |
| `DELETE /assets/{assetId}` | `204` |
| `GET /assets/{assetId}/ply` | 원본 바이트, `application/octet-stream`, `ETag: "<sha256>"`, `X-Content-SHA256` |
| `GET /assets/{assetId}/preview`, `/thumbnail` | `image/png`, `image/webp` |
| `GET /system/gpu` | `{worker: <workerStatus> 또는 {state: "offline"}, queue: {queued, max}}` |
| `GET /health` | `{status: "ok"\|"degraded", redis, storage, gpuWorker}` |

- 경로는 모두 `/api/v1` 아래다.
- 오류 형식과 코드는 API_SPEC과 같다. 이번에 두 가지를 추가했다: `JOB_NOT_CANCELABLE`(409), 작업 오류 `INPUT_INVALID`.
- 없는 ID와 잘못된 UUID 형식은 모두 `404 NOT_FOUND`다.

## 7. 사용자 메시지 (web)

web은 `error.code`를 한국어 문구로 바꿔 보여 준다. 실패를 성공처럼 보이게 하지 않는다(PRD G5). 코드 목록: `IMAGE_INVALID_FORMAT`, `IMAGE_TOO_LARGE`, `IMAGE_RESOLUTION`, `VALIDATION_ERROR`, `QUEUE_FULL`, `GPU_OOM`, `MODEL_UNAVAILABLE`, `JOB_TIMEOUT`, `INPUT_INVALID`, `INTERNAL`, `NOT_FOUND`, `JOB_NOT_CANCELABLE`.

## 8. 실제와 Mock

- **backend 테스트:** fakeredis와 테스트 전용 가짜 작업 함수(`fake_generate`, 이름에 fake 표시)를 쓴다. 이 함수는 실행 코드 경로에 등록하지 않는다.
- **gpu_worker:** 가짜 생성 경로가 없다. 모델이 실패하면 작업도 실패한다. 큐 연동 단위 테스트는 실제 모델 대신 테스트 전용 runner 대역(`FakeRunner`)을 쓸 수 있다. 실제 모델 테스트는 `@pytest.mark.gpu`로 분리한다.
- **web:** `VITE_API_MODE=mock`일 때만 Mock API를 쓴다. 이때 화면에 "MOCK 데이터" 표시를 항상 띄운다. 기본값은 실제 API다. Mock 미리보기에는 엔진의 절차적 픽스처 PLY를 쓴다.
