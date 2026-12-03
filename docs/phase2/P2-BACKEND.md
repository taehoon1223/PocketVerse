P2-BACKEND: FastAPI 백엔드, 업로드 검증, RQ 작업 생성·상태 조회, Asset API, Redis 실행 환경 (Backend Engineer)

# P2-BACKEND 작업 명세

담당: Backend Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase2/P2-CONTRACT.md` (정본)**
- `docs/API_SPEC.md`
- `docs/DATA_MODEL.md` §3·§6
- `shared/schemas/generation-job.schema.json`, `asset-metadata.schema.json`

같은 시기에 P2-GPU(`gpu_worker/`)와 P2-WEB(`web/`)이 병렬로 진행된다. 세 작업은 계약 문서로만 맞물린다. 계약과 다르게 구현해야 할 이유가 생기면 고치지 말고 `ask`로 묻는다.

## 목표
브라우저가 사진을 올리면 검증·저장 후 GPU 작업을 대기열에 넣고, 진행 상태와 생성된 Asset을 조회할 수 있는 로컬 API 서버를 만든다.

## 수정 가능 경로
- `backend/**`, `infra/**`, `scripts/start-redis.ps1`, `scripts/start-backend.ps1`, 루트 `.env.example`
- `.gitignore`에는 항목 추가만 허용한다(삭제 금지).
- `docs/`, `shared/`, `ai/`, `gpu_worker/`, `web/`, `engine/`은 수정 금지

## 구현
1. **환경:** Python 3.11 `backend/.venv`를 쓴다. 의존성은 설치 후 버전을 확인해 고정한다: FastAPI, uvicorn, python-multipart, Pydantic v2, `rq==3.0.1`, `redis==8.2.0`, Pillow, jsonschema. 테스트용은 pytest, httpx, fakeredis다. torch와 `pocketverse_ai`에 의존하지 않는다.
2. **설정:** 계약 §2의 환경 변수를 읽는다. 루트 `.env.example`에 계약 §2 표의 값을 그대로 적는다.
3. **업로드 검증 (`POST /generations`):**
   - 형식: 매직 바이트로 JPG/PNG만 받는다. 아니면 `IMAGE_INVALID_FORMAT`.
   - 크기: 20,000,000 B 이하만 받는다. 아니면 `IMAGE_TOO_LARGE`.
     - 메모리에 무제한으로 읽지 말고, 스트리밍 중 상한을 넘으면 바로 중단한다.
   - 해상도: 짧은 변 256 px 이상, 긴 변 8192 px 이하. 아니면 `IMAGE_RESOLUTION`.
   - 필드 값: 계약 §6의 기본값을 적용하고, 오류는 `VALIDATION_ERROR`로 돌려준다.
   - 원본은 계약 §3 경로에 그대로 저장한다(다시 인코딩하지 않음).
4. **작업 생성:**
   - 대기열이 상한에 도달했으면 enqueue하지 않고 `503 QUEUE_FULL`을 반환하며, 저장한 업로드도 지운다.
   - 그 외에는 계약 §4의 enqueue 호출과 `request` 형식 그대로 넣는다. `request`는 스키마로 검증한 뒤 넣는다.
5. **작업 조회·취소:** 계약 §4의 상태 매핑 표를 모든 행 그대로 구현한다. 취소는 대기 중인 작업만 가능하다.
6. **Asset API:** 계약 §3 레이아웃을 읽는 저장소 계층을 둔다. Phase 4에서 Supabase로 바꿀 수 있게 인터페이스로 분리한다.
   - 목록·조회는 meta.json을 스키마로 검증한 폴더만 다룬다.
   - 이름 변경은 meta.json의 `name`만 원자적으로 바꾼다. 삭제는 폴더를 지운다.
   - PLY는 바이트 그대로 스트리밍하고, 헤더는 meta.json의 sha256으로 채운다.
   - 경로에는 UUID 검증을 통과한 ID만 쓴다. 저장소 루트 밖으로 나가는 경로는 만들지 않는다.
7. **시스템 API:**
   - `/system/gpu`: 계약 §5의 키를 스키마로 검증해 돌려준다. 키가 없으면 `offline`.
   - `/health`: Redis와 저장소 상태를 함께 보여 준다.
8. **오류 형식:** 모든 오류를 API_SPEC 형식(`{"error": {code, message, details}}`)으로 통일한다. FastAPI 기본 422 응답도 이 형식으로 바꾼다.
9. **OpenAPI:** 스냅샷 `backend/openapi.json`을 커밋하고, 스냅샷이 실제 앱과 같은지 확인하는 테스트를 둔다.
10. **Redis·실행 스크립트:**
    - `infra/docker-compose.yml`: Redis 7. 이미지 태그는 존재를 확인해 고정한다. 포트는 `127.0.0.1:6379`, 데이터는 `{DATA}/redis/`에 둔다.
    - `scripts/start-redis.ps1`: Docker Desktop이 꺼져 있으면 켜고 기다린다.
    - `scripts/start-backend.ps1`: `127.0.0.1:8000`.
    - `backend/README.md`에 실행 방법을 적는다.

## 테스트 (계약 §8의 Mock 구분을 지킨다)
- **단위·API (fakeredis):**
  - 각 검증 오류 코드
  - 202 응답, 저장된 파일, enqueue된 `request`가 스키마와 정확히 일치하는지
  - 상태 매핑 표의 모든 행
  - 대기 중·실행 중 취소
  - `QUEUE_FULL`
  - 숨김·손상 폴더를 건너뛰는 목록
  - PLY 바이트·헤더 일치
  - 이름 변경 시 다른 필드 보존, 삭제, 경로 조작 시도 → 404
  - `/system/gpu`의 offline·ready·busy
  - 오류 형식
- **실제 Redis 통합 (`@pytest.mark.redis`):** Docker Redis에 계약과 같은 enqueue 호출로 작업을 넣는다. 테스트 전용 `fake_generate`를 `SimpleWorker` burst 모드로 소비하게 해서 `queued → started → finished`를 API로 확인한다. Windows에서 JSONSerializer와 함수 경로 문자열이 실제 Redis로 동작하는지 확인하는 것이 목적이다.
  - `fake_generate`는 테스트 디렉터리에만 둔다.

## 완료 기준 (증거 포함)
- [ ] 계약 §6 엔드포인트 전부 구현. OpenAPI 스냅샷 커밋
- [ ] 단위·API 테스트 통과 출력, 실제 Redis 통합 테스트 통과 출력
- [ ] `scripts/start-redis.ps1` → `scripts/start-backend.ps1` → `curl /api/v1/health` 실제 출력
- [ ] 계약과 다르게 구현한 부분이 없거나, 있으면 `ask`로 합의한 근거
- [ ] 커밋, AGENTS.md §7 형식의 완료 보고
