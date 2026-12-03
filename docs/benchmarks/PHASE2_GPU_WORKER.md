# Phase 2 GPU Worker 검증 및 벤치마크

2026-12-03, Windows 11 빌드 26200, Python 3.11.9, RTX 5060 8 GB, NVIDIA 621.24 WDDM, PyTorch 2.9.1+cu128, Triton Windows 3.5.1.post24. Redis 서버는 Docker `redis:7`의 7.4.12, 클라이언트는 `rq==3.0.1`과 `redis==8.2.0`을 사용했다.

## 완료 기준

| 항목 | 결과 |
| --- | --- |
| (a) JSONSerializer와 문자열 경로로 넣은 작업 소비 | 통과, JSON 딕셔너리 결과 일치 |
| (b) `job.meta`와 `save_meta()` | 통과, 별도 Redis 클라이언트에서 값 확인 |
| (c) 1초 `job_timeout` | 통과, 작업에서 `TimerDeathPenalty`의 `JobTimeoutException`을 잡았고 RQ에서 `failed` 확인 |
| (d) 같은 워커가 다음 작업 처리 | 통과, PID 18712 유지 |
| (e) Ctrl+C | 통과, Windows `CTRL_C_EVENT`를 받은 워커가 진행 중 작업을 완료하고 코드 0으로 종료 |
| CPU 테스트 | 18 통과, GPU 4개 제외. Phase 1 CPU 회귀 테스트 24 통과, GPU 4개 제외 |
| GPU 테스트 | 4 통과, `4 passed in 614.54s`. 워커 PID 50796에서 실제 생성 6건, 실패 주입 2건, 모델 로드 1회 |
| 측정표 및 원본 | 콜드 1건과 Medium 웜 3건을 실측. 단계별 시간, 피크 VRAM 및 Redis 진행률 간격을 원본 JSON에 저장 |
| 커밋 | 작업 브랜치에 구현과 검증 보고서를 각각 커밋 |

0단계 스크립트와 로그는 `D:\Side_project\PocketVerse\.data\phase2\gpu\rq_probe.py`와 `rq-probe-verified.log`에 있다. 별도 유휴 테스트에서는 시작 1초 뒤에 Ctrl+C 이벤트를 보냈고, 워커는 시작 후 4.84초에 상태 키를 지우고 종료했다. 재현 스크립트와 결과는 `worker_idle_probe.py`와 `worker_idle_probe.log`에 있다.

`start.ps1`로 실행한 별도 프로세스가 기존 상태 키를 발견하고 코드 1로 종료하는 것도 Docker Redis DB 14에서 확인했다. `worker_start_probe.py`와 `worker-start-probe.log`에 결과를 남겼다.

## 실행 명령과 원본

저장소 루트에서 실행했다.

```powershell
& './gpu_worker/setup.ps1'
& './.venv/Scripts/python.exe' -m pytest -c 'gpu_worker/pyproject.toml' 'gpu_worker/tests'
& './.venv/Scripts/python.exe' -m pytest -c 'ai/pyproject.toml' 'ai/tests'
& './.venv/Scripts/python.exe' -m pytest -o log_cli=true -s -v -c 'gpu_worker/pyproject.toml' -m gpu 'gpu_worker/tests/test_worker_gpu.py'
```

`D:\Side_project\PocketVerse\.data\phase2\gpu\` 아래에 `setup-console.log`, `setup-install.log`, `cpu-pytest.log`, `phase1-cpu-pytest.log`, `gpu-pytest-final.log`를 보관했다. GPU 테스트는 Phase 1과 같은 잠금을 잡고 Docker Redis DB 15에서 백엔드와 동일한 큐 이름, 직렬화기, 함수 경로, 인자 형식으로 작업을 넣었다. GPU 시작·종료 스냅샷과 작업 원본은 `run-e21c2aee\worker-nvidia-smi.log` 및 `run-e21c2aee\measurements.json`에 있다.

## Worker 경로 실측

기존 Hugging Face 캐시에서 모델을 로드하는 데 **104.07초**가 걸렸다. 최적화 활성화, 상주 모드, 메모리 상한 0.78, 50스텝, 시드 42를 사용했다. 시작 시 NVIDIA 전용 GPU 사용량은 1,506/8,151 MiB였다. 첫 작업은 비어 있는 TorchInductor·Triton 캐시에서 시작했다.

| 작업 | 품질 | RQ 실행 (초) | 전처리 / 인코딩 / 샘플링 / 디코딩 / 저장 (초) | 피크 allocated / reserved (MiB) |
| --- | --- | ---: | --- | ---: |
| 첫 작업 `fig-explorer`, 컴파일 포함 | Low | 111.23 | 3.00 / 1.45 / 100.04 / 5.71 / 0.61 | 5,103.8 / 5,946 |
| 웜 `fig-explorer` | Medium | 69.80 | 0.29 / 0.64 / 67.62 / 0.27 / 0.94 | 5,103.8 / 5,922 |
| 웜 `food-donut` | Medium | 70.03 | 0.30 / 0.64 / 67.81 / 0.27 / 0.95 | 5,103.8 / 5,922 |
| 웜 `obj-stand-mixer` | Medium | 74.70 | 0.33 / 0.64 / 72.17 / 0.35 / 1.16 | 5,103.8 / 5,922 |
| **웜 3건 중앙값** | **Medium** | **70.03** | **0.30 / 0.64 / 67.81 / 0.27 / 0.95** | **5,103.8 / 5,922** |
| OOM 직후 `fig-explorer` | Medium | 73.21 | 0.30 / 0.81 / 70.72 / 0.32 / 1.00 | 5,103.8 / 5,962 |
| 타임아웃 직후 `fig-explorer` | Medium | 73.35 | 0.30 / 0.77 / 71.00 / 0.28 / 0.96 | 5,103.8 / 5,962 |

RQ 실행 시간은 작업 시작부터 종료까지이며 대기열 시간은 제외한다. 단계별 값은 작업 안에서 `IdolRunner`가 CUDA 동기화와 함께 측정한 시간이다. 썸네일 생성, 폴더 게시 및 최종 Redis 기록은 RQ 실행 시간에 포함된다. 웜 세 건의 피크 열은 최댓값이다.

Medium 웜 RQ 중앙값은 Phase 1의 동일 설정 직접 실행 70.18초보다 **0.15초(0.21%) 짧았다**. 샘플링 단계 중앙값은 RQ 실행 중앙값의 96.8%였다. Phase 1 측정의 시작 VRAM 사용량은 810 MiB였다. [Phase 1 AI 벤치마크 §10](PHASE1_AI_BENCHMARK.md)

실제 CUDA 할당 실패는 `GPU_OOM`으로 기록됐고 0.028초에 종료됐다. 샘플링 중 3초 제한에 걸린 작업은 `JobTimeoutException`을 다시 던져 3.784초에 `failed`로 종료됐으며 `JOB_TIMEOUT`을 기록했다. 두 작업 모두 staging을 정리했고 같은 PID에서 바로 후속 생성을 완료했다. 성공한 자산 6건 모두 파일 5개, 원본 PLY의 SHA-256, 256×256 WebP, `meta.json` 스키마 및 normalization v2를 확인했다.

## 샘플링 진행률의 근거

설치한 `idol-sdk` 커밋 `52e558a`의 `idol/sampler.py` 15–17행은 denoiser 호출을 정의하고, 22–32행은 Euler 스텝마다 호출한다. `batch_cfg=True`이면 24–27행에서 배치 forward를 한 번 호출한다. `batch_cfg=False`이며 CFG가 켜져 있으면 29–31행에서 조건부·무조건부 forward를 두 번 호출한다. 워커는 한 스텝에 해당하는 호출들이 반환됐을 때 샘플링 구간의 진행률을 올린다. Redis 저장은 작업별 초당 한 번으로 제한하므로 같은 1초 안에 지나간 중간 값은 합쳐서 보고한다. 완료와 오류도 직전 저장이 끝난 뒤 1초 간격을 둔다.

최종 실행에서는 한 Redis 저장이 끝난 뒤 다음 저장을 요청할 때까지의 고해상도 간격을 측정했다. 작업 내 전체 간격의 최소/중앙/최대는 **1.002 / 1.364 / 31.893초**였다. 가장 긴 간격은 첫 작업의 컴파일 구간에서 나왔다. Medium 웜 세 건의 샘플링 `updatedAt` 간격은 **1.330 / 1.347 / 1.708초**였다. 초기 실행에서 일부 간격이 1초보다 짧아 저장 완료 시점부터 재도록 수정하고 최종 GPU 검증을 다시 실행했다. 초기 원본은 `run-3ae33b4a\measurements.json`이다.

## 버전 확인 경로

| 패키지 | 로컬 확인 경로와 사용한 API |
| --- | --- |
| RQ 3.0.1 | `.venv/Lib/site-packages/rq/worker/worker_classes.py`의 `SimpleWorker`, `worker/base.py`의 `worker_ttl`·dequeue·종료·타이머 호출, `queue.py`의 `parse_args`, `job.py`의 `save_meta`, `serializers.py`의 `JSONSerializer`, `timeouts.py`의 `TimerDeathPenalty` |
| redis-py 8.2.0 | `.venv/Lib/site-packages/redis/client.py`의 `from_url`과 `transaction`, `commands/core.py`의 `set` |
| Idol SDK 0.1.0, `52e558a` | `.venv/Lib/site-packages/idol/sampler.py` 및 가중치 디렉터리의 `idol-sdk-reference/idol/sampler.py` |
| PyTorch 2.9.1+cu128, Pillow 12.2.0 | `.venv/Lib/site-packages/torch/cuda/memory.py`의 메모리 상한과 캐시 정리, `PIL/ImageOps.py`의 `pad` |

## 알려진 조건

- Windows CPU 확장이나 CUDA 호출이 돌아오는 시점에 RQ 타이머의 비동기 예외가 Python에 전달된다. GPU 테스트의 `job_timeout=3` 작업으로 재현할 수 있다.
- 현재 워크트리에는 백엔드의 Compose 파일이 없어 임시 컨테이너 `pocketverse-p2-redis`를 `127.0.0.1:6379`에 띄웠다. Redis 데이터는 `D:\Side_project\PocketVerse\.data\redis\`에 있다.

## Coordinator 결정 사항

통합용 Compose를 띄울 때 현재 Redis를 사용하는 테스트 작업과 임시 컨테이너의 교체 시점을 맞춘다.

## 변경 범위와 커밋

브랜치는 `taehoon1223/phase2-gpu`다. 구현은 `7a1cf5f593665ae96a53e37af60dfb5b1a3e7162` (`gpu: add Windows RQ worker for Idol generation`)에 있다.

- `ai/src/pocketverse_ai/runner.py`에 샘플링 스텝 콜백을 추가했다.
- `gpu_worker/src/gpu_worker/`에 계약 검증, 작업 함수, 상태 갱신, RQ 워커를 추가했다.
- `gpu_worker/pyproject.toml`, `setup.ps1`, `start.ps1`, `README.md`에 Windows 설치·실행 방법을 추가했다.
- `gpu_worker/tests/test_worker_cpu.py`, `test_worker_gpu.py`에 테스트를 추가했다.
- `docs/benchmarks/PHASE2_GPU_WORKER.md`에 검증 결과와 측정값을 기록했다.
