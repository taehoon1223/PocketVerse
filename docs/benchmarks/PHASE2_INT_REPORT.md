# PocketVerse Phase 2 실서비스 통합 검증

2026-12-03, Windows 11, Python 3.11.9, Node.js 26.13.1, NVIDIA GeForce RTX 5060 8 GB. 기준은 로컬 `integration/phase2`의 `08a0b6f`다. 실서비스 브라우저 검증은 Compose Redis, Uvicorn, Windows 네이티브 GPU 작업기와 Vite의 기본 API 모드를 사용했다.

원본 디렉터리는 `D:/Side_project/PocketVerse/.data/phase2/int/`다. 아래의 상대 로그·JSON·스크린샷 경로는 이 디렉터리를 기준으로 한다.

## 1. 완료 기준

| 항목 | 결과 | 근거 |
| --- | --- | --- |
| Compose Redis 전환 및 바인딩 | 통과 | `redis-before.log`, `redis-compose.log`, `loopback-bindings.log` |
| 실서비스 업로드·생성·360° 미리보기·라이브러리 | 통과 | `real-success.log`, `generation-progress.json`, `asset-sha256.json`, `asset-lifecycle.json`, `webgl.json` |
| 실패 경로 4건 | 통과 | 아래 실패 경로별 API 응답과 스크린샷 |
| 회귀 테스트 | 통과 | 아래 명령과 결과, GPU 전용 Python 테스트의 생략 근거 |
| 측정 및 원본 | 완료 | 아래 측정표와 로그 |
| 변경 파일 및 커밋 | 완료 | §2·§3 |

### Compose Redis

임시 컨테이너 `pocketverse-p2-redis`에 연결된 호스트 작업이 없었고, Redis 클라이언트 목록에는 확인 명령의 연결만 있었다. DB 0에 키가 0개였고 `rq:*` 스캔도 빈 결과였다. 컨테이너를 중지하고 제거한 뒤 `scripts/start-redis.ps1`로 Compose Redis `pocketverse-redis-1`을 띄웠다. 기존 `.data/redis` 바인드 디렉터리를 사용했다. Redis 7.4.12의 `PING`은 `PONG`이었다. 검증 시작 때 6379, 8000, 5173의 LISTEN 주소는 모두 `127.0.0.1`이었다. 백엔드와 작업기는 이 워크트리에서 각각 `backend/.venv`와 루트 `.venv`를 새로 설치해 실행했다.

### 성공 흐름

- 실제 `obj-stand-mixer.png`를 웹 파일 선택으로 올려 사진 모드, Medium, 시드 42로 생성했다. 검증 화면의 Mock 배지는 0개였다.
- RQ 작업 `7123cdfe-4f0a-437b-98b6-8a8d6eecf8cb`의 대기 응답과 전처리, 인코딩, 샘플링, 디코딩, 성공을 관찰했다. 76개 기록에서 진행률은 단조 비감소였고, 샘플링 중 새로고침 뒤 같은 주소와 작업으로 이어졌다.
- RTX 5060에서 Gaussian 65,536개를 렌더링했다. `screenshots/preview-front.png`는 자동 회전을 켜기 전 +Z 정면이고, `screenshots/preview-side.png`는 자동 회전 약 4초 뒤의 측면이다. 비교 캔버스 중앙 영역에서 6,466픽셀이 달라졌다.
- API PLY 본문, `X-Content-SHA256`, `meta.json`의 `ply.sha256`, 디스크의 `model.ply`가 모두 `c93317490d9ce7a016e77b64f23f6a605e26a0221b1fe0bc1446c89f11c1cfeb`와 일치했다.
- 라이브러리의 썸네일 이미지 픽셀을 확인해 항목을 열었다. 이름 변경이 새로고침 뒤에도 유지됐다. 삭제 뒤 Asset `55fedd4c-30dd-4039-ae24-1935b9ad23f4`가 목록과 디스크에서 사라졌다. 화면 근거는 `screenshots/library-thumbnail.png`, `screenshots/library-after-delete.png`다.

### 실패 경로

| 경로 | API와 UI에서 확인한 결과 | 스크린샷과 JSON |
| --- | --- | --- |
| 잘못된 이미지 | PNG의 텍스트 청크 CRC만 손상시켜 브라우저 미리보기와 제출을 확인했다. 백엔드는 HTTP 400 `IMAGE_INVALID_FORMAT`을 반환했고 화면에는 “읽을 수 있는 JPG 또는 PNG 사진을 선택해 주세요”가 표시됐다. 요청 전후의 Redis 작업 키·업로드·Asset 목록이 모두 빈 상태였다. | `screenshots/failure-invalid-image.png`, `invalid-image.json` |
| 대기 취소 | 첫 작업이 `sampling`인 동안 취소 버튼 수는 0이었다. 두 번째 작업 `414450d2-6717-4cf9-8c5b-af6a87e2f9c0`는 대기 1번째에서 취소 요청이 HTTP 204를 반환했다. API는 `canceled`, `startedAt: null`, `assetId: null`이었고 “작업이 취소됐어요”가 표시됐다. | `screenshots/failure-queued-canceled.png`, `queued-canceled.json` |
| 실제 GPU 작업 타임아웃 | 백엔드의 `POCKETVERSE_JOB_TIMEOUT_S=5`가 Redis RQ 작업의 `timeout=5`로 저장됐다. 작업 `cb0b2073-cd63-4085-94c6-945ee9ebba52`는 샘플링 중 `failed/JOB_TIMEOUT`과 `assetId: null`을 반환했다. 화면에는 “생성 시간이 초과됐어요”와 재시도 버튼이 표시됐으며 미리보기 링크 수는 0이었다. 기본 900초를 복원하자 같은 작업기 PID 64284가 다음 생성을 완료했다. | `screenshots/failure-job-timeout.png`, `screenshots/timeout-recovery-succeeded.png`, `job-timeout.json`, `timeout-recovery.json`, `rq-timeout-seconds.log`, `rq-recovery-timeout-seconds.log` |
| GPU 작업기 정지·재개 | Ctrl+C 뒤 PID 64284가 종료됐고 API는 `offline`을 반환했다. 화면에는 “GPU 작업기가 꺼져 있음”과 `start.ps1` 실행 안내가 표시됐다. 대기 중인 `f20a4266-48a5-4982-8c34-7e3ff2d5c625`를 재시작한 PID 20800이 가져가 같은 ID로 완료했다. | `screenshots/failure-worker-offline.png`, `screenshots/worker-restarted-succeeded.png`, `worker-offline.json`, `gpu-after-ctrl-c.json`, `gpu-restart-loading.json`, `worker-resumed.json` |

실제 CUDA 할당 실패의 복구는 [P2-GPU 실측 보고서](PHASE2_GPU_WORKER.md)의 기존 GPU 시험을 근거로 한다. 해당 시험은 `GPU_OOM`을 기록한 뒤 PID 50796에서 다음 Medium 작업을 73.21초에 완료했다.

## 2. 변경 파일

- `web/tests/browser/real.spec.ts` — 실서비스 전용 Playwright 시나리오와 측정
- `web/playwright.config.ts` — 실서비스 선택과 증거 경로, 기본 Mock 실행 설정
- `web/README.md` — 서비스 상태별 실서비스 시험 실행 순서
- `docs/benchmarks/PHASE2_INT_REPORT.md` — 완료 보고 및 근거

## 3. 커밋

작업 브랜치는 `taehoon1223/phase2-web`다. 지정된 `08a0b6f`로 fast-forward했다.

- `e689bcbc3e2818d6c0efcf2df8e6b1896c2c0bfc` — `web: verify Phase 2 against local services`
- 이 보고서는 후속 `docs: record Phase 2 real service integration evidence` 커밋에 들어간다.

## 4. 테스트 결과

실서비스는 `POCKETVERSE_E2E_REAL=1`에서 `npm run test:browser --prefix web -- -g <선택자>`를 실행했다. 모든 실행은 headed Chrome이며, 마지막 빌드는 실서비스 검증 뒤 실행했다.

| 실제 실행 명령·선택자 | 결과 | 원본 로그 |
| --- | --- | --- |
| Playwright `real-invalid` | 1 통과 | `real-invalid.log` |
| Playwright `real-success` | 1 통과, 대기 취소 포함 | `real-success.log` |
| Playwright `real-timeout` | 1 통과 | `real-timeout.log` |
| Playwright `real-recovery` | 1 통과 | `real-recovery.log` |
| Playwright `real-offline` | 1 통과 | `real-offline.log` |
| Playwright `real-resume` | 1 통과 | `real-resume.log` |
| `backend/.venv/Scripts/python.exe -m pytest backend/tests -q` | 42 통과 | `backend-collective-pytest.log` |
| 위 백엔드 명령의 `-m redis`, Compose DB 14 | 1 통과, 41 제외 | `backend-redis-pytest.log` |
| `.venv/Scripts/python.exe -m pytest -c gpu_worker/pyproject.toml gpu_worker/tests` | 18 통과, GPU 4 제외 | `gpu-cpu-pytest.log` |
| `.venv/Scripts/python.exe -m pytest -c ai/pyproject.toml ai/tests` | 24 통과, GPU 4 제외 | `ai-cpu-pytest.log` |
| `npm test --prefix web` / `npm test --prefix engine` | 27 통과 / 12 통과 | `web-vitest.log`, `engine-vitest.log` |
| `npm run build --prefix web` / `npm run build --prefix engine` | 두 빌드 성공 | `web-build.log`, `engine-build.log` |
| `npm run typecheck --prefix engine` | 성공 | `engine-typecheck.log` |
| `npm run test:browser --prefix web`, 기본 Mock | 4 통과 | `web-mock-playwright.log` |
| `npm run test:browser --prefix engine` | 3 통과 | `engine-playwright.log` |
| `POCKETVERSE_ENGINE_INTEGRATION=1`에서 `npm run test:int --prefix engine` | 2 통과 | `engine-int-playwright.log` |

`git diff --stat ffe3d9d integration/phase2 -- gpu_worker ai`의 변경 경로가 0개여서 Python GPU 전용 시험은 P2-GPU의 결과를 인용했다. 이 명령의 출력은 `git-artifact-check.log`에 기록했다. 엔진 브라우저 시험은 `POCKETVERSE_DATA_DIR`를 `engine-regression/`으로 지정했다. Sandbox는 새 절차적 픽스처를 사용했고, 엔진 통합 시험은 Phase 1의 PLY·메타데이터·입력·카메라 파일 복사본을 사용했다. 모든 엔진 회귀 스크린샷과 원본은 `engine-regression/` 아래에 생성됐다.

확인한 설치 소스는 Playwright 1.65.2의 `web/node_modules/playwright/types/test.d.ts`, Pillow 13.0.0의 `backend/.venv/Lib/site-packages/PIL/PngImagePlugin.py`, RQ 3.0.1의 `.venv/Lib/site-packages/rq/timeouts.py`, Torch 2.9.1+cu128의 `.venv/Lib/site-packages/torch/_inductor/runtime/cache_dir_utils.py`, Triton Windows 3.5.1.post24의 `.venv/Lib/site-packages/triton/knobs.py`다. Redis 클라이언트 8.2.0, PlayCanvas 2.24.3, Vite 8.4.1, Vitest 5.1.2, Idol SDK `52e558a`를 사용했다. 의존성 설치 기록은 `backend-setup.log`와 `gpu-setup-native.log`에 있다.

## 5. 측정

| 항목 | 실측 | 원본 |
| --- | --- | --- |
| 업로드 클릭→미리보기 첫 렌더링 픽셀 관측 | **113.544초** | `webgl.json` |
| 첫 작업 큐 시각 UTC | `04:59:54.466306` 대기, `04:59:54.502493` 시작, `05:01:45.679100` 종료 | `generation-progress.json` |
| 첫 작업 대기 / RQ 실행 | **0.036초 / 111.177초** | `generation-progress.json`, `gpu-worker-1.log` |
| 첫 작업 모델 로드 | **94.222초** | `gpu-worker-1.log` |
| 첫 작업 컴파일 | 비어 있는 전용 TorchInductor·Triton 캐시로 시작. 실행 중 TorchInductor 컴파일 로그를 확인했고 이후 캐시 파일은 652개였다. | `compile-cache-before.log`, `compile-cache-after.log`, `gpu-worker-1.log` |
| NVIDIA 전용 VRAM 관측치 | 잠금 획득 직후 **1,495 MiB**, 작업기 ready **5,164 MiB**, 첫 작업 샘플링 **7,542 MiB**, 작업기가 상주한 미리보기 **7,410 MiB**, 장치 총량 **8,151 MiB** | `gpu-before.log`, `gpu-ready-vram.log`, `webgl.json` |
| 실제 렌더링 | ANGLE NVIDIA RTX 5060 Direct3D11, 756 × 504 px, 배경과 다른 중앙 픽셀 **9,729개** | `webgl.json` |
| 5초 RQ 제한 작업 / 동일 PID 복구 작업 | **5.142초 / 70.767초** | `job-timeout.json`, `timeout-recovery.json`, `gpu-worker-1.log` |
| 정지 중 접수 작업의 대기 / 실행 | **132.066초 / 80.044초**. 재시작 모델 로드 **95.819초** | `worker-offline.json`, `worker-resumed.json`, `gpu-worker-2.log` |

VRAM 표는 각 시점의 `nvidia-smi` 샘플이다. 스크린샷 12장은 `screenshots/`에 있다.

## 6. 미해결 문제와 작업 영향

- 지정된 경로의 Git 추적 파일을 검사했다. 이번 작업에서 생성한 스크린샷, 업로드 파일, PLY, 토큰, 모델 가중치의 신규 추적 파일은 0개였다. 기준 커밋에 포함된 Phase 1 엔진 벤치마크 PNG 3개가 검사에 나타났다. 목록은 `git-artifact-check.log`에 있다.
- 실제 P2 생성물은 `.data/storage/assets/local/<assetId>/`에 게시됐다. 시험이 만든 Asset 3개를 삭제한 뒤 게시 디렉터리와 staging 파일 수가 0개인지 확인했다. 데이터 보존 계약에 따라 원본 업로드 5개가 `.data/storage/uploads/local/`에 남았다. 검사 결과는 `storage-audit.log`에 있다.
- 설치 명령을 PowerShell 파이프로 처음 수집했을 때 pip의 표준 오류 출력에서 중단됐다. `gpu_worker/setup.ps1`을 별도 콘솔에서 실행해 모든 의존성 설치와 `pip check`를 통과했다. 격리한 엔진 통합 매니페스트의 첫 실행에서는 PowerShell 배열 직렬화 모양이 달라 실패했고, 복사본 매니페스트를 배열 형태로 수정한 뒤 두 건이 통과했다.
- 기존 백엔드 테스트의 Starlette httpx 사용 중단 경고와 웹 빌드의 지연 로드 엔진 청크 크기 경고가 출력됐다. 두 명령은 성공했다.
- 검증 뒤 작업기와 백엔드를 Ctrl+C로 종료했고 Vite 터미널을 닫았다. Compose Redis는 `127.0.0.1:6379`에 유지했고 공용 GPU 잠금을 반납했다. 종료 증거는 `gpu-final-offline.json`과 `service-teardown.log`에 있다.

## 7. Coordinator 확인 사항

`screenshots/preview-front.png`와 `screenshots/preview-side.png`에서 정규화 v2의 방향을 최종 육안 검토해 주세요. `asset-sha256.json`에 런타임에 사용한 정규화와 원본 경계를 기록했다.
