P5-INT: 새 워크트리에서 README 재현, 실서비스 E2E(세 브라우저), 원본 삭제·작업기 중단·정리·503 실검증, 작업기 상주 성능 재측정

# P5-INT 작업 명세

담당: Frontend Engineer (Codex). P5-WEB Worker가 이어서 맡는다. 보고는 한국어로 한다.

기준 브랜치: 로컬 `integration/phase5`
- Coordinator가 네 결과를 충돌 없이 병합했다: P5-WEB `74504bf`, P5-GPU `c1a951d`, P5-BACKEND `c941aab`, P5-ENGINE `b6cfe7d`.
- 그 위에 Coordinator 문서 커밋이 있다(루트 `README.md`, 이 명세, ARCHITECTURE D7·D8).
- 작업 브랜치 `taehoon1223/phase5-web`에서 `git merge --ff-only integration/phase5`로 시작한다.

먼저 읽을 것:
- `AGENTS.md`
- `docs/phase5/P5-CONTRACT.md` (정본)
- 루트 `README.md`: 이번 검증의 대상이다.
- `docs/benchmarks/PHASE5_GPU_WORKER.md`, `PHASE5_ENGINE.md`, `PHASE5_SOG_REVIEW.md`
- `.data/phase5/backend/REPORT.md`
- `docs/phase4/P4-INT.md`, `docs/benchmarks/PHASE4_INT_REPORT.md`: 실서비스 E2E 방식

## 목표
`docs/IMPLEMENTATION_PLAN.md`의 Phase 5 종료 기준을 실제 로컬 Supabase, 실제 backend, 실제 GPU 작업기로 증명한다.
- Mock 결과는 이 작업의 증거가 아니다.
- SOG 기준은 Coordinator가 이미 결정했다(도입 보류, ARCHITECTURE D8). 이번 범위가 아니다.

## 수정 가능 경로
- `web/**`: 실서비스 E2E 스펙, 발견한 웹 버그 수정
- `docs/benchmarks/PHASE5_INT_REPORT.md` (신규)
- 로그·스크린샷·측정 원본: `D:\Side_project\PocketVerse\.data\phase5\int\` (커밋 금지)
- 다른 경로에서 문제를 찾으면 직접 고치지 말고 `ask`로 재현 방법과 근거를 보낸다. 대상은 `backend/**`, `gpu_worker/**`, `ai/**`, `engine/**`, `supabase/**`, `scripts/**`, `infra/**`, 루트 `README.md`, `docs/**`다.
  - README의 명령이 틀렸거나 빠진 단계가 있으면 Coordinator가 README를 고친다. 네가 우회한 방법은 보고서에 그대로 적는다.

## 0. 디스크와 작업 공간 규칙 (사용자 지시)
- **C 드라이브는 거의 찼다.** 새 워크트리, 가상환경, `node_modules`, 캐시, 증거를 C에 만들지 않는다.
- pip·npm·Playwright 캐시는 이미 `D:\dev-cache\`로 옮겨져 있다(사용자 환경 변수). 바꾸지 않는다.
- 새로 만드는 작업 공간은 §1의 D 드라이브 워크트리 하나뿐이다.

## 1. README 재현: 새 워크트리 (종료 기준 "설치·실행")
1. **워크트리를 만든다.** `integration/phase5`는 `D:\Side_project\PocketVerse`에 체크아웃돼 있으므로 분리 HEAD로 만든다.
   ```powershell
   git -C 'D:\Side_project\PocketVerse' worktree add --detach 'D:\Side_project\PocketVerse-int-fresh' integration/phase5
   ```
   - 이후 "새 워크트리"는 이 경로를 말한다.
   - 웹을 고쳐 커밋했다면 `git -C <새 워크트리> checkout --detach taehoon1223/phase5-web`으로 따라간다. 최종 E2E는 최종 커밋에서 실행한다.
2. **새 비밀값 생성 경로를 확인한다.** `.env`가 없는 상태에서 `scripts/setup.ps1`을 README대로 실행한다.
   - 종료 코드와 출력을 남긴다.
   - `.env`에 Supabase 변수 6개가 값이 있는 상태로 생겼는지 확인한다. 이름과 "값 있음"만 기록하고 값은 쓰지 않는다.
   - 이 비밀값은 이미 떠 있는 스택과 맞지 않는다(README의 안내). 확인한 뒤 이 `.env`를 지운다.
   - `-Reset`처럼 볼륨을 지우는 명령은 쓰지 않는다.
3. **기존 스택용 설치 경로를 확인한다.** README 안내대로 `D:\Side_project\PocketVerse\.env`를 새 워크트리 루트로 복사한다. 그다음 `setup.ps1`을 다시 실행해 두 번째 실행도 종료 코드 0인지 본다.
4. **모델 가중치 단계를 확인한다.** 계정 로그인과 다운로드는 하지 않는다. 대신 아래를 확인한다.
   - 새 `.venv`에 `hf.exe`가 있고 `hf auth login --help`가 동작한다.
   - README의 `python -m pocketverse_ai.generate` 명령을 `HF_HUB_OFFLINE=1`로 기존 캐시에 대해 1회 실행해 성공한다.
     - GPU 잠금을 잡고 실행한다. GPU 작업기가 꺼진 상태여야 한다.
     - 입력은 `.data/phase1/ai/inputs/`의 이미지를 쓰고, `--out-dir`은 `.data/phase5/int/` 아래로 한다.
5. **시작한다.** README의 `start-pocketverse.ps1`을 실행한다. 다음을 기록한다.
   - 출력 전체와 단계별 소요 시간
   - 5개 포트(54321·54322·6379·8000·5173)의 바인딩. `netstat -ano`로 127.0.0.1(IPv6는 `::1`)에만 열렸는지 본다.
   - `.data/logs/`의 프로세스 기록
6. **간단한 흐름을 확인한다.** README §3의 네 단계(가입, 생성, 월드 저장, 공유)를 웹에서 한 번 해 본다. 화면이 README 설명과 다르면 기록한다.
7. **종료한다.** `stop-pocketverse.ps1`을 실행한다.
   - 관리 프로세스 3개가 끝나고 포트 8000·5173이 비었는지 본다.
   - Docker 서비스가 살아 있는지 본다.
   - `-IncludeDocker`도 1회 실행한다. 이어서 `start-pocketverse.ps1`이 Supabase와 Redis를 다시 띄우고 데이터가 남아 있는지(기존 사용자 로그인) 확인한다. P5-BACKEND가 남긴 미검증 항목이다.

§2 이후의 실서비스 검증도 새 워크트리에서 띄운 서비스로 한다. Playwright 스펙은 네 워크트리(`phase5-web`)에서 실행해 `127.0.0.1:5173`에 접속한다.

## 2. 사용자와 입력
- **사용자:** 웹 가입 화면으로 A(`p5-int-a-…@example.test`)와 B(`p5-int-b-…@example.test`)를 만든다. 익명 사용자는 저장된 세션이 없는 새 브라우저 컨텍스트다.
- **입력:** `.data/phase1/ai/inputs/`의 이미지를 쓴다. `mode`는 `.data/phase1/ai/outputs/p1-int-manifest.json`을 따른다.
- 입력, 생성물, 스크린샷은 SDK 예제에서 나왔으므로 커밋하지 않는다(`docs/LICENSE_REVIEW.md` §3).

## 3. 실서비스 E2E (headed Chrome, `POCKETVERSE_E2E_REAL=1`일 때만 실행)
기본 Mock 실행은 서비스 없이 그대로 통과해야 한다. 실서비스 화면에는 "MOCK 데이터" 표시가 없어야 한다.

1. **Phase 4 흐름 회귀:**
   - 가입, 로그인, 로그아웃, 세션 만료
   - 생성 → 미리보기
   - 월드 편집·저장·복원(변환 오차 ≤ 1e-4)
   - 저장 충돌
   - 사용자 격리: B의 토큰으로 A의 Asset·World·Job이 모두 `404`
   - Phase 4 스펙을 최종 커밋에서 다시 통과시킨다.
2. **공유 프록시 (종료 기준 "공유"):**
   - A가 Medium 3개와 **Ultra 1개**(`food-donut`, 약 18 MB)를 넣은 월드를 저장하고 공유한다. Ultra는 스트리밍 검증용이다. P5-BACKEND의 curl 검증은 50바이트 픽스처였다.
   - 익명 컨텍스트에서 `/s/:token`을 연다.
     - 네 오브젝트가 모두 그려지는지 확인한다. 스크린샷을 남긴다.
     - 네트워크 기록으로 파일 요청이 모두 `/api/v1/shared/{token}/assets/...`이고 Storage(`54321`)로 가지 않는지 확인한다.
   - `GET /shared/{token}` 응답 본문·헤더와 파일 응답 헤더 전체에서 다음을 검색해 0건이어야 한다: 소유자 UUID, `owner_id`, 이메일, `storage/v1`, `/object/`, `54321`
   - 익명으로 내려받은 PLY 4개의 SHA-256이 소유자용 `GET /assets/{id}`의 `X-Content-SHA256` 및 Storage 원본과 같은지 확인한다. Ultra의 응답 크기와 `Content-Length`도 기록한다.
   - 폐기 직후 같은 파일 요청 3종이 `404`이고, 뷰어를 새로고침하면 404 안내가 나오는지 확인한다.
3. **업로드 원본 삭제 (종료 기준 "업로드 원본"):** 각 경우마다 작업 ID와 `uploads/{owner}/{job}/` 목록을 서비스 역할로 조회해 기록한다.
   - **성공:** 3-2의 생성들
   - **실패:** backend만 `POCKETVERSE_JOB_TIMEOUT_S=5`로 다시 띄우고 Medium 1개를 생성해 `JOB_TIMEOUT`을 만든다.
     - 화면 문구를 확인하고 원본이 지워졌는지 본다.
     - 끝나면 기본값으로 되돌린다. 바꾸고 되돌린 방법을 보고서에 적는다.
   - **취소:** 작업 2개를 연달아 넣고, 대기 중인 두 번째를 웹에서 취소한다. 취소 직후 원본이 없는지 본다.
   - **작업기 중단:** 3-4에서 확인한다.
4. **작업기 중단 (종료 기준 "작업기 중단"):**
   - Medium 1개를 넣고 `sampling` 단계에 들어가면 Low 1개를 대기열에 넣는다.
   - 새 워크트리 `.data/logs/gpu-worker.pid`(JSON)의 `id` 프로세스를 `taskkill /T /F`로 강제 종료한다.
   - 웹 화면과 `GET /api/v1/generations/{jobId}`가 `failed`, `WORKER_LOST`를 보일 때까지의 시간을 기록한다. 60초를 넘으면 안 된다. 화면 문구는 계약 §3이다.
   - `start-pocketverse.ps1`을 다시 실행한다.
     - 복구 로그가 중단 작업을 `WORKER_LOST`로 확정하는지 본다.
     - 그 원본과 `{DATA}/gpu-staging/`의 남은 폴더가 지워졌는지 본다.
     - 대기하던 Low 작업이 처리되는지 본다.
   - 시각은 UTC로 기록한다.
5. **정리 명령 (종료 기준 "정리 명령"):**
   - 먼저 dry-run을 실행하고 대상 수와 ID를 기록한다. P5-BACKEND 시점에는 Phase 5 이전에 남은 원본 2건이 대상이었다.
   - Medium 작업 하나가 진행 중인 동안 `--apply`를 실행한다.
     - dry-run 대상이 지워졌는지 확인한다.
     - 진행 중인 작업의 원본과 그 작업이 이어서 게시한 파일이 남았는지 확인한다.
   - 다시 dry-run을 돌려 대상이 0건(또는 남은 이유가 설명되는 건수)인지 본다.
   - 고아 Asset 파일도 하나 확인한다. 서비스 역할로 `assets/{A}/{새 UUID}/` 아래에 테스트 파일을 올리고, `storage.objects.created_at`을 1시간 전으로 바꾼 다음 `--apply`가 지우는지 본다. P5-BACKEND 테스트와 같은 준비 방법이다.
6. **503과 웹 문구 (종료 기준 "오류"):** 한 번에 하나씩 멈췄다가 바로 되살린다. `down`이나 볼륨 삭제는 쓰지 않는다.
   - Redis: Redis Compose(`infra/docker-compose.yml`)의 `redis` 서비스만 `stop` 한 상태에서 라이브러리와 생성 화면
   - Storage: Supabase Compose(`-p pocketverse-supabase`)의 `storage` 서비스만 `stop` 한 상태에서 라이브러리(서명 URL 발급)
   - DB: 같은 Compose의 `db` 서비스만 `stop` 한 상태에서 월드 목록
   - Compose 인자는 `scripts/pocketverse-processes.ps1`의 `$redisArgs`·`$supabaseArgs`와 같게 쓴다.
   - 각각 API가 `503 SERVICE_UNAVAILABLE`과 맞는 `details.service`를 주는지 본다. 웹이 계약 §5 문구를 보이는지 화면으로 확인한다.
   - 되살린 뒤 정상 응답으로 돌아오는지도 본다.
   - 이 동안의 backend 로그(`.data/logs/`)에서 접속 문자열·키·JWT 값이 0건인지 확인한다.
7. **WebGL2 안내:**
   - 엔진은 WebGL2 장치를 만들지 못하면 `name === 'WebGL2UnavailableError'`로 거부한다(ARCHITECTURE D7).
   - 웹이 이 이름으로 판별해 계약 §8 문구를 보이는지 확인한다. 이 이름이 아닌 엔진 초기화 오류는 기존 오류 처리로 가야 한다.
   - 확인 방법: 테스트 준비로 `HTMLCanvasElement.prototype.getContext`가 `'webgl2'`에 `null`을 돌려주게 한다. 미리보기, 에디터, 공유 뷰어 세 화면에서 확인하고, 준비 방법을 보고서에 적는다.
8. **지연 로딩:** 실서비스 모드에서 로그인, 라이브러리, 월드 목록 화면을 열었을 때 PlayCanvas 청크 요청이 0건인지 네트워크 기록으로 확인한다.

## 4. 브라우저 (종료 기준 "브라우저")
- **Chrome:** §3 전체
- **Edge(`channel: msedge`)와 Firefox(Playwright firefox):** 핵심 흐름을 실서비스로 확인한다.
  - 핵심 흐름: 로그인, 생성 결과 미리보기, 에디터 열기·편집·저장·복원, 공유 뷰어
  - 환경 3종의 렌더링 스크린샷을 남긴다.
- **Mock 스위트:** 세 브라우저 모두 최종 커밋에서 전체를 한 번에 실행한다.
  - 개별 테스트를 다시 돌려 통과시키지 않는다. P5-WEB의 마지막 전체 실행은 49/51이었고, 테스트 수정은 그 뒤에 있었다.
- **Firefox 종료 지연:**
  - P5-WEB에서 에디터가 열린 상태로 Firefox 컨텍스트를 닫으면 90초 넘게 멈췄다. 그래서 테스트를 다른 페이지로 먼저 이동하게 바꿨다.
  - 페이지를 닫을 때 엔진 `destroy()`가 불리는지 Firefox에서 확인한다(콘솔 기록이나 테스트용 계측).
  - 원인이 엔진에 있으면 `ask`한다.
- **Safari:** 미검증으로 기록한다.

## 5. 성능 재측정 (종료 기준 "성능", 계약 §7)
- **조건:**
  - 새 워크트리의 서비스를 띄운 상태다. GPU 작업기는 모델을 로드했고, 캐시 반납은 기본값이며, 측정 전에 생성을 1회 이상 끝냈다.
  - 측정 중에는 대기열이 비어 있어야 한다.
- **측정:** 엔진 하네스 `node scripts/run-benchmark.mjs phase5-performance`(`engine/README.md`)를 쓴다. 1080p, headed Chrome, Phase 3 실제 Medium 5개, 환경 3종 × 3회다.
  - 하네스는 공용 GPU 잠금을 잡는다. 시작 스크립트는 작업기 준비가 끝나면 잠금을 반납하므로 충돌하지 않는다.
- **기록:**
  - 회차별 평균 FPS, 1% low, GPU p95
  - 에디터 렌더링 중과 작업기 대기 중의 GPU 전용 메모리(`nvidia-smi`, 1초 간격)
- **판정과 재측정:**
  - 모든 회차가 1% low ≥ 55 FPS, GPU p95 ≤ 10 ms여야 한다.
  - 못 미친 회차가 있으면 그 환경만 5회 다시 잰다. 그중 하나라도 못 미치면 멈추고 보고한다.
- **비교 대상:** P5-ENGINE의 엔진 단독 수치(`PHASE5_ENGINE.md`)

## 6. 화면 확인 자료 (종료 기준 "화면")
Coordinator가 볼 수 있게 실서비스 스크린샷을 `.data/phase5/int/screens/`에 남긴다.
- 화면별 로딩, 빈 상태, 오류 상태
- 환경 3종에 실제 오브젝트 5개를 둔 에디터

빈 상태는 새 사용자 B로 만든다. 오류 상태는 §3-6의 장애 때 찍는다.

## 7. 회귀와 비밀값
- **backend:** `pytest backend/tests -q -s -W error::starlette.exceptions.StarletteDeprecationWarning` 전체
- **gpu_worker·ai:** CPU 테스트 전체. GPU 테스트는 P5-GPU 결과와 §3의 실제 생성으로 갈음한다. `git diff --stat c1a951d HEAD -- gpu_worker ai`가 비어 있는지 보고서에 적는다.
- **engine:** Vitest, typecheck, build, headed `test:phase3`. 엔진 테스트가 `.data/phase1/`, `.data/phase3/engine/`, `.data/phase5/engine/`의 증거를 덮어쓰지 않게 출력 경로를 확인한다.
- **web:** Vitest, typecheck, build. 엔진 청크 경고의 크기와 근거는 P5-WEB 보고와 비교해 적는다.
- **비밀값:**
  - 검사 범위: `web/dist`, `git log -p main..HEAD`, 추적 파일, `.data/logs/`, `.data/phase5/int/`
  - 찾을 값: Service Role Key, JWT 비밀값, DB 접속 문자열, DB 암호. 출력에는 건수만 남긴다.
  - 변수 이름(`SERVICE_ROLE`, `JWT_SECRET`, `DB_URL`, `DB_PASSWORD`)과 포트 `54322`도 `web/dist`에서 검색한다.
- **Git 추적 파일:** 업로드, 생성물, 스크린샷, `.env`, `.env.local`, 토큰, 모델 가중치가 없는지 확인한다.

## 8. 정리
- B와 B의 데이터, 시험용 작업, 정리 명령 시험 파일을 지운다.
- A의 월드(공유를 하나 다시 만들어 둔다)와 Asset은 Coordinator 확인용으로 남긴다. 공유 토큰은 `.data/phase5/int/`에만 적고 보고서에는 쓰지 않는다.
- 서비스는 `stop-pocketverse.ps1`로 끈다. Supabase 스택과 Compose Redis는 켜 둔다.
- 새 워크트리 `D:\Side_project\PocketVerse-int-fresh`는 지우지 않는다. Coordinator가 확인한 뒤 지운다.

## 완료 기준 (증거 포함)
- [ ] README 재현표: README 단계별 명령, 종료 코드, 소요 시간, README와 달랐던 점
- [ ] §3 1~8 통과 출력과 스크린샷. 공유 검색 결과, SHA-256 대조, 원본 삭제 목록, 중단 시간표(UTC), 정리 명령 전후 출력, 503 표
- [ ] 브라우저별 결과: Chrome 전체, Edge·Firefox 핵심 흐름, 세 브라우저 Mock 전체 1회 실행, Firefox 종료 확인
- [ ] 성능표(9회 이상)와 VRAM 기록
- [ ] 화면 확인 자료 목록
- [ ] 회귀 테스트 통과 출력(생략한 항목과 근거 포함)과 비밀값 점검 결과(건수만)
- [ ] `docs/benchmarks/PHASE5_INT_REPORT.md`, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
