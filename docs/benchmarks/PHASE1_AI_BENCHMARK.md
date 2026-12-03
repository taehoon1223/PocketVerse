# P1-AI Windows 환경 검증 및 Idol 벤치마크

2026-12-02~03 KST · RTX 5060 8 GB에서 세 입력의 **Ultra(262,144 Gaussian)** 생성을 확인했다. 기본 프리셋은 **Medium**, 실행 설정은 **`optimize=True`, `low_vram=False`, CUDA 할당 상한 `0.78`**을 권장한다. 이 구성에서 Medium 웜 실행 중앙값은 **70.18초**였다.

최초 환경 검사에서 DINOv3는 HTTP 403을 반환했고 CLI는 `MODEL_UNAVAILABLE`로 종료했다. 이후 승인을 받아 실제 추론을 실행했다. [DINOv3 모델](https://huggingface.co/facebook/dinov3-vith16plus-pretrain-lvd1689m) · [FLUX.2-klein-4B 모델](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B)

## 1. 완료 기준

| 기준 | 결과 |
| --- | --- |
| Windows 설치, 환경 JSON, Blackwell 휠 검증 | 달성. Python 3.11.9, PyTorch 2.9.1+cu128, CUDA 12.8, capability 12.0, 휠에 `sm_120` 포함, bf16 SDPA 실행 성공. [환경 JSON](data/ai/env.json) |
| Low·Medium 포함 실제 PLY 3개 및 검사 | 달성. 네 정상 구성에서 Low 첫 실행 포함 52개를 생성하고 PLY 속성, Gaussian 수, AABB, 크기 및 SHA-256을 기록했다. |
| 품질별 성능과 WDDM sysmem fallback | 달성. 네 정상 구성에서 웜 48/48 통과. 최초 최적화 26건 실패와 수정 후 재측정 결과를 모두 기록했다. |
| 실제 CUDA OOM 복구 및 SDK 직접 호출 동등성 | 달성. 상주와 저VRAM 모드 모두 실제 모델 OOM 후 같은 러너로 재생성했고, 다섯 Gaussian 텐서가 허용 오차 안에서 일치했다. |
| 단위 테스트와 GPU 통합 테스트 | CPU 20개 통과. 상주 모드의 실제 모델 3개 통과, 초기 할당기 테스트 1개 실패. 테스트 보정 후 저VRAM 전체 4개 통과. |
| P1-INT용 실제 PLY 5개와 매니페스트 | 달성. Medium 5개를 권장 모드로 생성하고 파일 크기, Gaussian 수, SHA-256 및 절대 경로를 검증했다. |
| 작업 브랜치 커밋과 완료 보고 | `taehoon1223/phase1-ai`의 구현 커밋과 이 보고서 참조. |

## 2. 변경 파일

- `ai/src/pocketverse_ai/runner.py`는 Windows 최적화 샘플링에서 Triton 커널 캐시 파일명을 짧게 써서 `MAX_PATH` 오류를 해결한다.
- `ai/scripts/benchmark.py`는 Windows venv 실행기 대신 CUDA 자식 PID를 샘플링한다. 실행별 시작 시각과 WDDM 원본 표본을 보존하고, 구성별 컴파일 캐시를 분리하며, 시간 초과 시 실행기와 자식 프로세스를 종료한다. `--optimize-only`와 `--low-vram-only`로 필요한 구성만 재실행할 수 있다.
- `ai/tests/test_oom_allocator.py`는 예약 풀보다 큰 요청으로 캐시 재사용과 무관하게 할당 상한을 검증한다.
- 보고서와 원본 결과는 `docs/benchmarks/PHASE1_AI_BENCHMARK.md` 및 `docs/benchmarks/data/ai/benchmark-*.json`에 있다.

## 3. 커밋

작업 브랜치는 `taehoon1223/phase1-ai`다. 추론 검증에서 확인한 수정은 `04bdbaa265ec7d89213d3b48a7143cee89b0578a` (`ai: fix Windows Triton cache paths and VRAM measurement`)에 포함했다. 최초 구현은 `9b38c10`, cuDNN 및 Triton 환경 검증은 `cc24613`이다.

## 4. 검증 결과

| 명령 | 실제 출력 요약 |
| --- | --- |
| `& 'ai/scripts/setup_windows.ps1'` | 종료 0. 설치 및 `pip check` 성공, 환경 JSON 생성. |
| `& 'ai/.venv/Scripts/python.exe' -m pytest -c 'ai/pyproject.toml' --basetemp "$data/p1-ai-final-unit-tmp"` | 최종 재실행 `20 passed, 4 deselected in 6.28s`. 원본 `p1-ai-final-unit.log`. |
| GPU 잠금 아래 `pytest -vv -c ai/pyproject.toml -m gpu --durations=5` | 상주 최초 `3 passed, 1 failed, 20 deselected in 1366.41s`. 저VRAM에서 테스트 수정 후 `4 passed, 20 deselected in 746.49s`. |
| `& 'ai/.venv/Scripts/python.exe' -m pip wheel --no-deps --wheel-dir <외부 경로> './ai'` | 휠 빌드 및 공통 Asset Metadata 스키마 포함 확인. |
| `& $py 'ai/scripts/benchmark.py' --timeout-seconds 3300` | 상주 초기 비교 종료 0. 비최적화 26/26 생성 성공, 최적화 26/26 캐시 경로 오류. |
| `& $py 'ai/scripts/benchmark.py' --optimize-only --memory-fraction 0.78 --timeout-seconds 3300` | 최적화 재측정 종료 0. 상한 유무 합계 26/26 생성 성공. |

```powershell
$py = (Resolve-Path 'ai/.venv/Scripts/python.exe').Path
$data = 'D:/Side_project/PocketVerse/.data/phase1/ai'
& $py 'ai/scripts/gpu_lock.py' 'p1-ai-integration-resident' "$py" -m pytest -vv -c 'ai/pyproject.toml' -m gpu --durations=5 --basetemp "$data/p1-ai-gpu-resident"
$env:POCKETVERSE_IDOL_TEST_LOW_VRAM = '1'
& $py 'ai/scripts/gpu_lock.py' 'p1-ai-integration-offload' "$py" -m pytest -vv -c 'ai/pyproject.toml' -m gpu --durations=5 --basetemp "$data/p1-ai-gpu-low-vram"
Remove-Item Env:POCKETVERSE_IDOL_TEST_LOW_VRAM
```

## 5. 장비 실측과 원본

| 항목 | 확인값 |
| --- | --- |
| GPU · 드라이버 | NVIDIA GeForce RTX 5060 · 621.24 (WDDM) |
| PyTorch · CUDA · cuDNN | 2.9.1+cu128 · 12.8 · 9.10.2 (`91002`) |
| `torch.cuda.mem_get_info()` | 전체 8,123.75 MiB · 가용 7,031 MiB. 2026-12-02 14:54:58 KST 설치 검증 시점. |
| `nvidia-smi` 검증 시작 / 종료 | 사용 1,547 / 1,675 MiB, 전체 8,151 MiB. GPU 사용률 스냅샷 0% / 4%. |
| Triton | 최초 설치는 `ModuleNotFoundError`. 리뷰에서 `triton-windows==3.5.1.post24` 설치 후 CUDA 컴파일 통과. §8 참조. |
| DINOv3 / FLUX.2-klein-4B | 최초 HTTP 403 / 접근 가능. 리뷰 후 둘 다 접근 가능. |

원본은 `D:\Side_project\PocketVerse\.data\phase1\ai\`의 `env.json`, `setup-install.log`, `pytest-unit.log`, `pytest-allocator.log`, `environment-nvidia-smi.log`, `allocator-oom-nvidia-smi.log`, `cli-gate-nvidia-smi.log`에 있다. 환경 검증과 CUDA 테스트는 공용 GPU 잠금을 획득하고 전후 `nvidia-smi`를 기록했다. 첫 환경 검증은 P1-ENGINE 잠금 해제를 기다렸다.

SDK의 `fig-explorer.webp`, `food-donut.webp`, 사진풍 `obj-stand-mixer.webp`를 `inputs/`에 PNG로 변환했다. 벤치마크 모드는 순서대로 `synthetic`, `synthetic`, `real`이다. `inputs/real/`에서 추가 사용자 사진은 발견되지 않았다. [SDK 예제](https://github.com/speridlabs/idol-sdk/tree/52e558a/demo/examples)

## 6. 재현 방법과 미해결 항목

- PyTorch 2.9.1의 Windows용 CUDA 12.8 휠은 공식 `cu128` 인덱스에서 설치하고 `get_device_capability`, `get_arch_list`, bf16 SDPA 연산으로 검증했다. [PyTorch 설치 안내](https://pytorch.org/get-started/previous-versions/) · [Blackwell 지원 릴리스](https://pytorch.org/blog/pytorch-2-7/)
- Idol SDK `0.1.0+커밋 52e558a`의 `idol/pipeline.py`, `conditioning.py`, `models/layers.py`를 확인했다. 기본 어텐션은 PyTorch `sdpa`다. 최적화 샘플링은 SDK의 컴파일·배치 CFG·TF32를 사용하고, CUDA capability 8.0 이상에서는 `sdpa_cudnn`으로 전환한다. `low_vram`도 CPU 초기 로드 후 CUDA 실행 장치에 같은 조건을 적용하고, 단계별로 모듈을 CUDA로 이동한 뒤 CPU에 복귀시킨다. [파이프라인 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/pipeline.py) · [인코더 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/conditioning.py) · [어텐션 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/models/layers.py)
- `idol/preprocess.py`에서 EXIF 처리를 찾지 못해 래퍼가 회전을 적용한다. 이미지 한도는 20,000,000 바이트로 적용했다. `idol/sampler.py`에는 스텝 콜백 인자가 없어 진행률은 단계 시작과 저장 완료 시 0~1로 알린다. 저장 단계 시간은 PLY·PNG·카메라 JSON 직렬화와 PLY 검사, CPU 결과 텐서 이동을 포함한다. `meta.json` 검증·게시 시간은 CLI 또는 벤치마크 호출 전체 시간에서 확인할 수 있다. [전처리 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/preprocess.py) · [샘플러 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/sampler.py) · [PLY 저장 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/gaussian.py)
- 설치된 Hugging Face Hub `1.33.0`의 `huggingface_hub/hf_api.py`로 게이트를 확인했다. 설치된 Diffusers `0.40.0`의 `AutoencoderKLFlux2`, Transformers `5.18.0`의 `dinov3_vit` 구성, TensorDict `0.10.0`의 정수 `batch_size`도 CPU에서 로드했다. Windows에서 Hugging Face 캐시 심볼릭 링크 경고가 관측됐고, SDK 설정 파일 읽기와 게이트 확인은 완료됐다. [Hugging Face API](https://huggingface.co/docs/huggingface_hub/package_reference/hf_api#huggingface_hub.HfApi.auth_check)
- 벤치마크는 별도 프로세스에서 최적화 및 메모리 상한 유무 조합을 순차 실행한다. `nvidia-smi` 기준 VRAM과 WDDM 프로세스의 공유·전용 메모리 표본을 실행 시간과 비교한다. 초기 비교 상한은 기준 가용량에서 256 MiB를 남긴 값이고, 최적화 재측정 상한은 0.78을 지정했다. [NVIDIA CUDA Sysmem Fallback](https://nvidia.custhelp.com/app/answers/detail/a_id/5490/)
- FLUX.2-dev 비교는 사용자 약관 동의가 없어 미실행했다. 메타데이터는 DATA_MODEL v2의 축 보정, 입력 카메라 정면 정렬, 바닥 중앙 피벗을 적용한다.

```powershell
$py = (Resolve-Path 'ai/.venv/Scripts/python.exe').Path
$data = 'D:/Side_project/PocketVerse/.data/phase1/ai'
& $py 'ai/scripts/verify_env.py'
& $py 'ai/scripts/gpu_lock.py' 'idol-integration' "$py" -m pytest -c 'ai/pyproject.toml' -m gpu 'ai/tests/test_idol_gpu.py' --basetemp "$data/test-idol-tmp"
& $py 'ai/scripts/benchmark.py' --timeout-seconds 3300
```

오프로드 성능을 별도로 확인하려면 `--low-vram-only`를 사용한다. 벤치마크 표본은 `docs/benchmarks/data/ai/benchmark-*.json`에, 원본 PLY 및 부가 파일은 `$data/outputs/`에 저장된다. 저VRAM 통합 테스트는 `POCKETVERSE_IDOL_TEST_LOW_VRAM=1`을 설정한다. 이 모드의 동등성 테스트도 기준 출력을 만들 때 SDK의 GPU 상주 파이프라인을 실행한다.

## 7. Coordinator 결정

AI 성능과 가중치 관련 추가 결정은 없다. P1-INT 엔진의 정면 재검증에는 §11에서 갱신한 메타데이터를 사용한다.

## 8. 리뷰 반영 및 Windows 최적화 경로 검증

RTX 5060(`sm_120`), PyTorch `2.9.1+cu128`, CUDA `12.8`, cuDNN `9.10.2`에서 모델 가중치 없이 검증했다. 컴파일 검사는 `torch.compile(dynamic=False, fullgraph=True)`의 CUDA 원소별 함수 결과를 eager 결과와 비교한다. cuDNN 검사는 Idol의 `scaled_dot_product_attention`을 cuDNN 전용으로 실행했다. SDK의 배치 CFG와 같은 2 × 16 헤드 × head dim 64의 fp16 입력을 토큰 길이 4,101·8,192·12,294로 각각 검사했다.

| 실행 환경 | CUDA `torch.compile` | cuDNN 전용 SDPA |
| --- | --- | --- |
| Triton 미설치 | 종료 1. `torch._inductor.exc.TritonMissing: Cannot find a working triton installation.` | 세 토큰 길이 모두 통과 |
| `triton-windows==3.5.1.post24` 설치 | 종료 0. 첫 컴파일과 결과 비교 통과 | 세 토큰 길이 모두 통과 |

Triton Windows 배포판의 공식 호환표는 PyTorch 2.9에 Triton 3.5를 지정하며, 소비자용 Blackwell의 최소 CUDA 버전을 12.8로 안내한다. Windows CPython 3.11용 `triton-windows==3.5.1.post24`를 `ai/.venv`에 설치하고 `ai/pyproject.toml`과 `ai/scripts/setup_windows.ps1`에 고정했다. 기본 및 `low_vram` 경로에서 SDK와 같은 cuDNN 조건을 적용하도록 `ai/src/pocketverse_ai/runner.py`를 수정했다. [Triton Windows 호환표](https://github.com/triton-lang/triton-windows#3-pytorch) · [고정 배포판](https://pypi.org/project/triton-windows/3.5.1.post24/)

컴파일과 cuDNN 전용 경로가 모델 없는 검증에서 모두 통과했다. 전체 모델의 최적화 재측정과 권장 설정은 §10에 있다.

```powershell
& 'ai/.venv/Scripts/python.exe' 'ai/scripts/verify_optimize.py'
& 'ai/.venv/Scripts/python.exe' -m pytest -c 'ai/pyproject.toml'
```

이 검사는 공용 GPU 잠금 아래 실행했다. 설치 전후 원본 출력은 `D:\Side_project\PocketVerse\.data\phase1\ai\`의 `review-optimize-before.log`, `review-optimize-after.log`, `review-optimize-final.log`에 있다. GPU 스냅샷은 `optimize-smoke-nvidia-smi.log`, 설치 이력은 `review-triton-install.log`, 단위 테스트 재실행 출력은 `review-pytest-unit.log`에 남겼다. 최종 점검에서 최적화 검사 2개가 통과했고 단위 테스트는 `20 passed, 4 deselected`였다. 변경한 설치 스크립트도 종료 0으로 완료됐고 `pip check`는 문제가 없었다. 이때 갱신한 환경 JSON을 커밋했다. [환경 JSON](data/ai/env.json)

## 9. 실제 Idol 가중치를 사용한 GPU 통합 검증

DINOv3와 FLUX.2-klein-4B VAE 가중치를 내려받아 RTX 5060에서 검증했다. FLUX.2-dev 비교는 미실행했다. 캐시를 채울 때 공용 GPU 잠금이 필요 없었고, 이후 GPU 테스트와 측정에서는 시작·종료 `nvidia-smi`를 기록했다.

| 기본 상주 모드, `optimize=False` | 결과 |
| --- | --- |
| 실제 Low PLY 생성 | 통과. Gaussian 32,768개, 2,228,639 B, 50스텝 생성 216.91초. 원본 SH degree 0과 속성 17개를 검증했다. |
| 같은 입력·시드의 SDK 직접 호출 동등성 | 통과. 위치·색·크기·회전·opacity 텐서를 `rtol=1e-4`, `atol=1e-5`에서 비교했다. |
| 같은 러너의 실제 모델 OOM 복구 | 통과. 할당 상한 0으로 `GPU_OOM`을 유도하고 상한을 복원한 뒤 실제 Low PLY를 생성했다. 재실행 701.47초 중 샘플링은 699.83초였다. |
| 모델 비의존 CUDA 할당기 테스트 | 최초 통합 실행에서 실패. 64 MiB 요청을 이전 GPU 테스트의 예약 풀로 충족해 OOM이 발생하지 않았다. 이후 요청 크기를 예약 풀보다 크게 바꿨다. |

OOM 후 기본 모드 재생성은 피크 allocated 5,103.8 MiB, 피크 reserved 6,982 MiB였고, 샘플링 종료 시 `mem_get_info` 가용량은 0 MiB였다. 실행 도중 해당 PID의 WDDM 카운터에서 공유 GPU 메모리 390 MiB를 관측했다. 이는 부하가 있는 데스크톱에서 발생한 상황이며, 상한 유무에 따른 벤치마크는 별도로 비교한다.

초기 기본 모드 전체 결과는 `3 passed, 1 failed, 20 deselected`였다. 원본 로그는 작업 데이터 디렉터리의 `p1-ai-gpu-resident.log`, `p1-ai-integration-resident-nvidia-smi.log`에 있다. 단위 테스트는 `20 passed, 4 deselected`였고 원본은 `p1-ai-pytest-unit.log`다.

저VRAM 모드는 `4 passed, 20 deselected`였다. 실제 Low 생성은 136.69초, 피크 allocated/reserved는 3,350.2/4,346 MiB였다. OOM 후 Low 재생성은 130.27초와 3,349.5/4,348 MiB로, 상주 모드 OOM 후 실행의 701.47초와 5,103.8/6,982 MiB보다 낮았다. 실행 시간 차이에는 오프로드 효과와 서로 다른 데스크톱 부하가 함께 반영됐다. 원본은 `p1-ai-gpu-low-vram.log`, `p1-ai-integration-offload-nvidia-smi.log` 및 `p1-ai-gpu-low-vram/`의 생성 메타데이터에 있다.

## 10. 실제 추론 벤치마크

Windows 11, RTX 5060 8 GB, 드라이버 621.24(WDDM), Python 3.11.9, PyTorch 2.9.1+cu128에서 SDK 예제 그림 3장을 각각 4개 품질로 실행했다. 시드 42, 50스텝, DINOv3 bf16과 FLUX.2-klein-4B VAE를 사용했다. 각 구성은 새 Windows 프로세스에서 디스크 캐시의 가중치를 다시 로드하고 Low 첫 실행 1건과 12건의 웜 실행을 기록했다. GPU 잠금은 구성마다 해제했다.

### 기본 상주 모드 · 비최적화 · 메모리 상한 없음

콜드 로드 103.73초, 첫 Low 실행 167.54초, 웜 12/12 성공. 시작 시 NVIDIA 전용 메모리 사용량은 431/8,151 MiB였고, 프로세스 WDDM 공유 GPU 메모리 표본의 최대는 1,438 MiB였다. 시간 열은 입력 3장의 단계별 중앙값이다. VRAM은 해당 품질 성공 건의 최댓값이다.

| 품질 | Gaussian 수 | 전체 (초) | 전처리 / 인코딩 / 샘플링 / 디코딩 / 저장 (초) | peak allocated / reserved (MiB) | PLY (B) |
| --- | ---: | ---: | --- | --- | ---: |
| Low | 32,768 | 138.86 | 0.30 / 10.48 / 127.29 / 0.19 / 0.50 | 5,103.8 / 6,980 | 2,228,639 |
| Medium | 65,536 | 139.54 | 0.29 / 10.47 / 127.50 / 0.28 / 0.96 | 5,103.8 / 6,980 | 4,456,863 |
| High | 131,072 | 140.10 | 0.28 / 10.57 / 126.99 / 0.47 / 1.88 | 5,103.8 / 6,980 | 8,913,312 |
| Ultra | 262,144 | 141.97 | 0.27 / 10.53 / 126.54 / 0.94 / 3.72 | 5,103.8 / 6,980 | 17,826,208 |

### 기본 상주 모드 · 비최적화 · 메모리 상한 0.837

콜드 로드 93.18초, 첫 Low 실행 146.09초, 웜 12/12 성공. 시작 시 NVIDIA 전용 메모리 사용량은 1,073/8,151 MiB였고, 프로세스 WDDM 공유 GPU 메모리 최대 표본은 158 MiB였다. 전체 실행의 최대 reserved는 첫 실행의 6,460 MiB였다. 상한은 해당 구성의 시작 시점 가용량에서 256 MiB를 남기도록 계산했다.

| 품질 | 전체 (초) | 전처리 / 인코딩 / 샘플링 / 디코딩 / 저장 (초) | peak allocated / reserved (MiB) |
| --- | ---: | --- | --- |
| Low | 131.61 | 0.32 / 0.64 / 129.94 / 0.19 / 0.51 | 5,103.8 / 5,956 |
| Medium | 129.92 | 0.29 / 0.64 / 127.70 / 0.29 / 1.07 | 5,103.8 / 5,956 |
| High | 131.30 | 0.26 / 0.65 / 127.92 / 0.48 / 1.94 | 5,103.8 / 5,956 |
| Ultra | 134.43 | 0.27 / 0.65 / 128.64 / 0.95 / 3.99 | 5,103.8 / 5,956 |

비최적화 웜 비교에서 상한을 적용하면 공유 GPU 메모리 최대 표본이 1,438 → 158 MiB, 예약 메모리 피크가 6,980 → 5,956 MiB로 줄었다. Medium의 인코딩 중앙값은 10.47 → 0.64초였고, 샘플링 중앙값은 127.50 → 127.70초였다. 공유 메모리와 인코딩 지연이 함께 줄어 WDDM sysmem fallback이 관측된 느려짐의 유력한 원인이다. 프로세스 공유 메모리 카운터는 드라이버의 개별 페이지 이동을 직접 기록하지 않으며 두 구성의 데스크톱 기준 부하도 달랐다.

### Windows 최적화의 최초 실패

상한 유무 두 구성 모두 첫 실행과 웜 12건이 실패했다. Triton이 332자 경로에 `.source` 파일을 쓰는 지점에서 `InductorError` / `FileNotFoundError [Errno 2]`가 발생했다. 시스템의 `LongPathsEnabled`는 0이었다. 래퍼의 최적화 샘플링에 한해 PyTorch 2.9.1의 `triton.unique_kernel_names=False`를 적용해 물리 캐시 파일명을 단축했다. [Triton Windows 알려진 문제](https://github.com/triton-lang/triton-windows#windows-file-path-length-limit-260-causes-compilation-failure) · [Microsoft MAX_PATH 설명](https://learn.microsoft.com/windows/win32/fileio/maximum-file-path-limitation)

최초 비교와 실패는 [상주 모드 원본 JSON](data/ai/benchmark-20261202T062853823128Z.json)에 기록했다. 원본 PLY 및 메타데이터는 `D:\Side_project\PocketVerse\.data\phase1\ai\outputs\20261202T062853823128Z\`에 저장된다.

### 수정 후 기본 상주 모드 · 최적화 · 메모리 상한 없음

콜드 로드 98.17초, 컴파일을 포함한 첫 Low 실행 125.17초, 웜 12/12 성공. 시작 시 NVIDIA 전용 메모리 사용량은 895/8,151 MiB였고, 프로세스 WDDM 공유 GPU 메모리 최대 표본은 768 MiB였다.

| 품질 | 전체 (초) | 전처리 / 인코딩 / 샘플링 / 디코딩 / 저장 (초) | peak allocated / reserved (MiB) |
| --- | ---: | --- | --- |
| Low | 73.81 | 0.29 / 3.19 / 69.64 / 0.19 / 0.49 | 5,103.8 / 6,980 |
| Medium | 77.64 | 0.27 / 3.08 / 73.44 / 0.30 / 0.97 | 5,103.8 / 6,980 |
| High | 77.70 | 0.30 / 3.29 / 72.14 / 0.51 / 1.97 | 5,103.8 / 6,980 |
| Ultra | 78.46 | 0.30 / 3.19 / 69.36 / 0.99 / 3.76 | 5,103.8 / 6,980 |

재측정은 `benchmark.py --optimize-only --memory-fraction 0.78 --timeout-seconds 3300`으로 실행했다. [최적화 재측정 원본 JSON](data/ai/benchmark-20261202T071643690846Z.json)

### 수정 후 기본 상주 모드 · 최적화 · 메모리 상한 0.78

| 최적화 구성 | 기준 사용량 (MiB) | 콜드 로드 / 첫 Low (초) | 웜 성공 | Medium 웜 중앙값 (초) | 최대 reserved (MiB) | WDDM 공유 최대 (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 상한 없음 | 895 | 98.17 / 125.17 | 12/12 | 77.64 | 6,980 | 768 |
| 상한 0.78 | 810 | 97.27 / 102.40 | 12/12 | 70.18 | 5,946 | 192 |

최대 reserved는 첫 실행을 포함한다. 0.78 상한의 웜 최대 reserved는 5,922 MiB다.

| 품질 | 전체 (초) | 전처리 / 인코딩 / 샘플링 / 디코딩 / 저장 (초) | peak allocated / reserved (MiB) |
| --- | ---: | --- | --- |
| Low | 69.99 | 0.31 / 0.65 / 68.28 / 0.18 / 0.49 | 5,103.8 / 5,922 |
| Medium | 70.18 | 0.28 / 0.65 / 68.01 / 0.28 / 0.96 | 5,103.8 / 5,922 |
| High | 71.19 | 0.27 / 0.64 / 67.89 / 0.49 / 1.88 | 5,103.8 / 5,922 |
| Ultra | 74.17 | 0.27 / 0.66 / 68.38 / 0.95 / 3.90 | 5,103.8 / 5,922 |

검증한 최대 품질은 **Ultra**다. 기본값 **Medium**은 Low의 두 배인 65,536개를 저장하면서 High 파일의 절반인 4,456,863 B이고, 권장 구성에서 Low 대비 웜 중앙값 차이가 0.19초였다. 최적화와 0.78 상한을 함께 사용했을 때 Medium은 비최적화 상한 구성의 129.92초에서 70.18초로 줄었다. 최적화끼리 비교하면 상한으로 WDDM 공유 최대 표본이 768 → 192 MiB였고, Medium 인코딩은 3.08 → 0.65초였다. 실행 전체의 최대 예약량과 데스크톱 기준 사용량을 함께 보면, 이 장비에서는 **`optimize=True`, `low_vram=False`, `torch.cuda.set_per_process_memory_fraction(0.78)`**을 모델 로드 전에 적용하는 구성을 권장한다.

0.78은 해당 PyTorch 장치 전체 메모리의 약 6,337 MiB다. 데스크톱 부하가 커서 이 예산을 확보하기 어려우면 저VRAM 모드를 사용한다. 상주 모드가 상한 아래 세 입력의 전 품질을 완료했으므로 저VRAM은 통합 테스트와 Low 실측으로 확인했다.

## 11. P1-INT 인계용 생성물

2026-12-03에 시드 42, 50스텝, Medium, 최적화 켬, 상주 모드, 메모리 상한 0.78로 실제 생성 5건을 완료했다. 각 PLY의 Gaussian 수는 65,536개이고 크기는 4,456,863 B다.

| SDK 입력 | 모델 입력 모드 | 생성 (초) | peak reserved (MiB) |
| --- | --- | ---: | ---: |
| `fig-explorer.png` | synthetic | 104.37 | 5,946 |
| `food-donut.png` | synthetic | 69.87 | 5,922 |
| `obj-stand-mixer.png` | real | 69.59 | 5,922 |
| `fur-trunk-steamer.png` | synthetic | 69.01 | 5,922 |
| `obj-watering-can.png` | synthetic | 73.02 | 5,922 |

인계 목록은 `D:\Side_project\PocketVerse\.data\phase1\ai\outputs\p1-int-manifest.json`에 있다. 다섯 입력 및 PLY·메타데이터 절대 경로의 파일 존재 여부와 실제 PLY의 SHA-256을 확인하고 매니페스트, `meta.json`과 대조했다. 사용자 사진은 해당 없음이며, `inputs/real/`이 비어 있었다. 사진풍 스탠드 믹서는 SDK 예제다. 입력 이미지와 생성 파일은 작업 데이터 디렉터리에 있다. [SDK 예제](https://github.com/speridlabs/idol-sdk/tree/52e558a/demo/examples)

생성 명령은 데이터 디렉터리의 `p1-int-generate.py --quality medium --memory-fraction 0.78`이었다. 원본 출력은 `p1-int-generate.log`, GPU 시작·종료 스냅샷은 `p1-int-generate-nvidia-smi.log`다. 종료 코드 0과 잠금 해제를 확인했다.

### 정규화 v2 갱신

DATA_MODEL v2(`2d6c050`)에 따라 저장된 카메라의 yaw와 pitch를 사용해 다섯 `meta.json`의 `normalization`을 제자리에서 갱신했다. 표는 소수점 9자리로 반올림한 값이며, scale은 전후 모두 `[1, 1, 1]`이다.

| 자산 | 이전 position | 이전 rotation (xyzw) | 갱신 position | 갱신 rotation (xyzw) |
| --- | --- | --- | --- | --- |
| `fig-explorer` | `[0.000628084, 0.498528659, 0.000398025]` | `[0, 0, 0, 1]` | `[0.000055360, 0.498760730, 0.000741518]` | `[0.514340114, 0, 0.857586291, 0]` |
| `food-donut` | `[0.000331163, 0.178931177, -0.000002757]` | `[0, 0, 0, 1]` | `[-0.000067538, 0.184577227, 0.000324215]` | `[0.634121846, 0, 0.773233137, 0]` |
| `obj-stand-mixer` | `[0.011909902, 0.356607199, -0.000498384]` | `[0, 0, 0, 1]` | `[-0.009416673, 0.345788658, 0.007308928]` | `[0.343772086, 0, 0.939053115, 0]` |
| `fur-trunk-steamer` | `[-0.002514690, 0.237475932, 0.000568122]` | `[0, 0, 0, 1]` | `[-0.001041504, 0.233436197, -0.002358325]` | `[0.893207589, 0, 0.449644530, 0]` |
| `obj-watering-can` | `[0.000172198, 0.343679368, 0.000592053]` | `[0, 0, 0, 1]` | `[0.000582217, 0.341853380, -0.000202982]` | `[0.888766911, 0, 0.458359442, 0]` |

갱신 전후 PLY SHA-256은 모두 매니페스트와 일치했고(5/5), 매니페스트 자체의 SHA-256도 일치했다. 이전 메타데이터와 필드별로 대조해 `normalization`만 변경됐음을 확인했다. 다섯 결과 모두 스키마를 통과했고, 정면 벡터와 위 방향, 바닥 중앙점은 허용 오차 `1e-6` 안에서 일치했다.

```powershell
$data = 'D:/Side_project/PocketVerse/.data/phase1/ai'
& 'ai/.venv/Scripts/python.exe' 'ai/scripts/update_normalization.py' "$data/outputs/p1-int-manifest.json"
& 'ai/.venv/Scripts/python.exe' -m pytest -c 'ai/pyproject.toml' --basetemp "$data/normalization-v2-test-tmp"
```

CPU 테스트 출력은 `24 passed, 4 deselected`였다. 전체 정밀도의 전후 값과 SHA-256은 데이터 디렉터리의 `normalization-v2-migration.log`, 독립 검증 결과는 `normalization-v2-verification.log`, 테스트 출력은 `normalization-v2-tests.log`에 있다.
