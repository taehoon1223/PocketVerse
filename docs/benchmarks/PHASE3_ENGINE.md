# Phase 3 엔진 검증

2026-12-03 · Windows 11 · PlayCanvas 2.24.3 · headed Chrome 158.0.8127.38 · NVIDIA GeForce RTX 5060, ANGLE Direct3D 11, 드라이버 621.24

## 완료 기준

| 기준 | 결과 | 증거 |
|---|---|---|
| 환경 3종, Medium 픽스처 5개씩 렌더링 | 달성 | `env.room.png`, `env.desk.png`, `env.gallery.png`와 환경별 `*-pixels.json` |
| 가림과 환경 클릭 | 달성 | `occlusion.json`과 환경별 `*-occlusion-*.png` |
| 계약 §2 편집 API, Undo/Redo, 문서 로드 실패 | 달성 | API 표, Vitest 및 headed Chrome 편집·로드 시나리오 |
| 환경 교체 시 GPU 리소스 해제 | 달성 | 환경별 워밍업 뒤 교체 10회에서 모든 GPU 메모리 항목이 해당 환경의 기준값과 일치 |
| 타입 검사·빌드·테스트 | 달성 | `verify.log`, `browser.log`, `benchmark.log` |
| 1080p 성능 목표 | 달성 | 세 환경 모두 1% low ≥ 55 FPS, GPU p95 ≤ 10 ms |

원본 경로는 `D:\Side_project\PocketVerse\.data\phase3\engine\`이다. Phase 1 통합용 실제 PLY와 픽스처는 읽기 전용으로 사용했고, 회귀 테스트의 새 증거는 `regression/sandbox/` 및 `regression/integration/`에 저장했다.

## 환경, 배치와 깊이

| 환경 | 도형과 조명 | 순서대로 사용하는 배치 지점 `[x,y,z]` | 기본 균등 크기 |
|---|---|---|---:|
| `env.room` | 따뜻한 바닥, 벽 두 면과 걸레받이 | `[0,0,0]`, `[-1,0,0.25]`, `[0.85,0,0.55]`, `[-0.6,0,-0.95]`, `[0.55,0,-1.1]` | 0.90 |
| `env.desk` | 나무색 상판, 다리 네 개, 바닥 | `[0,0.78,0.19]`, `[-0.48,0.78,0.19]`, `[0.48,0.78,0.19]`, `[-0.28,0.78,-0.2]`, `[0.28,0.78,-0.2]` | 0.29 |
| `env.gallery` | 청회색 바닥, 뒷벽, 높이가 다른 받침대 다섯 개 | `[0,0.89,0.32]`, `[-1,0.66,0.04]`, `[1,0.66,0.04]`, `[-1.95,0.48,-0.32]`, `[1.95,0.48,-0.32]` | 0.75 |

점유 여부는 현재 인스턴스 피벗과의 거리 0.08 m를 기준으로 검사한다. 기본 배치 다섯 자리가 모두 찬 경우 바닥의 0.42 m 간격 행에서 빈 자리를 찾는다. 사용자가 넘긴 위치와 크기는 각각 그대로 적용한다. `preview: true`는 중앙의 단일 자산을 기준으로 렌더링한다. 세 환경의 증거는 카탈로그 카메라로 찍었다.

| 환경 | 개별 픽스처를 숨겼을 때 변한 픽셀 수 |
|---|---|
| 방 | 5,529 / 6,595 / 11,534 / 2,962 / 6,678 |
| 책상 | 4,283 / 3,531 / 5,485 / 2,002 / 2,521 |
| 전시장 | 5,188 / 4,859 / 4,677 / 4,503 / 4,187 |

그리드는 `y=0`에서 깊이 테스트를 적용해 그린다. 바닥 메시 윗면은 `y=-0.001 m`에 두었다. 환경 조명은 불투명 `StandardMaterial`의 색에 영향을 주며, 3DGS 색은 Splat 셰이더에서 계산한다.

깊이 처리와 해제 동작은 설치본 `engine/node_modules/playcanvas/build/playcanvas/src/`의 다음 파일에서 확인했다.

| PlayCanvas 2.24.3 파일 | 확인한 동작 |
|---|---|
| `framework/app-base.js`, `scene/materials/material.js`, `platform/graphics/depth-state.js` | 기본 World 불투명 서브레이어가 투명 서브레이어보다 먼저 실행된다. 기본 깊이 테스트는 less-or-equal이며 깊이 기록도 켜져 있다. |
| `scene/gsplat-unified/gsplat-hybrid-renderer.js`, `scene/shader-lib/glsl/chunks/gsplat/vert/gsplat.js` | 블렌딩 Splat은 깊이 테스트를 사용하고 깊이는 기록하지 않는다. WebGL Splat 정점 셰이더는 투영 위치에 Splat 코너 오프셋을 더한다. |
| `framework/graphics/render-pass-picker.js` | 불투명 표면이 피킹 패스의 깊이를 채운다. 엔진은 Splat 인스턴스만 선택 대상으로 매핑하므로 바닥이나 받침대를 클릭하면 선택이 해제된다. |
| `framework/components/render/component.js`, `scene/mesh-instance.js`, `scene/mesh.js` | 환경 루트를 파괴하면 렌더 인스턴스가 해제되고 마지막 참조가 사라질 때 공유 박스 메시의 버텍스·인덱스 버퍼도 파괴된다. 환경 재질은 엔진이 명시적으로 파괴한다. |

| 가림 검사 | 노출 위치와 숨김 기준 화면의 픽셀 차이 | 가려진 위치와 숨김 기준 화면의 픽셀 차이 | 가려진 피벗 클릭 |
|---|---:|---:|---|
| 책상 위 → 책상 아래 | 8,229 | 0 | 선택 해제 |
| 받침대 앞 → 받침대 뒤 | 20,926 | 0 | 선택 해제 |

첫 실행은 선택된 오브젝트의 Gizmo가 테스트 클릭을 받았다. 가림 비교에서는 오브젝트를 잠근 뒤 선택해 표면 피킹을 검증했다. 첫 로그는 `browser-first.log`에 보존했다.

Medium 픽스처 5개를 둔 상태에서 10회 교체한 `getStats().gpuBytes.total`은 방과 전시장 48,725,116 B, 책상 48,724,860 B였다. 같은 환경의 기준값 대비 모든 샘플 차이는 0 B였다. 원본은 `memory.json`이다.

## 계약 §2 API

| 공개 API | 시그니처와 동작 |
|---|---|
| `EnvironmentInfo` | `{ id: string; name: string; description: string; camera: { position: Vec3Tuple; target: Vec3Tuple; fovDeg: number }; background: string }` |
| `ENVIRONMENTS` | `readonly EnvironmentInfo[]`. `shared/environments.json`과 항목·값 일치 |
| `createWorldDocument` | `(worldId: string, environmentId: string, name: string): WorldDocument`. 카탈로그의 기본 카메라·배경, 빈 오브젝트 배열, 기본 Grid·Snap |
| `setEnvironment` | `(environmentId: string): void`. 환경과 배경을 바꾸고 Undo 기록 |
| `updateObject` | `(instanceId: string, patch: { name?: string; visible?: boolean; locked?: boolean }): void`. 속성 변경을 기록 |
| `setGrid` | `(grid: { visible: boolean; size: number }): void`. 그리드 표시·간격에 적용 |
| `focusObject` | `(instanceId: string): void`. 변환이 반영된 AABB를 +Z에서 프레이밍 |
| `addObject` | `(input: AddObjectInput): Promise<string>`. 기본 위치·크기를 환경에서 구하고 계층 마지막에 추가 |
| `duplicateObject` | `(instanceId: string): Promise<string>`. +X로 0.1 m 또는 Snap 이동 간격만큼 이동 |
| `undo`, `redo` | `(): Promise<boolean>`. 적용한 명령이 있으면 `true`. 비동기 재생 중 기록 명령은 예외 처리 |
| `loadWorldState` | `(document: WorldDocument): Promise<void>`. 전체 Instance 준비가 끝나면 교체하고 기록 초기화 |
| `WorldLoadError` | `extends Error`, `readonly failures: { instanceId: string; assetId: string; error: unknown }[]`. 실패 시 현재 월드와 기록 유지 |
| `historyChanged` | `{ canUndo: boolean; canRedo: boolean; busy: boolean }` |
| `worldChanged` | `{ reason: 'add' \| 'remove' \| 'transform' \| 'update' \| 'environment' \| 'settings' \| 'load' \| 'undo' \| 'redo' }`. 완료된 드래그당 변환 이벤트 한 번 |

명령 기록은 100개를 보관한다. 삭제 취소 시 원래 계층 인덱스, ID와 속성을 복원한다. 잠금 상태에서 선택할 수 있고, 변환·삭제는 예외 처리한다. Sandbox에서 환경, 표시, 잠금, Undo/Redo 버튼과 단축키를 검사했다.

## 1080p 성능

환경마다 65,536 Gaussian인 절차적 Medium 픽스처 5개를 독립 Asset으로 올렸다. 1920×1080, DPR 1, vsync 60 Hz 환경에서 새 headed Chrome 창으로 환경당 3회씩 측정했다. 회차당 2초 워밍업 후 10초를 수집했다. 카탈로그 카메라 좌우 ±18°를 주기 10초로 왕복했다. P1-INT와 같은 앱 프레임 간격과 `EXT_disjoint_timer_query_webgl2`를 사용했다. 1% low는 가장 느린 1% 프레임의 평균 간격을 FPS로 환산했다.

| 장면 | Gaussian | 평균 FPS | 1% low FPS | GPU 평균 ms | GPU p95 ms | GPU p99 ms |
|---|---:|---:|---:|---:|---:|---:|
| Phase 1 그리드 + Medium 5개 | 327,680 | 60.00 | 59.41 | 0.78 | 0.80 | 0.81 |
| Phase 3 방 | 327,680 | 60.00 | 57.09 | 0.810 | 1.214 | 1.696 |
| Phase 3 책상 | 327,680 | 60.00 | 59.46 | 0.777 | 1.294 | 1.598 |
| Phase 3 전시장 | 327,680 | 60.00 | 59.41 | 0.810 | 1.341 | 1.587 |

세 환경의 GPU p95는 Phase 1보다 0.41–0.54 ms 높았다. Phase 1은 원형 배치와 360° 궤도를 사용했고 Phase 3는 표에 적은 배치와 카탈로그 카메라 왕복을 사용했으므로, 차이에는 도형 렌더링과 화면의 Splat 배치 변화가 함께 반영된다. [Phase 1 통합 보고서](PHASE1_INT_REPORT.md)

9회 모두 600 프레임·GPU 샘플을 기록했고, 타이머 disjoint·미회수 표본 및 폐기 회차는 각각 0이었다. GPU 잠금은 14:30:52–14:33:35 KST에 유지했고 `nvidia-smi` 시작·종료 VRAM은 1,303 MiB와 1,374 MiB였다. 원본은 `performance/summary.json`, `performance/env.*-*-attempt-1.json`, `benchmark.log`, `nvidia-smi.log`다.

## 테스트와 변경 파일

| 명령 | 결과 |
|---|---|
| `npm run typecheck` | 성공 |
| `npm test` | 3개 파일, 20개 통과 |
| `npm run build` | 성공 |
| `npm run fixtures -- phase3` | 절차적 픽스처 4종 생성, SHA-256은 `fixtures/fixture-manifest.json` |
| `npm run test:phase3` | headed Chrome 14개 통과, Phase 3 9개 및 Phase 1 sandbox·통합 회귀 5개 |
| `npm run benchmark:phase3` | headed Chrome 성능 테스트 1개 통과, 9회 측정 |

- 공개 계약과 구현은 `engine/src/{index,state,environments,environment-scene,history,pocket-world}.ts`에 있다.
- 수동 조작과 측정은 `engine/sandbox/{index.html,main.ts,frame-sampling.ts}`에서 실행한다.
- 실행 명령과 데이터 경로는 `engine/{README.md,package.json,playwright.config.ts}`, `engine/scripts/{make-fixtures,paths,run-benchmark}.mjs`에 반영했다.
- 단위 테스트는 `engine/tests/unit/{engine,phase3}.test.ts`에 있다.
- 브라우저 검증은 `engine/tests/browser/{phase3,phase3-performance,sandbox,int-integration,int-performance,benchmark}.spec.ts`에 있다.

작업 브랜치는 `taehoon1223/phase3-engine`이다. 편집 API·환경과 단위 테스트는 `040f528` (`engine: implement Phase 3 world editing and environments`), Sandbox·브라우저 검증은 `9bcea15` (`engine: verify Phase 3 scenes and editing in headed Chrome`)에 있다.

명세 기준 미해결 항목과 Coordinator 결정 요청은 없다.
