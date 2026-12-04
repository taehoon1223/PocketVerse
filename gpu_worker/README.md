# PocketVerse GPU Worker

Windows 네이티브 프로세스에서 Idol을 한 번 로드하고, RQ `pocketverse-gpu` 큐의 작업을 한 번에 하나씩 처리한다. 진행률과 워커 상태는 Redis 7에 기록한다. 요청 v2의 `ownerId`, `jobId`, `inputExt`로 로컬 Supabase의 `uploads` 버킷에서 입력을 읽는다. `{DATA}/gpu-staging/{assetId}`에서 생성한 파일 5개를 `assets` 버킷에 올리고 `app.assets` 행을 삽입해 결과를 게시한다.

## 설치와 실행

Python 3.11, CUDA를 지원하는 NVIDIA 드라이버, Docker Desktop이 필요하다. 백엔드에서 준비한 로컬 Supabase 스택과 `127.0.0.1:6379`의 Redis 7을 사용한다. 패키지는 저장소 루트의 `.venv`에 설치한다. 다음 명령은 저장소 루트에서 실행한다.

```powershell
& './gpu_worker/setup.ps1'
& './gpu_worker/start.ps1'
```

`start.ps1`은 현재 환경과 루트 `.env`를 읽는다. 이미 설정한 환경 변수가 `.env`의 같은 항목보다 우선한다.

| 환경 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `POCKETVERSE_DATA_DIR` | `D:\Side_project\PocketVerse\.data` | 저장소와 Phase 1 캐시의 기준 경로 |
| `POCKETVERSE_REDIS_URL` | `redis://127.0.0.1:6379/0` | 백엔드와 공유할 Redis |
| `POCKETVERSE_GPU_MEMORY_FRACTION` | `0.78` | Idol 로드 전에 적용하는 CUDA 할당자 메모리 상한 |
| `POCKETVERSE_GPU_OPTIMIZE` | `1` | TorchInductor 최적화 활성화 |
| `POCKETVERSE_GPU_LOW_VRAM` | `0` | `1`이면 단계별로 모델을 GPU에 올리고 작업 후 CPU로 복귀 |
| `POCKETVERSE_GPU_RELEASE_CUDA_CACHE` | `1` | `0`이면 성공한 작업의 CUDA 할당자 캐시 유지 |
| `POCKETVERSE_SUPABASE_URL` | 필수 | 로컬 Supabase API 주소 |
| `POCKETVERSE_SUPABASE_SERVICE_ROLE_KEY` | 필수 | Storage API 서비스 역할 키 |
| `POCKETVERSE_SUPABASE_DB_URL` | 필수 | `app.assets`에 쓸 직접 Postgres 접속 문자열 |

가중치는 `{DATA}/phase1/ai/hub`의 기존 Hugging Face 캐시에서 읽는다. 기존 캐시의 위치를 따로 지정하려면 `HF_HUB_CACHE`에 그 경로를 설정한다. 워커는 오프라인 모드에서 모델을 불러온다. 실행 중 Ctrl+C를 한 번 누르면 현재 작업을 마치고 Redis 상태 키를 지운 뒤 종료한다.

## 원본 삭제와 중단 복구

성공한 작업은 Asset 행을 게시한 뒤 원본을 삭제한다. 실패한 작업은 실패 정리 중 원본을 삭제한다. 두 경우 모두 최종 진행 상태를 기록하기 전에 삭제를 시도하며, Storage 삭제 오류가 나면 작업 ID와 버킷 이름을 기록하고 기존 작업 결과를 유지한다. 요청 형식 오류로 안전한 원본 경로를 계산할 수 없는 경우와 삭제에 실패한 원본은 백엔드 정리 작업에서 처리한다.

Redis 상태 키 `pocketverse:gpu-worker`의 TTL은 30초다. 작업기는 RQ의 `started` 전환 전에 `busy`와 `currentJobId`를 기록하고, RQ 처리가 끝나면 `ready`로 돌아간다. 게시 직전에 키 소유권을 확인할 수 없으면 작업을 `WORKER_LOST`로 실패 처리하고 종료한다.

비정상 종료 뒤에는 이전 키의 TTL이 끝날 때까지 기다린 뒤 작업기를 시작한다. 새 작업기는 lease를 얻은 다음 이 큐의 `started` 작업을 `WORKER_LOST`로 실패 확정한다. 이때 중단된 요청의 원본과 `{DATA}/gpu-staging/` 아래 남은 폴더를 정리한 뒤 대기 작업을 처리한다. 중단된 작업은 새 사진 업로드로 다시 요청할 수 있다.

## 문제 해결

| 증상 | 확인할 항목 |
| --- | --- |
| Redis에 접속할 수 없음 | `docker compose -f 'infra/docker-compose.yml' ps`와 `POCKETVERSE_REDIS_URL`을 확인한다. |
| 상태 키를 다른 워커가 소유함 | 기존 워커를 Ctrl+C로 종료한다. 비정상 종료였다면 키의 30초 TTL이 끝난 뒤 시작한다. |
| `MODEL_UNAVAILABLE` | 시작 콘솔의 예외, CUDA 인식 여부, Hugging Face 캐시 경로와 캐시 내 가중치를 확인한다. 오류 상태 키는 30초 유지된다. |
| `GPU_OOM` | 다른 GPU 작업의 메모리 사용량을 확인한다. 상주 모델의 메모리 부담이 크면 `POCKETVERSE_GPU_LOW_VRAM=1`로 다시 시작한다. |
| `JOB_TIMEOUT` | 백엔드의 `POCKETVERSE_JOB_TIMEOUT_S`와 워커 로그를 확인한다. Windows의 RQ 타이머 예외는 실행 스레드가 Python으로 제어를 돌려받을 때 전달된다. |
| `INPUT_INVALID` | 요청 v2와 `uploads/{ownerId}/{jobId}/original.{inputExt}`의 원본을 확인한다. |

## 검증

```powershell
& './.venv/Scripts/python.exe' -m pytest -c 'gpu_worker/pyproject.toml' 'gpu_worker/tests'
& './.venv/Scripts/python.exe' -m pytest -c 'gpu_worker/pyproject.toml' -m gpu 'gpu_worker/tests/test_worker_gpu.py'
& './.venv/Scripts/python.exe' -m pytest -s -c 'gpu_worker/pyproject.toml' -m gpu 'gpu_worker/tests/test_worker_interruption_gpu.py'
```

CPU 테스트는 가짜 저장 계층과 fakeredis를 사용해 원본 삭제, 상태 전환 순서, 중단 복구와 게시 전 lease 확인을 검증한다. GPU 통합 테스트는 마이그레이션이 적용된 Supabase와 Phase 1 GPU 잠금, 로컬 Docker Redis의 테스트 DB 15를 사용한다. 별도 Redis 테스트 DB는 `POCKETVERSE_GPU_TEST_REDIS_URL`로 지정한다. 실행별로 `{DATA}/phase5/gpu/run-*/`에 측정 JSON과 GPU 로그 및 실제 생성물을 보관한다. 중단 테스트는 실제 작업기를 샘플링 중 강제 종료하고 같은 테스트 큐에서 재시작한다. 프로세스 로그와 복구 시각, Redis·Storage 조회 결과는 `{DATA}/phase5/gpu/interruption-*/`에 저장한다.

VRAM 비교는 저장소 루트에서 아래 명령으로 실행한다. 실제 Idol Medium 생성을 각 조건에서 네 번 실행하고 가짜 저장 계층을 사용한다. 측정 JSON과 로그는 `{DATA}/phase4/gpu/vram-*/`에 저장한다.

```powershell
$env:PYTHONPATH = (Get-Location).Path
& './.venv/Scripts/python.exe' -u 'gpu_worker/scripts/benchmark_vram.py'
```
