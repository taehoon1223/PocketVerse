P1-ENGINE: PlayCanvas Gaussian Splat 다중 렌더링·선택·Gizmo·저장/복원 검증 (Codex Worker 2 — 3D Engine Engineer)

# P1-ENGINE 작업 명세

너는 PocketVerse의 **3D Engine Engineer** Codex Worker다. 먼저 저장소 루트의 `AGENTS.md`, `docs/ARCHITECTURE.md`(D5~D8, R6~R7), `docs/DATA_MODEL.md`(§1~4), `shared/schemas/world.schema.json`을 읽어라. 보고는 한국어로 한다.

## 목표
PlayCanvas에서 Idol 형식 Gaussian Splat PLY 여러 개를 동시에 렌더링하고, 선택·이동·회전·크기 변경·복제·삭제·저장/복원이 동작함을 증명한다. 결과물은 이후 React 앱(`web/`)이 그대로 쓸 **프레임워크 무관 엔진 패키지**와 검증용 sandbox다. 제품 UI는 만들지 않는다.

## 수정 가능 경로
- `engine/**` (새로 만든다. 자체 `package.json`과 lockfile을 가진 독립 패키지. 루트에 `package.json`을 만들지 마라)
- `docs/benchmarks/PHASE1_ENGINE_BENCHMARK.md`, `docs/benchmarks/data/engine/**` (작은 JSON/CSV, 스크린샷은 1~3장 이내 PNG)
- 생성 픽스처·로그: `D:\Side_project\PocketVerse\.data\phase1\engine\` (Git 제외)
- 그 외 경로는 수정 금지. `shared/schemas/` 변경이 필요하면 `ask`로 Coordinator에게 제안.

## 확인된 사실 (Coordinator가 PlayCanvas 저장소에서 확인)
- npm `playcanvas` latest = **2.24.3** (MIT). SuperSplat 3.10.0도 2.24.3 사용. 엔진 master는 2.25.0-beta라 예제 코드의 일부 API가 2.24.3에 없을 수 있다 → **설치된 `node_modules/playcanvas` 소스로 반드시 확인 후 사용.**
- v2.24.3 태그 확인 항목: `TranslateGizmo`, `RotateGizmo`, `ScaleGizmo`(`src/extras/index.js`에서 export), `scripts/esm/camera-controls.mjs` 존재, gsplat 파라미터 `enableIds`(`src/scene/gsplat-unified/gsplat-params.js`) 존재.
- 참고 예제 (master 기준, 2.24.3과 대조 필요): `examples/src/examples/gaussian-splatting/multi-splat/example.mjs` (`new Asset(name, 'gsplat', { url })`, `entity.addComponent('gsplat', { asset })`, `GSplatComponentSystem`, `GSplatHandler`), `picking/example.mjs` (`app.scene.gsplat.enableIds = true`, `new Picker(app, w, h, true)`, `picker.prepare(...)`, `picker.getSelectionAsync(...)`가 GSplatComponent 반환), `editor/` 예제.
- SuperSplat(MIT)은 설계 참고만 하고 코드를 복사하지 마라 (`docs/LICENSE_REVIEW.md`).

## 고정 결정
- TypeScript + Vite, `playcanvas` **정확히 `2.24.3`** 고정. 테스트: Vitest(단위), Playwright(브라우저).
- 엔진은 React·Zustand에 의존하지 않는다 (ARCHITECTURE D6).
- 원본 PLY 바이트를 수정하지 않는다. 축·피벗 보정은 `normalization` 변환으로만 (DATA_MODEL §3 Entity 구조).

## 작업
1. **Idol 형식 테스트 픽스처 생성기** `engine/scripts/make-fixtures.*`
   - `DATA_MODEL.md` §2 계약과 **바이트 수준까지 같은 형식**(binary little endian, `vertex` element, float32 17속성, 지정 순서, logit opacity, log scale, (w,x,y,z) 회전, y-up, `[-0.5,0.5]^3`)으로 PLY 생성.
   - **방향 판별용 비대칭 오브젝트**: 예) 바닥 원판(y=-0.5 부근, 흰색), +Y 위쪽 초록 덩어리, +X 오른쪽 빨간 덩어리, +Z 앞쪽 파란 덩어리. 스크린샷 픽셀로 방향을 판별할 수 있어야 한다.
   - 개수: 32,768 / 65,536 / 131,072 / 262,144. 출력: `.data/phase1/engine/fixtures/`. 이름에 `fixture`를 포함.
2. **엔진 패키지 `@pocketverse/engine`** (`engine/src/`) — `docs/ARCHITECTURE.md` D7의 `PocketWorld` API를 구현. 세부 시그니처를 바꿔야 하면 보고서에 근거와 함께 제안.
   - Asset 공유와 참조 카운트(D8): 같은 `assetId`는 PlayCanvas Asset 1개. 마지막 Instance 삭제 시 unload/remove.
   - Orbit 카메라: `camera-controls.mjs` 사용 (회전·이동·확대/축소).
   - 선택: gsplat Picking (`enableIds` + `Picker`). 2.24.3에서 동작하지 않으면 원인과 대안(예: `bounds` 기반 레이 판정)을 보고.
   - Gizmo: 이동/회전/크기 모드 전환, Snap(`settings.snap`) 적용. Gizmo는 Instance Entity에만 붙인다.
   - 복제(같은 `assetId`, 새 `instanceId`), 삭제, `transformChanged` 이벤트(드래그 시작·종료의 before/after 포함, Phase 3 Undo/Redo용).
   - `getWorldState()` / `loadWorldState()` — `shared/schemas/world.schema.json` 형식. `destroy()`는 모든 리소스 해제.
3. **좌표계 검증 (R6)**: 픽스처를 identity 변환으로 놓고 +Z 쪽 정면 카메라에서 스크린샷 → 픽셀로 위/오른쪽/앞 방향 판별. PlayCanvas가 Idol 형식 PLY를 정립 상태로 표시하는지 결론 내고, 필요한 축 보정 쿼터니언을 상수 `IDOL_AXIS_CORRECTION`으로 정의. 근거 스크린샷 첨부.
4. **Sandbox** `engine/sandbox/` (Vite dev 페이지, 제품 UI 아님)
   - 바닥 그리드, 픽스처 5개 자동 배치, 클릭 선택, 키보드(W 이동 / E 회전 / R 크기 / Ctrl+D 복제 / Delete 삭제), 저장·불러오기(localStorage + JSON 다운로드), 통계 오버레이(FPS, 오브젝트 수, 총 Gaussian 수).
   - URL 파라미터로 외부 PLY 목록을 받아 로드 (P1-INT에서 실제 Idol PLY를 넣을 것). `D:\Side_project\PocketVerse\.data\`를 dev 서버에서 `/data/` 경로로 제공 (경로는 환경변수 `POCKETVERSE_DATA_DIR`, 기본값 위 절대 경로).
5. **성능 측정 (R7)** → `docs/benchmarks/PHASE1_ENGINE_BENCHMARK.md` + `docs/benchmarks/data/engine/*.json`
   - Playwright로 **headed** 브라우저(설치된 Chrome 또는 Edge 채널) 실행. `WEBGL_debug_renderer_info` 등으로 실제 RTX 5060이 사용됨을 기록 (소프트웨어 렌더러면 무효).
   - 오브젝트 1/3/5/10개 × 픽스처 4종, 카메라를 일정 속도로 회전시키며 워밍업 후 10초 평균 FPS·1% low·프레임 시간. 캔버스 해상도 기록.
   - 리소스 해제: 10개 추가 → 전부 삭제 → 엔진이 보고하는 GPU 메모리 통계(2.24.3 소스에서 확인한 항목 사용)가 기준선으로 돌아오는지.
   - 결론: 5개 배치 시 품질별 권장 상한, 목표 FPS 제안.
6. **테스트**
   - Vitest: World 문서 직렬화·역직렬화 왕복, `world.schema.json` 검증(ajv), 참조 카운트, Snap 계산, 픽스처 생성기의 헤더·속성 순서.
   - Playwright: sandbox 로드 → 5개 표시 → 콘솔 오류 없음 → 캔버스가 비어 있지 않음(픽셀 검사) → 저장 후 새로고침·복원 시 변환값 일치(허용 오차 1e-4).

## GPU 측정 잠금 (다른 Worker와 GPU 공유)
AI Worker가 같은 GPU로 Idol 추론 VRAM을 측정한다. **FPS·GPU 메모리 측정 실행 동안에는** 잠금을 잡아라 (개발·단위 테스트는 불필요):
- 획득: `D:\Side_project\PocketVerse\.data\locks\gpu-benchmark` 디렉터리를 생성(이미 있으면 실패 → 30초 간격 재시도). 생성 후 `owner.txt`에 `P1-ENGINE`, 시작 시각 기록.
- 해제: 측정 종료 즉시 디렉터리 삭제. 60분 넘은 잠금은 stale로 간주하고 보고서에 기록 후 제거 가능.
- 측정 시작·종료 시 `nvidia-smi` 출력을 로그로 남겨 다른 GPU 부하가 없었음을 증명.

## 완료 기준 (증거 포함)
- [ ] 픽스처 생성기와 4종 픽스처 (헤더 덤프)
- [ ] 좌표계 검증 결론 + `IDOL_AXIS_CORRECTION` + 근거 스크린샷
- [ ] sandbox에서 5개 동시 표시, 선택·이동·회전·크기·복제·삭제·저장/복원 동작 (Playwright 출력 + 스크린샷)
- [ ] FPS·리소스 해제 측정표 (실제 GPU 사용 증명 포함)
- [ ] Vitest·Playwright 통과 출력
- [ ] 2.24.3에서 확인한 API 목록(파일 경로 포함), 예제와 달랐던 점
- [ ] 커밋 (작업 브랜치), `AGENTS.md` §7 형식의 완료 보고
