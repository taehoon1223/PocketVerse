# Phase 4 공통 계약 (Supabase · Backend · GPU Worker · Web)

상태: v1.2 (2026-12-03, Coordinator. v1.1 §0 실행 방식 변경, v1.2 §4 공유 응답의 소유자 정보 범위 명확화). P4-BACKEND, P4-GPU, P4-WEB가 함께 따르는 정본이다. 변경은 Coordinator만 한다.

기계 검증용 정본:
- `shared/schemas/generation-job.schema.json` (요청 v2)
- `asset-metadata.schema.json`
- `world.schema.json`
- `shared/environments.json`

Phase 2·3 계약의 오류 형식, 환경 카탈로그, World 문서 형식, 엔진 API는 유지한다. 이 문서가 바꾸는 것은 저장소·인증·소유권·공유다.

## 0. 범위와 원칙
- **Supabase는 로컬 스택만 쓴다.** Docker로 띄우는 Auth·Postgres·Storage다.
  - 클라우드 프로젝트는 만들지 않는다. 모델 라이선스 검토 전 로컬 연구·개발 제한(`docs/LICENSE_REVIEW.md`)을 지키기 위해서다.
  - **실행 방식 (v1.1, 2026-12-03):** Supabase CLI 대신 공식 self-hosting Compose 구성을 쓴다.
    - 바꾼 이유: Windows Docker Desktop에서 CLI 2.122.1과 3.5.0(실험 Docker 런타임) 모두 54321·54322를 0.0.0.0에 게시했다. 설정으로 바꿀 방법도 없었다(근거: `.data/phase4/backend/initial-bindings.log`, `supabase-v3-bindings.log`).
    - Compose 구성은 `supabase/`에 둔다. 이미지 버전과 출처 커밋을 고정하고, 필요한 서비스만 넣는다.
    - 모든 호스트 게시는 127.0.0.1이다. 비밀값은 이 PC에서 새로 생성한다.
    - 초기화는 `scripts/start-supabase.ps1 -Reset`이다. 프로젝트 전용 볼륨만 지우고 `supabase/migrations/`를 순서대로 적용한다.
    - 마이그레이션 파일은 Supabase CLI 형식을 유지한다.
- **모든 포트는 127.0.0.1에만 열려야 한다.**
  - Supabase CLI가 0.0.0.0에 바인딩하면 설정으로 바꿀 수 있는지 확인한다.
  - 바꿀 수 없으면 우회하지 말고 `ask`로 보고한다. Coordinator가 결정한다.
- **비밀값:**
  - Service Role Key, DB 접속 문자열, JWT 검증 비밀값은 backend와 GPU 작업기만 갖는다.
  - 웹에는 공개용 키(anon/publishable)만 둔다.
  - 실제 값은 Git에서 제외된 `.env`·`web/.env.local`에만 둔다. `.env.example`에는 자리표시자와 얻는 방법(`supabase status` 등)만 적는다.
- **런타임 저장소는 Supabase 하나다.**
  - Phase 2·3의 로컬 파일 저장 구현(`.data/storage`)은 런타임에서 쓰지 않는다.
  - 기존 로컬 시험 데이터는 옮기지 않는다.
- **확인 원칙:** Supabase CLI·클라이언트 라이브러리의 명령·API·설정 이름은 설치한 버전의 소스·도움말·공식 문서에서 확인하고, 출처를 보고서에 적는다.

## 1. 인증
- **가입·로그인:** 이메일과 비밀번호로 한다(Supabase Auth). 로컬 스택에서 이메일 확인 절차를 끌 수 있으면 끄고, 설정 근거를 적는다.
- **웹의 Supabase 사용:** 웹은 Supabase에 인증만 직접 요청한다. 데이터는 모두 backend API로 다룬다.
- **API 인증:**
  - backend 요청에는 `Authorization: Bearer <access token>`을 붙인다.
  - backend는 토큰의 서명, `exp`, `aud`, `iss`를 검증하고 `sub`를 사용자 ID로 쓴다.
  - 검증 방식(공유 비밀 또는 JWKS)은 설치한 스택의 실제 서명 방식에 맞춘다.
- **인증 예외:** `/health`와 `/shared/*`만 인증 없이 쓸 수 있다.
  - 그 외 엔드포인트에 토큰이 없거나, 틀렸거나, 만료됐으면 `401 UNAUTHORIZED`다. 새 오류 코드이며 문구는 "다시 로그인해 주세요"다.
- **남의 리소스:** 다른 사용자의 리소스는 존재 여부를 드러내지 않고 `404 NOT_FOUND`로 응답한다.
- **`profiles`:** 가입할 때 트리거로 만든다. 표시 이름의 기본값은 이메일 앞부분이다.

## 2. 데이터베이스 (`supabase/migrations/`)
- **schema:** 테이블은 `app` schema에 둔다. 이 schema는 Supabase Data API(PostgREST)에 노출하지 않는다.
  - 사용자가 공개 키와 자기 토큰으로 테이블을 직접 읽고 쓸 수 없어야 한다. backend의 검증을 우회하지 못하게 하기 위해서다.
- **테이블:**

```
app.profiles      (id uuid PK → auth.users ON DELETE CASCADE, display_name text, created_at timestamptz)
app.assets        (id uuid PK, owner_id uuid NOT NULL → auth.users ON DELETE CASCADE,
                   name text 1..80, metadata jsonb NOT NULL  -- asset-metadata.schema.json 문서 전체
                   , quality text, gaussian_count int, file_size_bytes bigint, created_at timestamptz)
app.worlds        (id uuid PK, owner_id uuid NOT NULL → auth.users ON DELETE CASCADE,
                   name text 1..80, environment_id text, camera jsonb, settings jsonb,
                   revision int NOT NULL DEFAULT 1, share_token text UNIQUE NULL,
                   created_at timestamptz, updated_at timestamptz)
app.world_objects (world_id uuid → app.worlds ON DELETE CASCADE, instance_id uuid,
                   asset_id uuid NOT NULL → app.assets ON DELETE RESTRICT,
                   name text, position float8[3], rotation float8[4], scale float8[3],
                   visible bool, locked bool, sort_order int,
                   PRIMARY KEY (world_id, instance_id))
```

- **Storage 경로는 DB에 저장하지 않는다.** 항상 `{owner_id}/{asset_id}/파일명`으로 계산한다. 경로 조작으로 남의 파일을 가리키지 못하게 하기 위해서다.
- **RLS:** 네 테이블 모두 켠다. `authenticated`에게는 다음만 허용한다.
  - 자기 행(`owner_id = auth.uid()`, profiles는 `id = auth.uid()`, world_objects는 소속 world의 owner)에 필요한 동작
  - world_objects 추가·수정은 `asset_id`가 자기 Asset일 때만 허용한다.
  - assets는 `INSERT`를 주지 않는다(작업기만 만든다). `UPDATE`는 `name` 열만 허용한다.
  - `anon`에게는 아무 권한도 주지 않는다.
- **backend의 DB 접근:**
  - 사용자 요청은 Postgres에 직접 연결한다.
  - 트랜잭션마다 역할을 `authenticated`로 바꾸고 JWT claims를 설정해 `auth.uid()`와 RLS가 실제로 적용되게 한다.
  - 이 방식이 로컬 스택에서 동작하는지 `auth.uid()` 함수 정의로 확인한다.
- **서비스 역할(RLS 우회) 사용처:** 다음 세 곳뿐이다.
  1. GPU 작업기의 결과 저장
  2. 공유 링크 조회(토큰 검증 뒤)
  3. 테스트 준비

## 3. Storage
- **버킷:** private 버킷 2개다.
  - `uploads`: 업로드 원본, 20 MB 제한
  - `assets`: 생성물, 64 MB 제한
- **경로:**
  - `uploads/{ownerId}/{jobId}/original.{png|jpg}`
  - `assets/{ownerId}/{assetId}/model.ply|preview.png|thumb.webp|camera.json|meta.json`
- **접근 정책:** `anon`·`authenticated`에게 이 버킷의 정책을 만들지 않는다. 직접 접근은 거부된다. 읽기·쓰기는 backend와 작업기가 서비스 역할로 한다.
- **브라우저 파일 접근:**
  - 브라우저는 backend가 발급한 짧은 만료(600초)의 서명 URL로만 파일을 읽는다.
  - 서명 경로는 권한 확인을 거친 DB 행에서만 만든다.
  - 브라우저가 서명 URL을 CORS 문제 없이 읽는지 확인한다. 필요하면 Vite 프록시를 쓴다.

## 4. API 변경 (base `/api/v1`)
- **생성:**
  - `POST /generations`는 업로드를 `uploads` 버킷에 저장하고, 요청 v2(`ownerId`, `inputExt`)로 enqueue한다.
  - `GET`/`DELETE /generations/{jobId}`는 job의 `ownerId`가 요청자와 다르면 404다.
- **Asset:**
  - `GET /assets`, `GET /assets/{id}`, `PATCH`, `DELETE`는 요청자 것만 다룬다.
  - 응답의 `urls.ply|preview|thumbnail`은 서명 URL이고, `urlsExpireAt`(UTC)을 함께 준다.
  - `GET /assets/{id}/ply|preview|thumbnail`은 서명 URL로 `302`한다.
- **Asset 삭제:**
  - DB의 `ON DELETE RESTRICT`로 막히면 `409 ASSET_IN_USE`와 `details.worlds`를 준다(요청자 소유 World만 존재).
  - 행을 지운 뒤 Storage 파일을 지운다. 파일 삭제가 실패하면 로그만 남긴다.
- **World:** Phase 3 계약 §3을 유지하고 다음을 추가한다.
  - `WorldRecord = { world, createdAt, updatedAt, revision, share: { token, url } | null }`
  - 응답에 `ETag: "<revision>"`을 준다.
  - `PUT`은 `If-Match: "<revision>"`이 필요하다. 없으면 `422 VALIDATION_ERROR`, 다르면 `409 WORLD_CONFLICT`다. `WORLD_CONFLICT`는 새 코드이고 `details.revision`에 현재 값을 준다.
  - 저장에 성공하면 `revision`이 1 늘어난다.
  - `PUT` 검증 5(Asset 존재)는 "요청자 소유 Asset 존재"로 바뀐다.
- **공유:**
  - `POST /worlds/{id}/share`: 토큰이 없으면 만든다(URL-safe 난수 32바이트). 있으면 기존 것을 준다. 응답은 `200 { token, url }`이고, `url`은 웹 경로 `/s/{token}`이다.
  - `DELETE /worlds/{id}/share`: 토큰을 지운다(`204`). 이후 그 링크는 404다.
  - `GET /shared/{token}`(인증 없음): 응답은 `{ world: WorldDocument, assets: { [assetId]: { name, normalization, urls, urlsExpireAt } } }`이다.
    - 그 World가 참조하는 Asset만 담는다.
    - 소유자 정보는 담지 않는다.
      - 소유자 정보는 `ownerId`·`owner_id` 필드, 이메일, 프로필을 말한다. 서명 URL 경로에 들어가는 소유자 UUID는 알려진 제약으로 둔다(v1.2, ARCHITECTURE D10).
    - 토큰이 없거나 폐기됐으면 `404`다.
- **OpenAPI:** 스냅샷을 갱신한다.

## 5. GPU 작업기
- **입력:** 요청 v2를 검증하고 입력 키를 직접 계산한다(경로 문자열을 받지 않는다). Phase 2·3의 입력 경로 검증 문제는 이것으로 없어진다.
- **처리 순서:**
  1. 로컬 임시 폴더(`{DATA}/gpu-staging/{assetId}`)에서 생성한다.
  2. `assets/{ownerId}/{assetId}/`에 5개 파일을 올린다.
  3. `app.assets` 행을 넣으면 게시된다.
  4. 임시 폴더를 지운다.
  - 중간에 실패하면 올린 파일을 지운다. `meta.json`의 `ownerId`는 요청의 `ownerId`다.
- **VRAM (Phase 3 이월):** 작업이 끝날 때 CUDA 캐시를 반납하는 방안을 측정으로 판단한다. 반납 전후 VRAM과 다음 작업 시간을 비교한다.

## 6. 웹
- **화면 추가:**
  - 로그인·가입·로그아웃
  - 세션 유지와 만료 처리(`401`이면 로그인 화면으로 보내고, 다시 로그인하면 원래 화면으로 돌아온다)
  - 공유 대화상자(링크 만들기·복사·폐기)
  - 읽기 전용 뷰어 `/s/:token`(로그인 불필요)
- **업로드 권리 확인:** 업로드 전 "이 사진을 사용할 권리가 있어요" 확인을 받는다(`docs/LICENSE_REVIEW.md`).
- **충돌 처리:** `WORLD_CONFLICT`가 오면 "다른 곳에서 먼저 저장됐어요"라고 안내하고, 다시 불러오기를 고르게 한다.
- **Mock 모드:** 가짜 로그인 사용자로 동작한다. "MOCK 데이터" 표시는 그대로 둔다.

## 7. 공통 실행 규칙
- **로컬 Supabase 스택:** 기계에 하나만 띄운다.
  - 시작·중지·초기화(`scripts/start-supabase.ps1`, `-Reset` 등)는 P4-BACKEND만 한다. P4-INT에서는 INT 담당이 한다.
  - 다른 Worker는 실행 중인 스택을 쓰기만 한다.
- **Compose Redis:** 127.0.0.1:6379를 그대로 쓴다.
- **GPU:** GPU를 쓰는 테스트는 GPU 잠금(`.data/locks/`) 규칙을 따른다.
