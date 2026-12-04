# Phase 5 GPU 작업기 검증

2026-12-04, Windows 11, Python 3.11.9, RTX 5060 8 GB(드라이버 621.24), PyTorch 2.9.1+cu128, Idol SDK `52e558a`, Redis 7.4.12. GPU 검증은 공용 `{DATA}/locks/gpu-benchmark` 잠금을 얻고 실행했다. 실제 스택 검증에 기존 로컬 Supabase와 Compose Redis 테스트 DB 15를 사용했다.

## 1. 완료 기준

| 기준 | 결과 |
| --- | --- |
| CPU 전체와 신규 테스트 | 68개 통과. Phase 4 기준 59개에 원본 삭제 실패 4개, RQ 상태 전환 순서 2개, 재시작 복구 2개, lease 상실 1개를 더했다. |
| 실제 스택 GPU와 Storage 원본 삭제 | 4개 통과. 성공 6건과 실패 2건을 처리한 뒤 테스트 소유자의 `uploads` 목록이 비었다. |
| 실제 샘플링 중 강제 종료 및 재시작 | 통과. 상태 키는 28.438초 만에 만료됐다. 재시작 시 `WORKER_LOST`를 기록했고 원본과 staging을 지웠다. 대기 작업이 완료됐고 고아 게시 파일은 0개였다. |
| Phase 1 GPU 회귀 | 재실행에서 4개 모두 통과했다. |
| README와 커밋 | README에 원본 삭제, 재시작 복구, 중단 테스트 명령을 추가했다. |

## 2. 변경 파일과 커밋

- `gpu_worker/src/gpu_worker/jobs.py`, `status.py`, `worker.py`에 원본 삭제, lease 검증, RQ 재시작 복구를 연결했다.
- `gpu_worker/tests/test_worker_cpu.py`, `test_worker_gpu.py`, `test_worker_interruption_gpu.py`에 CPU 및 실제 스택 검증을 추가했다.
- `gpu_worker/scripts/benchmark_vram.py`에 기존 VRAM 스크립트가 사용하는 상태 lease를 전달했다.
- `gpu_worker/README.md`와 이 보고서에 재현 절차와 결과를 기록했다.

브랜치는 `taehoon1223/phase5-gpu`다.

| 커밋 | 메시지 |
| --- | --- |
| `2f86c17` | `gpu: clean originals and recover lost worker jobs` |
| `585c153` | `gpu: cover timeouts during original deletion` |

## 3. 실행 명령과 결과

저장소 루트에서 실행했다. 검증 원본은 `D:\Side_project\PocketVerse\.data\phase5\gpu\` 아래에 있다. 워크트리의 Git 제외 `.venv`에서 Phase 2·4에 설치된 의존성을 재사용했다. Phase 5의 작업기와 AI 코드는 이 워크트리에서 로드했다. GPU 명령에 `CC`로 기존 Triton의 `runtime/tcc/tcc.exe`를 지정하고, 실제 스택 및 재시도 명령에는 `OMP_NUM_THREADS=2`, `MKL_NUM_THREADS=2`, `TORCHINDUCTOR_COMPILE_THREADS=1`을 설정했다.

```powershell
$data = 'D:/Side_project/PocketVerse/.data/phase5/gpu'
$env:PYTHONPATH = (Get-Location).Path
& './.venv/Scripts/python.exe' -m pytest -c 'gpu_worker/pyproject.toml' 'gpu_worker/tests' 'ai/tests' --basetemp "$data/cpu-tmp"
& './.venv/Scripts/python.exe' -u -m pytest -s -v -o log_cli=true -c 'gpu_worker/pyproject.toml' -m gpu 'gpu_worker/tests/test_worker_gpu.py' --basetemp "$data/stack-tmp"
& './.venv/Scripts/python.exe' -u -m pytest -s -v -c 'gpu_worker/pyproject.toml' -m gpu 'gpu_worker/tests/test_worker_interruption_gpu.py' --basetemp "$data/interruption-tmp"
& './.venv/Scripts/python.exe' -u "$data/phase1-regression.py"
```

| 검증 | 결과 | 원본 |
| --- | --- | --- |
| CPU 전체 | 68 통과, GPU 9개 제외, 14.52초 | `cpu-final.log` |
| GPU 작업기 실제 스택 회귀 | 4 통과, 596.82초 | `stack-pytest.log`, `run-d401270a/measurements.json`, `run-d401270a/worker-nvidia-smi.log` |
| GPU 작업기 강제 종료 | 1 통과, 335.26초 | `interruption-pytest.log`, `interruption-d55fc060/` |
| Phase 1 GPU 최초 실행 | 1 통과, 3 설정 오류, CPU 24개 제외, 83.23초 | `phase1-pytest.log` |
| Phase 1 GPU 재실행 | 4 통과, CPU 24개 제외, 634.98초 | `phase1-retry.log`, `phase1-regression-nvidia-smi.log` |

Phase 1 최초 실행에서 DINOv3 가중치를 열 때 Windows 오류 1455가 발생했다. 설치된 Transformers 5.18.0의 `transformers/modeling_utils.py`에서 `safe_open`을 호출할 때 페이징 파일 크기 오류가 반환됐다. 같은 명령에 위 스레드 설정을 적용해 다시 실행했다. 실제 생성, 래퍼와 SDK 직접 결과 비교, 동일 runner의 OOM 복구, CUDA 할당기 OOM까지 4개가 통과했다.

### 실제 Supabase

모델을 한 번 로드하는 데 91.904초가 걸렸다. 최종 Storage 목록 조회에서 게시 파일 30개와 업로드 원본 0개를 확인했다. `measurements.json`에 테스트 정리 전에 조회한 `objectKeys`와 `uploadsAfterJobs: []`가 있다.

4개 스택 회귀를 실행한 뒤 원본 삭제 호출 자체에서 타임아웃이 난 경우에도 작업 결과를 유지하도록 보완했고, 최종 성공 기록 직전 lease 확인을 추가했다. 최종 코드의 CPU 테스트와 강제 종료 테스트에서 이 변경을 포함한 작업기 경로를 실행했다.

| 작업 | RQ 실행 시간 | 결과 |
| --- | ---: | --- |
| 첫 Low | 109.790초 | 게시 |
| Medium `fig-explorer` | 69.800초 | 게시 |
| Medium `food-donut` | 71.892초 | 게시 |
| Medium `obj-stand-mixer` | 76.073초 | 게시 |
| CUDA 할당 한도 초과 | 0.047초 | `GPU_OOM` |
| OOM 직후 Medium | 72.181초 | 같은 PID에서 게시 |
| 3초 RQ 타임아웃 | 3.720초 | `JOB_TIMEOUT` |
| 타임아웃 직후 Medium | 94.393초 | 같은 PID에서 게시 |

### 작업기 강제 종료와 재시작

백엔드 없이 Redis와 Supabase에서 직접 관측했다. Medium 작업을 샘플링 단계까지 실행한 뒤 Windows `taskkill /T /F`로 작업기 프로세스 트리를 강제 종료했다. Low 작업 한 건을 같은 큐에 대기시켰다. 첫 작업기 PID는 49960이다. 시간은 UTC로 기록했다.

| 시각 (UTC) | 관측 |
| --- | --- |
| 04:29:02.108 | 작업 2건을 큐에 넣었다. Storage에 원본 2개가 있었다. |
| 04:30:53.495 | Medium은 `started`와 `sampling`(진행률 2%)이었다. 상태 키는 `busy`와 해당 작업 ID를 가리켰다. staging 폴더 1개가 있었고 게시 파일 및 Asset 행은 0개였다. |
| 04:30:53.929 | 강제 종료를 확인했다. 상태 키의 남은 TTL은 28,351ms였다. |
| 04:31:22.358 | 종료 28.438초 뒤 상태 키가 사라졌다. 중단 작업은 Redis에서 여전히 `started`, 대기 작업은 `queued`였다. |
| 04:31:27.932 | 재시작 후 중단 작업이 `failed`였고 `meta.pocketverse.error.code`는 `WORKER_LOST`였다. staging 폴더는 0개였고 대기 작업의 원본만 남았다. 게시 파일 및 Asset 행은 0개였다. |
| 04:33:02.137 | 재시작한 작업기 PID 31100이 Low 작업을 받았다. |
| 04:34:28.840 | Low 작업이 `finished`였고 원본과 staging은 0개였다. Low Asset의 행 1개와 게시 파일 5개가 있었으며 고아 게시 파일은 0개였다. |

원본은 `interruption-d55fc060/interruption.json`, `first-worker.log`, `restarted-worker.log`, `interruption-nvidia-smi.log`에 있다.

작업기용 `.env`가 Git에서 제외되는 것을 확인했다. 검증 로그와 JSON 13개에서 서비스 역할 키, DB 접속 문자열, DB 암호가 발견되지 않았다. 검색 개수는 `credential-scan.json`에 기록했다.

## 4. 설치 소스와 한계

| 구성 | 확인한 출처 |
| --- | --- |
| RQ 3.0.1 실행 순서 | `rq/worker/worker_classes.py`의 `SimpleWorker.execute_job`은 실행 등록 뒤 `perform_job`을 호출한다. `rq/worker/base.py`의 `perform_job`은 `prepare_job_execution`에서 `Job.prepare_for_execution`을 호출한 뒤 사용자 함수를 실행한다. `rq/job.py`에서 `STARTED` Redis 쓰기와 메타 저장을 확인했다. RQ가 성공 또는 실패 처리에서 Redis 트랜잭션을 실행한 뒤 `execute_job`으로 돌아오는 순서를 CPU 테스트로 확인했다. |
| RQ 3.0.1 복구 | `rq/registry.py`에서 `StartedJobRegistry.get_job_and_execution_ids(cleanup=False)`와 `cleanup`의 실패 처리 흐름을 확인했다. `rq/job_lifecycle.py`의 `record_job_failure`는 RQ 자체 정리에서도 사용하는 실패 확정 함수다. `rq/job.py`의 `Job.save`와 `rq/executions.py`의 `Execution.delete`를 사용해 메타, 실패 결과, 실행 제거를 같은 Redis 트랜잭션으로 기록했다. |
| Redis 클라이언트 8.2.0 | `redis/client.py`의 `Redis.transaction`에서 `WATCH` 재시도와 콜백 반환값 전달을 확인했다. 기존 lease 갱신을 게시 직전 소유권 확인에 재사용했다. |
| Supabase Storage | Phase 4에서 확인한 `SupabaseStorage.remove`를 사용했다. 테스트 소유자의 목록은 실제 `storage.objects`에서 조회했다. |

기존 하트비트는 상태 키가 만료되거나 소유자가 바뀌면 스레드만 끝냈다. 현재는 소유권 상실을 공유하고, 게시 시점에 다시 확인하며, RQ 실패 처리가 끝나면 작업기를 종료한다. Storage와 Postgres는 독립된 서비스라서 게시 요청이 진행 중일 때 프로세스가 종료되면 일부 객체가 남을 수 있다. Phase 5 백엔드 정리 작업이 고아 객체를 처리한다.

## 5. Coordinator 확인 사항

백엔드 `GET /generations/{jobId}`의 중단 판정은 P5-INT에서 검증한다.
