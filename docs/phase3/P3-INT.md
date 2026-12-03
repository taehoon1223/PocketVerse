P3-INT: 실서비스 월드 에디터 E2E (실제 Idol Asset 5개, 환경 3종, 저장·복원, 참조 무결성)와 성능 측정

# P3-INT 작업 명세

담당: Frontend Engineer (Codex, P3-WEB Worker가 이어서 맡는다). 보고는 한국어로 한다.
기준 브랜치: 로컬 `integration/phase3`. Coordinator가 P3-BACKEND `ec14987`, P3-ENGINE `801ce86`, P3-WEB `5e1cf1e`를 충돌 없이 병합했다. 작업 브랜치에서 `git merge --ff-only integration/phase3`로 시작한다.

먼저 읽을 것:
- `AGENTS.md`
- `docs/phase3/P3-CONTRACT.md`(정본)
- `docs/phase2/P2-INT.md`, `docs/benchmarks/PHASE2_INT_REPORT.md`: 실서비스 실행 방법. `web/tests/browser/real.spec.ts`도 함께 본다.
- `docs/benchmarks/PHASE3_ENGINE.md`

## 목표
Phase 3 종료 기준(`docs/IMPLEMENTATION_PLAN.md`)을 실제 서비스와 실제 Idol Asset으로 증명한다. Mock 결과는 이 작업의 증거가 아니다.

## 수정 가능 경로
- `web/**`: 실서비스 E2E 스펙, 발견한 웹 버그 수정, 아래 §5의 작은 수정
- `engine/scripts/**`, `engine/sandbox/**`, `engine/tests/**`: 실제 Asset 성능 측정에 필요한 범위. `engine/src/**`는 수정하지 않는다.
- `docs/benchmarks/PHASE3_INT_REPORT.md` (신규)
- 로그·스크린샷·측정 원본: `D:\Side_project\PocketVerse\.data\phase3\int\` (커밋 금지)
- `backend/**`, `gpu_worker/**`, `ai/**`, `engine/src/**`, `infra/**`, `scripts/**`에서 문제를 찾으면 직접 고치지 말고 `ask`로 재현 방법과 근거를 보낸다.

## 1. 실행 환경
- **Redis:** Compose Redis(`pocketverse-redis-1`, 127.0.0.1:6379)가 실행 중이다. 그대로 쓰고 멈추지 않는다.
- **venv:** 이 워크트리에 `backend/.venv`와 루트 `.venv`(`gpu_worker/setup.ps1`)를 만든다.
- **서비스:** backend, GPU 작업기, `npm run dev --prefix web`(실제 API 모드)을 띄운다. `POCKETVERSE_DATA_DIR`은 기본값을 쓴다.
- **바인딩:** 6379·8000·5173이 127.0.0.1에만 열려 있는지 확인하고 출력을 남긴다.
- **GPU 잠금:** GPU를 쓰는 동안 GPU 잠금(`.data/locks/`) 규칙을 따른다.

## 2. 실제 Asset 준비
- `.data/phase1/ai/inputs/`의 5장을 실제 GPU 작업기로 Medium 생성한다: `fig-explorer`, `food-donut`, `obj-stand-mixer`, `fur-trunk-steamer`, `obj-watering-can`.
  - 각 이미지의 입력 종류는 `.data/phase1/ai/outputs/p1-int-manifest.json`의 `mode`를 따른다.
  - 생성은 API로 해도 된다. 웹 업로드 흐름은 P2-INT에서 이미 검증했다.
- 참조 무결성 시험용으로 6번째 Asset을 하나 더 만든다(예: `fig-explorer`, 다른 seed).
- 이 입력과 생성물, 스크린샷은 SDK 예제에서 나온 것이므로 커밋하지 않는다(`docs/LICENSE_REVIEW.md` §3).

## 3. 실서비스 E2E (headed Chrome, `POCKETVERSE_E2E_REAL=1`일 때만 실행)
`web/tests/browser/`에 실서비스 월드 스펙을 추가한다. 기본 Mock 실행(`npm run test:browser`)은 서비스 없이 그대로 통과해야 한다. 화면에 "MOCK 데이터" 표시가 없어야 한다.

1. **환경 3종:**
   - 월드 목록에서 방·책상·전시장 월드를 하나씩 만든다.
   - 각 월드에 에디터 라이브러리 클릭으로 실제 Asset 5개를 추가하고 저장한다.
   - 환경별 스크린샷을 남긴다. Coordinator가 오브젝트가 똑바로 서서 바닥·책상·받침대 위에 놓였는지 육안으로 확인한다.
2. **편집과 Undo/Redo:** 한 월드에서 다음을 차례로 한다.
   - Gizmo 드래그로 이동·회전·크기 변경
   - Inspector 숫자 입력
   - 복제, 삭제
   - 표시·잠금 변경
   - 환경 변경
   - 그다음 모든 단계를 Undo해 시작 문서와 같아지는지 확인한다(변환 오차 ≤ 1e-4).
   - 다시 모두 Redo해 마지막 문서와 같아지는지 확인한다.
3. **저장·복원:**
   - 저장 → 새로고침 → 복원 문서가 저장 직전 문서와 같은지 확인한다. 기준은 변환 오차 ≤ 1e-4, 이름·환경·설정 일치다.
   - `GET /api/v1/worlds/{id}` 응답과 `{DATA}/storage/worlds/local/{id}.json` 내용도 같은 문서인지 확인한다.
4. **참조 무결성:**
   - 6번째 Asset을 임시 월드에 넣고 저장한다.
   - 라이브러리 화면에서 그 Asset 삭제를 시도해 `409 ASSET_IN_USE` 안내와 월드 링크를 확인한다.
   - 월드에서 그 오브젝트를 지우고 저장한 뒤, 삭제가 성공하고 디스크 폴더가 사라지는지 확인한다.
5. **불러오기 실패:**
   - 없는 Asset UUID를 하나 참조하는 월드 파일을 테스트 준비 단계에서 `{DATA}/storage/worlds/local/`에 직접 쓴다. 스키마에는 맞아야 하며, 이것이 테스트 준비라는 사실을 보고서에 적는다.
   - 에디터에서 빠진 오브젝트 목록이 보이는지, "빼고 열기" 뒤 저장이 성공하는지 확인한다.
6. **WebGL 해제:** 에디터 ↔ 목록을 5회 오간 뒤 WebGL 컨텍스트 해제를 확인한다.

## 4. 성능 (실제 Asset, GPU 작업기 상주)
- **조건:** GPU 작업기가 모델을 올린 채 대기(ready)한 상태에서 측정한다. 1920×1080, 환경 3종에 §2의 실제 Medium Asset 5개를 배치한다.
- **측정 방법:** P3-ENGINE과 같은 하네스와 지표를 쓴다. vsync 60 Hz 프레임 간격, 1% low, `EXT_disjoint_timer_query_webgl2` GPU p95·p99다.
  - 하네스가 실제 Asset을 읽게 하는 변경은 `engine/scripts`·`sandbox`·`tests` 범위에서 한다.
- **기준:** 1% low ≥ 55 FPS, GPU p95 ≤ 10 ms
- **VRAM:** 측정 중 `nvidia-smi` 전용 VRAM을 기록한다. Phase 2 실측은 Worker 상주 상태에서 미리보기 7,410 MiB였다.
  - 에디터에서 렌더링이 VRAM 부족으로 실패하면 우회하지 말고 그대로 보고한다.
- **참고 측정:** 실제 에디터 화면(1920×1080 창)의 엔진 `stats` FPS도 함께 기록한다.

## 5. 작은 웹 수정
- **Inspector 숫자 표시:** 위치·회전·크기 입력란이 `0.88999`, `1.201762`처럼 잘려 보인다. 표시는 소수 셋째 자리까지 반올림한다.
  - 내부 값은 바꾸지 않는다.
  - 사용자가 값을 실제로 바꿨을 때만 반영(기록 1개)한다. 포커스만 들어갔다 나가면 기록이 생기면 안 된다.
  - 이 동작을 Vitest와 Playwright로 고정한다.

## 6. 회귀와 확인
- **backend:** `pytest backend/tests`. `-m redis`는 Compose Redis의 빈 DB 14로 실행한다.
- **gpu_worker·ai:** CPU 테스트를 돌린다.
  - `git diff --stat ffe3d9d integration/phase3 -- gpu_worker ai`가 비어 있으면 GPU 테스트는 P2-GPU 결과로 갈음한다.
- **web·engine:** Vitest, build, typecheck, Mock headed Playwright(web 전체, engine `test:phase3`)
  - 엔진 테스트 출력이 `.data/phase1/`이나 `.data/phase3/engine/` 증거를 덮어쓰지 않게 한다.
- **Git 추적 파일:** 업로드, 생성물, 스크린샷, `.env`, 토큰, 모델 가중치가 없는지 확인한다.
- **정리:** 끝나면 E2E가 만든 월드와 Asset의 정리 상태를 기록한다. §2의 Asset 5개와 환경 월드 3개는 남겨 둔다. Coordinator 확인용이다.
- **서비스 종료:** backend, GPU 작업기, Vite를 종료한다. Compose Redis는 남긴다.

## 완료 기준 (증거 포함)
- [ ] 실제 Asset 6개 생성 기록(작업 ID, assetId, 생성 시간)
- [ ] 실서비스 E2E 1~6 통과 출력, 환경별 스크린샷, 문서 비교 원본
- [ ] 환경별 성능표(Worker 상주), VRAM, 원본 경로
- [ ] §5 수정과 테스트
- [ ] 회귀 테스트 통과 출력(생략한 항목과 근거 포함)
- [ ] `docs/benchmarks/PHASE3_INT_REPORT.md`, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
