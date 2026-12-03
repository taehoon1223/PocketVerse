# PocketVerse Phase 3 실서비스 통합 검증

2026-12-03 · Windows 11 · Python 3.11.9 · PlayCanvas 2.24.3 · headed Chrome 158.0.8127.38 · NVIDIA GeForce RTX 5060, ANGLE Direct3D 11, 드라이버 621.24.

원본 경로는 `D:/Side_project/PocketVerse/.data/phase3/int/`다. 이 보고서에서 로그, JSON, 스크린샷의 상대 경로는 이 디렉터리를 기준으로 한다.

## 1. 완료 기준

| 기준 | 결과와 근거 |
| --- | --- |
| 실제 Medium Asset 6개 생성 | 6개 모두 생성 성공. `asset-generation.json`, `asset-generation.log` |
| 실서비스 E2E 6개 시나리오 | 통과. `real-worlds.log` 및 아래 시나리오별 원본 |
| 작업기 상주 상태의 1080p 성능 | 세 환경 모두 3회 중앙값 기준 충족. 전시장 1회는 1% low 미달. `benchmark/performance/summary.json`, `benchmark-vram.csv` |
| Inspector 표시 수정 | 위치·회전·크기에 소수 셋째 자리까지 표시. Vitest 및 실제 브라우저에서 내부 값 보존, 포커스만 이동할 때 기록 미생성 확인 |
| 회귀와 빌드 | 통과. 웹 Mock 11건, 엔진 브라우저 14건 및 단위·빌드 결과는 아래 표 |
| 산출물과 정리 | 보고서와 커밋 완료. Asset 5개와 환경 월드 3개를 남기고 검증 서비스를 종료 |

백엔드, GPU 작업기, Vite를 이 워크트리에서 실행했다. 6379, 8000, 5173의 LISTEN 주소는 모두 `127.0.0.1`이었다. Compose Redis는 기존 `pocketverse-redis-1`을 사용했다. 검증 시작 전 게시된 Asset은 없었다. `loopback-bindings.log`, `backend.log`, `vite-real-e2e.log`에 기록했다.

## 2. 실제 Asset 생성

Phase 1 매니페스트에서 지정한 이미지와 입력 모드를 사용했다. 여섯 작업 모두 실제 Idol SDK `52e558a`와 GPU 작업기로 실행해 각각 65,536 Gaussian의 PLY를 생성했다. 아래 시간은 API의 `startedAt`부터 `finishedAt`까지다. 작업기는 최초 로드에 96.926초를 기록했다.

| 입력 | 모드·시드 | 작업 ID | Asset ID | 실행 시간 |
| --- | --- | --- | --- | ---: |
| `fig-explorer` | `synthetic`, 42 | `e0b828ac-0684-4e90-829a-6321737c4215` | `1f61e37e-b2b4-4230-b4eb-5c96ce187c54` | 107.457초 |
| `food-donut` | `synthetic`, 42 | `0092e8fe-6fa6-4fd2-baa1-0f8309dbe0c8` | `5a8eebfe-a800-45ef-acc5-60a8d0303b7c` | 69.859초 |
| `obj-stand-mixer` | `real`, 42 | `8560e77f-539c-4b0b-83e1-5bee8c61d2ee` | `405feb8a-d970-4b2c-a3e5-b7acf82f3830` | 71.462초 |
| `fur-trunk-steamer` | `synthetic`, 42 | `ba500eb6-cfb1-4631-bfdb-b1c0bd7061f5` | `a9aea195-51f7-48ac-8f89-39e7cb52c367` | 69.579초 |
| `obj-watering-can` | `synthetic`, 42 | `59429570-5d2b-4812-822f-a79c01d72f7c` | `71c31ccd-c363-4fbb-874c-ffdb73a508a5` | 72.264초 |
| `fig-explorer` 참조 시험 | `synthetic`, 43 | `9c0941ba-51d4-4b52-b459-196f04fe7b55` | `1f0647e5-7507-4835-9264-1a536961b8d0` | 70.469초 |

## 3. 실서비스 E2E

| 시나리오 | 실제 결과 | 원본 |
| --- | --- | --- |
| 방, 책상, 전시장 | 월드마다 라이브러리에서 5개를 배치하고 저장했다. 세 장면에서 오브젝트가 바로 서서 각각 바닥, 책상, 받침대에 놓였다. | `real-editor-environments.json`, `screenshots/real-env.room.png`, `screenshots/real-env.desk.png`, `screenshots/real-env.gallery.png` |
| 편집과 Undo/Redo | 위치·회전·크기 Gizmo, Inspector 숫자, 복제·삭제, 숨김·표시, 잠금, 환경 변경 10단계를 Undo/Redo했다. 각 단계에서 변환 최대 절대 오차 0. | `real-edit-history.json`, `screenshots/real-edit-final.png` |
| 저장과 새로고침 | 저장 직전 엔진 문서, HTTP 응답, 디스크 레코드, 복원 엔진 문서를 대조했다. 이름·환경·설정과 오브젝트 속성이 일치했고 위치·회전·크기 오차는 0, 복원 카메라 오차는 `2.22e-16`이었다. HTTP 레코드와 디스크 레코드가 일치했다. | `real-world-restore.json` |
| 참조 무결성 | 라이브러리의 6번째 Asset 삭제가 HTTP `409 ASSET_IN_USE`로 거부됐다. 안내 링크로 월드에 이동해 참조를 지우고 저장한 뒤 다시 삭제해 `204`와 디스크 폴더 제거를 확인했다. | `real-reference-integrity.json`, `screenshots/real-asset-in-use.png` |
| 불러오기 실패 | 테스트 준비 중 존재하지 않는 Asset UUID를 가리키는 스키마 유효 월드 파일을 디스크에 직접 작성했다. 빠진 오브젝트 이름과 ID가 표시됐고, 사용자가 빼고 열기를 눌렀을 때만 편집 문서에서 빠졌다. 저장 전 디스크에 원래 2개, 저장 뒤 정상 오브젝트 1개가 남았다. | `real-world-recovery.json`, `screenshots/real-world-missing.png` |
| WebGL 해제 | 전시장과 목록 사이를 5회 이동해 기존 컨텍스트 5개 모두에서 `isContextLost()`를 확인했다. | `real-world-webgl.json` |

Inspector는 `1.201762`를 입력하면 화면에 `1.202`를 표시하고 원본 값을 유지했다. 포커스만 들어갔다 나온 뒤 Undo 한 번으로 바로 앞 변환 상태로 돌아갔다. `number-field.test.ts`가 값 반올림, 공백·유효하지 않은 값, 표시 값과 같은 입력을 검증한다.

실서비스 브라우저 실행은 `POCKETVERSE_E2E_REAL=1`, Vite의 `VITE_WORLD_EDITOR_TEST=1`과 P3-INT 증거 경로에서 `npm run test:browser --prefix web -- real-worlds.spec.ts`를 사용했다. 프로덕션 빌드에는 엔진 상태 조회 훅이 없다.

## 4. 1080p 성능과 VRAM

실제 Medium Asset 5개의 디스크 PLY SHA-256을 백엔드 메타데이터와 확인한 뒤 매니페스트를 만들었다. 엔진 하네스에서 같은 환경별 기본 배치 순서를 사용했다. 각 환경을 새 headed Chrome에서 3회씩, 1920×1080, DPR 1, vsync 60 Hz로 실행했다. 회차마다 2초간 워밍업 후 10초 동안 카메라를 좌우 ±18°로 왕복했다. 표는 환경별 3회 중앙값이다.

| 환경 | Gaussian | 평균 FPS | 1% low FPS | GPU 평균 ms | GPU p95 ms | GPU p99 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 방 | 327,680 | 60.00 | 59.41 | 1.154 | 1.920 | 2.119 |
| 책상 | 327,680 | 60.00 | 59.41 | 0.607 | 0.635 | 0.781 |
| 전시장 | 327,680 | 60.00 | 58.94 | 1.064 | 1.984 | 2.354 |

세 환경 모두 1% low ≥ 55 FPS와 GPU p95 ≤ 10 ms를 중앙값으로 충족했다. 전시장 두 번째 회차는 평균 58.70 FPS, 1% low 18.79 FPS, GPU p95 2.028 ms였다. 그 회차의 587개 프레임 중 프레임 간격 149.9 ms와 100.0 ms가 한 번씩 있었고, 화면 숨김·GPU 타이머 disjoint·미회수는 각각 0건이었다. 해당 회차를 중앙값 계산에 포함했으며 지연 원인은 확인하지 못했다. 원본은 `benchmark/performance/env.gallery-2-attempt-1.json`에 있다.

작업기 PID 52476은 측정 시작과 종료 모두 `ready`였으며 `modelLoaded: true`였다. 장치 전용 VRAM은 150개 약 1초 간격 표본에서 7,297–7,743 MiB, 평균 7,495 MiB였고 장치 총량은 8,151 MiB였다. 초기 GPU 잠금 직후에는 1,358 MiB였다. `benchmark-worker.json`, `benchmark-vram.csv`, `gpu-start.log`에 기록했다.

`run-real-benchmark.mjs`가 실서비스 생성 증거로 매니페스트를 만들고 GPU 잠금을 보유한 채 하네스를 실행했다. `benchmark-playwright.log`에 9회 표본과 테스트 통과 출력이 있고, `benchmark/performance/`에 프레임 및 GPU 타이머 원본이 있다.

에디터 참고 관측은 뷰포트 1920×1080, 실제 WebGL 버퍼 1427×913에서 수집한 상태 막대의 엔진 FPS 값이다. `real-editor-environments.json`에 원본을 남겼다.

| 방 | 책상 | 전시장 |
| --- | --- | --- |
| 44, 57, 57, 57, 59, 59 | 58, 58, 59, 59, 59, 59 | 57, 57, 57, 59, 59, 59 |

## 5. 회귀와 코드 확인

| 실행 | 실제 결과 | 로그 |
| --- | --- | --- |
| `pytest backend/tests -q -m 'not redis'` | 74개 통과 | `backend-pytest.log` |
| `pytest backend/tests -q -m redis` | Compose Redis DB 14에서 1개 통과. 실행 후 DB 14는 비어 있음 | `backend-redis-pytest.log` |
| `pytest -c gpu_worker/pyproject.toml gpu_worker/tests` | CPU 18개 통과, GPU 4개 제외 | `gpu-cpu-pytest.log` |
| `pytest -c ai/pyproject.toml ai/tests` | CPU 24개 통과, GPU 4개 제외 | `ai-cpu-pytest.log` |
| `npm test --prefix web` / `npm test --prefix engine` | 41개 / 20개 통과 | `web-vitest.log`, `engine-vitest.log` |
| `npm run build --prefix web` / `npm run build --prefix engine` / `npm run typecheck --prefix engine` | 모두 성공. `web/dist`에서 테스트 훅 문자열 0건 | `web-build.log`, `engine-build.log`, `engine-typecheck.log` |
| `npm run test:browser --prefix web` | headed Chrome 기본 Mock 11개 통과 | `web-mock-playwright.log` |
| `npm run test:phase3 --prefix engine` | headed Chrome 14개 통과. Phase 3 9개와 Phase 1 sandbox·통합 회귀 5개 | `engine-phase3-playwright.log` |

`git diff --stat ffe3d9d integration/phase3 -- gpu_worker ai` 출력이 비어 있어 GPU 전용 Python 회귀는 P2-GPU 실측으로 갈음했다. `gpu-source-diff.log`와 [Phase 2 GPU 검증](PHASE2_GPU_WORKER.md)에 근거가 있다.

엔진 회귀는 `POCKETVERSE_ENGINE_PHASE3_OUTPUT_DIR`를 `phase3/int/engine-regression/`으로 지정했고 웹 Mock 회귀 증거는 `mock-regression/`에 남겼다.

사용 API는 설치된 Playwright 1.65.2의 `web/node_modules/playwright/types/test.d.ts`와 PlayCanvas 2.24.3을 확인했다. 환경과 편집 동작은 `engine/src/pocket-world.ts` 및 P3 계약을 따랐고, GPU 시간은 기존 `engine/sandbox/frame-sampling.ts`의 `EXT_disjoint_timer_query_webgl2` 하네스로 측정했다. 저장 레코드와 참조 검사는 `backend/app.py`, `backend/worlds.py`를 확인했다.

## 6. 변경 파일과 커밋

- Inspector와 테스트 · `web/src/editor/fields.tsx`, `web/src/editor/inspector.tsx`, `web/src/editor/number-field.ts`, `web/tests/unit/number-field.test.ts`
- 실서비스 E2E · `web/playwright.config.ts`, `web/src/editor/engine.ts`, `web/tests/browser/real-worlds.spec.ts`, `web/tests/browser/world-browser-helpers.ts`, `web/tests/browser/worlds.spec.ts`
- 성능 하네스 · `engine/scripts/paths.mjs`, `engine/sandbox/main.ts`, `engine/tests/browser/phase3-performance.spec.ts`
- 완료 보고 · `docs/benchmarks/PHASE3_INT_REPORT.md`

브랜치는 `taehoon1223/phase3-web`이며 `integration/phase3`의 `9c446ff`로 fast-forward했다.

- `76588aa` · `web: round Inspector transform fields for display`
- `573bec1` · `int: verify real world editing and resident GPU performance`

## 7. 정리, 미해결 사항과 Coordinator 확인

실서비스 E2E는 `real-world-cleanup.json`에 삭제한 임시 월드 3개의 ID와 6번째 Asset의 ID를 남겼다. 처음 생성한 5개 Asset과 환경 월드 3개는 Coordinator 확인용으로 유지했다. API와 디스크에서 같은 ID 목록을 확인했다. 원본 업로드 6개는 저장소 보존 동작에 따라 남아 있다. `storage-audit.json`과 `real-editor-environments.json`에 ID를 기록했다.

검증용 백엔드, GPU 작업기와 Vite를 종료하고 공용 GPU 잠금을 반환했다. Compose Redis는 `127.0.0.1:6379`에서 `PONG`을 반환했다. Git 추적 파일에서 입력 이미지, 생성물, 스크린샷, `.env`, 토큰·가중치 파일 이름에 해당하는 항목은 0개였다. `shutdown-verification.log`, `gpu-lock-release.log`, `git-artifact-check.log`에 기록했다.

- 탐색 실행 중 테스트의 전환 대상, 표시 스위치의 선택자와 디스크 준비 레코드의 타임스탬프 비교를 보완했다. 중단된 첫 실행의 시험 월드 4개는 확인 후 삭제했다. `real-first-attempt-cleanup.json`, `real-worlds-locator.log`, `real-worlds-timestamp.log`에 기록했다.
- 전시장 2회차의 긴 프레임 간격에 대해 관측 조건과 원본을 남겼다. 같은 하네스에서 작업기를 상주시킨 채 전시장을 1080p로 ±18° 왕복시키며 `benchmark/performance/`의 원본과 비교할 수 있다. 개별 회차의 원인은 미확인이다.
- Vite 엔진 청크 약 2.22 MB와 백엔드 테스트의 Starlette `httpx` 사용 중단 경고가 출력됐다. 각각 `npm run build --prefix web`과 `pytest backend/tests`에서 재현되며 명령은 성공했다.

Coordinator가 `screenshots/real-env.*.png`에서 배치와 정면을 확인할 수 있다. 전시장 한 회차의 프레임 지연을 추가 조사할지, 중앙값 기준의 Phase 3 종료를 승인할지는 Coordinator가 판단한다.
