# Phase 3 공통 계약 (Engine · Backend · Web)

상태: v1 (2026-12-03, Coordinator). P3-ENGINE, P3-BACKEND, P3-WEB가 함께 따르는 정본이다. 변경은 Coordinator만 한다.

기계 검증용 정본:
- `shared/schemas/world.schema.json` (World 문서)
- `shared/environments.json` (환경 카탈로그)

Phase 2 계약(`docs/phase2/P2-CONTRACT.md`)의 프로세스·주소·환경 변수·로컬 전용 원칙은 그대로 유지한다.

## 1. 환경 카탈로그
- **정본:** 환경 목록은 `shared/environments.json`이다. 각 항목의 `id`, `name`(한국어 표시 이름), `description`, `camera`(기본 카메라), `background`를 고정한다.
- **엔진:**
  - 같은 `id` 3종(`env.room`, `env.desk`, `env.gallery`)의 형상을 코드로 만든다.
  - 카탈로그 값을 `ENVIRONMENTS`로 내보낸다. 엔진 테스트는 이 값이 `shared/environments.json`과 같은지 검사한다(패키지 밖 파일을 런타임에 읽지 않는다).
- **backend:** 이 파일로 `environmentId`를 검증하고, 새 World의 기본 카메라와 배경을 채운다.
- **형상 규칙:** 외부 텍스처·모델 파일 없이 PlayCanvas 기본 도형과 단색 재질로 만든다(라이선스).
  - 환경 메시는 선택(Picking)되지 않는다. 빈 곳이나 환경을 클릭하면 선택이 해제된다.
- **기본 카메라 조정:** 기본 카메라가 만든 형상과 맞지 않으면 엔진 Worker가 스크린샷을 근거로 `ask`한다. Coordinator가 이 파일을 고친다.

## 2. 엔진 API 추가 (`@pocketverse/engine`)
기존 API(ARCHITECTURE D7)는 유지한다. 아래를 추가하거나 의미를 정한다.

```ts
export interface EnvironmentInfo {
  id: string; name: string; description: string;
  camera: { position: Vec3Tuple; target: Vec3Tuple; fovDeg: number };
  background: string;
}
export const ENVIRONMENTS: readonly EnvironmentInfo[];
export function createWorldDocument(worldId: string, environmentId: string, name: string): WorldDocument;
export class WorldLoadError extends Error { readonly failures: { instanceId: string; assetId: string; error: unknown }[] }

class PocketWorld {
  setEnvironment(environmentId: string): void;  // 기록됨. 환경 형상과 settings.background 교체, 카메라·오브젝트는 그대로
  updateObject(instanceId: string, patch: { name?: string; visible?: boolean; locked?: boolean }): void; // 기록됨
  setGrid(grid: { visible: boolean; size: number }): void;  // 기록 안 됨
  focusObject(instanceId: string): void;        // 한 오브젝트에 카메라 맞춤 (frameObjects와 같은 규칙)
  undo(): Promise<boolean>;                     // 되돌릴 것이 없으면 false
  redo(): Promise<boolean>;
  // 이벤트 추가
  //   historyChanged: { canUndo: boolean; canRedo: boolean; busy: boolean }
  //   worldChanged:   { reason: 'add' | 'remove' | 'transform' | 'update' | 'environment' | 'settings' | 'load' | 'undo' | 'redo' }
}
```

- **기록되는 명령(Undo/Redo 대상):**
  - `addObject`, `duplicateObject`, `removeObject`, `setTransform`(호출 1회 = 기록 1개), Gizmo 드래그(드래그 1회 = 기록 1개), `updateObject`, `setEnvironment`
  - 선택, 카메라, `setGrid`, `setSnap`은 기록하지 않는다.
- **기록 동작:**
  - 기록은 최대 100개까지 둔다. 새 명령이 들어오면 redo 목록을 비운다. `loadWorldState`는 기록을 모두 비운다.
  - `removeObject`를 되돌리면 같은 `instanceId`, 이름·표시·잠금·변환으로, 원래 순서 위치에 복원한다.
- **비동기 처리:** `undo`/`redo`는 Asset 로드를 기다릴 수 있다.
  - 진행 중에는 `historyChanged.busy = true`다.
  - 이 동안 다른 기록 명령을 호출하면 예외를 던진다. UI는 busy 동안 편집을 막는다.
- **문서 순서:** `getWorldState().objects`의 순서가 계층(Hierarchy) 순서다. 추가는 맨 뒤에 붙는다.
- **`addObject`의 기본 위치:**
  - `transform.position`이 없으면 현재 환경의 배치 지점 중 비어 있는 첫 지점에 놓는다(책상 위, 받침대 위 등).
  - `transform.scale`이 없으면 환경별 기본 크기를 쓴다.
  - 배치 지점과 기본 크기는 엔진이 정하고 보고서에 적는다.
- **`duplicateObject`:** 복제본은 원본에서 +X로 0.1만큼 옮긴다. Snap이 켜져 있으면 Snap 이동 간격만큼 옮긴다.
- **잠금(`locked`):**
  - 잠긴 오브젝트는 선택할 수 있지만 Gizmo가 붙지 않는다.
  - `setTransform`·`removeObject`를 호출하면 예외를 던진다(`updateObject`로 잠금 해제는 가능).
- **숨김:** 숨긴 오브젝트는 렌더링·선택되지 않지만 문서와 계층에는 남는다.
- **`loadWorldState` 실패:**
  - 지금처럼 전부 아니면 전무다. 하나라도 Asset 로드에 실패하면 현재 월드를 그대로 두고 `WorldLoadError`를 던진다.
  - `failures`에는 실패한 모든 Instance가 들어간다.
  - 빠진 오브젝트를 빼고 열지는 UI가 사용자에게 묻고, 문서에서 해당 Instance를 제거한 뒤 다시 로드한다.
- **`worldChanged`:** 문서가 바뀔 때마다 한 번씩 발생한다. Gizmo 드래그 중에는 발생하지 않고 드래그가 끝날 때 발생한다.

## 3. World API (로컬 모드, base `/api/v1`)
- **응답 레코드:** `WorldRecord = { world: WorldDocument, createdAt: string, updatedAt: string }`. 시각은 UTC ISO 8601이다.
- **엔드포인트:**

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `GET /worlds?limit=` (1~200, 기본 50) | — | `{ items: [{ worldId, name, environmentId, objectCount, createdAt, updatedAt }] }`, `updatedAt` 내림차순 |
| `POST /worlds` | JSON `{ name, environmentId }` | `201 WorldRecord` |
| `GET /worlds/{worldId}` | — | `WorldRecord` |
| `PUT /worlds/{worldId}` | JSON `WorldDocument` 전체 | `200 WorldRecord`. 없는 World면 404(생성하지 않음) |
| `PATCH /worlds/{worldId}` | JSON `{ name }` | `200 WorldRecord` |
| `DELETE /worlds/{worldId}` | — | `204` |

- **`POST`가 만드는 문서:**
  - `schemaVersion: 1`, 새 UUID, 요청의 `name`·`environmentId`
  - 카메라와 `settings.background`는 카탈로그 값이다.
  - `settings.grid = { visible: true, size: 0.1 }`
  - `settings.snap = { enabled: false, translate: 0.1, rotateDeg: 15, scale: 0.1 }`
  - `objects: []`
- **`PUT` 검증 (모두 `422 VALIDATION_ERROR`):**
  1. `world.schema.json` 검증
  2. 경로와 본문의 `worldId` 일치
  3. `environmentId`가 카탈로그에 있음
  4. `instanceId` 중복 없음
  5. 모든 `assetId`가 존재. 없으면 `details.missingAssetIds`에 담는다.
  - NaN·Infinity는 거부한다. 본문은 1 MB 이하다.
- **저장:**
  - 파일은 `{DATA}/storage/worlds/local/{worldId}.json`이고 `WorldRecord`를 그대로 담는다.
  - 같은 폴더의 임시 파일에 쓴 뒤 교체한다. `.`으로 시작하는 파일은 목록에서 제외한다.
  - 읽을 수 없거나 스키마가 맞지 않는 파일은 목록에서 빼고 로그를 남긴다.
- **ID:** 경로의 ID는 Phase 2와 같이 소문자 정규 UUID만 받고, 그 외는 404다.
- **동시성:** 로컬 backend는 uvicorn 단일 프로세스다. World 쓰기와 Asset 삭제 검사는 프로세스 안의 한 잠금으로 직렬화한다.

## 4. Asset 참조 무결성
- **삭제 거부:** `DELETE /assets/{assetId}`는 저장된 World 중 하나라도 그 Asset을 참조하면 지우지 않는다.
  - 응답은 `409 ASSET_IN_USE`다.
  - `details.worlds = [{ worldId, name }]`이고 이름순으로 정렬한다.
- **저장되지 않은 편집:** 에디터에서 아직 저장하지 않은 참조는 backend가 알 수 없다. 저장할 때 `PUT` 검증 5가 사라진 Asset을 막는다.
- **웹 문구:** "월드에서 사용 중인 오브젝트는 삭제할 수 없어요"에 사용 중인 World 이름과 링크를 붙인다.

## 5. Mock 구분
- 웹 Mock 모드(`VITE_API_MODE=mock`)는 World API도 흉내 낸다. "MOCK 데이터" 표시는 Phase 2와 같이 항상 보인다.
- Mock 결과는 Phase 3 종료 증거가 아니다. 종료 판단은 P3-INT의 실서비스 E2E로 한다.
