P3-BACKEND: World CRUD API와 Asset 참조 무결성 (Backend Engineer)

# P3-BACKEND 작업 명세

담당: Backend Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase3/P3-CONTRACT.md` (정본)** §1·§3·§4
- `docs/phase2/P2-CONTRACT.md` §1·§2·§6
- `shared/schemas/world.schema.json`, `shared/environments.json`
- `docs/DATA_MODEL.md` §4·§5(참조 무결성)
- `backend/README.md`, `backend/*.py`

## 수정 가능 경로
- `backend/**`
- 로그: `D:\Side_project\PocketVerse\.data\phase3\backend\`
- 그 외 경로는 수정 금지

## 구현
1. **World 저장소:**
   - 계약 §3의 파일 레이아웃과 원자적 쓰기를 따른다.
   - Phase 2의 `AssetStore`처럼 인터페이스(`WorldStore`)와 로컬 구현을 분리한다. Phase 4에서 Supabase 구현으로 바꾼다.
2. **엔드포인트:**
   - 계약 §3의 6개를 구현한다. 응답 모델은 Pydantic으로 정의해 OpenAPI에 나타나게 한다.
   - World 문서의 검증은 `world.schema.json`을 정본으로 쓴다(Phase 2의 `contracts.py` 방식).
3. **환경 카탈로그:** `shared/environments.json`을 시작할 때 읽는다. 파일이 없거나 형식이 틀리면 시작 시 실패해야 한다.
4. **참조 무결성 (계약 §4):**
   - `DELETE /assets/{assetId}`는 저장된 World를 검사한다. 참조 중이면 `409 ASSET_IN_USE`와 `details.worlds`를 돌려준다.
   - World 쓰기와 Asset 삭제 검사는 한 잠금으로 직렬화한다. 동시에 저장과 삭제가 들어와도 참조가 깨지지 않아야 한다.
5. **OpenAPI:** 스냅샷 `backend/openapi.json`을 갱신하고, 실제 앱과 같은지 확인하는 기존 테스트를 유지한다.

## 테스트
- **엔드포인트별 성공·실패:** 404, 잘못된 UUID 경로, `limit` 범위
- **`PUT` 검증 5가지:**
  1. 스키마
  2. `worldId` 불일치
  3. 알 수 없는 환경
  4. `instanceId` 중복
  5. 없는 Asset(`missingAssetIds`)
  - NaN·Infinity와 1 MB 초과 본문도 거부해야 한다.
- **목록:** `updatedAt` 정렬, 손상된 World 파일 무시(로그 확인)
- **원자적 쓰기:** 쓰기 중 예외가 나도 기존 파일이 남는지
- **`ASSET_IN_USE`:** 참조 World 2개일 때 이름순 `details.worlds`. 참조가 없어진 뒤에는 삭제 성공.
- **동시성:** 저장과 Asset 삭제를 스레드로 경쟁시켜도, 삭제된 Asset을 참조하는 World가 저장되지 않는지
- 기존 Phase 2 테스트 42개 회귀

## 완료 기준 (증거 포함)
- [ ] 테스트 통과 출력(신규 수와 전체 수)
- [ ] OpenAPI 스냅샷 갱신과 일치 테스트
- [ ] `start-backend.ps1`로 띄운 뒤 curl로 World 생성 → 조회 → 저장 → 목록 → 삭제 확인 출력
  - Compose Redis가 127.0.0.1:6379에서 실행 중이다. 멈추거나 지우지 않는다.
- [ ] 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
