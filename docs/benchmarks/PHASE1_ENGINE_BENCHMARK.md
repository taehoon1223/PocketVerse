# Phase 1 엔진 검증

2026-12-02 · P1-ENGINE · Windows 11 · PlayCanvas 2.24.3

| 완료 기준 | 판정 | 증거 |
| --- | --- | --- |
| Idol 호환 픽스처 4종 | 달성 | 헤더와 SHA-256이 담긴 [픽스처 매니페스트](data/engine/fixture-manifest.json), Vitest 바이트 계약 테스트 |
| 좌표계 R6 | 달성 | 정면·후면 픽셀 검사 및 `IDOL_AXIS_CORRECTION = [0, 0, 0, 1]` |
| 다중 렌더링과 조작 | 달성 | Headed Playwright에서 5개 렌더링, ID 선택, Gizmo 3종, 복제·삭제, JSON 다운로드 및 복원 |
| 다중 렌더링 성능 R7 | 달성 | RTX 5060, 16개 조합, 조합별 10초 구간 실측 |
| 삭제 후 메모리 | 부분 달성 | Asset 10개 모두 해제, 텍스처/정점/인덱스 기준선 회복, uniform buffer 768 B 잔류 |
| 테스트 및 호환 API | 달성 | Vitest 8/8, Playwright 기능 3/3 및 벤치마크 1/1, 설치 소스 경로 아래 기재 |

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

- Headed Chrome `158.0.8127.38`, 1280×720 캔버스, DPR 1, 가시 탭, WebGL2. `WEBGL_debug_renderer_info`가 `ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 (0x00002D05) Direct3D11 vs_5_0 ps_5_0, D3D11)`을 반환했다.
- 조합별로 독립된 Asset ID를 사용했다. 같은 품질에서는 동일한 픽스처 바이트를 각 Asset에 로드했고, 렌더할 때 Instance를 원형으로 배치했다.
- 카메라를 초당 36°로 회전하며 2초 워밍업 후 한 바퀴에 해당하는 약 10초의 `requestAnimationFrame` 간격을 수집했다. 1% low는 가장 긴 상위 1% 프레임 간격 평균의 역수다.
- 성능 측정 중 `D:\Side_project\PocketVerse\.data\locks\gpu-benchmark`를 보유했고 끝난 뒤 해제했다. 최종 실행은 14:57:29~15:00:56 KST다. 드라이버 621.24에서 시작과 종료 시 GPU 사용률은 모두 0%였고 장치 전체 메모리는 각각 1,491 MiB, 1,505 MiB였다. 두 스냅샷에 compute 전용 프로세스는 표시되지 않았다.

| 품질 | 개수 | 합계 Gaussian | 평균 FPS | 1% low FPS | 평균 프레임 (ms) | p99 프레임 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Low | 1 | 32,768 | 60.00 | 59.46 | 16.67 | 16.80 |
| Low | 3 | 98,304 | 60.00 | 59.17 | 16.67 | 16.80 |
| Low | 5 | 163,840 | 60.00 | 59.35 | 16.67 | 16.80 |
| Low | 10 | 327,680 | 60.00 | 59.35 | 16.67 | 16.80 |
| Medium | 1 | 65,536 | 60.00 | 59.41 | 16.67 | 16.80 |
| Medium | 3 | 196,608 | 60.00 | 59.17 | 16.67 | 16.80 |
| Medium | 5 | 327,680 | 60.00 | 59.06 | 16.67 | 16.80 |
| Medium | 10 | 655,360 | 60.00 | 59.35 | 16.67 | 16.80 |
| High | 1 | 131,072 | 60.00 | 59.29 | 16.67 | 16.80 |
| High | 3 | 393,216 | 60.00 | 59.35 | 16.67 | 16.80 |
| High | 5 | 655,360 | 60.00 | 59.46 | 16.67 | 16.80 |
| High | 10 | 1,310,720 | 60.00 | 59.41 | 16.67 | 16.80 |
| Ultra | 1 | 262,144 | 60.00 | 59.29 | 16.67 | 16.80 |
| Ultra | 3 | 786,432 | 60.00 | 59.35 | 16.67 | 16.80 |
| Ultra | 5 | 1,310,720 | 60.00 | 59.52 | 16.67 | 16.80 |
| Ultra | 10 | 2,621,440 | 60.00 | 59.52 | 16.67 | 16.80 |

5개 배치의 초기 권장 상한을 품질별로 Low 163,840, Medium 327,680, High 655,360, Ultra 1,310,720 Gaussian으로 제안한다. RTX 5060, 720p에서 네 경우 모두 평균 60.00 FPS 및 1% low 59.06~59.52 FPS를 기록했다. 평균 60 FPS와 1% low 55 FPS를 목표로 두고, P1-INT에서 실제 입력의 화면 점유율과 Gaussian 분포로 다시 검증한다. 표의 60 FPS 부근 값은 이 브라우저 실행에서 관측된 프레임 주기이므로 GPU의 최대 처리량과 다른 해상도의 성능은 미측정이다.

### 리소스 해제

빈 장면 1.8초 후, 서로 다른 Asset 10개와 327,680 Gaussian을 추가한 뒤 1.8초 후, 삭제 뒤 1.8초 후를 비교했다. PlayCanvas가 집계한 바이트 단위이며 시스템 전체 WDDM VRAM과 집계 범위가 다르다.

| 항목 | 기준선 (B) | 추가 후 (B) | 삭제 후 (B) | 기준선 대비 (B) |
| --- | ---: | ---: | ---: | ---: |
| 텍스처 | 434,160 | 47,818,736 | 434,160 | 0 |
| 정점 버퍼 | 749,248 | 755,392 | 749,248 | 0 |
| 인덱스 버퍼 | 199,488 | 201,024 | 199,488 | 0 |
| Uniform buffer | 2,304 | 3,072 | 3,072 | +768 |
| Storage buffer | 0 | 0 | 0 | 0 |
| 합계 | 1,385,200 | 48,778,224 | 1,385,968 | +768 |

삭제 후 오브젝트와 Asset 등록 수는 모두 0이다. 엔진 집계 합계는 기준선보다 768 B 높았으며, uniform buffer가 남는 경로는 미확인이다. `npm run benchmark`의 리소스 해제 단계로 재현할 수 있다.

요약 JSON은 [benchmark.json](data/engine/benchmark.json)에 있다. 전체 프레임 간격, GPU 프로세스 스냅샷과 실행 출력은 `D:\Side_project\PocketVerse\.data\phase1\engine\`의 `frame-times.json`, `nvidia-smi.log`, `benchmark-final.log`, `playwright-final.log`에 보존했다.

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
| `npm test` | Vitest 8 통과, 0 실패 |
| `npm run test:browser` | Headed Playwright 3 통과, 0 실패 |
| `npm run benchmark` | Headed RTX 5060 측정 1 통과, 0 실패 |

작업 브랜치는 `taehoon1223/phase1-engine`이며 구현 커밋은 `1d61b6f` (`engine: add PocketWorld and fixture sandbox`)다.

## Coordinator 검토 사항

- Identity 축 보정을 R6 기준으로 반영하고 실제 Idol 출력의 의미상 +Z 정면은 P1-INT에서 대조한다.
- D7 시그니처를 유지했다. PLY 기본 정규화와 다른 메타데이터를 새 엔진에서 재현할 수 있도록 선택적 `resolveNormalization(assetId)`를 제안한다. `setCamera()`와 `getStats()`는 sandbox 및 검증에서 사용했다.
- R7의 5개 권장 상한과 60 FPS 목표는 720p 픽스처 실측에 근거한다. 실제 Idol PLY의 품질 상한은 P1-INT 실측 후 결정한다.
