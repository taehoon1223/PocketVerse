P2-GPU: RQ 기반 GPU Worker (모델 1회 로드, 동시 1개, 단계별 진행률, 오류 복구) (AI Engineer)

# P2-GPU 작업 명세

담당: AI Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase2/P2-CONTRACT.md` (정본)**
- `docs/DATA_MODEL.md` §2~3
- `docs/benchmarks/PHASE1_AI_BENCHMARK.md` §10~11 (권장 설정과 실측값)
- `ai/` 코드 (`runner.py`, `metadata.py`)
- `shared/schemas/generation-job.schema.json`

같은 시기에 P2-BACKEND(`backend/`)와 P2-WEB(`web/`)이 병렬로 진행된다. 세 작업은 계약 문서로만 맞물린다. 계약과 다르게 구현해야 할 이유가 생기면 고치지 말고 `ask`로 묻는다.

## 목표
`pocketverse-gpu` 큐의 작업을 받아 실제 Idol로 Asset을 만들어 계약 §3 레이아웃에 게시하는 Windows 네이티브 GPU Worker를 만든다. 진행 상태는 계약 §4·§5대로 Redis에 보고한다.

## 수정 가능 경로
- `gpu_worker/**`, `docs/benchmarks/PHASE2_GPU_WORKER.md`, `docs/benchmarks/data/gpu/**` (작은 JSON)
- `ai/**`: runner의 출력 이름, assetId 지정, 진행 콜백 등 Worker에 필요한 변경만 한다. 기존 테스트와 Phase 1 동작(CLI·벤치마크)은 유지한다.
- 로그와 원본 측정값: `D:\Side_project\PocketVerse\.data\phase2\gpu\`
- `backend/`, `web/`, `engine/`, `docs/`(위 보고서 제외), `shared/`는 수정 금지

## 구현
0. **먼저 동작 확인 (결과를 `task-update --note`로 바로 남긴다):** Windows + Docker Redis에서 `rq==3.0.1` `SimpleWorker`가 아래 다섯 가지대로 동작하는지 작은 테스트용 작업으로 확인한다.
   - (a) `JSONSerializer`와 함수 경로 문자열로 넣은 작업을 소비
   - (b) 작업 안에서 `job.meta` 갱신과 `save_meta()` 반영
   - (c) 짧은 `job_timeout`에서 `JobTimeoutException` 발생(`TimerDeathPenalty`)
   - (d) 그 뒤 같은 Worker가 다음 작업을 처리
   - (e) Ctrl+C로 종료

   Redis는 P2-BACKEND와 같은 방식(`redis:7` 계열, `127.0.0.1:6379`)으로 띄운다. P2-BACKEND의 compose 파일이 아직 없으면 `docker run`으로 임시 실행한다. 하나라도 안 되면 진행을 멈추고, 출력과 함께 `ask`로 보고한다. 대체 큐를 쓸지는 Coordinator가 정한다.
1. **환경:** torch가 있는 venv를 이 워크트리에 스크립트로 재현 가능하게 만든다. 예: `ai/scripts/setup_windows.ps1` 재사용 후 `gpu_worker` 설치. 스크립트는 `gpu_worker/setup.ps1`이다.
   - `rq==3.0.1`, `redis==8.2.0`으로 고정한다.
   - 모델 가중치는 기존 Hugging Face 캐시(`.data/phase1/ai/hub`)를 재사용한다. 다른 위치로 다시 내려받지 않는다.
2. **시작 절차:**
   1. 계약 §2 환경 변수를 읽는다.
   2. 단일 인스턴스를 확인한다(§5).
   3. 상태 키를 `loading`으로 둔다.
   4. 메모리 상한(기본 0.78)을 적용한 뒤 `IdolRunner`를 한 번 로드한다.
   5. 성공하면 `ready`로 바꾸고 `SimpleWorker`를 시작한다.
   - 로드에 실패하면 `error`(`MODEL_UNAVAILABLE`)를 TTL 동안 남기고 0이 아닌 코드로 종료한다.
   - 작업 함수는 모델을 로드하지 않는다. 시작 시 만든 runner를 쓴다.
3. **작업 함수 `gpu_worker.jobs.generate(**request)`:**
   - `request`를 스키마로 검증한다. 실패하면 `INPUT_INVALID`.
   - uuid4로 `assetId`를 만들고 `.staging/{assetId}`에 생성한다. 파일 이름은 계약 §3을 따르고, `thumb.webp`(256×256)도 만든다.
   - meta.json 필드: `assetId`는 폴더와 같게, `ownerId`는 `null`, `files`는 계약 §3 값, `name`과 `source.seed`는 `request` 값. normalization은 v2다.
   - 스키마 검증 후 폴더 이름을 바꿔 게시하고 `{assetId}`를 반환한다.
4. **진행률:** 계약 §4 형식으로 쓴다.
   - 실제 시간의 약 97%가 sampling이다(Phase 1 실측). 그래서 SDK `idol/sampler.py`(52e558a)를 읽어, `sample_flow`에 넘기는 denoiser 호출 횟수로 스텝 단위 진행률을 낼 수 있는지 확인한다.
   - 확인되면 sampling 구간을 스텝 단위로 보고하고, 근거(파일·줄)를 보고서에 적는다. 안 되면 단계 단위로만 보고한다.
   - 경과 시간으로 진행률을 추정해서 보고하지 않는다.
5. **오류:**
   - CUDA OOM은 `GPU_OOM`. 캐시를 정리하고 다음 작업을 정상 처리해야 한다.
   - 입력 파일을 읽지 못하면 `INPUT_INVALID`, 모델 문제는 `MODEL_UNAVAILABLE`, 그 외는 `INTERNAL`이다.
   - 시간 초과는 `JobTimeoutException`을 잡아 `JOB_TIMEOUT`을 기록한 뒤 다시 던진다. 이후 GPU 상태를 정리하고, 다음 작업이 성공하는지 확인한다.
   - 실패하면 `.staging/{assetId}`를 지운다. 가짜 결과는 만들지 않는다.
6. **상태 키:** 계약 §5대로 별도 스레드가 10초 이하 간격으로 갱신한다(`ready`/`busy`/`currentJobId`). 정상 종료하면 키를 지운다.
7. **실행:** `gpu_worker/start.ps1`, `gpu_worker/README.md`(설정, 실행, 종료, 문제 해결).

## 테스트
- **CPU (fakeredis + 테스트 전용 `FakeRunner`):**
  - `request` 검증
  - 진행 meta 순서와 스키마
  - staging → 게시의 원자성(실패 시 흔적 없음)
  - meta.json 스키마
  - 오류 코드 매핑
  - 시간 초과 매핑
  - 단일 인스턴스 거부
  - 상태 키 스키마와 TTL 갱신
- **GPU (`@pytest.mark.gpu`, 실제 Redis + 실제 모델, GPU 잠금 사용):**
  - backend와 같은 enqueue 호출로 넣은 작업이 성공하는지. 파일 5개, PLY SHA-256 = meta, normalization v2
  - 두 번째 작업에서 모델을 다시 로드하지 않는지
  - 실제 OOM 유도 후 다음 작업 성공
  - 짧은 `job_timeout`으로 시간 초과를 낸 뒤 다음 작업 성공

## 측정 (보고서 `docs/benchmarks/PHASE2_GPU_WORKER.md`)
- Worker 경로로 아래를 측정한다: 모델 로드 시간, 첫 작업(컴파일 포함) 시간, Medium 웜 작업 3회의 중앙값, 단계별 시간과 피크 VRAM.
- Phase 1 직접 실행값(Medium 70.18초)과 비교한다.
- 진행률 갱신 간격도 함께 적는다.

## 완료 기준 (증거 포함)
- [ ] 0번 확인 결과 (a)~(e)
- [ ] CPU·GPU 테스트 통과 출력
- [ ] 측정표와 원본 경로
- [ ] 커밋, AGENTS.md §7 형식의 완료 보고
