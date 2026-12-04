# Phase 5 엔진 검증

원본 로그, 이미지 및 프레임 표본은 `D:/Side_project/PocketVerse/.data/phase5/engine/`에 있다. 아래 증거 경로는 이 디렉터리를 기준으로 한다.

## 환경과 배치

| 환경 | 형상 및 조명 | 변경 전 픽스처 | 변경 후 픽스처 | 변경 후 실제 Medium |
| --- | --- | --- | --- | --- |
| 방 | 나무 바닥, 저녁빛 창과 창틀, 책 선반, 따뜻한 방향광 | `before/env.room.png` | `regression/env.room.png` | `screenshots/chrome/env.room.png` |
| 책상 | 두꺼운 나무 상판과 보강판, 황동색 스탠드, 따뜻한 방향광 | `before/env.desk.png` | `regression/env.desk.png` | `screenshots/chrome/env.desk.png` |
| 전시장 | 짙은 벽, 세 전시 패널과 조명 바, 톤을 낮춘 받침대 | `before/env.gallery.png` | `regression/env.gallery.png` | `screenshots/chrome/env.gallery.png` |

형상은 PlayCanvas 기본 박스와 단색 재질로 만들었다. 방향광과 주변광은 환경 메시를 비춘다. Gaussian 색은 각 자산에 저장된 색으로 표시된다. `before/real-env.*.png`에는 Phase 3 통합 에디터에서 같은 실제 자산을 배치한 화면이 있다.

기존 코드에서는 그리드 레이어 하나가 0.1 m 간격의 선을 각 축으로 81개씩 그렸다. 그리드 폭은 8 m, 방 바닥은 5.8 × 5.2 m여서 선이 바닥 밖으로 이어졌다. 카탈로그 카메라에서 바닥 뒤쪽의 선 간격은 원근 투영으로 좁아졌고, 불투명 선이 바닥과 강한 대비를 만들었다. 바닥 상면은 기존부터 y = −0.001 m에 있었으므로 관측한 패턴은 조밀한 선의 투영과 대비로 설명된다. Phase 5에서는 바닥 안쪽 5 × 5 m 범위에 반투명 선을 그리고 선의 높이를 y = 0.004 m로 올렸다. 카메라와 초점 간 거리에 따라 문서 간격의 2의 거듭제곱 배수로 주요 선을 그린다. 문서 격자와 스냅 값은 저장·복원된다.

방의 기본 위치는 `[0,0,0]`, `[-0.45,0,1.23]`, `[1.35,0,-0.25]`, `[-1.82,0,0.92]`, `[1.14,0,-1.74]` 순서다. 기본 배율은 0.9다. 단위 테스트는 x-z 평면에서 1 m 정사각형을 임의 각도로 회전한 경우를 포괄하는 외접원 지름보다 다섯 지점의 최소 거리가 큰지 검사한다. 테스트는 사용자가 배율과 위치를 직접 변경한 경우까지 보장하지 않는다.

## WebGL2 및 지연 로딩

`PocketWorld.create`는 WebGL2 장치 초기화에 실패하면 `name === 'WebGL2UnavailableError'`인 `Error`로 거부하고, 원인을 `cause`에 보존한다. 웹에서는 `error instanceof Error && error.name === 'WebGL2UnavailableError'`로 판별한다. Vitest에서 canvas가 WebGL2 컨텍스트 생성에 실패하는 상황을 재현했다.

PlayCanvas 2.24.3의 `framework/application.js`에서 `Application`에 생성한 장치를 전달할 수 있음을 확인했다. `platform/graphics/webgl/webgl-graphics-device.js`가 WebGL2 컨텍스트 생성 경로다. Playwright 1.65.2의 `playwright-core/types/types.d.ts`에서 headed 실행과 Context·Page·CDP API를 확인했다.

## 엔진 단독 측정

RTX 5060에서 Phase 3 실제 Medium 자산 5개를 사용했다. 1920×1080, DPR 1, headed Chrome, 60 Hz에서 환경별로 2초 워밍업 후 10초 동안 카메라를 좌우 ±18°로 움직였다. 각 회차의 1% low는 가장 느린 1%의 프레임 간격의 평균을 FPS로 환산했다. GPU 시간은 WebGL2의 `EXT_disjoint_timer_query_webgl2`로 구했다. 회차별 원본에는 RAF 간격, GPU 쿼리, 표시 상태, 월드 오브젝트와 그래픽 장치가 있다.

변경 전은 `653f082`의 엔진 소스를 `baseline-source/`에 풀어 같은 자산 매니페스트와 장치에서 실행했다. 변경 전과 후에 환경별로 3회씩 유효한 표본을 얻었다. Chromium은 Chrome 158.0.8127.38이며 WebGL 렌더러는 ANGLE Direct3D 11의 RTX 5060이다.

| 환경·회차 | 이전 1% low FPS | 이전 GPU p95 ms | 이후 평균 FPS | 이후 1% low FPS | 이후 GPU p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 방 1 | 59.46 | 0.672 | 60.00 | 59.41 | 0.666 |
| 방 2 | 59.41 | 0.668 | 60.00 | 59.52 | 0.662 |
| 방 3 | 59.35 | 0.664 | 60.00 | 59.41 | 0.674 |
| 책상 1 | 59.41 | 0.623 | 60.00 | 59.41 | 0.624 |
| 책상 2 | 59.52 | 0.625 | 60.00 | 59.41 | 1.472 |
| 책상 3 | 59.46 | 0.751 | 60.00 | 59.35 | 0.855 |
| 전시장 1 | 59.52 | 0.646 | 60.00 | 59.52 | 1.734 |
| 전시장 2 | 59.46 | 1.813 | 60.00 | 59.41 | 0.641 |
| 전시장 3 | 59.46 | 1.338 | 60.00 | 59.06 | 0.641 |

Phase 5 PLY 9회 모두 기준인 1% low 55 FPS 이상과 GPU p95 10 ms 이하를 충족했다. 가장 낮은 1% low는 59.06 FPS, 가장 높은 GPU p95는 1.734 ms였다. GPU p95 중앙값은 방 0.668 → 0.666 ms, 책상 0.625 → 0.855 ms, 전시장 1.338 → 0.641 ms였다. 책상의 GPU 중앙값은 약 0.23 ms 늘었고 1% low는 세 환경 모두 59 FPS 이상을 유지했다. 비교 수치에는 형상·그리드와 방 기본 배치 변화가 함께 반영된다.

원본은 `baseline/performance/summary.json`과 `performance/summary.json`, 각 디렉터리의 회차별 JSON에 있다. 변경 전 전시장 3회차의 첫 시도는 표시·GPU 표본 유효성 검사에서 제외되었고 로그와 원본에 남아 있다. Phase 5 PLY 실행 구간의 장치 전용 메모리는 1초 간격 133개 표본에서 718–1123 MiB였다. `vram.csv`와 `nvidia-smi.log`를 남겼다. GPU 작업기 상주 조건은 P5-INT 검증 범위다.

## 브라우저 호환과 동적 import

각 브라우저에서 실제 Medium PLY 5개를 세 환경에 배치했다. 각 자산을 개별적으로 숨긴 뒤 화면을 대조했고, 45번의 대조에서 모두 화면에 보이는 픽셀 변화를 확인했다. 방의 Chrome 픽셀 수는 배치 순서대로 4,814, 9,535, 7,455, 5,348, 3,959였다. Chrome과 Firefox의 방 스크린샷에서 다섯 실제 자산의 윤곽이 떨어져 있는 것을 확인했다.

| headed 브라우저 | 버전 | 콘솔 오류 / 경고 | 증거 |
| --- | --- | ---: | --- |
| Chrome | 158.0.8127.38 | 0 / 0 | `screenshots/chrome/` |
| Edge `msedge` | 158.0.4370.45 | 0 / 0 | `screenshots/msedge/` |
| Playwright Firefox | 159.0, 빌드 1572 | 0 / 3 | `screenshots/firefox/`, `firefox-install.log` |
| Safari / WebKit | 미검증 | | Windows 검증 범위 |

각 브라우저 폴더에는 환경별 PNG와 콘솔을 보존한 `browser.json`이 있다. Firefox의 경고는 렌더러 정보 확장 사용 중단, WebGL 텍스처 지연 초기화, 깊이 텍스처 비교 필터의 구현별 동작에 관한 것이다. Firefox가 보고한 렌더러 문자열은 `ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar`이며 FPS는 Chrome에서 측정했다. 최초 Firefox 실행은 Playwright 기본 Chrome 채널의 상속 때문에 런치 단계에서 실패했다. 브라우저별 옵션을 적용한 재실행에서 4개가 통과했다. 재현 로그는 `browser-attempt-1.log`와 `browser.log`다.

빈 페이지에서 빌드된 `dist/index.js`를 동적으로 불러온 뒤 월드를 생성·종료했다. import만 한 시점에 새 Window 프로퍼티가 없었고 기존 canvas에 2D 컨텍스트를 열 수 있었다. PlayCanvas의 모듈 평가에는 설치본 `core/platform.js`의 브라우저 기능 탐지가 있다. CameraControls의 등록은 월드 생성 중 카메라에 스크립트를 붙이는 단계에서 일어난다.

## 검증 결과와 변경 파일

| 명령 | 결과 | 원본 |
| --- | --- | --- |
| `npm test` | Vitest 3개 파일, 22개 통과 | `vitest.log` |
| `npm run typecheck`, `npm run build` | 성공 | `typecheck.log`, `build.log` |
| `npm run test:phase3` | headed Chrome 회귀 14개 통과 | `regression.log` |
| `node scripts/run-benchmark.mjs phase5-browser` | Chrome·Edge·Firefox 실제 PLY와 동적 import 4개 통과 | `browser.log` |
| `node scripts/run-benchmark.mjs phase5-performance` | PLY 9회 기준 충족, Playwright 1개 통과 | `performance.log` |
| `node scripts/review-sog.mjs` | 실제 Idol 자산 8개 변환 성공 | `sog/convert.log` |
| `node scripts/run-benchmark.mjs phase5-sog` | 8개 시각 비교, 첫 프레임 48개 표본, Playwright 1개 통과 | `sog/browser.log` |
| `POCKETVERSE_ENGINE_SOG=1`로 `node scripts/run-benchmark.mjs phase5-performance` | SOG 9회 기준 충족, Playwright 1개 통과 | `sog/performance.log` |

- 엔진과 단위 테스트 · `engine/src/{environment-scene,environments,pocket-world}.ts`, `engine/tests/unit/phase3.test.ts`
- Sandbox와 비교·성능 테스트 · `engine/sandbox/{lazy.html,sog-review.ts}`, `engine/tests/browser/{phase3-performance,phase5-browser,phase5-sog}.spec.ts`
- 개발 의존성과 실행 · `engine/{package.json,package-lock.json,playwright.config.ts,vite.config.ts,README.md}`, `engine/scripts/{paths,review-sog,run-benchmark}.mjs`
- 보고서 · `docs/benchmarks/PHASE5_ENGINE.md`, `docs/benchmarks/PHASE5_SOG_REVIEW.md`

브랜치는 `taehoon1223/phase5-engine`이다. 구현은 `49fd566` (`engine: refine environments and surface WebGL2 initialization failures`)이고, 측정 하네스는 `0f27200` (`engine: add Phase 5 browser and SOG benchmark harnesses`)이다. 마지막 커밋은 Firefox 런치 옵션과 보고서를 담는다.

Coordinator는 D7에 `WebGL2UnavailableError`와 판별 방법을 기록할 수 있다. SOG의 현재 권고는 로컬 첫 프레임 기준 미달로 도입 보류다. 재현 명령은 엔진 README에 있다. [엔진 README](../../engine/README.md), [SOG 검토 보고서](PHASE5_SOG_REVIEW.md)
