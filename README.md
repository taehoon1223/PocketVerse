# PocketVerse

사진 한 장으로 3D Gaussian Splat 오브젝트를 만들고, 작은 3D 월드에 배치해 저장하고 공유하는 웹 서비스입니다.

- 생성은 [Idol](https://github.com/speridlabs/idol-sdk)(커밋 `52e558a`)로 하고, 렌더링은 [PlayCanvas](https://github.com/playcanvas/engine) 2.24.3으로 합니다.
- 지금은 **로컬 연구·개발 환경 전용**입니다. 모든 서비스는 `127.0.0.1`에서만 열립니다.
- 공개 서비스로 바꾸려면 먼저 모델 라이선스를 검토해야 합니다([라이선스](#라이선스와-고지)).

![전시장 월드 에디터. 받침대 세 개에 생성한 머그컵, 선인장 화분, 장난감 로켓이 놓여 있다](docs/images/demo-editor.png)

## 무엇을 할 수 있나

1. **생성:** 사진(JPG·PNG)을 올리고 품질(Low·Medium·High·Ultra)을 고릅니다. GPU 작업기가 Gaussian Splat PLY를 만들고, 진행 단계를 화면에 보여 줍니다.
2. **라이브러리:** 만든 오브젝트를 360° 미리보기로 확인하고, 이름으로 검색하고, 이름을 바꾸거나 지웁니다.
3. **월드 에디터:** 환경(방·책상·전시장)을 고르고 오브젝트를 여러 개 배치합니다.
   - 이동·회전·크기 조절, Snap, 실행 취소·다시 실행을 지원합니다.
   - 저장한 월드는 다시 열면 그대로 복원됩니다.
4. **공유:** 읽기 전용 링크(`/s/:token`)를 만들거나 폐기합니다. 링크를 연 사람은 로그인하지 않아도 월드를 볼 수 있습니다.

업로드한 원본 사진은 생성이 끝나면(성공·실패·취소·작업기 중단 모두) 서버에서 지웁니다.

| 생성 | 360° 미리보기 | 공유 링크 |
| --- | --- | --- |
| ![머그컵 이미지를 올린 생성 화면](docs/images/demo-create.png) | ![생성된 머그컵의 360° 미리보기](docs/images/demo-preview.png) | ![로그인 없이 연 방 월드 공유 화면](docs/images/demo-share.png) |

- 위 화면은 이 PC(RTX 5060)의 로컬 실제 서비스에서 캡처했습니다. Mock 데이터가 아닙니다.
- 입력은 저작권 문제가 없도록 코드로 렌더링한 물체 이미지라서 '렌더·일러스트' 모드로 생성했습니다.
- 오브젝트 하나를 만드는 데 81~138초가 걸렸습니다.

## 구성

| 구성 요소 | 위치 | 주소 | 역할 |
| --- | --- | --- | --- |
| 웹 | `web/` (React, Vite) | `http://127.0.0.1:5173` | 화면. `/api`를 backend로 전달 |
| 엔진 | `engine/` (PlayCanvas) | 웹에 포함 | Gaussian Splat 렌더링과 에디터 |
| backend | `backend/` (FastAPI) | `http://127.0.0.1:8000` | REST API, 인증 확인, 작업 큐, 공유 파일 전달 |
| GPU 작업기 | `gpu_worker/`, `ai/` | 포트 없음 | Idol 모델을 한 번 올려 두고 작업을 하나씩 처리 |
| Redis 7 | `infra/docker-compose.yml` | `127.0.0.1:6379` | RQ 작업 큐와 작업기 상태 |
| Supabase (로컬) | `supabase/compose.yml` | API `127.0.0.1:54321`, DB `127.0.0.1:54322` | 인증, Postgres(RLS), Storage |

설계와 데이터 모델은 [ARCHITECTURE](docs/ARCHITECTURE.md), [DATA_MODEL](docs/DATA_MODEL.md), [API_SPEC](docs/API_SPEC.md)에 있습니다.

## 준비물

| 항목 | 확인한 환경 |
| --- | --- |
| OS | Windows 11. 스크립트는 모두 PowerShell |
| GPU | CUDA를 쓰는 NVIDIA GPU와 드라이버. RTX 5060 8 GB에서 확인했습니다. PyTorch는 `2.9.1+cu128`입니다. |
| Docker Desktop | Docker Compose 포함 |
| Python | 3.11 (`py -3.11`로 실행할 수 있어야 함) |
| Node.js | 26.13.1에서 확인 |
| Hugging Face 계정 | DINOv3 접근 승인 필요([모델 가중치](#2-모델-가중치-준비-처음-한-번)) |

데이터 경로 기본값은 `D:\Side_project\PocketVerse\.data`입니다. 생성 중간 파일, 모델 캐시, 로그, 측정 결과가 여기에 쌓입니다. 바꾸려면 `.env`의 `POCKETVERSE_DATA_DIR`를 고칩니다. 지금은 공용 GPU 잠금 경로가 `D:\Side_project\PocketVerse\.data\locks`로 고정되어 있어서 D 드라이브가 필요합니다([알려진 제약](#알려진-제약)).

## 1. 설치 (처음 한 번)

저장소 루트에서 실행합니다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 'scripts/setup.ps1'
```

설정 스크립트가 하는 일은 다음과 같습니다. 여러 번 실행해도 안전합니다.

- Docker, Python 3.11, Node.js, NVIDIA 드라이버가 있는지 확인합니다. 없으면 무엇을 설치해야 하는지 알려 줍니다.
- `.env`가 없으면 `.env.example`로 만들고, 로컬 Supabase 비밀값(DB 암호, JWT 서명 키, anon·service role 키)을 새로 만들어 넣습니다.
- backend 가상환경(`backend/.venv`)을 만듭니다.
- GPU 작업기 가상환경(루트 `.venv`, PyTorch 포함)을 만듭니다.
- `engine`과 `web`의 npm 의존성을 설치합니다.
- 모델 가중치는 내려받지 않습니다. Hugging Face 캐시가 있는지만 확인합니다.

> **이미 다른 체크아웃에서 로컬 Supabase를 띄운 적이 있다면**, 설정 전에 그 체크아웃의 `.env`를 이 저장소 루트로 복사하세요. Supabase Compose 프로젝트 이름(`pocketverse-supabase`)과 볼륨은 체크아웃끼리 공유합니다. 그래서 새로 만든 비밀값은 이미 떠 있는 스택과 맞지 않습니다.

`.env`는 Git에서 제외됩니다. 커밋하거나 다른 곳에 붙여 넣지 마세요. service role 키는 backend와 GPU 작업기만 씁니다. 웹에는 anon 키만 전달됩니다.

## 2. 모델 가중치 준비 (처음 한 번)

GPU 작업기는 오프라인 모드로 Hugging Face 캐시(`{데이터 경로}\phase1\ai\hub`)에서 모델을 읽습니다. 캐시가 없다면 한 번만 채웁니다.

1. [DINOv3 ViT-H+/16](https://huggingface.co/facebook/dinov3-vith16plus-pretrain-lvd1689m) 페이지에서 약관에 동의하고 접근을 요청합니다. Meta가 수동으로 승인합니다.
2. 승인되면 이 PC에서 Hugging Face에 로그인합니다. 토큰은 Hugging Face의 사용자 설정에 저장되고 저장소에는 들어가지 않습니다.

   ```powershell
   & '.venv/Scripts/hf.exe' auth login
   ```

3. 가지고 있는 사진 한 장으로 생성을 한 번 실행합니다. 이때 Idol, DINOv3, FLUX.2-klein VAE 가중치가 캐시에 내려받아집니다.

   ```powershell
   & '.venv/Scripts/python.exe' -m pocketverse_ai.generate --image '<사진.png>' --mode real --quality medium --out-dir 'D:/Side_project/PocketVerse/.data/setup-check'
   ```

이 명령은 `.env`를 읽지 않습니다. 데이터 경로를 바꿨다면 같은 PowerShell 창에서 먼저 `$env:POCKETVERSE_DATA_DIR`를 설정합니다. 캐시가 이미 다른 곳에 있다면 `.env`의 `HF_HUB_CACHE`에 그 경로를 적습니다. 작업기는 시작할 때 `.env`를 읽습니다. 문제가 생기면 [GPU 작업기 안내](gpu_worker/README.md)를 봅니다.

## 3. 실행

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 'scripts/start-pocketverse.ps1'
```

시작 스크립트는 다음 순서로 서비스를 띄웁니다. 각 단계가 준비됐는지 확인한 뒤 다음으로 넘어가고, 마지막에 주소를 출력합니다.

1. Docker Desktop(꺼져 있으면 켬)
2. Supabase
3. Redis
4. backend
5. GPU 작업기
6. 엔진 빌드
7. 웹

- 이미 떠 있는 서비스는 다시 시작하지 않습니다.
- 모든 리스너가 `127.0.0.1`에만 열렸는지 검사합니다.
- GPU 작업기는 모델을 올리는 데 1분 반 정도 걸립니다. RTX 5060에서 92초였습니다.
- 다른 GPU 측정이 공용 GPU 잠금을 잡고 있으면 최대 15분까지 기다립니다.
- 서비스 로그와 프로세스 ID는 `.data/logs/`에 남습니다. 서비스를 다시 띄우기 직전에 이전 로그를 `.data/logs/archive/`로 옮기고, 서비스마다 최근 10회분을 남깁니다. 파일 이름에는 로그의 마지막 수정 시각(UTC)이 붙습니다.
- 다른 프로그램이 이 스크립트의 출력을 파이프로 받아 실행하면, 준비가 끝난 뒤에도 띄운 서비스가 꺼질 때까지 반환되지 않을 수 있습니다. 이럴 때는 표준 출력과 표준 오류를 각각 파일로 보내세요. Phase 5 통합 검증에서 이렇게 해서 7초 만에 종료 코드 0을 받았습니다.

시작이 끝나면 `http://127.0.0.1:5173`을 엽니다.

1. 이메일과 비밀번호로 가입합니다. 로컬 Supabase는 확인 메일 없이 바로 가입을 완료하므로, 실제로 쓰는 주소가 아니어도 됩니다.
2. **생성**에서 사진을 올리고, 권리 확인에 체크한 뒤 생성을 시작합니다. 결과가 나오면 미리보기가 열립니다.
3. **월드**에서 새 월드를 만들고, 라이브러리 패널에서 오브젝트를 추가해 배치한 뒤 저장합니다.
4. 에디터의 공유 버튼으로 링크를 만들고, 로그인하지 않은 창에서 엽니다.

## 4. 종료

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 'scripts/stop-pocketverse.ps1'
```

시작 스크립트가 띄운 웹, GPU 작업기, backend만 끕니다. 다른 프로세스와 Docker 서비스는 그대로 둡니다. Redis와 Supabase까지 멈추려면 `-IncludeDocker`를 붙입니다. 이때도 데이터 볼륨은 지우지 않습니다.

## 운영

**Storage 정리:** 작업기가 강제 종료되는 등의 이유로 남은 업로드 원본이나 고아 Asset 파일을 찾아 지웁니다.

```powershell
& 'backend/.venv/Scripts/python.exe' -m backend.cleanup           # 대상만 표시 (dry-run)
& 'backend/.venv/Scripts/python.exe' -m backend.cleanup --apply   # 실제 삭제
```

- 진행 중인 작업의 파일은 시간 조건으로 보호합니다. 원본은 10분, Asset 파일은 작업 제한 시간 + 10분이 지나야 대상이 됩니다.
- Redis에 연결하지 못하면 아무것도 지우지 않고 오류로 끝납니다.
- 파일이 빠진 Asset 행은 보고만 하고 지우지 않습니다.
- 세부 규칙은 [backend 안내](backend/README.md)에 있습니다.

**작업 오류:**

| 코드 | 뜻 | 할 일 |
| --- | --- | --- |
| `WORKER_LOST` | 생성 중에 GPU 작업기가 멈췄습니다. 약 35초 안에 화면에 나타납니다. | 작업기를 다시 시작하면 대기 중인 작업부터 처리합니다. 실패한 작업은 다시 시도합니다. |
| `GPU_OOM` | GPU 메모리가 부족합니다. | 다른 GPU 프로그램을 닫거나, `POCKETVERSE_GPU_LOW_VRAM=1`로 작업기를 다시 시작합니다. |
| `JOB_TIMEOUT` | 작업이 제한 시간(`POCKETVERSE_JOB_TIMEOUT_S`, 기본 900초)을 넘었습니다. | 작업기 로그를 확인합니다. |
| `MODEL_UNAVAILABLE` | 모델을 불러오지 못했습니다. | Hugging Face 캐시와 CUDA를 확인합니다. |
| `INPUT_INVALID` | 처리할 수 없는 이미지입니다. | 다른 사진을 씁니다. |
| HTTP 503 `SERVICE_UNAVAILABLE` | Redis, DB, Storage 중 하나에 연결하지 못했습니다. | Docker Desktop과 `docker compose ps`를 확인합니다. |

## GPU 없이 화면만 보기 (Mock 모드)

```powershell
npm ci --prefix 'engine'; npm ci --prefix 'web'
$env:VITE_API_MODE = 'mock'
npm run dev --prefix 'web'
```

Mock 모드는 실제 backend와 모델을 쓰지 않습니다. 생성 결과와 저장 데이터는 브라우저 안의 가짜 데이터입니다. 이 모드의 결과를 실제 생성 결과로 보지 마세요. 오류 상황을 재현하는 주소는 [웹 안내](web/README.md#mock-모드)에 있습니다.

## 테스트

| 대상 | 명령 (저장소 루트) | 비고 |
| --- | --- | --- |
| backend | `& 'backend/.venv/Scripts/python.exe' -m pytest 'backend/tests' -q -s` | 로컬 Supabase와 Redis 필요 |
| GPU 작업기·AI (CPU) | `& '.venv/Scripts/python.exe' -m pytest -c 'gpu_worker/pyproject.toml' 'gpu_worker/tests' 'ai/tests'` | GPU 테스트는 `-m gpu` ([GPU 작업기 안내](gpu_worker/README.md)) |
| 엔진 | `npm test --prefix 'engine'` | 브라우저 테스트는 [엔진 안내](engine/README.md) |
| 웹 | `npm test --prefix 'web'` | 실서비스 E2E는 [웹 안내](web/README.md) |

브라우저 기능 테스트(엔진 `test:browser`·`test:int`·`test:phase3`, 웹 Mock 세 브라우저)는 창을 띄우지 않는 headless 모드로 실행합니다. 테스트마다 WebGL 렌더러가 NVIDIA GPU인지 먼저 검사하고, SwiftShader 같은 소프트웨어 렌더러면 실패로 처리합니다. 디버깅하려고 창을 띄울 때는 `POCKETVERSE_TEST_HEADED=1`을 설정합니다. FPS 측정(`benchmark*`)은 화면에 창을 띄워서 합니다.

Phase 5에서는 창을 띄운 Firefox 테스트가 가끔 멈췄습니다(컨텍스트 종료 90초 초과). headless로 바꾼 뒤 6회 반복에서는 108개가 모두 통과했고 멈춤은 없었습니다. 원인은 확인하지 못했습니다. 기록은 [Phase 6 보고서](docs/benchmarks/PHASE6_REPORT.md) §5에 있습니다.

## 측정 결과와 검증 기록

- 생성 시간과 GPU 메모리: [Phase 1 AI](docs/benchmarks/PHASE1_AI_BENCHMARK.md), [Phase 4 GPU 작업기](docs/benchmarks/PHASE4_GPU_WORKER.md), [Phase 5 GPU 작업기](docs/benchmarks/PHASE5_GPU_WORKER.md)
- 렌더링 FPS와 브라우저 확인: [Phase 3 엔진](docs/benchmarks/PHASE3_ENGINE.md), [Phase 5 엔진](docs/benchmarks/PHASE5_ENGINE.md)
- SOG 압축 검토(도입 보류): [Phase 5 SOG](docs/benchmarks/PHASE5_SOG_REVIEW.md), 결정은 [ARCHITECTURE D8](docs/ARCHITECTURE.md)
- Phase별 통합 보고서: `docs/benchmarks/PHASE*_INT_REPORT.md`. 최신은 [Phase 5 통합](docs/benchmarks/PHASE5_INT_REPORT.md)입니다(새 워크트리 재현, 실서비스 E2E, 상주 작업기 성능, 세 브라우저 확인).
- Phase 5 이월 항목 정리: [Phase 6 보고서](docs/benchmarks/PHASE6_REPORT.md)(렌더링 준비 이벤트, 화면 갱신 지연 판별, 서비스 로그 보관, headless 기능 테스트)

## 브라우저

| 브라우저 | 상태 |
| --- | --- |
| Chrome | 지원. 전체 흐름과 FPS를 측정했습니다. |
| Edge | 지원. 핵심 흐름과 렌더링을 확인했습니다. |
| Firefox | 지원. 핵심 흐름과 렌더링을 확인했습니다. |
| Safari | 확인하지 않았습니다. Windows에는 실제 Safari가 없습니다. |

WebGL2가 필요합니다. WebGL2를 쓸 수 없으면 3D 화면 대신 안내 문구를 보여 줍니다.

## 알려진 제약

- 로컬 전용입니다. 클라우드 배포, HTTPS, 외부 접속은 다루지 않습니다.
- 공용 GPU 잠금 경로가 `D:\Side_project\PocketVerse\.data\locks`로 고정되어 있습니다. 시작 스크립트, 측정 스크립트, `ai/scripts/gpu_lock.py`가 이 경로를 씁니다. D 드라이브가 없는 PC에서는 이 경로를 바꿔야 합니다.
- GPU 작업기는 하나만 실행합니다. 작업은 한 번에 하나씩 처리하고, 대기열은 최대 5개(`POCKETVERSE_QUEUE_MAX`)입니다.
- Storage와 Postgres 사이에 공동 트랜잭션이 없습니다. 장애로 남은 파일은 정리 명령으로 지웁니다.

## 라이선스와 고지

이 저장소의 코드는 [MIT License](LICENSE)로 배포합니다. MIT License는 이 저장소에서 작성한 코드에만 적용됩니다. 아래 외부 구성 요소와 모델 가중치는 각자의 라이선스를 따릅니다. `supabase/`의 Compose 설정은 Supabase를 고쳐 쓴 것이라 그 폴더의 [Apache-2.0 LICENSE](supabase/LICENSE)를 함께 둡니다.

[라이선스 검토](docs/LICENSE_REVIEW.md)에 출처와 판단 근거가 있습니다.

| 구성 요소 | 라이선스 | 비고 |
| --- | --- | --- |
| Idol SDK와 가중치 (`speridlabs/idol-sdk`, `speridlabs/idol`) | Apache-2.0 | LICENSE·NOTICE를 보존합니다. |
| PlayCanvas Engine, `splat-transform` | MIT | `splat-transform`은 검토용 개발 의존성입니다. |
| FLUX.2-klein-4B VAE | Apache-2.0 | 비상업 라이선스인 FLUX.2-dev VAE 대신 씁니다. |
| DINOv3 ViT-H+/16 | DINOv3 License (Meta 수동 승인) | 로컬 개발에만 씁니다. 공개 서비스 전에 법률 검토가 필요합니다. |

- 모델 가중치, Hugging Face 토큰, API 키, `.env`는 Git에 넣지 않습니다.
- Idol SDK 예제 이미지와 그 생성물은 저장소에 커밋하지 않고 로컬 측정 입력으로만 씁니다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [PRD](docs/PRD.md) | 요구사항과 완료 기준 |
| [IMPLEMENTATION_PLAN](docs/IMPLEMENTATION_PLAN.md) | Phase 계획, 종료 기준, 결정 기록 |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 구성, 설계 결정, 위험 |
| [DATA_MODEL](docs/DATA_MODEL.md) | 좌표계, PLY 계약, DB·RLS |
| [API_SPEC](docs/API_SPEC.md) | REST API |
| `docs/phase1` ~ `docs/phase5` | Phase별 작업 명세와 공통 계약 |
