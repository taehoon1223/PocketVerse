P5-ENGINE: 환경·그리드·배치 다듬기, WebGL2 미지원 오류, 브라우저 확인, SOG 검토 보고서 (3D Engine Engineer)

# P5-ENGINE 작업 명세

담당: 3D Engine Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase5/P5-CONTRACT.md` (정본)** §7·§8·§10·§11
- `docs/phase3/P3-CONTRACT.md` §1·§2
- `docs/ARCHITECTURE.md` D5·D6·D7·D8
- `shared/environments.json`
- `engine/README.md`, `engine/src/*`, `engine/scripts/*`
- `docs/benchmarks/PHASE3_ENGINE.md`, `PHASE3_INT_REPORT.md`

backend, Supabase 스택, GPU 작업기는 쓰지 않는다. 엔진 sandbox와 로컬 파일로만 작업한다.

## 수정 가능 경로
- `engine/**`
- `docs/benchmarks/PHASE5_ENGINE.md`, `docs/benchmarks/PHASE5_SOG_REVIEW.md` (신규)
- 측정 원본: `D:\Side_project\PocketVerse\.data\phase5\engine\`
- 그 외 경로는 수정 금지
  - `shared/environments.json`을 바꿔야 하면 `ask`로 제안한다.
  - `playcanvas` 버전은 2.24.3에 고정한다.

## 구현
1. **환경 다듬기 (계약 §10):** Phase 3 보고서의 지적을 고친다.
   - **환경 형상·조명:** 방·책상·전시장이 더 그럴듯해 보이게 한다. 키워드는 PRD §5의 Cozy, Modern Dark다.
     - 외부 3D 모델이나 텍스처를 들여오면 출처와 라이선스를 보고서에 적는다. 절차적 형상을 우선한다.
   - **그리드:** 바닥 위에 촘촘하게 겹쳐 보이는 그리드를 고친다. 원인(z-fighting, 간격, 이중 렌더링 등)을 먼저 확인하고 적는다.
   - **방의 기본 배치:** 오브젝트 5개를 차례로 추가해도 서로 겹치지 않게 한다.
   - 기존 엔진 API와 World 문서 형식은 바꾸지 않는다. 바꿔야 하면 `ask`한다.
2. **WebGL2 미지원 (계약 §8):**
   - `PocketWorld.create`가 그래픽 장치를 만들지 못하면, 웹이 구분할 수 있는 이름 있는 오류로 거부하게 한다.
   - 오류 이름과 판별 방법을 `engine/README.md`와 완료 보고에 적는다. Coordinator가 D7에 기록한다.
3. **지연 로딩 지원:**
   - 웹이 엔진을 동적 `import()`로만 불러와도 동작하는지 확인한다.
   - 엔진 진입점을 불러오기만 해도 실행되는 부작용(전역 등록 등)이 있으면 보고한다.
4. **SOG 검토 (계약 §11):** 결과는 `docs/benchmarks/PHASE5_SOG_REVIEW.md`에 쓴다.
   - **도구:** D8의 PlayCanvas `splat-transform`이다.
     - 패키지 이름, 버전, 라이선스, 변환 명령은 설치한 버전의 소스·README에서 확인한다.
     - `engine`의 devDependency로 버전을 고정해 설치한다. 전역 설치는 하지 않는다.
   - **로더:** PlayCanvas 2.24.3에서 SOG를 불러오는 방법은 `node_modules/playcanvas` 소스로 확인한다.
     - 검토용 로딩은 sandbox에서만 한다. 공개 엔진 API는 바꾸지 않는다.
   - **입력:** 실제 Idol 출력을 쓴다.
     - Medium 5개 이상: `.data/storage/assets/local/*/model.ply` (Phase 3 실제 Asset)
     - Low·High·Ultra 각 1개 이상: `.data/phase1/ai/outputs/`
   - **측정:** 계약 §11의 기준 항목을 모두 잰다.
     - 변환 시간
     - 파일 크기
     - 같은 카메라에서의 시각 차이(지표와 나란히 놓은 화면)
     - 내려받기부터 첫 프레임까지의 로딩 시간 (sandbox, 같은 HTTP 서버)
     - 1080p 5개 배치에서의 1% low와 GPU p95
   - **결론:** 기준별 통과·미달과 권고(도입 / 보류)를 쓴다. 도입을 권고하면 필요한 변경 목록을 덧붙인다.
     - 대상: GPU 작업기 변환, Storage 파일, API URL, 엔진 로딩, 정규화·바닥 피벗의 일치 여부

## 테스트
- **단위 테스트:** 엔진 Vitest 전체(Phase 4의 20개)와 새 테스트(배치 지점 비겹침, WebGL2 실패 오류)
- **headed Chrome (GPU 잠금):**
  - sandbox 회귀(Phase 4의 14개)
  - 환경 3종 화면: 새 형상, 그리드, 방에 5개 배치
- **성능 (계약 §7 기준, 엔진 단독):**
  - 1080p, 실제 Medium 5개, 환경 3종을 각 3회 잰다.
  - 다듬은 환경 때문에 성능이 떨어지지 않았는지 본다.
  - GPU 작업기 상주 상태의 최종 측정은 P5-INT가 한다.
- **브라우저 (계약 §8):**
  - sandbox에서 Edge(`channel: msedge`)와 Firefox(Playwright firefox)로 실제 PLY 5개를 렌더링한다.
  - 화면 캡처와 콘솔 오류를 기록한다. Firefox 브라우저를 내려받으면 버전을 적는다.

## 완료 기준 (증거 포함)
- [ ] 환경 3종의 이전과 이후 화면 캡처, 그리드 원인과 수정 내용, 방 5개 배치 화면
- [ ] 엔진 단독 성능 표 (3환경 × 3회), `docs/benchmarks/PHASE5_ENGINE.md`
- [ ] Edge·Firefox 렌더링 화면과 콘솔 기록
- [ ] WebGL2 실패 오류의 이름·판별 방법과 테스트
- [ ] `docs/benchmarks/PHASE5_SOG_REVIEW.md`: 기준별 측정값, 원본 경로, 권고
- [ ] Vitest·headed 테스트 통과 출력, `engine/README.md` 갱신, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
