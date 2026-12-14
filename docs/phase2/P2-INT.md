P2-INT: 실제 서비스 연결 E2E (업로드 → 실제 Idol 생성 → 360° 미리보기)와 실패 경로 검증

# P2-INT 작업 명세

담당: Frontend Engineer (Codex, P2-WEB Worker가 이어서 맡는다). 보고는 한국어로 한다.
기준 브랜치: 로컬 `integration/phase2` (Coordinator가 P2-BACKEND `b897cac`, P2-GPU `d61076e`, P2-WEB `86ab71d`를 충돌 없이 병합). 작업 브랜치에서 `git merge --ff-only integration/phase2`로 시작한다.

먼저 읽을 것: `AGENTS.md`, `docs/phase2/P2-CONTRACT.md`(정본), `backend/README.md`, `gpu_worker/README.md`, `web/README.md`, `docs/benchmarks/PHASE2_GPU_WORKER.md`.

## 목표
Phase 2 종료 기준(`docs/IMPLEMENTATION_PLAN.md`)을 실제 서비스로 증명한다. Mock 모드 결과는 이 작업의 증거가 아니다.

## 수정 가능 경로
- `web/**` (실서비스 E2E 테스트, Playwright 설정, 발견한 웹 버그 수정)
- `engine/**` 중 P2-WEB에서 추가한 미리보기 API 범위
- `docs/benchmarks/PHASE2_INT_REPORT.md` (신규)
- 로그·스크린샷·측정 원본: `D:\Side_project\PocketVerse\.data\phase2\int\` (커밋 금지)
- `backend/**`, `gpu_worker/**`, `ai/**`, `infra/**`, `scripts/**`에서 문제를 찾으면 직접 고치지 말고 `ask`로 재현 방법과 근거를 보낸다. Coordinator가 담당 Worker에게 수정을 맡기고, 반영되면 `integration/phase2`를 다시 병합하라고 알린다.

## 1. 실행 환경 준비
1. **Redis를 Compose로 전환한다.**
   - P2-GPU가 임시로 띄운 `pocketverse-p2-redis`(`redis:7`, 127.0.0.1:6379)를 다른 프로세스가 쓰지 않는지 확인한 뒤 멈추고 제거한다.
   - 제거 전 DB 0의 키 수와 `rq:*` 키 목록을 로그에 남긴다.
   - 그다음 `scripts/start-redis.ps1`로 Compose Redis를 띄운다. 데이터 폴더 `{DATA}/redis/`는 지우지 않는다.
2. **실행 환경과 프로세스를 띄운다.**
   - 이 워크트리에서 `backend/.venv`(Python 3.11, `backend/requirements-test.txt`)와 `gpu_worker/setup.ps1`(루트 `.venv`)을 만든다.
   - 다른 워크트리의 venv를 빌려 쓰지 않는다. editable 설치가 다른 소스를 가리키기 때문이다.
   - `scripts/start-backend.ps1`, `gpu_worker/start.ps1`, `npm run dev --prefix web`(실제 API 모드)을 각각 별도 터미널에서 실행한다.
   - `POCKETVERSE_DATA_DIR`은 기본값을 쓴다. HF 캐시가 `{DATA}/phase1/ai/hub`를 쓰기 때문이다.
3. **바인딩을 확인한다.** `Get-NetTCPConnection -State Listen`으로 6379, 8000, 5173이 127.0.0.1에만 열려 있는지 확인하고 출력을 저장한다.

## 2. 실서비스 E2E (headed Chrome, 실제 GPU)
- `web/tests/browser/`에 실서비스 전용 스펙을 추가한다.
  - `POCKETVERSE_E2E_REAL=1`일 때만 실행하고, 기본 `npm run test:browser`(Mock)는 서비스 없이 그대로 통과해야 한다.
  - 실서비스 스펙은 Mock 서버나 픽스처를 쓰지 않는다.
- GPU를 쓰는 동안에는 Phase 1부터 쓰는 GPU 잠금(`.data/locks/`) 규칙을 따른다.
- 입력 사진은 `.data/phase1/ai/inputs/obj-stand-mixer.png`이고 입력 종류는 "사진"(`real`), 품질은 Medium이다.
  - SDK 예제에서 온 이미지이므로 이 이미지와 그 생성물, 스크린샷은 저장소에 커밋하지 않는다(`docs/LICENSE_REVIEW.md` §3).

**성공 흐름에서 확인할 것:**
1. 화면 어디에도 "MOCK 데이터" 표시가 없다.
2. 파일 선택으로 업로드한 뒤 진행 화면으로 이동한다. GPU 작업기 상태(ready/busy)가 보인다.
3. 진행 화면에서 단계 변화와 진행률을 기록한다. 최소한 `queued` 또는 `preprocessing` → `sampling` → `succeeded`를 관찰해야 하고, 진행률은 줄어들면 안 된다.
4. 진행 중에 한 번 새로고침하고, 같은 작업을 이어서 보여 주는지 확인한다.
5. 완료 후 미리보기 화면을 확인한다.
   - WebGL renderer가 NVIDIA인지
   - 캔버스에 배경과 다른 픽셀이 있는지
   - 자동 회전으로 픽셀이 바뀌는지
   - 메타데이터의 Gaussian 수가 65,536인지
6. `GET /api/v1/assets/{id}/ply`로 받은 바이트의 SHA-256이 다음 셋과 모두 같은지 확인한다.
   - `X-Content-SHA256` 헤더
   - `meta.json`의 `ply.sha256`
   - 디스크 파일의 SHA-256
7. 정면 스크린샷 1장과 측면 스크린샷 1장을 남긴다. Coordinator가 normalization v2대로 똑바로 서서 입력 시점을 향하는지 육안으로 확인한다.
8. 라이브러리에 썸네일이 보이고, 클릭하면 미리보기로 이동한다.
9. 이름 변경 뒤 새로고침해도 유지된다.
10. 삭제 뒤에는 라이브러리에서 사라지고, `{DATA}/storage/assets/local/{id}`가 없어진다.
    - 이 삭제는 E2E가 직접 만든 Asset에만 한다.

**실패 경로에서 확인할 것 (실제 서비스로, 각각 화면 문구와 스크린샷을 남긴다):**
1. **잘못된 이미지:**
   - 클라이언트 검증을 통과하지만 서버가 거부하는 파일 1건을 쓴다. 예: PNG 시그니처 뒤가 손상된 파일.
   - `IMAGE_INVALID_FORMAT` 문구가 보이고, 작업이나 Asset이 생기지 않아야 한다.
2. **대기 취소:** 작업 하나가 실행 중일 때 두 번째 작업을 넣고, 진행 화면에서 취소한다.
   - `canceled` 상태가 보이고 Asset이 생기지 않아야 한다.
   - 실행 중인 작업의 취소 버튼은 없거나 `JOB_NOT_CANCELABLE` 문구로 막혀야 한다.
3. **GPU 쪽 작업 오류:**
   - 백엔드를 `POCKETVERSE_JOB_TIMEOUT_S=5`로 다시 띄워 실제 Worker에서 `JOB_TIMEOUT`을 일으킨다.
   - `JOB_TIMEOUT` 문구와 재시도 버튼이 보여야 하고, 성공 화면이나 미리보기로 넘어가면 안 된다.
   - 그 뒤 같은 Worker 프로세스가 기본 타임아웃으로 다음 작업을 성공시키는지 확인한다.
   - 실제 `GPU_OOM` 복구는 P2-GPU 실측(`PHASE2_GPU_WORKER.md`)을 근거로 인용하고, 이 작업에서 억지로 만들지 않는다.
   - 가짜 실패 경로를 제품 코드에 넣지 않는다.
4. **GPU 작업기 꺼짐:** Worker를 Ctrl+C로 종료한 뒤 진행 화면에 "꺼져 있음" 안내가 보이는지 확인한다.
   - 대기 중인 작업은 Worker를 다시 켜면 처리되어야 한다.

## 3. 회귀 테스트 (병합된 트리에서 다시 실행)
- backend: `pytest backend/tests`. `-m redis`는 Compose Redis의 빈 DB 14로 실행한다.
- gpu_worker·ai CPU 테스트. GPU 테스트(약 10분)는 병합 후 `gpu_worker/`·`ai/` 내용이 `d61076e`와 같다는 것을 `git diff --stat d61076e integration/phase2 -- gpu_worker ai`로 보이고 생략할 수 있다.
- web·engine: Vitest, build, 기존 Mock headed Playwright.
- 엔진 Playwright를 다시 돌릴 때 `.data/phase1/` 증거 폴더를 덮어쓰지 않는다. 출력 경로를 바꿀 수 없으면 sandbox 스펙만 실행하고 그 사실을 적는다.

## 4. 측정
- E2E 성공 작업의 시간을 기록한다.
  - 사용자 관점: 업로드 클릭부터 미리보기 첫 픽셀까지
  - 큐 관점: `queuedAt`/`startedAt`/`finishedAt`
- Worker 모델 로드 시간과 첫 작업(컴파일 포함) 여부도 함께 기록한다.
- 생성 중과 미리보기 중의 `nvidia-smi` 전용 VRAM 사용량을 기록한다. Chrome WebGL과 Worker가 GPU 8 GB를 함께 쓰는 상황이다.
  - 미리보기가 VRAM 부족으로 실패하면 우회하지 말고 그대로 보고한다.

## 5. Git·보안 확인
- `git ls-files`에 다음이 없는지 확인한다.
  - 업로드, 생성물(`*.ply`, `preview.png`, `thumb.webp`), 스크린샷
  - `.env`, 토큰, 모델 가중치
- 생성물이 `.data/storage/` 아래에만 있는지 확인한다.

## 완료 기준 (증거 포함)
- [ ] Compose Redis 전환 로그, 127.0.0.1 바인딩 출력
- [ ] 실서비스 E2E 성공 흐름 통과 출력과 스크린샷 경로, SHA-256 일치 증거
- [ ] 실패 경로 4건의 화면 문구·스크린샷·API 상태 증거
- [ ] 회귀 테스트 통과 출력(생략한 항목과 근거 포함)
- [ ] 측정표와 원본 경로
- [ ] `docs/benchmarks/PHASE2_INT_REPORT.md`와 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
