# PocketVerse 데이터 모델

상태: v2 (2026-12-03, Coordinator). Phase 1 검증으로 좌표계·Idol PLY 축·normalization 규칙을 확정했다 (`docs/benchmarks/PHASE1_INT_REPORT.md`).
기계가 읽는 정의는 `shared/schemas/*.schema.json`이며, 이 문서와 스키마가 다르면 **스키마가 우선**이다. 스키마 변경은 Coordinator만 한다.

## 1. 좌표계와 단위 (PocketVerse World Space)

| 항목 | 규약 |
|---|---|
| 손잡이 | 오른손 좌표계 (PlayCanvas 기본) |
| Up 축 | **+Y** |
| 정면 | 오브젝트 로컬 공간에서 **입력 사진의 촬영 방향이 +Z**가 되도록 정규화한다. 기본 카메라(+Z 쪽)에서 보면 사용자가 찍은 사진과 같은 각도로 보인다 (§3 normalization 규칙) |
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
- 모델 내부는 z-up이며 저장 시 x축 +90° 회전 `(x, y, z) -> (x, -z, y)`을 적용한다 (`gaussian.py` 49행). 이 변환은 내부 +Z(위)를 **−Y**로 보내므로, **PLY 파일 공간은 위가 −Y인 y-down**이다. SDK 주석의 "y-up"은 일반 3DGS 뷰어 관례(y-down PLY를 뒤집어 표시)를 뜻한다. P1-INT에서 실제 출력 5개가 identity로 뒤집혀 보이는 것으로 확인했다 (2026-12-03)
- 입력 카메라 `<name>_camera.json`은 내부 좌표 기준이다 (`camera.py`): 오브젝트 → 카메라 방향 `d = (cos p·sin yaw, cos p·cos yaw, sin p)`, 즉 `yaw = atan2(dx, dy)`, `pitch = asin(dz)`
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

### normalization 규칙 (v2, 2026-12-03)
쿼터니언은 모두 `[x, y, z, w]`. 엔진은 Splat Entity에 `p' = position + rotation · (scale ⊙ p)`로 적용한다 (PlayCanvas local TRS).

1. **축 보정**: `IDOL_AXIS_CORRECTION = [1, 0, 0, 0]` (X축 180°). PLY `(X, Y, Z) -> (X, -Y, -Z)`이며, 내부 +Z(위)가 +Y가 된다.
   - v1의 identity는 틀렸다. P1-ENGINE 픽스처가 "PLY는 y-up"이라는 v1 가정대로 만들어져 검증이 순환했다. 실제 Idol 출력으로 P1-INT에서 바로잡았다.
2. **정면 (입력 시점 정렬)**: `θ = yaw − π`, 회전 = `R_y(θ) · IDOL_AXIS_CORRECTION` = **`[cos(θ/2), 0, −sin(θ/2), 0]`**. 이 회전은 입력 카메라 방향을 `(0, sin p, cos p)`로 보낸다. 즉 사진의 수평 시점이 +Z이고 위는 +Y다.
   - P1-INT 5개 샘플로 수치 검증을 마쳤다 (Coordinator, 2026-12-03).
   - `cos(pitch) < 0.25`(거의 위나 아래에서 찍은 사진)이면 yaw가 불안정하다. 이때는 `θ = 0`, 즉 축 보정만 적용한다.
   - `_camera.json`이 없으면(예: 픽스처) 축 보정만 적용한다.
3. **피벗**: 오브젝트 로컬 원점은 **바닥 중앙**이다. PLY 공간 AABB에서 위 방향이 −Y이므로, 바닥 중앙점은 `b = [cX, maxY, cZ]`다(PLY 좌표). 따라서 `normalization.position = −(rotation · b)`이고, 바닥이 y = 0에 놓인다.
   - 축 보정만 쓰는 경우 이 식은 `[−cX, maxY, cZ]`가 된다.
4. **스케일**: 기본 1.0 (Idol 출력은 약 1 m 크기). 환경에 맞는 초기 배치 스케일은 Instance의 `scale`로 처리하고 normalization에는 넣지 않는다.

계산 주체: AI 쪽 `meta.json` 생성 시 위 규칙으로 계산한다. 엔진은 `normalization`이 없을 때만 규칙 1과 3(축 보정만 쓰는 경우)으로 대체 계산한다. `bounds`는 계속 PLY 원본 좌표로 기록한다.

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
- **정본 (2026-12-03):** id·표시 이름·설명·기본 카메라·배경의 정본은 `shared/environments.json`이다.
- **형상:** 형상·배치 지점·기본 오브젝트 크기는 엔진 코드에 있다.
- **세부:** `docs/phase3/P3-CONTRACT.md` §1에 있다.

## 5. 데이터베이스 (Phase 4, Supabase PostgreSQL 초안)

> 2026-12-03: Phase 4 구현 스키마는 `docs/phase4/P4-CONTRACT.md` §2가 우선한다. 아래 초안과 다른 점은 다음과 같다.
> - 테이블은 `app` schema에 둔다.
> - Asset은 `metadata jsonb` 하나로 저장하고, 경로 열은 두지 않는다.
> - `generation_jobs` 테이블은 만들지 않는다. 작업 상태는 Redis에 두고 job의 `ownerId`로 소유자를 확인한다.
> - World에 `revision`을 둔다.
> - `world_objects`의 기본 키는 `(world_id, instance_id)`다.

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

업로드 원본은 작업이 끝나면(성공·실패·취소·작업기 중단) 바로 지운다(Phase 5, 사용자 결정 2026-12-04, `docs/phase5/P5-CONTRACT.md` §2).
