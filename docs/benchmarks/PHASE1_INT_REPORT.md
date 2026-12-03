# Phase 1 실제 Idol 월드 통합 검증

2026-12-03 · P1-INT · Windows 11 · PlayCanvas 2.24.3 · RTX 5060

## Phase 1 종료 기준

| 엔진·통합 기준 | 결과 | 증거 |
| --- | --- | --- |
| 실제 Idol PLY 5개 동시 렌더링 | 달성 | Medium 65,536개씩 총 327,680 Gaussian. 브라우저 응답에서 5개 SHA-256 일치 |
| 개별 선택과 이동·회전·크기 변경 | 달성 | 다섯 Instance의 GPU ID 선택, 물뿌리개에서 W/E/R Gizmo 드래그와 before/after 이벤트 확인 |
| 복제·삭제·저장·복원 | 달성 | 동일 Asset ID 복제, 새 Instance 삭제, 저장 후 새로고침. 다섯 Instance 변환 오차 ≤ 1e-4, 브라우저 콘솔 오류 0건 |
| 축·정면·바닥 피벗 | 달성 | DATA_MODEL v2 기준으로 실데이터 5개 및 SDK 형식 픽스처 검증 |
| 5개 배치의 품질별 렌더링 성능 | 달성 | 두 해상도 × 5개 장면 × 3회, 60 Hz FPS 및 GPU 타이머 |
| 기본 품질 프리셋 | 제안 | 실제 출력 5개 검증에 근거해 Medium을 초기 기본값으로 제안 |

## PLY 원본과 바닥 피벗

Sandbox의 `?manifest`가 P1-AI 매니페스트와 각 `meta.json`을 읽는다. `resolveAsset`은 각 자산의 저장소 URL과 정규화 메타데이터를 반환한다. Playwright가 실제 PLY 응답 바이트를 해시하고 float32 중심점으로 AABB를 다시 계산했다. 다섯 파일의 SHA-256, AABB 및 Gaussian 수가 매니페스트와 메타데이터에 일치했다. 각 PLY는 4,456,863 B였다. 모든 PLY는 실제 Idol 모델 출력이다. `synthetic`과 `real`은 전처리 입력 종류를 나타낸다. [브라우저 무결성 및 피벗 원본](data/int/integrity-pivots.json)

다섯 자산의 PLY 바닥점 `[cX, maxY, cZ]`를 실제 Splat Entity의 local 및 world 행렬로 변환했다. local 원점의 최대 오차는 `1.34×10⁻¹⁰`이었고 배치된 다섯 점 모두 world `y = 0`이었다. 화면에서도 다섯 자산이 바닥 그리드 위에 놓였다. 수치는 Gaussian 중심점을 기준으로 했다. 화면 원본은 `D:\Side_project\PocketVerse\.data\phase1\int\evidence\world-five.png`에 있다.

## 정면과 축 보정

SDK `52e558a`의 `idol/camera.py`는 내부 카메라 방향을 `yaw = atan2(dx, dy)`, `pitch = asin(dz)`로 인코딩한다. 내부 방향은 `(cos p·sin yaw, cos p·cos yaw, sin p)`다. 같은 커밋의 `idol/gaussian.py` `save_ply`가 `(x, y, z)`를 `(x, −z, y)`로 저장하므로, PLY 카메라 방향은 `(cos p·sin yaw, −sin p, cos p·cos yaw)`다. 내부 +Z가 파일 −Y가 되어 identity에서 실제 출력이 뒤집혔다.

수정 전 화면에서 탐험가의 모자가 아래로 향했다. P1-ENGINE 초기 픽스처는 PLY y-up을 가정했으므로 실제 SDK의 내보내기 축을 검증하지 못했다. 수정 전 identity 비교: `report-v2/before-v2-fig-explorer.png`

DATA_MODEL v2는 X축 180° 보정 `[1, 0, 0, 0]`을 정의한다. 입력 yaw가 있는 정상 사례에서 `θ = yaw − π`이고, 자산의 최종 회전은 `[cos(θ/2), 0, −sin(θ/2), 0]`이다. `cos(pitch) < 0.25`이면 축 보정만 사용한다. AI Worker 커밋 `9503e9d`가 기존 5개 `meta.json`의 회전과 바닥 중심 평행이동을 갱신했다. 엔진은 이 값을 사용했고 메타데이터가 없는 PLY에는 축 보정과 `[−cX, maxY, cZ]`를 적용한다.

보정된 디코딩 카메라의 상대 방향은 다섯 자산 모두 `(0, sin p, cos p)`와 일치했다. 기본 +Z 및 보정된 디코딩 카메라 모두 `normalization.position`을 주시했다. 디코딩 카메라는 원래 FOV와 반지름 및 입력의 pitch를 유지했다. 기본 +Z는 같은 수평 방위각에서 물체를 수평으로 바라본다. [카메라와 정규화 수치](data/int/camera-views.json)

| 실제 자산 | 입력 yaw | 입력 pitch | 재검증한 시점 단서 |
| --- | ---: | ---: | --- |
| fig-explorer | 61.91° | 1.41° | 모자가 위, 부츠가 아래에 있고 입력과 같은 얼굴·귀가 보인다. `report-v2/1-fig-explorer.png` |
| food-donut | 78.71° | 24.96° | +Z 측면에서도 아이싱이 위에 있다. 디코딩 위치에서 입력과 같은 윗면과 구멍이 드러난다. `report-v2/2-food-donut.png` |
| obj-stand-mixer | 40.21° | 13.78° | 모터와 받침의 위아래가 맞고, 입력과 같은 방향에서 볼과 지지대가 보인다. `report-v2/3-obj-stand-mixer.png` |
| fur-trunk-steamer | 126.56° | 13.68° | 디코딩 위치에서 입력과 같은 짧은 옆면, 전면 잠금장치와 뚜껑이 보인다. `report-v2/4-fur-trunk-steamer.png` |
| obj-watering-can | 125.44° | 10.83° | 손잡이가 위로 향하고 노즐이 왼쪽에 보인다. 반지름 1000과 FOV 약 0.097°의 예측값을 사용했다. `report-v2/5-obj-watering-can.png` |

픽스처 4종은 내부 z-up에서 비대칭 표식을 만든 뒤 실제 SDK와 같은 위치 변환 및 wxyz 내보내기 쿼터니언을 적용했다. 보정된 +Z 정면에서 초록 표식은 흰색보다 위, 빨간 표식은 오른쪽에 있었다. 파란 표식은 정면에서 15,276픽셀, 후면에서 0픽셀이었다. [v2 픽스처 해시](data/int/fixture-manifest.json) [v2 축 픽셀 검사](data/int/fixture-axis-pixels.json)

## 성능 재측정

- Chrome 158을 headed로 실행하고 CDP에서 vsync 및 프레임률 제한을 끄는 플래그가 없음을 확인했다. DPR 1, 1920×1080 및 1280×720 WebGL drawing buffer를 확인했다. GPU는 RTX 5060의 ANGLE Direct3D11이다.
- 장면마다 분리된 Asset ID 5개를 같은 반경에 배치했다. 카메라가 초당 36° 회전하는 동안 2초 워밍업과 10초 측정을 세 번 반복했다. 표는 각 지표의 세 회 중앙값이다. 1% low는 가장 느린 1% 프레임 간격 평균의 역수다.
- `EXT_disjoint_timer_query_webgl2` 쿼리는 PlayCanvas `AppBase.render()`의 `prerender`와 `postrender`에서 프레임 렌더 명령을 감싼다. 쿼리 종료 직후 `gl.flush()`로 종료 표식을 제출하고 결과는 비동기로 회수했다. Disjoint 발생 시 대기 중인 쿼리 전체를 폐기한다. 설치된 2.24.3의 `build/playcanvas/src/framework/app-base.js`와 `build/playcanvas/src/platform/graphics/webgl/webgl-gpu-profiler.js`에서 프레임 이벤트와 타이머 동작을 대조했다. [Khronos 타이머 쿼리 명세](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/)
- 초기 실행에서는 Chrome이 약 1 Hz로 내려가고 GPU 종료 표식이 다음 주기로 밀리는 현상을 관찰했다. 최종 실행에서는 회차마다 새 headed Chrome을 열고, 디스플레이 절전을 일시 방지하며, 창 가림과 반복 무변경 프레임 제한 기능을 벤치마크 프로필에서 비활성화했다. 해상도별 빈 장면에서 60 Hz와 GPU 타이머를 먼저 점검했다. 숨김 상태나 약 1 Hz 간격이 반복되는 회차는 보존 후 다시 실행하도록 했다. 초기 원본은 `first-attempt`, `second-attempt`, `third-attempt.log`, `fourth-attempt`, `preflight.log`에 보존했다. [Chromium 창 가림 추적](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/docs/windows_native_window_occlusion_tracking.md) [Windows 절전 방지 API](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-setthreadexecutionstate)

최종 30회는 10:29:59~10:36:58 KST에 GPU 잠금 아래 실행했다. `nvidia-smi` 드라이버 621.24에서 시작은 1,250 MiB·1%, 종료는 1,247 MiB·4%였다. 두 스냅샷에 compute 전용 프로세스는 표시되지 않았다. 빈 장면은 1080p/720p에서 각각 약 60 FPS, GPU p95 0.039/0.021 ms였다. 최종 회차 중 disjoint 표본과 화면 주기 때문에 폐기된 회차는 0건이다. [측정 요약 및 30회 결과](data/int/performance.json)

| 해상도 | 장면 | Gaussian 합계 | 평균 FPS | 1% low FPS | GPU 평균 (ms) | GPU p95 (ms) | GPU p99 (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1920×1080 | 실제 Idol Medium | 327,680 | 60.00 | 59.41 | 0.69 | 0.69 | 1.21 |
| 1920×1080 | Low 픽스처 | 163,840 | 60.00 | 59.46 | 0.65 | 0.81 | 1.16 |
| 1920×1080 | Medium 픽스처 | 327,680 | 60.00 | 59.41 | 0.78 | 0.80 | 0.81 |
| 1920×1080 | High 픽스처 | 655,360 | 60.00 | 59.52 | 1.08 | 1.09 | 1.66 |
| 1920×1080 | Ultra 픽스처 | 1,310,720 | 60.00 | 59.46 | 1.72 | 1.90 | 2.24 |
| 1280×720 | 실제 Idol Medium | 327,680 | 60.00 | 59.46 | 0.64 | 1.08 | 1.13 |
| 1280×720 | Low 픽스처 | 163,840 | 60.00 | 59.46 | 0.60 | 0.92 | 1.15 |
| 1280×720 | Medium 픽스처 | 327,680 | 60.00 | 59.11 | 0.76 | 1.17 | 1.32 |
| 1280×720 | High 픽스처 | 655,360 | 60.00 | 59.41 | 1.07 | 1.46 | 1.63 |
| 1280×720 | Ultra 픽스처 | 1,310,720 | 60.00 | 59.41 | 1.79 | 1.95 | 2.29 |

1080p 통과 기준인 **1% low ≥ 55 FPS, GPU p95 ≤ 10 ms**를 네 픽스처 품질과 실제 Medium 장면이 모두 충족했다. 5개 배치의 검증된 렌더링 상한은 **Ultra 픽스처 5개, 총 1,310,720 Gaussian**이다. 실제 Idol 자산을 사용하는 초기 기본 프리셋은 5개 동시 검증을 마친 **Medium**을 제안한다.

## 검증과 변경 범위

- `engine/src/`에 Idol v2 축과 대체 피벗을 적용했다. `engine/scripts/make-fixtures.mjs`는 SDK 파일 좌표와 회전 순서를 따른다.
- `engine/sandbox/`와 `engine/vite.config.ts`에 매니페스트 로딩과 벤치마크 타이머를 추가했다. `engine/tests/`, `engine/scripts/` 및 Playwright 설정에 통합·성능 검증과 GPU 잠금 실행을 추가했다.
- `docs/benchmarks/data/int/`에는 작은 확인 결과 JSON만 저장했다. 실제 PLY와 모델 입력 원본 파일은 `.data`에 있다.
- 비교 PNG 6장은 SDK 예제 이미지와 그로부터 생성한 렌더를 담고 있다. `LICENSE_REVIEW.md` §3에 따라 저장소에 넣지 않고 로컬 `D:\Side_project\PocketVerse\.data\phase1\int\evidence\report-v2\`에만 둔다. 이 보고서의 `report-v2/…` 표기는 이 폴더를 가리킨다. (Coordinator 수정, 2026-12-03)

| 명령 | 결과 |
| --- | --- |
| `npm run fixtures` | v2 픽스처 4개 생성 |
| `npm run typecheck`, `npm run build` | 성공 |
| `npm test` | Vitest 10 통과, 0 실패 |
| `sandbox.spec.ts` | headed Playwright 픽스처 기능·축 3 통과, 0 실패 |
| `int-integration.spec.ts` | headed Playwright 실제 PLY 기능·정면 2 통과, 0 실패 |
| `npm run benchmark:int` | headed Playwright 1 통과, 10개 조합 30회 측정 |

작업 브랜치는 `taehoon1223/phase1-engine`이다. 엔진과 검증 코드는 `55cca01` (`engine: normalize and verify real Idol assets`)에 있다.

원본 데이터와 로그 경로는 `D:\Side_project\PocketVerse\.data\phase1\int\`다. `integration.log`와 `fixtures-browser.log`는 기능 검증 출력을 담고 있다. GPU 기록은 `benchmark.log`, `nvidia-smi.log`, `performance.json`, 해상도·장면·회차별 JSON에 있다.

## Coordinator 검토 사항

입력 방향과 정립, 바닥 피벗은 P1-INT의 다섯 샘플에서 확인됐다. 도넛이나 물뿌리개처럼 입력에 pitch가 있으면 수평 +Z 화면에서 보이는 윗면의 양이 달라진다. 입력 시점으로 되돌아가는 화면은 예측 pitch, 반지름과 FOV까지 복원해야 한다.

품질 상한의 판단 범위는 RTX 5060에서 측정한 5개 장면이다. 실제 High/Ultra Idol과 화면 점유율이 더 큰 장면은 미측정이다. 기본 생성 품질은 렌더링 상한과 P1-AI의 추론 시간·VRAM을 함께 검토해 결정한다.
