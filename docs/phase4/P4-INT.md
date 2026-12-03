P4-INT: 두 사용자·익명 사용자 실서비스 E2E (가입·생성·월드 저장·복원·충돌·공유·격리)와 비밀값 점검

# P4-INT 작업 명세

담당: Frontend Engineer (Codex, P4-WEB Worker가 이어서 맡는다). 보고는 한국어로 한다.
기준 브랜치: 로컬 `integration/phase4`. Coordinator가 P4-BACKEND `5cc045f`, P4-GPU `502c9c4`, P4-WEB `c99a1aa`를 충돌 없이 병합했다. 작업 브랜치에서 `git merge --ff-only integration/phase4`로 시작한다.

먼저 읽을 것:
- `AGENTS.md`
- `docs/phase4/P4-CONTRACT.md` (정본)
- `docs/phase3/P3-INT.md`, `docs/benchmarks/PHASE3_INT_REPORT.md`: 실서비스 실행 방법
- `docs/benchmarks/PHASE4_GPU_WORKER.md`
- `supabase/README.md`, `scripts/start-supabase.ps1`

## 목표
Phase 4 종료 기준(`docs/IMPLEMENTATION_PLAN.md`)을 실제 로컬 Supabase, 실제 backend, 실제 GPU 작업기로 증명한다. Mock 결과는 이 작업의 증거가 아니다.

## 수정 가능 경로
- `web/**`: 실서비스 E2E 스펙, 발견한 웹 버그 수정
- `docs/benchmarks/PHASE4_INT_REPORT.md` (신규)
- 로그·스크린샷·측정 원본: `D:\Side_project\PocketVerse\.data\phase4\int\` (커밋 금지)
- `backend/**`, `gpu_worker/**`, `ai/**`, `engine/**`, `supabase/**`, `scripts/**`, `infra/**`에서 문제를 찾으면 직접 고치지 말고 `ask`로 재현 방법과 근거를 보낸다.

## 1. 실행 환경
- **스택 관리:** 이 작업에서는 네가 로컬 Supabase 스택의 시작·중지·초기화를 맡는다(계약 §7). 다른 Worker는 모두 끝났다.
- **처음부터 재현 (종료 기준 1):**
  - 이 워크트리에서 `scripts/start-supabase.ps1 -Reset`을 실행한다. 기존 스택은 다른 워크트리의 `.env`로 시작됐다.
  - 이 워크트리 루트 `.env`에 Supabase 변수가 없으면 스크립트가 새 비밀값을 만든다. 볼륨을 지우므로 새 비밀값과 맞는다. 다른 워크트리의 복사본은 더 이상 쓰지 않는다.
  - 마이그레이션 적용 출력과 `docker compose ps` 출력을 남긴다.
  - 그다음 `pytest backend/tests`(RLS 테스트 포함)를 이 스택으로 실행한다.
- **비밀값:**
  - backend·GPU 작업기는 루트 `.env`를 쓴다. 웹은 `web/.env.local`에 `VITE_SUPABASE_URL`과 `VITE_SUPABASE_ANON_KEY`만 둔다.
  - 값을 메시지·로그·커밋·보고서에 쓰지 않는다. 두 파일이 `git check-ignore`로 제외되는지 확인한다.
- **Redis:** Compose Redis(`pocketverse-redis-1`, 127.0.0.1:6379)를 그대로 쓰고 멈추지 않는다.
- **서비스:** backend, GPU 작업기(CUDA 캐시 반납 기본값), `npm run dev --prefix web`(실제 API 모드)을 띄운다.
- **바인딩:** 54321·54322·6379·8000·5173이 127.0.0.1(IPv6는 `::1`)에만 열려 있는지 확인한다. `netstat -ano` 출력을 남긴다.
- **GPU 잠금:** GPU를 쓰는 동안 GPU 잠금(`.data/locks/`) 규칙을 따른다.

## 2. 사용자와 입력
- **사용자:** 웹 가입 화면으로 A(`p4-int-a-…@example.test`)와 B(`p4-int-b-…@example.test`)를 만든다. 익명 사용자는 저장된 세션이 없는 새 브라우저 컨텍스트다.
- **입력:** `.data/phase1/ai/inputs/`의 이미지를 쓴다. 입력 종류는 `.data/phase1/ai/outputs/p1-int-manifest.json`의 `mode`를 따른다.
  - A: `fig-explorer`(웹 업로드, Medium), `food-donut`(API, Medium), `obj-stand-mixer`(API, Medium, §3-7 삭제 시험용)
  - B: `obj-watering-can`(API, Low)
- 입력과 생성물, 스크린샷은 SDK 예제에서 나온 것이므로 커밋하지 않는다(`docs/LICENSE_REVIEW.md` §3).

## 3. 실서비스 E2E (headed Chrome, `POCKETVERSE_E2E_REAL=1`일 때만 실행)
`web/tests/browser/real-*.spec.ts`를 확장하거나 새 스펙을 추가한다. 기본 Mock 실행(`npm run test:browser`)은 서비스 없이 그대로 통과해야 한다. 실서비스 화면에는 "MOCK 데이터" 표시가 없어야 한다.

1. **가입·로그인·로그아웃 (종료 기준 2):**
   - A 가입 → 새로고침 후 세션 유지 → 로그아웃 → 보호된 화면 접근 시 로그인 화면 → 다시 로그인하면 원래 화면으로 돌아온다.
   - 세션 만료 처리: 저장된 access token을 무효화한 뒤 API 호출이 `401`이면 로그인 화면으로 가고, 다시 로그인하면 원래 화면으로 돌아오는지 본다. 무효화 방법은 테스트 준비로 보고서에 적는다.
2. **생성 → 미리보기 (종료 기준 5):**
   - 권리 확인을 체크하지 않으면 업로드할 수 없는지 확인한다.
   - A가 웹에서 `fig-explorer`를 올려 실제 생성이 끝나고 미리보기에 실제 Splat이 보이는지 확인한다. 클릭 → 첫 픽셀 시간과 작업 ID, assetId를 기록한다.
   - 생성이 끝난 뒤 작업기 상주 상태의 `nvidia-smi` 전용 VRAM을 기록한다(Phase 3 최대 7,743 MiB와 비교).
3. **월드 편집·저장·복원 (종료 기준 5):**
   - A가 방 환경 월드를 만들고 A의 Asset 3개를 넣어 이동·회전·크기를 바꾸고 저장한다.
   - 새로고침 뒤 복원 문서가 저장 직전 문서와 같은지 확인한다(변환 오차 ≤ 1e-4, 이름·환경·설정 일치).
   - `GET /api/v1/worlds/{id}` 응답, `ETag`, DB의 `app.worlds`·`app.world_objects` 행(서비스 역할로 조회, 순서 포함)이 같은 문서인지 확인한다.
4. **저장 충돌:**
   - A가 같은 월드를 두 탭에서 연다. 탭 1에서 저장한 뒤 탭 2에서 저장한다.
   - 탭 2에 "다른 곳에서 먼저 저장됐어요" 안내가 나오고, 다시 불러오면 탭 1의 문서와 새 `revision`이 보이는지 확인한다.
   - API로도 `If-Match` 없음 `422`, 다른 값 `409 WORLD_CONFLICT`(`details.revision`)를 확인한다.
5. **공유와 익명 열람 (종료 기준 4):**
   - A가 공유 대화상자에서 링크를 만들고 복사한다.
   - 익명 컨텍스트에서 `/s/:token`을 열어 월드가 보이는지 확인한다. 편집 도구·저장 버튼이 없어야 한다. 스크린샷을 남긴다.
   - `GET /shared/{token}` 응답을 전체 탐색해 소유자 정보(`ownerId`, `owner_id`, 이메일)가 없는지 확인한다. `assets`에는 월드가 참조하는 Asset만 있어야 한다. A의 참조하지 않는 Asset(`obj-stand-mixer`)은 없어야 한다.
   - 익명으로 `PUT /worlds/{id}`와 `GET /assets/{id}`가 `401`인지 확인한다.
   - A가 링크를 폐기한 뒤 익명 화면을 새로고침하면 404 안내가 나오고, `GET /shared/{token}`이 `404`인지 확인한다.
   - 폐기 전에 받은 서명 URL은 만료(600초)까지 유효하다(알려진 동작). 폐기 직후 그 URL의 응답 코드와 `urlsExpireAt`을 기록만 한다.
6. **사용자 격리 (종료 기준 3):**
   - B가 웹으로 로그인하면 A의 Asset·World가 목록에 없다. A의 월드 주소를 직접 열면 찾을 수 없음 안내가 나온다.
   - B의 토큰으로 API를 호출한다. A의 Asset(`GET`·`PATCH`·`DELETE`, `/ply|preview|thumbnail`), World(`GET`·`PUT`·`DELETE`, 공유 만들기·폐기), Job(`GET`·`DELETE /generations/{jobId}`)이 모두 `404`여야 한다. 호출 뒤 A의 데이터가 바뀌지 않았는지도 본다.
   - B가 A의 Asset을 참조하는 World를 저장하면 거부되는지 본다.
   - 공개 키와 B의 토큰으로 Storage를 직접 호출한다. A의 객체 읽기(`authenticated`·`public` 경로), 서명 URL 만들기, 목록, 업로드가 모두 거부돼야 한다.
   - Data API: `/rest/v1/`과 `/graphql/v1`이 게이트웨이에 없는지(`404`) 확인한다.
7. **401과 Asset 삭제:**
   - API에 토큰 없음, 서명 위조, 만료 토큰으로 호출해 `401 UNAUTHORIZED`인지 본다. 만료 토큰은 JWT 비밀값으로 만든 테스트 준비임을 보고서에 적는다.
   - A가 월드에 넣은 Asset 삭제를 시도하면 `409 ASSET_IN_USE` 안내와 월드 링크가 나와야 한다.
   - 월드에서 빼고 저장한 뒤 삭제가 성공하고, DB 행과 Storage 객체 5개가 사라졌는지 서비스 역할로 확인한다.
   - 생성 작업이 끝난 뒤 `uploads` 버킷의 원본이 남는지 기록한다(보존 정책은 Phase 5에서 정한다).

## 4. 비밀값 점검 (종료 기준 6)
- `npm run build --prefix web` 결과(`web/dist`)에서 Service Role Key, JWT 비밀값, DB 접속 문자열, DB 암호의 값이 0건인지 확인한다.
  - 변수 이름(`SERVICE_ROLE`, `JWT_SECRET`, `DB_URL`, `DB_PASSWORD`)과 포트 `54322`도 검색한다.
  - 공개 키가 번들에 있는 것은 정상이다.
- `git log -p main..HEAD`와 추적 파일에도 같은 값이 0건인지 확인한다.
- 출력에는 건수만 남기고 값은 남기지 않는다.

## 5. 회귀와 확인
- **backend:** `pytest backend/tests` 전체(§1). `-m redis`는 Compose Redis의 빈 DB 14로 실행한다.
- **gpu_worker·ai:** CPU 테스트를 돌린다.
  - `git diff --stat 502c9c4 HEAD -- gpu_worker ai`가 비어 있으면 GPU 테스트는 P4-GPU 결과와 §3의 실제 생성으로 갈음한다.
- **web·engine:** Vitest, build, typecheck, Mock headed Playwright(web 전체, engine `test:phase3`)
  - 엔진 테스트 출력이 `.data/phase1/`이나 `.data/phase3/engine/` 증거를 덮어쓰지 않게 한다.
- **Git 추적 파일:** 업로드, 생성물, 스크린샷, `.env`, `.env.local`, 토큰, 모델 가중치가 없는지 확인한다.
- **정리:**
  - B와 B의 데이터, 삭제 시험용 데이터는 지운다.
  - A의 월드(공유를 하나 다시 만들어 둔다)와 Asset은 Coordinator 확인용으로 남긴다. 공유 토큰은 `.data/phase4/int/`에만 적고 보고서에는 쓰지 않는다.
  - Redis 큐와 상태 키의 정리 상태를 기록한다.
- **서비스 종료:** backend, GPU 작업기, Vite를 종료한다. Supabase 스택과 Compose Redis는 남긴다.

## 완료 기준 (증거 포함)
- [ ] `-Reset`부터 재현된 스택, 마이그레이션·바인딩 출력, backend 전체 테스트 출력
- [ ] 실서비스 E2E 1~7 통과 출력, 화면별 스크린샷(가입·생성·에디터·충돌·익명 뷰어·폐기 후·B의 목록), 문서·DB 비교 원본
- [ ] 생성 기록(작업 ID, assetId, 생성 시간, 클릭 → 첫 픽셀), 생성 뒤 VRAM
- [ ] 격리 호출표(경로, 사용자, 기대 코드, 실제 코드)
- [ ] 번들·Git 비밀값 점검 결과(건수만)
- [ ] 회귀 테스트 통과 출력(생략한 항목과 근거 포함)
- [ ] `docs/benchmarks/PHASE4_INT_REPORT.md`, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
