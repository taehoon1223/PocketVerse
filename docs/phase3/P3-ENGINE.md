P3-ENGINE: 환경 3종, Undo/Redo 명령 기록, 오브젝트 속성·배치 API (3D Engine Engineer)

# P3-ENGINE 작업 명세

담당: 3D Engine Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase3/P3-CONTRACT.md` (정본)** §1·§2
- `shared/environments.json`, `shared/schemas/world.schema.json`
- `docs/ARCHITECTURE.md` D6~D8
- `docs/DATA_MODEL.md` §1·§4
- `engine/README.md`, `engine/src/*`
- `docs/benchmarks/PHASE1_ENGINE_BENCHMARK.md`, `PHASE1_INT_REPORT.md`

P3-WEB이 같은 시기에 에디터 화면을 만든다. 웹은 이 작업이 끝나야 새 API를 붙일 수 있으므로, 계약 §2의 이름과 의미를 바꾸지 않는다. 바꿔야 하면 먼저 `ask`한다.

## 수정 가능 경로
- `engine/**`
- 스크린샷·로그·측정 원본: `D:\Side_project\PocketVerse\.data\phase3\engine\`
  - Phase 1 증거 폴더(`.data/phase1/`)는 덮어쓰지 않는다. 테스트 출력 경로는 `POCKETVERSE_DATA_DIR`이나 설정으로 `phase3/engine` 아래로 보낸다.
- `docs/benchmarks/PHASE3_ENGINE.md` (신규 보고서)
- 그 외 경로는 수정 금지

## 1. 환경 3종 (계약 §1)
- **형상:** `env.room`(바닥과 벽 두 면), `env.desk`(책상과 바닥), `env.gallery`(바닥, 뒷벽, 받침대 여러 개)를 PlayCanvas 기본 도형과 단색 재질로 만든다.
  - 디자인 키워드는 Cozy, Minimal, Modern Dark다. 조명은 환경 메시에만 영향을 준다(Gaussian Splat은 조명을 받지 않는다).
- **오브젝트와의 관계:** Idol 오브젝트는 정규화 후 높이 약 0.6~0.7이다. 환경 크기, 배치 지점, 환경별 기본 오브젝트 크기는 이 크기에 맞춰 정한다. 예: 책상 위에는 작게, 방 바닥에는 크게.
- **그리드:** y=0에 그린다. 바닥과 겹쳐 깜빡이지 않게 한다.
- **가림 확인:** Splat과 환경 메시가 서로 올바르게 가리는지 확인한다(예: 받침대 뒤 오브젝트, 책상 아래로 내려간 오브젝트).
  - 깊이 처리 방식은 설치된 PlayCanvas `2.24.3` 소스에서 확인하고, 출처를 보고서에 적는다.
- **`setEnvironment`:** 환경 메시를 교체하고 `settings.background`를 카탈로그 값으로 바꾼다. 이전 환경의 GPU 리소스는 해제한다.
- **`ENVIRONMENTS`, `createWorldDocument`:** 내보낸다. 카탈로그 값이 `shared/environments.json`과 같다는 단위 테스트를 둔다.

## 2. Undo/Redo와 편집 API (계약 §2)
- 명령 기록 로직은 WebGL 없이 단위 테스트할 수 있게 분리한다.
- 계약의 규칙을 모두 테스트로 고정한다. 대상은 다음과 같다.
  - 기록되는 명령과 되지 않는 명령
  - 최대 100개
  - 새 명령 후 redo 비움
  - 삭제를 되돌리면 같은 ID와 순서로 복원
  - busy 동안 편집 거부
  - 잠금 시 변환·삭제 예외
- `updateObject`(이름·표시·잠금), `setGrid`, `focusObject`, `worldChanged`·`historyChanged` 이벤트를 추가한다.
- `addObject` 기본 배치와 `duplicateObject` 이동 규칙을 구현한다.
- **`WorldLoadError`:** 실패한 Instance를 모두 담아 던진다. 이때 현재 월드는 바뀌지 않아야 한다.
- **Sandbox:** 환경 선택, Undo/Redo 버튼과 단축키(Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y), 표시·잠금 토글을 추가해 수동 확인할 수 있게 한다.

## 3. 테스트
- **Vitest:** 위 규칙, 카탈로그 일치, 배치 지점 계산, 기존 테스트
- **Playwright (headed Chrome, GPU 사용):**
  - 환경 3종 각각에 절차적 Medium 픽스처 5개를 기본 배치로 놓고 스크린샷을 남긴다. 캔버스 픽셀로 렌더링을 확인한다.
  - 편집 시나리오: 추가 → 이동 → 회전 → 크기 → 복제 → 삭제 → 표시·잠금 변경 → 환경 변경
    - 각 단계를 하나씩 Undo해 처음 상태로 돌아가는지 확인한다.
    - 다시 전부 Redo해 마지막 상태와 같은지 확인한다(변환 오차 ≤ 1e-4).
  - `loadWorldState` 실패: 없는 Asset을 섞은 문서로 `WorldLoadError`와 현재 월드 유지를 확인한다.
  - 환경을 10회 바꾼 뒤 엔진 `stats`의 GPU 메모리가 계속 늘지 않는지 확인한다.
  - 기존 sandbox·통합 Playwright 회귀 테스트도 통과해야 한다.
- **성능 (GPU 잠금 규칙 준수):** 기존 벤치마크 방식(vsync 60 Hz 프레임 간격, 1% low, WebGL2 GPU 타이머 p95·p99)으로 1920×1080, 환경 3종 × 절차적 Medium 픽스처 5개를 측정한다.
  - 기준은 1% low ≥ 55 FPS, GPU p95 ≤ 10 ms다.
  - Phase 1의 그리드만 있는 장면 결과와 비교한다.

## 완료 기준 (증거 포함)
- [ ] 환경 3종 스크린샷(픽스처 5개 배치)과 가림 확인 근거
- [ ] 계약 §2 API 구현, 이름과 시그니처를 보고서에 표로 정리
- [ ] Vitest·Playwright 통과 출력, `npm run build`·`typecheck` 성공
- [ ] 환경별 1080p 성능표와 원본 경로
- [ ] `docs/benchmarks/PHASE3_ENGINE.md`, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
