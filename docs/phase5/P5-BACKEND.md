P5-BACKEND: 공유 파일 프록시, 원본 삭제(취소), WORKER_LOST 판정, 정리 명령, 503 오류, 테스트 안정성, Windows 실행 스크립트 (Backend Engineer)

# P5-BACKEND 작업 명세

담당: Backend Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase5/P5-CONTRACT.md` (정본)**
- `docs/phase4/P4-CONTRACT.md` v1.2
- `docs/ARCHITECTURE.md` D2·D10
- `shared/schemas/generation-job.schema.json` (`WORKER_LOST` 추가됨)
- `backend/README.md`, `backend/*.py`, `scripts/*.ps1`, `gpu_worker/setup.ps1`·`start.ps1`, `infra/docker-compose.yml`, `supabase/README.md`
- `docs/benchmarks/PHASE4_INT_REPORT.md`: 서명 URL 만료 테스트 실패와 접속 문자열 노출 기록

로컬 Supabase 스택은 Phase 4 것이 실행 중이다(계약 §0).
- 이 Phase에서 스택을 시작·중지·초기화할 수 있는 것은 이 작업뿐이다.
- `-Reset`은 하기 전에 `ask`한다.
- 비밀값은 계약 §0의 위치에서 필요한 변수만 이 워크트리의 Git 제외 파일로 복사한다.

## 수정 가능 경로
- `backend/**`
- `supabase/**`: 필요한 경우만. 마이그레이션은 새 파일로 추가하고, 기존 파일은 고치지 않는다.
- `scripts/**`, `infra/**`
- 루트 `.env.example`
- `.gitignore`: 실행 스크립트의 로그·PID 파일 제외 항목 추가만
- 로그: `D:\Side_project\PocketVerse\.data\phase5\backend\`
- 그 외 경로는 수정 금지
  - `gpu_worker/`와 `web/`의 기존 스크립트는 호출만 한다.
  - 그 스크립트에 고칠 점이 있으면 `ask`로 알린다.

## 구현
1. **공유 파일 프록시 (계약 §1):**
   - `GET /shared/{token}`의 `urls`를 backend 경로로 바꾸고, 공유 항목에서 `urlsExpireAt`을 뺀다.
   - `GET /shared/{token}/assets/{assetId}/{kind}`를 추가한다.
     - 요청마다 토큰 → World → 참조 Asset 순서로 확인한다.
     - Storage에서 서비스 역할로 읽어 스트리밍한다.
     - 헤더는 계약 §1을 따른다.
   - Storage 클라이언트(httpx)로 스트리밍하는 방법은 설치한 버전의 소스로 확인하고 출처를 적는다.
2. **취소 시 원본 삭제 (계약 §2):**
   - `DELETE /generations/{jobId}`가 성공하면 그 원본을 지운다.
   - 삭제가 실패해도 응답은 `204`다. 로그만 남긴다.
3. **`WORKER_LOST` 판정 (계약 §3):**
   - `GET /generations/{jobId}`가 판정 규칙을 적용한다. 읽기 전용이다.
   - RQ가 `AbandonedJobError`로 실패 처리한 작업도 `WORKER_LOST`로 응답한다.
     - 판별 방법은 rq 3.0.1의 `rq/registry.py`에서 확인한다.
   - 스키마의 `errorCode`에는 `WORKER_LOST`가 이미 들어 있다.
     - `backend/contracts.py`의 작업 오류 코드 `Literal`에도 더한다.
     - 빠뜨리면 작업기가 기록한 `WORKER_LOST` meta가 스키마 검증을 통과한 뒤 응답 모델에서 `500`이 된다.
4. **정리 명령 (계약 §4):**
   - backend 패키지 안에 명령을 만든다. 기본은 dry-run이고, `--apply`일 때만 지운다.
   - Storage 목록 API와 객체 생성 시각을 읽는 방법은 설치한 Storage 버전(`supabase/compose.yml`의 이미지)의 문서나 소스로 확인한다.
5. **`SERVICE_UNAVAILABLE` (계약 §5):**
   - Redis, DB, Storage 연결 실패를 `503`과 `details.service`로 바꾼다.
   - 기존 `500 INTERNAL` Redis 처리를 대신한다.
   - 연결 실패가 아닌 오류는 그대로 `500 INTERNAL`이다.
6. **로그·테스트 출력 (계약 §6):**
   - 접속 문자열과 키가 로그, 예외 메시지, 테스트 실패 출력에 나오지 않게 한다.
   - 2초 서명 URL 만료 테스트의 원인을 찾아 고친다.
   - Starlette 경고의 원인을 고친다.
7. **OpenAPI:** 스냅샷을 갱신하고 일치 테스트를 유지한다.
8. **Windows 실행 스크립트 (계약 §9):**
   - `scripts/setup.ps1`, `scripts/start-pocketverse.ps1`, `scripts/stop-pocketverse.ps1`를 만든다.
   - 모든 포트가 127.0.0.1인지 시작 스크립트가 확인하고 출력한다.
   - 모델 가중치와 토큰은 다루지 않는다. 안내만 한다.
   - `backend/README.md`에 정리 명령과 새 스크립트를 적는다.

## 테스트
- **공유 프록시:**
  - 익명으로 세 가지 파일을 받는다. 바이트의 SHA-256이 원본과 같아야 한다.
  - 참조하지 않는 같은 소유자 Asset, 남의 토큰, 폐기된 토큰은 모두 `404`다.
  - 폐기 직후 다음 요청이 `404`다.
  - 공유 응답과 파일 응답의 본문·헤더에 소유자 UUID와 `/storage/v1`이 없다.
- **취소:** 취소한 뒤 원본이 Storage에 없다.
- **`WORKER_LOST`:** 실제 Redis에서 상태 키와 RQ 작업 상태를 만들어 판정을 확인한다.
  - 상태 키 없음 → 중단
  - 다른 `currentJobId` → 중단
  - 같은 `currentJobId` → 진행 중
  - `AbandonedJobError` 실패 → 중단
- **정리 명령:** 실제 스택에서 고아 원본, 고아 Asset 파일, 파일 없는 행을 만든 뒤 확인한다.
  - dry-run은 아무것도 지우지 않는다.
  - `--apply`는 조건에 맞는 것만 지운다.
  - 시간 조건 안쪽의 객체와 진행 중인 작업의 원본은 남는다.
  - Redis가 꺼져 있으면 0이 아닌 종료 코드로 끝나고 지우는 것이 없다.
  - 시간 조건은 테스트에서 줄일 수 있게 하되, 기본값은 계약대로다.
- **`503`:** Redis, DB, Storage 연결 실패를 각각 흉내 내 `503`과 `details.service`를 확인한다.
- **비밀값 출력:** 연결 실패를 일부러 일으키고, 캡처한 출력(로그 포함)에 접속 문자열, 비밀번호, 서비스 역할 키가 없는지 값으로 검사한다.
- **안정성:** 서명 URL 만료 테스트를 30회 연속 실행해 실패 0을 확인한다(명령과 출력 요약).
- **기존 테스트:** 전체 backend 테스트가 통과해야 한다. Phase 4의 105개에서 줄어든 테스트가 있으면 이유를 적는다.

## 완료 기준 (증거 포함)
- [ ] 위 테스트의 통과 출력 (신규 수와 전체 수). Starlette 경고가 출력에 없음.
- [ ] 서명 URL 만료 테스트 30회 연속 통과, 원인과 수정 내용
- [ ] 실제 서버와 스택으로 curl 시나리오
  - 순서: 공유 → 익명 파일 3종 다운로드(SHA-256 일치) → 폐기 → 즉시 `404`
  - 응답에 UUID가 없음을 grep 결과로 보인다.
- [ ] 정리 명령 dry-run과 `--apply` 출력 (실제 스택)
- [ ] `setup.ps1`(두 번째 실행 포함), `start-pocketverse.ps1`, `stop-pocketverse.ps1` 실행 로그
  - 127.0.0.1 바인딩 확인 출력을 포함한다.
  - GPU 작업기를 띄우는 단계는 GPU 잠금을 잡고 실행한다.
- [ ] OpenAPI 스냅샷, `.env.example`, `backend/README.md`, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
