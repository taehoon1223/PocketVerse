P1-AI: Idol 환경 구성·실제 추론 파이프라인·VRAM 벤치마크 (Codex Worker 1 — AI Engineer)

# P1-AI 작업 명세

너는 PocketVerse의 **AI Engineer** Codex Worker다. 먼저 저장소 루트의 `AGENTS.md`, `docs/ARCHITECTURE.md`(D1~D4, R1~R5), `docs/DATA_MODEL.md`(§2~3), `docs/LICENSE_REVIEW.md`를 읽어라. 보고는 한국어로 한다.

## 목표
RTX 5060 8 GB(Windows 11)에서 Idol이 실제로 Gaussian Splat PLY를 생성하는지 검증하고, 이후 GPU Worker가 그대로 쓸 수 있는 추론 모듈 `pocketverse_ai`와 측정 보고서를 만든다.

## 수정 가능 경로
- `ai/**` (새로 만든다)
- `docs/benchmarks/PHASE1_AI_BENCHMARK.md`, `docs/benchmarks/data/ai/**` (작은 JSON/CSV만)
- 생성물·입력 이미지·로그: `D:\Side_project\PocketVerse\.data\phase1\ai\` (Git 제외, 절대 경로 사용)
- 그 외 경로는 수정 금지. 필요하면 `ask`로 Coordinator에게 요청.

## 확인된 사실 (Coordinator가 소스에서 확인, idol-sdk 커밋 `52e558a`)
- 설치: `pyproject.toml` — Python ≥ 3.10, `torch>=2.5`, transformers, diffusers, tensordict, plyfile 등. 패키지명 `idol`.
- API: `from idol import IdolPipeline`; `IdolPipeline.from_pretrained(repo_or_dir="speridlabs/idol", device=None, dinov3_dtype="bf16", optimize=True, image_encoders=None)`; 호출 `pipeline(image, mode="synthetic"|"real", seed=42, steps=50, cfg_strength=3.0, rescale_t=3.0, num_gaussians=262144, crop_margin=None)` → `IdolOutput(gaussian, preprocessed_image, camera)`; `output.gaussian.save_ply(path)`.
- `__call__` 내부 순서 (`idol/pipeline.py`): `self.preprocess(...)` → 텐서 변환 → `torch.manual_seed(seed)` → `self.image_encoder(pixels)` → noise `TensorDict` 생성 → `with self._sampling_settings(): sample_flow(...)` → `self.decode(sample['latent'], num_gaussians)` → `decode_camera(...)`.
- 생성자는 denoiser, decoder, decoder_gs, BiRefNet, DINOv3, FLUX.2 VAE를 **모두 GPU에 올린다**. `optimize=True`(CUDA 기본)는 denoiser에 `torch.compile`, TF32, cuDNN attention을 적용한다.
- 주의(`idol/models/layers.py`): `ATTN_BACKEND`는 환경변수로 선택 (`flash_attn|sdpa|sdpa_cudnn`). **`ATTN_BACKEND=sdpa`로 고정**한다 (flash-attn 설치 금지).
- 게이트 확인: 생성자·`from_pretrained`가 `require_encoder_access`로 HF 접근 권한을 먼저 검사하고 없으면 `EncoderAccessError`를 던진다.
- 출력 PLY 형식: `docs/DATA_MODEL.md` §2.
- 공식 수치: 피크 VRAM 7.2 GB, 가중치 3.7~4.4 GB. 현재 데스크톱이 약 1.8 GB를 사용 중이라 가용 약 6.3 GB → **기본 설정으로는 초과 가능성이 높다.**

## 고정 결정
- idol-sdk는 **커밋 `52e558a`** 로 고정해 pip 의존성으로 설치 (`git+https://github.com/speridlabs/idol-sdk@52e558a`). 저장소에 vendoring 금지.
- FLUX.2 VAE는 `image_encoders={"flux2_vae": "black-forest-labs/FLUX.2-klein-4B"}` (Apache-2.0)를 사용. **FLUX.2-dev(비상업) 사용 금지** — 동등성 비교는 사용자가 FLUX.2-dev 약관에 동의했다고 Coordinator가 알릴 때만 수행.
- DINOv3 dtype `bf16`, `ATTN_BACKEND=sdpa`.
- Python 3.11 (시스템에 3.11.9 존재) + `ai/.venv`.

## 작업
1. **환경 구성** `ai/scripts/setup_windows.ps1`
   - `ai/.venv` 생성, RTX 5060(Blackwell, compute capability 12.0)을 지원하는 **CUDA 12.8 이상 빌드의 PyTorch**를 설치. 인덱스 URL은 pytorch.org의 현재 안내에서 확인하고 근거를 보고서에 적어라. 설치 후 `torch.cuda.get_device_capability()`와 `torch.cuda.get_arch_list()`에 sm_120 지원이 있는지 확인.
   - idol-sdk 커밋 고정 설치, 기타 의존성은 `ai/pyproject.toml`에 고정 버전으로 기록.
2. **환경 검증** `ai/scripts/verify_env.py` → JSON 출력(`.data/phase1/ai/env.json`): Python/torch/CUDA/cuDNN 버전, GPU 이름·capability·arch list, 전체/가용 VRAM(`torch.cuda.mem_get_info`), bf16 지원, SDPA 소규모 연산 성공 여부, Triton import 가능 여부, HF 로그인 여부(토큰 값 출력 금지), `huggingface_hub.auth_check`로 `facebook/dinov3-vith16plus-pretrain-lvd1689m`·`black-forest-labs/FLUX.2-klein-4B` 접근 가능 여부.
3. **`pocketverse_ai` 패키지** (`ai/src/pocketverse_ai/`)
   - `presets.py`: `low=32768, medium=65536, high=131072, ultra=262144`.
   - `validation.py`: 입력 이미지 검증 — 매직 바이트로 JPG/PNG만 허용, ≤ 20 MB, 짧은 변 ≥ 256 px, 긴 변 ≤ 8192 px. 실패 시 `GenerationError(code="IMAGE_INVALID_FORMAT"|"IMAGE_TOO_LARGE"|"IMAGE_RESOLUTION")`. EXIF 회전 처리 필요 여부를 Idol `preprocess.py`에서 확인하고, 처리되지 않으면 래퍼에서 처리.
   - `runner.py`: `IdolRunner` — 생성 시 파이프라인 1회 로드, `generate(image, mode, quality, seed, steps=50, on_progress=None) -> GenerationResult`. 위 "내부 순서"를 공개 메서드로 그대로 재현하여 단계별(`preprocessing/encoding/sampling/decoding/saving`) 시간과 `torch.cuda.max_memory_allocated/reserved`를 기록. 진행률 콜백 제공 (sampling 단계는 step 단위 진행률을 낼 수 있는지 `idol/sampler.py`에서 확인 후 가능하면 제공, 불가하면 단계 단위만).
   - `low_vram` 옵션: 단계마다 필요한 모듈만 GPU에 두고 나머지는 CPU로 옮기는 모드. 기본 모드에서 VRAM이 부족할 때만 필요하며, 실측으로 효과를 증명한다.
   - 오류 처리: `torch.cuda.OutOfMemoryError` → `GenerationError("GPU_OOM")`, `EncoderAccessError`·가중치 로드 실패 → `"MODEL_UNAVAILABLE"`. OOM 후 중간 텐서 해제·`torch.cuda.empty_cache()`·모듈 위치 복구 후 **다음 작업이 정상 실행**되어야 한다.
   - `ply.py`: `inspect_ply(path)` — 원본을 수정하지 않고 Gaussian 수, 속성 목록, SH degree, AABB, 파일 크기, SHA-256 계산, Idol 계약(17속성 순서) 검증.
   - `metadata.py`: `shared/schemas/asset-metadata.schema.json`을 만족하는 `meta.json` 작성 및 `jsonschema` 검증. `normalization`은 `DATA_MODEL.md` §3 규칙(바닥 중앙 피벗, 회전은 identity로 두고 엔진 검증 결과로 확정 예정)으로 계산.
   - CLI: `python -m pocketverse_ai.generate --image <path> --mode real --quality medium --out-dir <dir> [--low-vram] [--no-optimize]` → `<name>.ply`, `<name>_input.png`, `<name>_camera.json`, `meta.json`.
4. **동등성 테스트** (GPU): 같은 이미지·시드에서 `IdolRunner.generate` 결과와 `pipeline(...)` 직접 호출 결과의 Gaussian 텐서가 동일(또는 허용 오차 이내)함을 확인.
5. **벤치마크** `ai/scripts/benchmark.py` → `docs/benchmarks/data/ai/*.json` + `docs/benchmarks/PHASE1_AI_BENCHMARK.md`
   - 입력: idol-sdk `demo/examples/`의 이미지 최소 3장(실사 계열 포함)을 `.data/phase1/ai/inputs/`로 복사해서 사용 (**저장소에 커밋 금지**). 사용자가 `.data/phase1/ai/inputs/real/`에 실제 사진을 넣어두면 그것도 포함.
   - 조합: 품질 4종 × (`optimize` 켬/끔 — 켬이 Windows에서 실패하면 실패 내용 기록) × (`low_vram` 필요 시).
   - 기록: 모델 로드 시간(콜드), 첫 실행(컴파일 포함) 시간, 웜 실행 단계별 시간, 피크 allocated/reserved, 다른 프로세스가 쓰는 기준 VRAM(nvidia-smi), PLY 크기·Gaussian 수, 성공/실패와 오류.
   - **WDDM sysmem fallback 탐지**: VRAM이 부족할 때 OOM 대신 공유 메모리로 넘쳐 느려지는지 확인한다. `torch.cuda.set_per_process_memory_fraction`으로 상한을 두었을 때와 두지 않았을 때를 비교해, 운영 시 상한 설정을 권장할지 결론을 내라.
   - 결론: 8 GB에서 실행 가능한 최대 품질, **권장 기본 품질 프리셋**, 권장 실행 모드(optimize/low_vram/상한).
6. **OOM 시나리오 테스트** (GPU): 메모리 상한 등으로 OOM을 의도적으로 유발 → `GPU_OOM` 반환 → 상한 해제 후 같은 `IdolRunner`로 다음 작업 성공.
7. **테스트**: `pytest` 단위 테스트(GPU 불필요: 검증, 프리셋, PLY 검사, 메타데이터 스키마), `@pytest.mark.gpu` 통합 테스트(동등성, OOM 복구, 실제 생성 1건).

## GPU 측정 잠금 (다른 Worker와 GPU 공유)
3D Engine Worker도 같은 GPU로 브라우저 FPS를 측정한다. **벤치마크·VRAM 측정 실행 동안에는** 다음 잠금을 잡아라 (개발·단위 테스트는 불필요):
- 획득: `D:\Side_project\PocketVerse\.data\locks\gpu-benchmark` 디렉터리를 생성(이미 있으면 실패 → 30초 간격 재시도). 생성 후 `owner.txt`에 `P1-AI`, 시작 시각 기록.
- 해제: 측정 종료 즉시 디렉터리 삭제. 60분 넘은 잠금은 stale로 간주하고 보고서에 기록 후 제거 가능.
- 측정 시작·종료 시 `nvidia-smi` 출력을 로그로 남겨 다른 GPU 부하가 없었음을 증명.

## DINOv3 접근이 막혀 있을 때 (R1)
2026-12-02 기준 사용자 HF 계정은 DINOv3 미승인 상태다. `verify_env.py`로 상태를 확인하고:
- 미승인이면 1~3번, 6번 중 모델 불필요 부분, 7번 단위 테스트까지 완료하고, 실제 추론·벤치마크는 **"차단됨: DINOv3 미승인"** 으로 보고한 뒤 `worker_done`(succeeded, 미완료 항목 명시)으로 끝내라. Coordinator가 승인 후 후속 작업을 보낸다.
- 가짜 conditioning이나 다른 인코더로 대체해 측정·생성하지 마라.

## 완료 기준 (증거 포함)
- [ ] `verify_env.py` JSON 결과 (sm_120 지원 PyTorch 확인)
- [ ] 실제 Idol 추론으로 생성된 PLY 최소 3개(Low·Medium 포함)와 `inspect_ply` 결과, `.data/phase1/ai/outputs/`에 저장
- [ ] 품질별 시간·VRAM·파일 크기 표, sysmem fallback 결론, 권장 기본 프리셋
- [ ] OOM 후 복구 테스트 통과 출력
- [ ] `pytest` 단위 테스트 통과 출력, GPU 테스트 결과
- [ ] 커밋 (작업 브랜치), `AGENTS.md` §7 형식의 완료 보고
