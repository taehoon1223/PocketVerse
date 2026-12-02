# P1-AI Windows 환경 검증 및 Idol 벤치마크 상태

2026-12-02 KST · 최초 실행은 **차단됨: DINOv3 미승인**. Hugging Face 로그인은 유효했고, DINOv3에 대한 `auth_check`는 `GatedRepoError`(HTTP 403), FLUX.2-klein-4B는 성공을 반환했다. CLI도 `MODEL_UNAVAILABLE`(`EncoderAccessError`)로 종료했다. 리뷰 후 환경 재검증에서는 두 저장소 모두 접근 가능했다. 실제 추론과 벤치마크는 후속 작업이다. [DINOv3 모델](https://huggingface.co/facebook/dinov3-vith16plus-pretrain-lvd1689m) · [FLUX.2-klein-4B 모델](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B)

## 1. 최초 실행의 완료 기준

| 기준 | 결과 |
| --- | --- |
| Windows 설치, 환경 JSON, Blackwell 휠 검증 | 달성. Python 3.11.9, PyTorch 2.9.1+cu128, CUDA 12.8, capability 12.0, 휠에 `sm_120` 포함, bf16 SDPA 실행 성공. [환경 JSON](data/ai/env.json) |
| Low·Medium 포함 실제 PLY 3개 및 검사 | 차단됨: DINOv3 미승인. 생성된 PLY 0개. |
| 품질별 성능 및 sysmem fallback 결론과 운영 추천 | 차단됨: DINOv3 미승인. 시간·피크 VRAM·PLY 크기·오프로드 개선 폭 및 상한 효과 미측정. 최대 실행 품질, 기본 프리셋과 실행 모드는 보류. |
| 실제 CUDA OOM과 복구 | 모델 비의존 검증 달성. 0.0 할당 상한으로 실제 CUDA 64 MiB 할당 실패를 유도해 `GPU_OOM` 매핑, 중간 텐서 해제, 모듈의 CPU 복귀 및 상한 복구 후 연산 성공을 확인했다. 같은 IdolRunner의 실제 모델 재실행은 승인 후 검증한다. |
| 단위 테스트와 GPU 통합 테스트 | 단위 20개와 GPU 할당기 테스트 1개 통과. 실제 생성·직접 호출 동등성·같은 IdolRunner 재실행 3개는 수집 확인 후 보류. |
| 작업 브랜치 커밋과 완료 보고 | `taehoon1223/phase1-ai`의 구현 커밋과 이 보고서 참조. |

## 2. 변경 파일

- 설치와 장비 검증 · `ai/pyproject.toml`, `ai/scripts/setup_windows.ps1`, `ai/scripts/verify_env.py`, `ai/scripts/gpu_lock.py`
- 추론 및 파일 계약 · `ai/src/pocketverse_ai/{__init__,config,errors,generate,metadata,ply,presets,runner,validation}.py`
- 벤치마크 · `ai/scripts/benchmark.py`
- 테스트 · `ai/tests/{test_idol_gpu,test_oom_allocator,test_ply_metadata,test_validation}.py`
- 보고서와 증거 · `docs/benchmarks/PHASE1_AI_BENCHMARK.md`, `docs/benchmarks/data/ai/env.json`

## 3. 커밋

구현 브랜치는 `taehoon1223/phase1-ai`이고 구현 커밋은 `9b38c10317cc4b47a5a4f3c82edf1c3c2b1242f5` (`ai: implement Windows Idol runner and benchmark harness`)다. 보고서와 환경 증거는 후속 커밋 `ai: record Phase 1 Idol environment and access blocker`에 포함했다.

## 4. 검증 결과

| 명령 | 실제 출력 요약 |
| --- | --- |
| `& 'ai/scripts/setup_windows.ps1'` | 종료 0. 설치 및 `pip check` 성공, 환경 JSON 생성. |
| `& 'ai/.venv/Scripts/python.exe' -m pytest -c 'ai/pyproject.toml'` | `20 passed, 4 deselected`. |
| 아래 잠금 명령의 `-m gpu 'ai/tests/test_oom_allocator.py'` | `1 passed`. |
| `& 'ai/.venv/Scripts/python.exe' -m pytest -c 'ai/pyproject.toml' -m gpu --collect-only` | GPU 테스트 4개 수집. 이 중 모델 의존 테스트 3개는 DINOv3 미승인으로 미실행. |
| `& 'ai/.venv/Scripts/python.exe' -m pip wheel --no-deps --wheel-dir <외부 경로> './ai'` | 휠 빌드 및 공통 Asset Metadata 스키마 포함 확인. |
| `python -m pocketverse_ai.generate --image <fig-explorer.png> --mode synthetic --quality low --out-dir <외부 경로> --no-optimize` | 종료 1, `MODEL_UNAVAILABLE: Could not load Idol or its encoders (EncoderAccessError).` 출력 경로 미생성 확인. |
| `& 'ai/.venv/Scripts/python.exe' 'ai/scripts/benchmark.py'` | 종료 1, DINOv3 접근 거부 메시지. 게이트 검사에서 종료했다. |

```powershell
$py = (Resolve-Path 'ai/.venv/Scripts/python.exe').Path
$data = 'D:/Side_project/PocketVerse/.data/phase1/ai'
& $py 'ai/scripts/gpu_lock.py' 'allocator-oom' "$py" -m pytest -c 'ai/pyproject.toml' -m gpu 'ai/tests/test_oom_allocator.py' --basetemp "$data/test-gpu-tmp"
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

| 프리셋 | 설정 Gaussian 수 | 첫 실행·웜 단계 시간 | 피크 allocated/reserved · PLY 크기 |
| --- | ---: | --- | --- |
| Low | 32,768 | 미측정 | 미측정 |
| Medium | 65,536 | 미측정 | 미측정 |
| High | 131,072 | 미측정 | 미측정 |
| Ultra | 262,144 | 미측정 | 미측정 |

원본은 `D:\Side_project\PocketVerse\.data\phase1\ai\`의 `env.json`, `setup-install.log`, `pytest-unit.log`, `pytest-allocator.log`, `environment-nvidia-smi.log`, `allocator-oom-nvidia-smi.log`, `cli-gate-nvidia-smi.log`에 있다. 환경 검증과 CUDA 테스트는 공용 GPU 잠금을 획득하고 전후 `nvidia-smi`를 기록했다. 첫 환경 검증은 P1-ENGINE 잠금 해제를 기다렸다.

SDK의 `fig-explorer.webp`, `food-donut.webp`, 사진풍 `obj-stand-mixer.webp`를 `inputs/`에 PNG로 변환했다. 벤치마크 모드는 순서대로 `synthetic`, `synthetic`, `real`이다. `inputs/real/`에서 추가 사용자 사진은 발견되지 않았다. [SDK 예제](https://github.com/speridlabs/idol-sdk/tree/52e558a/demo/examples)

## 6. 재현 방법과 미해결 항목

- PyTorch 2.9.1의 Windows용 CUDA 12.8 휠은 공식 `cu128` 인덱스에서 설치하고 `get_device_capability`, `get_arch_list`, bf16 SDPA 연산으로 검증했다. [PyTorch 설치 안내](https://pytorch.org/get-started/previous-versions/) · [Blackwell 지원 릴리스](https://pytorch.org/blog/pytorch-2-7/)
- Idol SDK `0.1.0+커밋 52e558a`의 `idol/pipeline.py`, `conditioning.py`, `models/layers.py`를 확인했다. 기본 어텐션은 PyTorch `sdpa`다. 최적화 샘플링은 SDK의 컴파일·배치 CFG·TF32를 사용하고, CUDA capability 8.0 이상에서는 `sdpa_cudnn`으로 전환한다. `low_vram`도 CPU 초기 로드 후 CUDA 실행 장치에 같은 조건을 적용하고, 단계별로 모듈을 CUDA로 이동한 뒤 CPU에 복귀시킨다. 효과는 승인 후 실측한다. [파이프라인 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/pipeline.py) · [인코더 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/conditioning.py) · [어텐션 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/models/layers.py)
- `idol/preprocess.py`에서 EXIF 처리를 찾지 못해 래퍼가 회전을 적용한다. 이미지 한도는 20,000,000 바이트로 적용했다. `idol/sampler.py`에는 스텝 콜백 인자가 없어 진행률은 단계 시작과 저장 완료 시 0~1로 알린다. 저장 단계 시간은 PLY·PNG·카메라 JSON 직렬화와 PLY 검사, CPU 결과 텐서 이동을 포함한다. `meta.json` 검증·게시 시간은 CLI 또는 벤치마크 호출 전체 시간에서 확인할 수 있다. [전처리 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/preprocess.py) · [샘플러 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/sampler.py) · [PLY 저장 소스](https://github.com/speridlabs/idol-sdk/blob/52e558a/idol/gaussian.py)
- 설치된 Hugging Face Hub `1.33.0`의 `huggingface_hub/hf_api.py`로 게이트를 확인했다. 설치된 Diffusers `0.40.0`의 `AutoencoderKLFlux2`, Transformers `5.18.0`의 `dinov3_vit` 구성, TensorDict `0.10.0`의 정수 `batch_size`도 CPU에서 로드했다. Windows에서 Hugging Face 캐시 심볼릭 링크 경고가 관측됐고, SDK 설정 파일 읽기와 게이트 확인은 완료됐다. [Hugging Face API](https://huggingface.co/docs/huggingface_hub/package_reference/hf_api#huggingface_hub.HfApi.auth_check)
- 승인 후 벤치마크는 별도 프로세스에서 최적화 및 메모리 상한 유무 조합을 순차 실행한다. `nvidia-smi` 기준 VRAM과 WDDM 프로세스의 공유·전용 메모리 표본을 모델 로드·첫 실행·웜 실행 시간과 비교한다. 기본 실험 상한은 외부 부하를 반영한 가용량에서 256 MiB를 남긴 값이다. 공유 메모리와 시간 상승을 함께 확인한 뒤 상한 권장 여부를 결정한다. [NVIDIA CUDA Sysmem Fallback](https://nvidia.custhelp.com/app/answers/detail/a_id/5490/)
- FLUX.2-dev 비교와 8 GB 최적 모드는 미검증이다. `normalization.rotation`은 엔진 검증 전까지 identity다.

```powershell
$py = (Resolve-Path 'ai/.venv/Scripts/python.exe').Path
$data = 'D:/Side_project/PocketVerse/.data/phase1/ai'
& $py 'ai/scripts/verify_env.py'
& $py 'ai/scripts/gpu_lock.py' 'idol-integration' "$py" -m pytest -c 'ai/pyproject.toml' -m gpu 'ai/tests/test_idol_gpu.py' --basetemp "$data/test-idol-tmp"
& $py 'ai/scripts/benchmark.py'
```

기본 모드의 VRAM이 부족하면 `--include-low-vram`으로 2차 비교한다. 벤치마크 표본은 `docs/benchmarks/data/ai/benchmark-*.json`에, 원본 PLY 및 부가 파일은 `$data/outputs/`에 저장된다. 기본 모드의 VRAM 부족으로 실제 생성 및 OOM 재실행 테스트가 막히면, `POCKETVERSE_IDOL_TEST_LOW_VRAM=1`에서 두 테스트를 다시 실행할 수 있다. 동등성 테스트는 SDK 직접 호출의 GPU 상주 파이프라인도 실행할 수 있는 환경이 필요하다.

## 7. Coordinator 결정

리뷰 후 환경 재검증에서 DINOv3 접근이 확인됐다. 실제 생성 3개 이상, 직접 호출 동등성, 같은 러너의 OOM 후 다음 생성, Windows 벤치마크는 별도 후속 배정에서 진행한다. 엔진 축 검증 결과는 메타데이터 정규화 회전 확정에 반영한다.

## 8. 리뷰 반영 및 Windows 최적화 경로 검증

RTX 5060(`sm_120`), PyTorch `2.9.1+cu128`, CUDA `12.8`, cuDNN `9.10.2`에서 모델 가중치 없이 검증했다. 컴파일 검사는 `torch.compile(dynamic=False, fullgraph=True)`의 CUDA 원소별 함수 결과를 eager 결과와 비교한다. cuDNN 검사는 Idol의 `scaled_dot_product_attention`을 cuDNN 전용으로 실행했다. SDK의 배치 CFG와 같은 2 × 16 헤드 × head dim 64의 fp16 입력을 토큰 길이 4,101·8,192·12,294로 각각 검사했다.

| 실행 환경 | CUDA `torch.compile` | cuDNN 전용 SDPA |
| --- | --- | --- |
| Triton 미설치 | 종료 1. `torch._inductor.exc.TritonMissing: Cannot find a working triton installation.` | 세 토큰 길이 모두 통과 |
| `triton-windows==3.5.1.post24` 설치 | 종료 0. 첫 컴파일과 결과 비교 통과 | 세 토큰 길이 모두 통과 |

Triton Windows 배포판의 공식 호환표는 PyTorch 2.9에 Triton 3.5를 지정하며, 소비자용 Blackwell의 최소 CUDA 버전을 12.8로 안내한다. Windows CPython 3.11용 `triton-windows==3.5.1.post24`를 `ai/.venv`에 설치하고 `ai/pyproject.toml`과 `ai/scripts/setup_windows.ps1`에 고정했다. 기본 및 `low_vram` 경로에서 SDK와 같은 cuDNN 조건을 적용하도록 `ai/src/pocketverse_ai/runner.py`를 수정했다. [Triton Windows 호환표](https://github.com/triton-lang/triton-windows#3-pytorch) · [고정 배포판](https://pypi.org/project/triton-windows/3.5.1.post24/)

Windows의 잠정 기본값은 `optimize=True`다. 컴파일과 cuDNN 전용 경로가 모델 없는 검증에서 모두 통과했다. 실제 Idol의 콜드·웜 속도, VRAM, 최적화 안정성 및 기본값 확정은 후속 벤치마크에서 판단한다.

```powershell
& 'ai/.venv/Scripts/python.exe' 'ai/scripts/verify_optimize.py'
& 'ai/.venv/Scripts/python.exe' -m pytest -c 'ai/pyproject.toml'
```

이 검사는 공용 GPU 잠금 아래 실행했다. 설치 전후 원본 출력은 `D:\Side_project\PocketVerse\.data\phase1\ai\`의 `review-optimize-before.log`, `review-optimize-after.log`, `review-optimize-final.log`에 있다. GPU 스냅샷은 `optimize-smoke-nvidia-smi.log`, 설치 이력은 `review-triton-install.log`, 단위 테스트 재실행 출력은 `review-pytest-unit.log`에 남겼다. 최종 점검에서 최적화 검사 2개가 통과했고 단위 테스트는 `20 passed, 4 deselected`였다. 변경한 설치 스크립트도 종료 0으로 완료됐고 `pip check`는 문제가 없었다. 이때 갱신한 환경 JSON을 커밋했다. [환경 JSON](data/ai/env.json)
