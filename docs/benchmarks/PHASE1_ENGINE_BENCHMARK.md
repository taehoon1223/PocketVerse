# Phase 1 엔진 검증

2026-12-02 · P1-ENGINE · Windows 11 · PlayCanvas 2.24.3

| 완료 기준 | 판정 | 증거 |
| --- | --- | --- |
| Idol 호환 픽스처 4종 | 달성 | 헤더와 SHA-256이 담긴 [픽스처 매니페스트](data/engine/fixture-manifest.json), Vitest 바이트 계약 테스트 |
| 좌표계 R6 | 달성 | 정면·후면 픽셀 검사 및 `IDOL_AXIS_CORRECTION = [0, 0, 0, 1]` |
| 다중 렌더링과 조작 | 달성 | Headed Playwright에서 5개 렌더링, ID 선택, Gizmo 3종, 복제·삭제, JSON 다운로드 및 복원 |
| 다중 렌더링 성능 R7 | 달성 | RTX 5060, 두 해상도 각각 16개 조합, 조합별 10초 구간 실측 |
| 삭제 후 메모리 | 달성 | 5회 모두 Asset 10개 해제 및 텍스처/정점/인덱스 기준선 복귀, 768 B 뷰 uniform 풀 유지 |
| 테스트 및 호환 API | 달성 | Vitest 9/9, Playwright 기능 3/3 및 벤치마크 1/1, 설치 소스 경로 아래 기재 |

## 픽스처와 바이트 계약

`npm run fixtures`가 고정 시드로 비대칭 Gaussian 표식을 생성한다. 각 파일은 단일 `vertex` 원소와 지정된 순서의 float32 속성 17개를 가진 binary little-endian PLY다. Opacity는 logit, scale은 자연로그, 회전은 `[w,x,y,z]`로 인코딩했다. 테스트는 4종의 헤더와 본문 길이, 샘플 float32, 전체 중심점의 좌표 범위를 확인했다.

| 파일 | Gaussian 수 | 파일 크기 (B) |
| --- | ---: | ---: |
| `idol-fixture-32768.ply` | 32,768 | 2,228,639 |
| `idol-fixture-65536.ply` | 65,536 | 4,456,863 |
| `idol-fixture-131072.ply` | 131,072 | 8,913,312 |
| `idol-fixture-262144.ply` | 262,144 | 17,826,208 |

원본은 `D:\Side_project\PocketVerse\.data\phase1\engine\fixtures\`에 있다. [4종 헤더 및 SHA-256](data/engine/fixture-manifest.json)

## 좌표계 R6

픽스처의 Instance와 normalization에 identity를 적용했다. FOV 40°에서 카메라를 각각 `[0,0,2.25]`, `[0,0,-2.25]`에 배치하고 원점을 바라봤다. 픽셀 좌표의 원점은 이미지 왼쪽 위다. 색상별 마스크의 픽셀 중심을 비교했다. [색상별 픽셀 수와 중심값](data/engine/axis-pixels.json)

| 검증 | 관측값 | 판정 |
| --- | --- | --- |
| +Y | 정면 초록 중심 y=214.3, 흰색 중심 y=485.3 | 초록 표식이 위쪽에 나타남 |
| +X | 정면 빨강 중심 x=787.0, 흰색 중심 x=652.5 | 빨간 표식이 오른쪽에 나타남 |
| +Z | 정면 파랑 15,232 px, 후면 0 px | 파란 표식이 정면에서 보이고 후면에서는 흰 몸체에 가려짐 |

PlayCanvas의 로더로 Idol 계약의 y-up PLY를 정립 상태로 표시할 수 있다. 축 보정 쿼터니언은 `[0, 0, 0, 1]`이다. 기본 배치는 PLY 중심점 범위의 바닥 중앙을 Splat 자식의 평행이동으로 보정한다. 실제 Idol 출력에서 피사체의 의미상 정면이 입력 시점과 일치하는지는 P1-INT에서 확인해야 한다.

![+Z 정면의 비대칭 픽스처](data/engine/axis-front.png)

![−Z 후면의 비대칭 픽스처](data/engine/axis-back.png)

## Sandbox 기능 검증

기본 장면에서 픽스처 5개가 32,768 Gaussian짜리 Asset 1개를 공유했다. Playwright는 화면 픽셀을 검사하고 초록 표식을 클릭해 예상 Instance ID를 선택했다. 세 Gizmo의 핸들을 드래그해 스냅 배수를 검사했고, 드래그마다 `transformChanged` 한 건의 `before`와 `after`가 실제 변환과 일치했다. 복제본은 원본과 동일한 Asset을 공유했다. 복제본 삭제 후 5개를 저장했고 JSON 다운로드와 localStorage 자동 복원을 확인했다. 새로고침 후 Instance ID 및 변환값을 허용 오차 `1e-4`로 비교했다. 반복 `ply` 파라미터로 외부 PLY 2개를 가져오는 경로와 Orbit·Pan·Zoom도 별도로 확인했다.

![Sandbox에서 하나의 Asset을 공유하는 픽스처 5개](data/engine/sandbox-five.png)

## 성능 R7

기존 1280×720 실행은 16개 조합에서 평균 60.00 FPS로 수렴했다. 리뷰에서는 동일한 장면과 경로를 유지하고 브라우저 프레임률 제한을 해제해 1280×720과 1920×1080에서 각각 16개 조합을 새로 측정했다.

- 설치된 Chrome `158.0.8127.38`의 `chrome.dll`에서 `--disable-frame-rate-limit`와 `--disable-gpu-vsync`에 해당하는 문자열을 확인했다. Chromium 소스는 각각 compositor의 BeginFrame 제한 해제와 수직 귀선 동기화 해제를 정의한다. [프레임률 플래그 소스](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/components/viz/common/switches.cc) [GPU vsync 플래그 소스](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/ui/gl/gl_switches.cc)
- 테스트는 CDP로 두 플래그가 브라우저 실행 인자에 있는지 확인하고, 각 해상도의 1개 Low 장면이 기존 60 FPS를 넘는지 검증한다.
- 같은 품질의 동일한 픽스처 바이트를 서로 다른 Asset ID에 로드해 원형으로 배치한다. 카메라를 초당 36°로 회전시키면서 2초 워밍업 후 10초의 `requestAnimationFrame` 간격을 수집한다. 1% low는 가장 긴 상위 1% 프레임 간격 평균의 역수다.
- `WEBGL_debug_renderer_info`로 RTX 5060 렌더러를 확인하고 실제 WebGL drawing buffer 해상도와 DPR 1을 검증한다. GPU 잠금은 `D:\Side_project\PocketVerse\.data\locks\gpu-benchmark`다.

Headed Chrome `158.0.8127.38`이 두 실행 인자를 반환했다. 첫 CDP 시도에서 Playwright가 `--enable-automation`을 기본 전달하지 않아 측정 전에 중단됐으며, 벤치마크 실행 옵션에 해당 플래그를 추가해 재시도했다. 1개 Low 구간의 평균은 720p 3,057.34 FPS, 1080p 3,184.17 FPS로 기존 60 FPS를 넘었다. 두 해상도에서 `EXT_disjoint_timer_query_webgl2` 지원을 확인했다.

렌더러는 `ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 (0x00002D05) Direct3D11 vs_5_0 ps_5_0, D3D11)`이었다. 최종 실행은 16:45:30~16:52:43 KST에 GPU 잠금을 보유한 상태에서 수행했다. 드라이버 621.24에서 시작과 종료 시 장치 전체 사용량은 각각 657 MiB / 1%, 885 MiB / 4%였다. 두 스냅샷에 compute 전용 프로세스는 표시되지 않았다.

수치는 카메라를 구동하는 PlayCanvas·Chrome 프레임 루프의 `requestAnimationFrame` 처리량이다. 화면 주사율과 GPU 명령의 실행 시간은 별도 지표다. 장면당 10초 구간을 한 번 측정했으며, 무제한 실행에서 프레임 간격이 불규칙한 구간은 1% low에 반영된다.

### 1280×720

| 품질 | 개수 | 합계 Gaussian | 평균 FPS | 1% low FPS | 평균 프레임 (ms) | p99 프레임 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Low | 1 | 32,768 | 3,057.34 | 428.45 | 0.33 | 0.80 |
| Low | 3 | 98,304 | 3,141.47 | 365.43 | 0.32 | 1.00 |
| Low | 5 | 163,840 | 3,605.60 | 339.13 | 0.28 | 2.00 |
| Low | 10 | 327,680 | 2,015.87 | 61.58 | 0.50 | 14.50 |
| Medium | 1 | 65,536 | 3,786.00 | 1,009.05 | 0.26 | 0.70 |
| Medium | 3 | 196,608 | 3,449.77 | 270.82 | 0.29 | 2.70 |
| Medium | 5 | 327,680 | 2,391.78 | 63.21 | 0.42 | 6.30 |
| Medium | 10 | 655,360 | 1,253.67 | 26.64 | 0.80 | 18.80 |
| High | 1 | 131,072 | 4,070.66 | 791.31 | 0.25 | 0.60 |
| High | 3 | 393,216 | 2,132.20 | 61.71 | 0.47 | 8.40 |
| High | 5 | 655,360 | 1,447.76 | 36.02 | 0.69 | 17.90 |
| High | 10 | 1,310,720 | 672.64 | 14.01 | 1.49 | 45.90 |
| Ultra | 1 | 262,144 | 2,999.27 | 143.96 | 0.33 | 4.40 |
| Ultra | 3 | 786,432 | 1,088.10 | 31.55 | 0.92 | 22.50 |
| Ultra | 5 | 1,310,720 | 684.73 | 15.55 | 1.46 | 30.20 |
| Ultra | 10 | 2,621,440 | 241.32 | 2.74 | 4.14 | 50.80 |

### 1920×1080

| 품질 | 개수 | 합계 Gaussian | 평균 FPS | 1% low FPS | 평균 프레임 (ms) | p99 프레임 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Low | 1 | 32,768 | 3,184.17 | 754.14 | 0.31 | 0.80 |
| Low | 3 | 98,304 | 3,804.10 | 573.80 | 0.26 | 1.10 |
| Low | 5 | 163,840 | 2,872.20 | 238.63 | 0.35 | 3.60 |
| Low | 10 | 327,680 | 1,551.73 | 47.26 | 0.64 | 18.50 |
| Medium | 1 | 65,536 | 3,671.03 | 1,066.67 | 0.27 | 0.70 |
| Medium | 3 | 196,608 | 3,019.60 | 181.09 | 0.33 | 4.30 |
| Medium | 5 | 327,680 | 1,820.45 | 48.55 | 0.55 | 17.00 |
| Medium | 10 | 655,360 | 1,005.48 | 13.41 | 0.99 | 12.80 |
| High | 1 | 131,072 | 4,040.22 | 688.31 | 0.25 | 0.70 |
| High | 3 | 393,216 | 1,988.28 | 52.71 | 0.50 | 17.00 |
| High | 5 | 655,360 | 1,182.40 | 17.42 | 0.85 | 16.40 |
| High | 10 | 1,310,720 | 579.66 | 6.70 | 1.73 | 2.00 |
| Ultra | 1 | 262,144 | 3,043.04 | 162.84 | 0.33 | 5.00 |
| Ultra | 3 | 786,432 | 1,135.42 | 15.25 | 0.88 | 8.60 |
| Ultra | 5 | 1,310,720 | 687.73 | 8.21 | 1.45 | 7.40 |
| Ultra | 10 | 2,621,440 | 369.66 | 4.14 | 2.71 | 13.70 |

### 5개 장면의 품질 상한

평균 60 FPS와 1% low 55 FPS를 초기 목표로 제안한다. 아래 상한은 같은 품질의 오브젝트를 최대 5개 배치하고, 측정한 개수 중 두 목표를 충족한 가장 큰 값이다.

| 품질 | 5개 1% low, 720p | 5개 1% low, 1080p | 720p 상한 | 1080p 상한 | 두 해상도 공통 상한 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Low | 339.13 | 238.63 | 5개 | 5개 | 5개 / 163,840 Gaussian |
| Medium | 63.21 | 48.55 | 5개 | 3개 | 3개 / 196,608 Gaussian |
| High | 36.02 | 17.42 | 3개 | 1개 | 1개 / 131,072 Gaussian |
| Ultra | 15.55 | 8.21 | 1개 | 1개 | 1개 / 262,144 Gaussian |

두 해상도를 지원하는 5개 장면의 초기 기본값은 Low를 제안한다. 실제 Idol PLY와 혼합 품질의 배치는 P1-INT에서 프레임 제한을 적용한 조건까지 포함해 검증한다.

### 리소스 해제

빈 장면의 기준선을 기록한 뒤 720p에서 서로 다른 Low Asset 10개를 추가하고 전부 삭제하는 과정을 5회 반복했다. 각 단계에서 1.8초를 두고 PlayCanvas의 GPU 메모리 집계와 WebGL uniform buffer 풀을 기록했다. 새 버퍼가 할당될 때의 호출 경로도 수집했다.

| 회차 | 추가 후 총계 (B) | 삭제 후 총계 (B) | 삭제 후 uniform (B) | 기준선 대비 uniform (B) | 삭제 후 Asset 수 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 기준선 | — | 1,385,200 | 2,304 | 0 | 0 |
| 1 | 48,778,224 | 1,385,968 | 3,072 | +768 | 0 |
| 2 | 48,778,224 | 1,385,968 | 3,072 | +768 | 0 |
| 3 | 48,778,224 | 1,385,968 | 3,072 | +768 | 0 |
| 4 | 48,778,224 | 1,385,968 | 3,072 | +768 | 0 |
| 5 | 48,778,224 | 1,385,968 | 3,072 | +768 | 0 |

다섯 차례 모두 삭제 후 텍스처 434,160 B, 정점 749,248 B, 인덱스 199,488 B 및 스토리지 0 B로 기준선에 복귀했다. 빈 장면의 풀에는 768 B 버퍼가 3개 있었고 첫 추가 뒤 4개가 됐다. 텍스처 등 자산 리소스를 해제한 뒤에도 버퍼 4개를 재사용할 수 있었으며, 이후 네 회차에는 새로 할당된 uniform buffer가 없었다.

호출 스택은 `ForwardRenderer.renderForwardLayer` → `Renderer.setupViewUniformBuffers` → `UniformBuffer.startUpdate` → `WebglDynamicBuffers.alloc`을 기록했다. `scene/renderer/forward-renderer.js`와 `scene/renderer/renderer.js`에서 뷰 uniform의 갱신 경로를 확인했다. `platform/graphics/webgl/webgl-dynamic-buffers.js`는 프레임이 끝날 때 버퍼를 크기별 풀에 보관하고, `platform/graphics/webgl/webgl-dynamic-buffer.js`는 실제 할당과 삭제를 VRAM에 집계한다. PlayCanvas 2.24.3의 `platform/graphics/graphics-device.js`가 장치 파괴 시 풀을 해제한다. 768 B 증가는 처음에 생성된 뷰 버퍼 하나로 확인됐다.

요약 JSON은 [benchmark.json](data/engine/benchmark.json)에 있다. 전체 프레임 간격과 실행 로그는 `D:\Side_project\PocketVerse\.data\phase1\engine\`의 `frame-times-uncapped.json`, `nvidia-smi.log`, `benchmark-uncapped.log`, `playwright-review.log`, `vitest-normalization-before.log`, `vitest-review.log`에 보존한다.

## PlayCanvas 2.24.3 API 확인

아래 경로는 `engine/node_modules/playcanvas/` 기준이다. 표에서 `src/`는 설치된 npm 빌드의 `build/playcanvas/src/`를 가리킨다. 타입 시그니처는 `build/playcanvas.d.ts`도 대조했다.

| 사용 항목 | 설치 버전 소스 |
| --- | --- |
| `Application`의 WebGL2 장치, `GSplatComponentSystem`, `GSplatHandler` 기본 등록 | `src/framework/application.js`, `src/framework/app-base.js` |
| `Asset`, 레지스트리 `add/load/remove`, `unload` 시 캐시 제거와 resource destroy | `src/framework/asset/asset.js`, `src/framework/asset/asset-registry.js`, `src/framework/handlers/loader.js` |
| PLY 파서 선택과 로드, 중심점·Gaussian 수, 통합 GSplat Entity | `src/framework/handlers/gsplat.js`, `src/framework/parsers/ply.js`, `src/scene/gsplat/gsplat-resource-base.js`, `src/framework/components/gsplat/component.js` |
| `scene.gsplat.enableIds`, `Picker.prepare/getSelectionAsync`, 픽셀 ID에서 GSplatComponent 매핑 | `src/scene/gsplat-unified/gsplat-params.js`, `src/framework/graphics/picker.js`, `src/framework/graphics/render-pass-picker.js` |
| `CameraControls`, 마우스 버튼 동작·`reset`·`focusPoint` | `scripts/esm/camera-controls.mjs` |
| Gizmo 레이어·부착·해제, `mouseButtons`, 드래그 시작·끝, Snap 배수·회전각·스케일 | `src/extras/gizmo/gizmo.js`, `src/extras/gizmo/drag-gizmo.js`, `src/extras/gizmo/transform/{transform,translate,rotate,scale}-gizmo.js` |
| `insertTransparent`, `getTransparentIndex`, `drawLines` | `src/scene/composition/layer-composition.js`, `src/framework/app-base.js`, `src/scene/immediate/immediate.js` |
| `AppStats.vram*Bytes`, 프레임 간 리소스 정리 | `src/framework/app-stats.js`, `src/scene/gsplat/gsplat-resource-cleanup.js`, `src/scene/gsplat-unified/gsplat-director.js` |

Main 브랜치의 다중 렌더링 예제는 `AppBase`에 시스템을 등록하고 데이터에 맞춰 Entity를 회전한다. PocketVerse는 2.24.3 `Application`의 기본 등록을 사용하고 Idol의 축·피벗을 Splat 자식에서 보정한다. [공식 다중 렌더링 예제](https://github.com/playcanvas/engine/blob/main/examples/src/examples/gaussian-splatting/multi-splat/example.mjs)

Picking 예제는 축소 해상도와 `getWorldPointAsync`를 사용한다. PocketVerse는 World 레이어의 전체 캔버스 해상도에서 `getSelectionAsync`를 사용했다. 2.24.3에서 `GSplatComponent` 반환과 동일 Asset을 공유하는 Instance 간 구별을 확인했다. [공식 Picking 예제](https://github.com/playcanvas/engine/blob/main/examples/src/examples/gaussian-splatting/picking/example.mjs)

편집 예제는 AABB와 `GSplatProcessor`로 개별 Gaussian을 편집한다. PocketVerse의 편집 단위는 전체 Instance Entity다. 회전 스냅을 켜면 2.24.3에서 각도 스냅을 거치지 않는 자유 회전 핸들을 비활성화하고 각 축 및 뷰 링을 유지한다. [공식 편집 예제](https://github.com/playcanvas/engine/blob/main/examples/src/examples/gaussian-splatting/editor/example.mjs)

## 변경 범위 및 검증 명령

- `engine/src/`에 `PocketWorld`, World 타입·기본값, Asset 풀, Snap 설정 및 CameraControls 타입 선언을 추가했다.
- `engine/sandbox/`, `engine/scripts/`, `engine/tests/`에 검증 페이지, 픽스처·GPU 실행 스크립트 및 테스트를 추가했다. `engine/`에 패키지·lockfile, TS·Vite·Playwright 설정과 사용법을 추가했다.
- 이 문서와 `docs/benchmarks/data/engine/`에 측정·헤더·픽셀 JSON과 PNG 3장을 추가했다.

| 명령 | 결과 |
| --- | --- |
| `npm ci` | lockfile로 설치 성공 |
| `npm run fixtures` | PLY 4개 생성 및 헤더 출력 |
| `npm run typecheck` · `npm run build` | 성공 |
| `npm test` | Vitest 9 통과, 0 실패 |
| `npm run test:browser` | Headed Playwright 3 통과, 0 실패 |
| `npm run benchmark` | Headed RTX 5060 두 해상도·32개 조합 측정 1 통과, 0 실패 |

작업 브랜치는 `taehoon1223/phase1-engine`이다. 첫 구현은 `1d61b6f` (`engine: add PocketWorld and fixture sandbox`), 리뷰 반영 코드는 `254cc87` (`engine: unify asset resolution and measure uncapped frames`)이다.

### 리뷰 반영 API

`PocketWorldOptions.resolveAsset(assetId)`가 PLY URL과 선택적 정규화를 한 번에 반환한다. 정규화가 없으면 PLY 중심점에서 바닥 중앙을 계산한다. `addObject`의 정규화 오버라이드는 참조 카운트가 있는 Asset에 보관하며 마지막 참조가 해제되면 함께 사라진다.

단위 회귀 테스트는 먼저 기존 코드에서 마지막 Instance를 삭제한 뒤 같은 Asset ID를 다른 정규화로 다시 추가할 때 `Normalization must be consistent` 오류를 재현했다. 수정 후에는 참조 하나가 남아 있을 때 충돌을 계속 감지하고, 마지막 참조를 해제하면 새 정규화로 Asset을 한 번 더 로드하는 것을 확인했다.

## Coordinator 검토 사항

- Identity 축 보정은 `DATA_MODEL.md`에 반영됐다. 실제 Idol 출력의 의미상 +Z 정면과 성능 상한은 P1-INT에서 대조한다.
- Phase 2의 Asset 메타데이터를 `{ url, normalization? }`으로 매핑해 D7의 단일 resolver에 전달한다.
