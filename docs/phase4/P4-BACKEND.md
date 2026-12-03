P4-BACKEND: 로컬 Supabase(Auth·DB·Storage)와 마이그레이션·RLS, 인증·소유권·공유 API (Backend Engineer)

# P4-BACKEND 작업 명세

담당: Backend Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase4/P4-CONTRACT.md` (정본)**
- `docs/phase3/P3-CONTRACT.md` §3·§4, `docs/phase2/P2-CONTRACT.md`
- `docs/DATA_MODEL.md` §5·§6
- `docs/ARCHITECTURE.md`
- `shared/schemas/*`
- `backend/README.md`, `backend/*.py`

P4-GPU와 P4-WEB은 이 작업의 1단계(스택·마이그레이션)가 끝나야 실제 스택으로 검증할 수 있다. 1단계를 먼저 끝내고 커밋한 뒤 `ask`로 알린다. 그 뒤 2단계를 이어 간다(Coordinator 답을 기다리지 않아도 된다).

## 수정 가능 경로
- `supabase/**` (CLI 프로젝트, 설정, 마이그레이션, 시드는 테스트용만)
- `backend/**`
- `scripts/start-supabase.ps1`(신규), `scripts/start-backend.ps1`
- 루트 `.env.example`
- `.gitignore`: Supabase CLI 로컬 산출물 제외 항목 추가만
- 로그: `D:\Side_project\PocketVerse\.data\phase4\backend\`
- 그 외 경로는 수정 금지

## 1단계: 로컬 Supabase와 마이그레이션
> 2026-12-03 변경: CLI의 바인딩 문제로 계약 §0 v1.1에 따라 자체 호스팅 Compose를 쓴다. 아래의 CLI·`supabase db reset` 관련 문장은 `scripts/start-supabase.ps1`과 `-Reset`으로 읽는다. 세부 조건은 Coordinator 답장(msg_31bdbfa8fb1f)에 있다.

1. **CLI 설치와 스택 시작:** Supabase CLI를 설치하고 버전을 고정한다. npm devDependency처럼 저장소에서 재현할 수 있는 방식을 쓰고, 확인한 설치 방법을 보고서에 적는다.
   - `supabase/` 프로젝트를 만들고 로컬 스택을 시작한다.
   - **바인딩 확인:** 열린 포트의 LISTEN 주소를 확인한다. 127.0.0.1이 아니면 설정으로 바꿀 수 있는지 CLI 소스·문서로 확인하고, 안 되면 `ask`한다(계약 §0).
   - 쓰지 않는 서비스(예: Realtime, Edge Functions, Studio)를 끌 수 있으면 끄고 근거를 적는다.
2. **마이그레이션:**
   - 계약 §2의 `app` schema, 테이블, 제약, 인덱스, 트리거(profiles), RLS 정책, 권한
   - `app` schema를 Data API에서 제외하는 설정
   - 계약 §3의 버킷 2개와 크기 제한
   - `supabase db reset` 한 번으로 처음부터 재현되어야 한다.
3. **RLS 테스트 (pytest, 실제 로컬 스택):**
   - 사용자 A·B를 Auth로 가입시킨다.
   - B는 A의 assets, worlds, world_objects, profiles를 읽지도, 고치지도, 지우지도 못한다.
   - B는 A의 Asset을 참조하는 world_objects를 만들지 못한다.
   - `authenticated`는 assets INSERT와 `name` 외 열 UPDATE를 못 한다.
   - `anon`은 아무것도 못 한다.
   - 공개 키와 사용자 토큰으로 Data API에서 `app` 테이블에 접근할 수 없다.
   - 공개 키와 사용자 토큰으로 Storage의 두 버킷에서 객체를 읽거나 쓸 수 없다.
4. **실행 스크립트와 환경 변수:**
   - `scripts/start-supabase.ps1`은 Docker 확인, 시작, 상태 출력을 한다.
   - `.env.example`에는 필요한 변수 이름과 얻는 방법을 적는다.
5. **커밋하고 알림:**
   - 1단계를 커밋하고 `ask`로 알린다.
   - 내용: 커밋 해시, 스택 주소·포트, GPU·웹이 쓸 환경 변수 이름, `supabase status`로 키를 얻는 방법
   - 키 값 자체는 메시지에 적지 않는다.

## 2단계: backend
1. **JWT 검증 (계약 §1):** 서명, `exp`, `aud`, `iss`를 확인하고 `401 UNAUTHORIZED`를 반환한다. 테스트에는 만료, 위조 서명, 다른 aud, 형식 오류를 넣는다.
2. **저장소 교체:**
   - `AssetStore`·`WorldStore`의 Supabase 구현을 만든다(Postgres 직접 연결과 Storage).
   - 사용자 요청은 `authenticated` 역할과 claims를 설정한 트랜잭션에서 실행한다(계약 §2).
   - 런타임은 Supabase 구현만 쓴다. 로컬 파일 구현이 테스트에 필요하면 테스트 전용으로 옮기고, 아니면 지운다.
3. **생성 API:** 업로드 저장, 요청 v2 enqueue, job 소유자 검사
4. **Asset API:** 서명 URL(600초)과 `urlsExpireAt`, `302` 파일 엔드포인트, `ASSET_IN_USE`(DB 제약 기반)
5. **World API:** `revision`, `ETag`/`If-Match`, `WORLD_CONFLICT`, world_objects 순서 보존. 저장은 한 트랜잭션에서 한다.
6. **공유 API:** 계약 §4. 공유 조회는 서비스 역할로 하되, 토큰 → World → 참조 Asset 순서로만 경로를 만든다.
7. **OpenAPI:** 스냅샷을 갱신하고 일치 테스트를 유지한다.

## 테스트
- **사용자 격리:** 두 사용자로 모든 엔드포인트를 검사한다. 남의 리소스는 404, 토큰이 없으면 401이다.
- **공유:**
  - 링크로 참조 Asset만 얻는지 본다. 참조하지 않는 같은 소유자 Asset의 ID로 서명 URL을 얻을 수 없어야 한다.
  - 폐기 후 404인지 본다.
- **World:**
  - `If-Match` 충돌, `revision` 증가
  - 저장 중 오류가 나면 이전 objects가 그대로인지(트랜잭션)
- **`ASSET_IN_USE`:** 참조 해제 후 삭제가 되고, Storage 파일도 지워지는지 본다.
- **서명 URL:** 만료 후 거부되는지 본다(짧은 만료로 테스트).
- **기존 테스트:** Phase 2·3 테스트를 새 구조에 맞게 유지한다. 줄어든 테스트가 있으면 이유를 보고한다.

## 완료 기준 (증거 포함)
- [ ] `supabase db reset`부터 재현되는 마이그레이션, 127.0.0.1 바인딩 출력
- [ ] RLS·격리·공유·충돌 테스트 통과 출력(신규 수와 전체 수)
- [ ] 실제 서버와 스택에 두 사용자로 curl 시나리오: 가입 → 업로드 → 남의 리소스 404 → 공유 → 익명 조회 → 폐기
- [ ] OpenAPI 스냅샷, `.env.example`, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
