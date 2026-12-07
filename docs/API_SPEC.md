# PocketVerse API 명세

상태: **초안** (2026-12-02). Phase 2 구현 범위와 응답 형식은 `docs/phase2/P2-CONTRACT.md` §6이 우선한다(2026-12-03). 구현 후에는 OpenAPI(`/api/v1/openapi.json`, 스냅샷 `backend/openapi.json`)가 정본이다.

## 공통
- Base path: `/api/v1`
- 인증: Phase 4부터 `Authorization: Bearer <Supabase access token>`. Phase 2~3은 로컬 단일 사용자(`ownerId = null`).
- 오류 형식:
```json
{ "error": { "code": "GPU_OOM", "message": "사용자에게 보여줄 수 있는 설명", "details": {} } }
```

| code | HTTP | 의미 |
|---|---|---|
| `IMAGE_INVALID_FORMAT` | 400 | JPG/PNG가 아님 (매직 바이트로 판별) |
| `IMAGE_TOO_LARGE` | 413 | 20 MB 초과 |
| `IMAGE_RESOLUTION` | 400 | 짧은 변 < 256 px 또는 긴 변 > 8192 px |
| `VALIDATION_ERROR` | 422 | 요청 필드 오류 |
| `NOT_FOUND` | 404 | 없음 또는 접근 권한 없음 (존재 여부 노출 금지) |
| `ASSET_IN_USE` | 409 | 월드에서 참조 중인 Asset 삭제 시도. `details.worlds = [{worldId, name}]` |
| `QUEUE_FULL` | 503 | 대기열 상한 초과 |
| `JOB_NOT_CANCELABLE` | 409 | 이미 실행 중인 작업 취소 시도 |
| `GPU_OOM` | (작업 오류) | 추론 중 GPU 메모리 부족 |
| `INPUT_INVALID` | (작업 오류) | GPU Worker가 저장된 입력을 읽거나 검증하지 못함 |
| `MODEL_UNAVAILABLE` | (작업 오류) | 모델 로드 실패 / 접근 권한 없음 |
| `JOB_TIMEOUT` | (작업 오류) | 작업 시간 초과 |
| `INTERNAL` | 500 | 기타 |
| `UNAUTHORIZED` | 401 | 토큰 없음·잘못됨·만료 (Phase 4) |
| `WORLD_CONFLICT` | 409 | `If-Match`의 revision이 현재와 다름. `details.revision` (Phase 4) |
| `SERVICE_UNAVAILABLE` | 503 | Redis·DB·Storage 연결 실패. `details.service = queue \| database \| storage` (Phase 5) |
| `WORKER_LOST` | (작업 오류) | 작업 중 GPU 작업기 프로세스가 멈춤 (Phase 5) |

Phase 4의 인증·소유권·공유·서명 URL 규칙은 `docs/phase4/P4-CONTRACT.md` §1·§4가 우선한다. Phase 5의 공유 파일 전달, 작업기 중단, 오류 처리는 `docs/phase5/P5-CONTRACT.md` §1·§3·§5가 우선한다.

## 생성 작업
### `POST /generations` (multipart/form-data)
필드: `image`(file), `mode`(`real`|`synthetic`), `quality`(`low`|`medium`|`high`|`ultra`), `seed`(int, 선택), `name`(선택)
응답 `202`:
```json
{ "jobId": "uuid", "status": "queued", "position": 0 }
```

### `GET /generations/{jobId}`
```json
{
  "jobId": "uuid",
  "status": "sampling",
  "stage": "sampling",
  "progress": 0.42,
  "params": { "mode": "real", "quality": "medium", "seed": 42 },
  "assetId": null,
  "error": null,
  "queuedAt": "…", "startedAt": "…", "finishedAt": null
}
```
`status`: `queued | preprocessing | encoding | sampling | decoding | saving | succeeded | failed | canceled`

### `DELETE /generations/{jobId}` — 대기 중 작업 취소 (실행 중 작업은 `409`)

## Asset
- `GET /assets?query=&limit=&cursor=` → 목록 (썸네일 URL, 이름, `createdAt`, `gaussianCount`, `fileSizeBytes`)
- `GET /assets/{assetId}` → `asset-metadata.schema.json` + 파일 URL
- `PATCH /assets/{assetId}` → `{ name }`
- `DELETE /assets/{assetId}` → `204`, 참조 중이면 `409 ASSET_IN_USE`
- `GET /assets/{assetId}/ply` → `302` 서명 URL (로컬 모드는 파일 스트리밍). 응답 바이트는 원본과 동일해야 하며 `ETag`/`X-Content-SHA256` 제공

## World
Phase 3 로컬 모드의 요청·응답 형식은 `docs/phase3/P3-CONTRACT.md` §3이 우선한다. 응답은 `WorldRecord = { world, createdAt, updatedAt }`이다. `isPublic`과 공유는 Phase 4에서 다룬다.

- `GET /worlds` / `POST /worlds` (`{ name, environmentId }`) → World 문서
- `GET /worlds/{worldId}` → `world.schema.json` 문서
- `PUT /worlds/{worldId}` → 문서 전체 저장 (스키마 검증, 참조 Asset 소유권 검증)
- `PATCH /worlds/{worldId}` → `{ name?, isPublic? }`
- `DELETE /worlds/{worldId}`
- `POST /worlds/{worldId}/share` → `{ shareToken, url }` (공개 전환 포함)
- `DELETE /worlds/{worldId}/share` → 링크 폐기

## 공유 뷰어 (인증 불필요)
- `GET /shared/{shareToken}` → `{ world: WorldDocument, assets: { [assetId]: { name, normalization, urls: { ply, preview, thumbnail } } } }`
  - 해당 월드가 참조하는 Asset만 포함한다.
  - Phase 5부터 `urls`의 값은 아래 backend 경로다. Storage 서명 URL과 `urlsExpireAt`은 없다.
- `GET /shared/{shareToken}/assets/{assetId}/{ply|preview|thumbnail}` (Phase 5) → 파일 바이트 스트리밍
  - 요청마다 토큰 → World → 참조 Asset 순서로 확인한다. 하나라도 맞지 않으면 `404`이고, 폐기 직후부터 `404`다.
  - 헤더: `Content-Type`, `Content-Length`, `Cache-Control: no-store`. PLY에는 `ETag`·`X-Content-SHA256`도 붙는다.
  - 정본은 `docs/phase5/P5-CONTRACT.md` §1, 구현은 `backend/openapi.json`이다.

## 시스템
- `GET /health` → `{ status, redis, db, storage }`
- `GET /system/gpu` (로컬 전용) → GPU Worker 상태, 모델 로드 여부, 대기열 길이
- `GET /environments` → 환경 카탈로그
