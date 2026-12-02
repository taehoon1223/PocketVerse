# PocketVerse 데이터 모델

상태: v1 초안 (2026-12-02, Coordinator). Phase 1 검증 결과로 `[검증 필요]` 항목을 확정한다.
기계가 읽는 정의는 `shared/schemas/*.schema.json`이며, 이 문서와 스키마가 다르면 **스키마가 우선**이다. 스키마 변경은 Coordinator만 한다.

## 1. 좌표계와 단위 (PocketVerse World Space)

| 항목 | 규약 |
|---|---|
| 손잡이 | 오른손 좌표계 (PlayCanvas 기본) |
| Up 축 | **+Y** |
| 정면 | 오브젝트의 정면은 **+Z** 방향을 바라본다 (카메라 기본 위치는 +Z 쪽) `[검증 필요: Idol 입력 시점 기준]` |
| 단위 | 1 unit = 1 m |
| 회전 저장 | 쿼터니언 `[x, y, z, w]` (PlayCanvas `Quat` 순서). Euler는 UI 표시용으로만 사용 |
| 스케일 저장 | `[sx, sy, sz]`. MVP UI는 균등 스케일만 노출 |
| 바닥 | 환경의 바닥면은 y = 0 |

## 2. Idol PLY 계약 (생성 원본)

`idol/gaussian.py`의 `Gaussian.save_ply` (idol-sdk `52e558a`) 코드에서 확인한 사실:

- 표준 3DGS PLY, binary, 단일 `vertex` element, 모든 속성 `float32`
- 속성 17개, 순서 고정: `x y z nx ny nz f_dc_0 f_dc_1 f_dc_2 opacity scale_0 scale_1 scale_2 rot_0 rot_1 rot_2 rot_3`
- **SH degree 0만 포함** (`f_rest_*` 없음)
- `opacity`는 logit(역 sigmoid), `scale_*`는 log, `rot_*`는 (w, x, y, z) 쿼터니언
- 모델 내부는 z-up이며 저장 시 **x축 +90° 회전으로 y-up 변환** `(x, y, z) -> (x, -z, y)`
- 위치는 `[-0.5, 0.5]^3` 범위 (정규화된 오브젝트 공간)
- 개수: 32의 배수, 32,768 ~ 1,048,576
- 부가 출력: `<name>_input.png`(배경 제거·크롭된 1024×1024 입력), `<name>_camera.json`(yaw, pitch(rad), radius, fov(deg))

용량 추정: 17 × 4 B = 68 B/Gaussian → 32,768개 ≈ 2.2 MB, 262,144개 ≈ 17.8 MB (+헤더).

### 원본 보존 원칙
- **원본 PLY 바이트는 절대 수정하지 않는다.** 저장 시 SHA-256을 기록하고, 다운로드/렌더링 전후로 검증할 수 있게 한다.
- 축 보정·피벗·스케일 보정은 PLY를 다시 쓰지 않고 **Asset 메타데이터의 `normalization` 변환**으로 표현하며, 엔진이 렌더 시 적용한다.
- 월드 저장 시 여러 PLY를 하나로 병합하지 않는다.

## 3. Asset (생성된 3D 오브젝트)

스키마: `shared/schemas/asset-metadata.schema.json`

| 필드 | 설명 |
|---|---|
| `assetId` | UUID |
| `ownerId` | 사용자 UUID (Phase 4부터 필수) |
| `name` | 표시 이름 |
| `createdAt` | ISO 8601 |
| `source` | `{ mode: "real" \| "synthetic", quality: "low" \| "medium" \| "high" \| "ultra", seed, steps, cfgStrength, model: "idol@52e558a", flux2Vae }` |
| `files` | `ply`, `preview`(배경 제거된 입력 PNG), `thumbnail`, `camera` 각각의 storage key |
| `ply` | `{ gaussianCount, fileSizeBytes, sha256, shDegree, format: "3dgs-ply" }` |
| `bounds` | PLY 원본 좌표 기준 `{ min: [x,y,z], max: [x,y,z] }` (opacity 필터 없이 계산한 전체 AABB) |
| `normalization` | 원본 PLY 공간 → PocketVerse 오브젝트 로컬 공간 변환 `{ position, rotation(quat xyzw), scale }` |

### normalization 기본 규칙 `[검증 필요: Phase 1 엔진 검증으로 확정]`
1. **축 보정**: `IDOL_AXIS_CORRECTION = [0, 0, 0, 1]` (identity). P1-ENGINE이 PlayCanvas 2.24.3에서 Idol 형식 비대칭 픽스처를 +Z/−Z 카메라로 렌더링하고 픽셀 중심으로 +Y 위, +X 오른쪽, +Z 정면을 확인했다 (`docs/benchmarks/PHASE1_ENGINE_BENCHMARK.md`, 2026-12-02). PlayCanvas 예제의 180° 회전은 y-down 3DGS 장면용이며 Idol PLY에는 적용하지 않는다. `[검증 필요: 실제 Idol 출력의 의미상 정면이 +Z인지 P1-INT에서 확인]`
2. **피벗**: 오브젝트 로컬 원점 = AABB의 **바닥 중앙** (x, z 중앙, y 최소). 따라서 `normalization.position = -[cx, minY, cz]` (축 보정 후 좌표 기준).
3. **스케일**: 기본 1.0 (Idol 출력은 약 1 m 크기). 환경에 맞는 초기 배치 스케일은 Instance의 `scale`로 처리하고 normalization에는 넣지 않는다.

엔진 Entity 구조 (normalization이 사용자 변환과 섞이지 않도록 분리):

```
World Root
└─ Instance Entity (name=instanceId)   ← 사용자 Transform(position/rotation/scale), Gizmo 대상
   └─ Splat Entity                      ← normalization 변환 (고정)
      └─ gsplat component (asset = 공유 Asset)
```

## 4. World 문서 (저장·복원 단위)

스키마: `shared/schemas/world.schema.json`. 엔진의 `getWorldState()` / `loadWorldState()`가 이 형식을 그대로 입출력한다.

```json
{
  "schemaVersion": 1,
  "worldId": "7d5c…",
  "name": "My Desk",
  "environmentId": "env.desk",
  "camera": { "position": [2.5, 1.8, 3.0], "target": [0, 0.6, 0], "fovDeg": 55 },
  "settings": {
    "grid": { "visible": true, "size": 0.1 },
    "snap": { "enabled": true, "translate": 0.1, "rotateDeg": 15, "scale": 0.1 },
    "background": "#14121a"
  },
  "objects": [
    {
      "instanceId": "c1a2…",
      "assetId": "a9f3…",
      "name": "Corgi",
      "position": [0, 0, 0],
      "rotation": [0, 0, 0, 1],
      "scale": [1, 1, 1],
      "visible": true,
      "locked": false
    }
  ]
}
```

- 같은 `assetId`를 여러 Instance가 참조할 수 있다 (복제 = 새 `instanceId`, 같은 `assetId`).
- 엔진은 `assetId`당 PlayCanvas Asset을 하나만 로드하고 참조 카운트로 관리한다. 카운트가 0이 되면 Asset을 unload하여 GPU 리소스를 해제한다.
- 문서에 asset URL은 넣지 않는다. URL은 로드 시점에 `assetId → URL` resolver가 제공한다 (로컬: 파일 경로/개발 서버, 서비스: 서명 URL).

### 환경 (Environment)
정적 정의 (DB 저장 없음, 코드 내 카탈로그): `env.room`, `env.desk`, `env.gallery`. 각 환경은 바닥 크기, 기본 카메라, 조명/배경, 배치 가능 영역을 가진다. Phase 1에서는 바닥 그리드만 사용한다.

## 5. 데이터베이스 (Phase 4, Supabase PostgreSQL 초안)

```
profiles      (id uuid PK = auth.users.id, display_name, created_at)
assets        (id uuid PK, owner_id uuid FK profiles, name, status, source jsonb,
               ply_path, preview_path, thumbnail_path, camera_path,
               gaussian_count int, file_size_bytes bigint, sha256 text,
               bounds jsonb, normalization jsonb, created_at, deleted_at)
generation_jobs (id uuid PK, owner_id, asset_id FK assets NULL, status, stage, progress real,
               params jsonb, error_code text, error_message text,
               queued_at, started_at, finished_at, metrics jsonb)
worlds        (id uuid PK, owner_id, name, environment_id text, camera jsonb, settings jsonb,
               is_public bool default false, share_token text unique NULL,
               created_at, updated_at)
world_objects (id uuid PK = instanceId, world_id FK worlds ON DELETE CASCADE,
               asset_id FK assets ON DELETE RESTRICT,
               name, position float8[3], rotation float8[4], scale float8[3],
               visible bool, locked bool, sort_order int)
```

### 참조 무결성
- `world_objects.asset_id → assets.id`는 **ON DELETE RESTRICT**. 월드에서 사용 중인 Asset 삭제 요청은 API가 `409 ASSET_IN_USE`와 참조 중인 월드 목록을 반환한다. 사용자는 해당 Instance를 먼저 제거해야 한다.
- 월드 삭제 시 `world_objects`는 CASCADE 삭제되지만 Asset은 남는다.

### RLS 원칙
- `assets`, `generation_jobs`: `owner_id = auth.uid()`만 SELECT/INSERT/UPDATE/DELETE.
- `worlds`, `world_objects`: 소유자는 전체 권한. 그 외 사용자는 접근 불가 (공개 월드 조회는 백엔드가 share_token 검증 후 service role로 수행).
- 공유 월드의 Asset 파일은 백엔드가 **해당 월드가 참조하는 Asset에 한해** 짧은 만료의 서명 URL을 발급한다.

## 6. 파일 저장소

| 환경 | 위치 |
|---|---|
| Phase 1~3 로컬 | `POCKETVERSE_DATA_DIR` (기본 `D:\Side_project\PocketVerse\.data`, Git 제외) |
| Phase 4 서비스 | Supabase Storage private bucket `assets` |

키 규칙: `{ownerId}/{assetId}/model.ply`, `preview.png`, `thumb.webp`, `camera.json`, `meta.json`. 업로드 원본 이미지는 `uploads/{ownerId}/{jobId}/original.{ext}`.
