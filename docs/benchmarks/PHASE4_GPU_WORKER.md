# Phase 4 GPU 작업기 검증

2026-12-03, Windows 11, Python 3.11.9, NVIDIA GeForce RTX 5060 8 GB, 드라이버 621.24, PyTorch 2.9.1+cu128. 검증에는 통합 브랜치 `integration/phase4`의 스택과 마이그레이션 `2502eca`를 사용했다.

## 1. 완료 기준

| 항목 | 결과 |
| --- | --- |
| 요청 v2, Storage·DB 게시, 실패 정리 | CPU 통과. 키 계산, 잘못된 요청, 원본 없음, 업로드 일부 실패, DB 거절, 커밋 응답 유실, 최종 Redis 기록 실패를 검증했다. |
| 실제 스택에서 생성·게시·복구 | 통과. 실제 생성 6건에서 Storage 30개 파일, DB 행 6개, PLY SHA-256을 확인했다. OOM·타임아웃 후 같은 PID에서 복구했다. |
| 캐시 반납 측정표와 기본값 | 통과. 세 번째 Medium 작업 뒤 2,146 MiB가 줄어 기본값을 반납으로 정했다. |
| 보고서와 커밋 | 달성. 작업 브랜치에 구현, 설정 결정, 검증 보고서를 커밋했다. |

## 2. 변경 파일

- `gpu_worker/src/gpu_worker/jobs.py`와 `worker.py`에서 요청 v2, 진행률, 게시와 보상 삭제를 연결했다.
- `gpu_worker/src/gpu_worker/persistence.py`에서 Storage HTTP와 직접 Postgres 구현을 추가했다.
- `gpu_worker/pyproject.toml`, `setup.ps1`, `README.md`에서 설치·설정·검증 절차를 갱신했다.
- `gpu_worker/tests/test_worker_cpu.py`, `test_persistence.py`, `test_worker_gpu.py`에서 단위·통합 검증을 제공한다.
- `gpu_worker/scripts/benchmark_vram.py`에서 두 프로세스로 CUDA 캐시 반납을 비교한다.
- 이 보고서에 실행 결과와 원본 경로를 기록했다.

## 3. 브랜치와 커밋

작업 브랜치는 `taehoon1223/phase4-gpu`다.

| 커밋 | 메시지 |
| --- | --- |
| `af9cdf5` | `gpu: publish v2 jobs to Supabase Storage and Postgres` |
| `65958de` | `Merge branch 'integration/phase4' into taehoon1223/phase4-gpu` |
| `4b8ee24` | `gpu: align with local Supabase service role and settings` |
| `f09497c` | `gpu: release unused CUDA cache by default` |

## 4. 명령과 테스트 결과

저장소 루트에서 실행했다. 모든 측정 원본은 `D:\Side_project\PocketVerse\.data\phase4\gpu\` 아래에 있다.

```powershell
$data = 'D:/Side_project/PocketVerse/.data/phase4/gpu'
& './.venv/Scripts/python.exe' -m pytest -c 'gpu_worker/pyproject.toml' 'gpu_worker/tests' 'ai/tests' --basetemp "$data/cpu-tmp"
& './.venv/Scripts/python.exe' -m pytest -o log_cli=true -s -v -c 'gpu_worker/pyproject.toml' -m gpu 'gpu_worker/tests/test_worker_gpu.py' --basetemp "$data/stack-gpu-tmp"
& './.venv/Scripts/python.exe' -u "$data/phase1-gpu-regression.py"
$env:PYTHONPATH = (Get-Location).Path
& './.venv/Scripts/python.exe' -u 'gpu_worker/scripts/benchmark_vram.py'
```

| 검증 | 결과 | 원본 |
| --- | --- | --- |
| Phase 1·2 CPU 회귀 및 Phase 4 CPU | 59 통과, GPU 8개 제외 | `cpu-pytest.log` |
| 실제 Supabase와 Phase 2 워커 GPU 회귀 | 4 통과, 533.21초 | `stack-gpu-final.log` |
| Phase 1 AI GPU 회귀 | 4 통과, CPU 24개 제외, 614.98초 | `phase1-gpu-pytest.log`, `phase1-regression-nvidia-smi.log` |
| 패키징 | 워커 wheel 빌드 성공. 요청 v2와 Asset 스키마가 모두 포함됐다. | `wheel-build.log` |

테스트용 venv에서 Phase 2의 기존 Torch 패키지를 재사용했다. 이 구성에서는 Triton이 현재 venv의 설치 경로에서 TinyCC를 찾기 때문에 캐시 비교 첫 실행이 첫 작업의 `InductorError`로 종료됐다. 기존 설치의 `triton/runtime/tcc/tcc.exe`를 `CC`로 지정해 재실행했다. 첫 원본은 `vram-3896cd1b/release-0.log`에 있다.

### 실제 스택 결과

서비스 역할로 원본을 올리고 실제 Redis 7.4.12의 테스트 DB 15에 요청 v2를 넣었다. 작업기는 PID 57340에서 모델을 한 번(98.51초) 로드했다. CUDA 캐시 반납 기본값을 적용했다.

| 작업 | RQ 실행 시간 | 결과 |
| --- | ---: | --- |
| 첫 Low | 78.923초 | 게시 |
| Medium `fig-explorer` | 69.118초 | 게시 |
| Medium `food-donut` | 69.099초 | 게시 |
| Medium `obj-stand-mixer` | 69.187초 | 게시 |
| CUDA 할당 한도 초과 | 0.036초 | `GPU_OOM` |
| OOM 직후 Medium | 69.429초 | 같은 PID에서 게시 |
| 3초 RQ 타임아웃 | 3.653초 | 샘플링 중 `JOB_TIMEOUT` |
| 타임아웃 직후 Medium | 69.271초 | 같은 PID에서 게시 |

성공한 여섯 Asset의 다섯 파일을 모두 Storage HTTP로 받아 확인했다. PLY SHA-256과 `meta.json`이 일치했고, DB의 소유자·목록용 열·JSONB가 각 메타데이터와 일치했다. 실패 작업이 남긴 게시 파일·행과 staging 파일은 0개였다. 진행률 저장 호출의 가장 짧은 간격은 이전 쓰기 완료 시점부터 1.217초였다.

원본은 `run-e72fc8b4/measurements.json`, `worker-nvidia-smi.log`, `downloaded/`에 있다. 테스트 종료 뒤 대상 사용자의 Auth·프로필·Asset 행 및 Storage 객체, Redis 테스트 큐와 상태 키가 모두 0개였다. 실제 스택 로그에서 서비스 역할 키와 DB 접속 문자열 및 암호가 발견되지 않았다. 조회 및 검사 결과는 `stack-cleanup.json`에 있다.

## 5. CUDA 캐시 반납 측정

공용 GPU 잠금을 두 조건이 끝날 때까지 보유했다. 조건별 프로세스에서 모델을 한 번 로드한 뒤 동일한 입력 `fig-explorer.png`, Synthetic Medium, 시드 42, 50스텝을 사용했다. 최적화를 켰고, GPU에 모델을 상주시켰으며 프로세스 할당자 상한을 0.78로 지정했다. 두 조건 모두 실제 Idol을 사용했다. 저장 계층과 Redis는 가짜 구현을 썼다.

매 작업 종료 후 다음 작업을 큐에 넣기 전에 워커의 `ready`와 빈 큐를 확인했다. 약 1초 간격으로 `nvidia-smi --id=0 --query-gpu=memory.used --format=csv,noheader,nounits` 세 표본을 기록했다. 전용 VRAM은 장치 전체 사용량으로 데스크톱도 포함한다. 세 번째 생성 직후의 표본과 네 번째 작업의 RQ 실행 시간을 기본값 결정에 사용한다. RQ 실행 시간에는 캐시 반환과 최종 진행률 기록이 포함된다.

| 캐시 조건 | 시작 전용 MiB | 모델 로드 직후 MiB | 1회 뒤 전용 MiB | 2회 뒤 전용 MiB | 3회 뒤 전용 MiB | 4번째 작업 시간 |
| --- | ---: | ---: | --- | --- | --- | ---: |
| 유지 | 1,434 | 5,111 | 7,426 / 7,415 / 7,407 | 7,403 / 7,403 / 7,401 | 7,395 / 7,395 / 7,395 | 70.44초 |
| 반납 | 1,339 | 5,173 | 5,400 / 5,400 / 5,400 | 5,256 / 5,329 / 5,325 | 5,249 / 5,249 / 5,249 | 69.38초 |

세 번째 작업 뒤 전용 VRAM은 2,146 MiB(29.0%) 감소했다. PyTorch의 유휴 예약 메모리는 5,922 MiB에서 3,732 MiB로 줄었고, 할당 중인 메모리는 두 조건 모두 3,529 MiB였다. 관측한 네 번째 작업에서는 시간 증가가 없었다. 조건당 프로세스 한 개를 순서대로 실행했고 두 번째 조건은 앞서 생성된 컴파일 캐시를 사용했다. 네 번째 작업의 시간 차이로 성능 향상을 단정하기는 어렵다.

성공한 작업 뒤 미사용 캐시를 반납하도록 기본값을 바꿨다. `POCKETVERSE_GPU_RELEASE_CUDA_CACHE=0`으로 끌 수 있다. OOM·타임아웃 복구에서는 설정과 관계없이 CUDA 캐시를 비운다. 원본은 `vram-1b64625e/release-0.json`, `release-1.json`, 각 실행 로그와 `vram-nvidia-smi.log`에 있다.

## 6. 의존성 확인과 알려진 한계

| 구성 | 확인한 API와 출처 |
| --- | --- |
| CPython 3.11.9 | 설치의 `Lib/http/client.py`에서 `HTTPConnection.request`, `getresponse`, `HTTPResponse.read`를 확인했다. Storage HTTP용 의존성을 추가하지 않았다. |
| Supabase Storage v1.84.19 | 컨테이너 버전을 확인했다. 사설 다운로드, 원시 요청 본문 업로드, `prefixes` 배열을 받는 일괄 삭제 경로를 확인했다. [GET 경로](https://github.com/supabase/storage/blob/v1.84.19/src/http/routes/object/getObject.ts), [POST 경로](https://github.com/supabase/storage/blob/v1.84.19/src/http/routes/object/createObject.ts), [DELETE 경로](https://github.com/supabase/storage/blob/v1.84.19/src/http/routes/object/deleteObjects.ts) |
| Psycopg와 psycopg-binary 3.3.4 | `.venv/Lib/site-packages/psycopg/connection.py`에서 `connect`, 연결 컨텍스트의 커밋·롤백, `execute`를 확인했다. `psycopg/types/json.py`에서 `Jsonb`를 확인했다. |
| Postgres 17.11 | 게시와 보상 삭제는 `SET LOCAL ROLE service_role`을 적용한다. 커밋 응답이 유실됐을 때 같은 Asset의 보상 삭제가 삽입 트랜잭션을 기다리도록 `pg_advisory_xact_lock`을 사용한다. [롤 전환](https://www.postgresql.org/docs/17/sql-set-role.html), [트랜잭션 잠금](https://www.postgresql.org/docs/17/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS) |
| GoTrue v2.197.0 | 실제 스택 검증에서 관리자 사용자 생성·삭제를 사용한다. [Supabase Auth 서버 API](https://supabase.com/docs/reference/self-hosting-auth) |
| RQ 3.0.1 | 설치의 `rq/worker/base.py`에서 `log_job_description=False`와 `perform_job`, `rq/job.py`에서 `Job.delete`를 확인했다. |
| PyTorch 2.9.1+cu128 | 설치의 `torch/cuda/__init__.py`와 `torch/cuda/memory.py`에서 `synchronize`, `is_initialized`와 `empty_cache`를 확인했다. |

Storage와 Postgres 사이에는 공동 트랜잭션이 없다. 게시 실패 시 파일 삭제를 한 번 재시도한다. DB 커밋 여부가 불명확하면 DB 행 삭제를 확인한 뒤 파일을 삭제한다. 저장소 장애가 지속되거나 작업기가 강제 종료되면 정리가 남을 수 있다. `test_worker_failure_logs_exclude_credentials`에서 DB 보상 삭제를 계속 실패시키면 민감값 없이 남는 Asset ID 로그를 재현할 수 있다.

## 7. Coordinator 확인 사항

로컬 스택은 Coordinator가 제공한 설정으로 이용했다. 이 워크트리의 루트 `.env`에 작업기용 환경 변수만 복사했고 Git 제외를 확인했다. 검증을 마치기 위해 추가로 필요한 Coordinator 결정은 없다.
