P6-CARRYOVER: Phase 5에서 넘긴 다섯 항목 정리 (엔진 렌더링 신호, 성능 하네스 판별, 작업기 안내, 서비스 로그 보존, Firefox 자동 테스트)

# P6-CARRYOVER 작업 명세

담당: Frontend Engineer (Codex) 1명. 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

Worker를 한 명만 두는 이유: Mock 테스트와 시작 스크립트가 모두 포트 5173을 쓴다. 둘이 동시에 돌면 시작 스크립트가 Mock Vite를 자기 서비스로 오인할 수 있다(`scripts/start-pocketverse.ps1:163`).

먼저 읽을 것:
- `AGENTS.md`
- `docs/IMPLEMENTATION_PLAN.md`의 "Phase 5 이후로 넘기는 사항"과 "Phase 6"
- `docs/benchmarks/PHASE5_INT_REPORT.md`
  - §3 "Firefox Mock A/B"
  - §4 방 1회차 분석
- `engine/src/pocket-world.ts`, `engine/tests/browser/phase3-performance.spec.ts`, `engine/tests/browser/int-performance.spec.ts`, `engine/README.md`
- `web/src/editor/engine.ts`, `web/src/pages/job.tsx`, `web/playwright.config.ts`, `web/tests/browser/*.spec.ts`
- `scripts/start-pocketverse.ps1`, `scripts/pocketverse-processes.ps1`, `scripts/stop-pocketverse.ps1`

## 수정 가능 경로
- `engine/src/**`, `engine/tests/**`, `engine/README.md`
- `web/src/**`, `web/tests/**`, `web/playwright.config.ts`, `web/README.md`
- `scripts/start-pocketverse.ps1`, `scripts/pocketverse-processes.ps1`, `scripts/stop-pocketverse.ps1`, `scripts/tests/**`(새로 만들 때)
- `docs/benchmarks/PHASE6_REPORT.md`(새 파일)

다음은 수정하지 않는다. 바꿔야 하면 `ask`로 제안한다.
- `backend/`, `gpu_worker/`, `ai/`, `supabase/`
- 루트 `README.md`, `docs/*.md`

증거는 `D:/Side_project/PocketVerse/.data/phase6/`에 둔다. 실행마다 새 디렉터리를 쓰고 이전 결과를 덮어쓰지 않는다.

## 작업 (순서대로)

### 1. 엔진 렌더링 준비 신호를 공개 API로
지금은 웹 에디터의 테스트 훅이 엔진 내부 필드를 직접 읽는다(`web/src/editor/engine.ts`의 `world['app']`). 엔진이 신호를 공개 이벤트로 내보내고, 웹은 그 이벤트를 쓴다.

**계약 (Coordinator 결정):** `engine/src/pocket-world.ts`의 `WorldEvents`에 다음을 추가한다.

```ts
frameRendered: { frame: number; splatsReady: boolean; loadingCount: number | null };
```

- `frame`: PocketWorld를 만든 뒤 그린 프레임 수다. 1부터 시작하고, PlayCanvas 앱의 `postrender`마다 1씩 늘린다.
- `splatsReady`: 그 프레임에서 `app.systems.gsplat`의 `frame:ready`가 `ready === true`이고 `loadingCount === 0`이면 `true`다.
  - 근거: PlayCanvas 2.24.3 설치본 `engine/node_modules/playcanvas/build/playcanvas/src/framework/components/gsplat/system.d.ts`의 `EVENT_FRAMEREADY` 설명
  - 한 프레임에 카메라·레이어 조합이 여러 개 오면 모두 준비돼야 `true`다.
- `loadingCount`: 그 프레임에서 마지막으로 받은 값이다. 아직 `frame:ready`를 한 번도 받지 않았으면 `null`이다.
- `destroy()`에서 PlayCanvas 수신기를 모두 해제한다.
- 이 이벤트는 제품 코드에서도 쓸 수 있다. 수신기가 없을 때는 이벤트 객체를 만들지 않는다.
- PlayCanvas 이벤트 이름과 인자는 설치본 타입 정의에서 확인하고, 그 파일 경로를 보고서에 적는다.

**웹:**
- `web/src/editor/engine.ts`의 테스트 훅이 `objectLoaded`, `worldChanged`, `frameRendered`만 쓰도록 바꾼다. `world['app']` 접근을 없앤다.
- 훅 이름(`__pocketverseReadEditorRenderForTest`, `__pocketverseOnEditorFrameForTest`)과 `EditorRenderFrame`의 형태는 그대로 둔다. `readyFrame`은 `splatsReady`가 `true`였던 마지막 `frame`이다.
- `__pocketverseOnEditorFrameForTest`는 지금 실서비스 스펙(`real-phase5-browsers.spec.ts`)에서만 쓴다. Mock 브라우저 검사를 하나 추가한다.
  - Mock 에디터에서 `readyFrame` 이후 이 콜백으로 캔버스를 캡처한다.
  - 오브젝트를 숨기기 전과 후의 픽셀이 다른지 세 브라우저에서 확인한다.
- 실서비스 스펙은 다시 실행하지 않는다. 보고서에 그 사실을 적는다.

**테스트:** 엔진 Vitest로 다음을 확인한다.
- 프레임 번호가 늘어난다.
- 여러 `frame:ready` 중 하나라도 준비되지 않으면 `false`다.
- `frame:ready`를 받기 전에는 `loadingCount`가 `null`이다.
- `destroy()` 뒤에는 이벤트가 없다.

### 2. 성능 하네스의 화면 갱신 지연(스로틀링) 판별
지금 규칙: 995–1005 ms 프레임이 2개 이상이면 그 시도를 버린다(`phase3-performance.spec.ts:97`, `int-performance.spec.ts:118`). Phase 5 방 1회차는 950·1000·1017 ms 프레임이 있었지만, 범위 안에 든 것이 하나뿐이라 버려지지 않았다(1% low 1.64).

**규칙 (Coordinator 결정):**
- 900–1100 ms 프레임이 2개 이상이면 화면 갱신이 늦춰진 시도로 보고 버린다. 두 스펙이 같은 helper 하나를 쓴다.
- 다른 긴 프레임(예: 250 ms나 1,500 ms 멈춤)은 버리지 않는다. 그런 프레임은 측정값에 남아 1% low에 반영된다.
- 다시 시도하는 횟수 제한(`attempt < 3`)은 바꾸지 않는다.

**확인:**
- Vitest에 합성 데이터 세 가지를 넣는다.
  - 16.7 ms 프레임 402개에 950·1000·1017 ms를 더한 경우: 버림
  - 1000 ms가 하나뿐인 경우: 유지
  - 250 ms 멈춤이 있는 경우: 유지
- 새 helper를 저장된 Phase 5 측정 파일 전체에 적용하고, 파일별로 예전 판정과 새 판정을 표로 만든다.
  - 대상: `D:/Side_project/PocketVerse/.data/phase5/`의 회차 파일(`*-attempt-*.json`)
    - P5-INT: `int/final/resume-perf-data/phase5/engine/performance/` 19개
    - P5-ENGINE: `engine/performance/` 9개, `engine/baseline/performance/` 10개, `engine/sog/performance/` 10개
  - 기대: `env.room-1-attempt-2.json`만 버림으로 바뀐다.
  - 계약 §7 판정에 쓴 회차가 하나라도 버림으로 바뀌면 기준을 직접 고치지 말고 `ask`한다.
- GPU 벤치마크는 다시 실행하지 않는다.

### 3. 작업기가 꺼졌을 때의 안내
`web/src/pages/job.tsx:165`는 `.\gpu_worker\start.ps1`을 안내한다. README의 실행 방법은 `scripts/start-pocketverse.ps1`이다.

**결정:** README §3과 같은 명령을 안내한다.

```
powershell -NoProfile -ExecutionPolicy Bypass -File 'scripts/start-pocketverse.ps1'
```

이 스크립트는 이미 떠 있는 서비스는 그대로 두고 꺼진 것만 켠다. backend와 Vite는 포트를 확인하고, GPU 작업기는 상태가 `offline`일 때만 시작한다(`start-pocketverse.ps1:130-153`).

- 문구는 짧게 쓰고, 명령은 복사할 수 있는 `<code>`로 둔다.
- 이 문구를 검사하는 기존 테스트가 있으면 함께 고친다.
- Mock에서 작업기가 꺼진 화면을 Chrome으로 캡처해 증거로 남긴다.

### 4. 서비스 로그 보존
지금은 다시 시작할 때마다 `.data/logs/<name>.out.log`와 `.err.log`를 덮어쓴다. 그래서 Phase 5에서 장애 당시 backend 로그가 사라졌다.

**규칙 (Coordinator 결정):**
- `Start-ManagedProcess`가 서비스를 띄우기 직전에, 기존 로그 두 개를 `.data/logs/archive/`로 옮긴다.
  - 이름은 `<name>.<yyyyMMddTHHmmssZ>.out.log` 형식이다.
  - 시각은 옮기는 파일의 마지막 수정 시각(UTC)을 쓴다. 같은 이름이 있으면 `-1`, `-2`를 붙인다.
- 서비스(`backend`, `gpu-worker`, `web`)마다 보관본은 최근 10회분만 남기고 오래된 것은 지운다. 스크립트가 관리하는 이 세 서비스의 로그만 다룬다.
- 이미 실행 중이라 다시 띄우지 않는 서비스의 로그는 건드리지 않는다.
- 옮기지 못하면(파일 잠김 등) 덮어쓰지 말고, 그 파일 이름을 적은 오류로 멈춘다.
- 시작이 끝날 때 보관 경로도 출력한다.

**확인:**
- 서비스 없이 돌아가는 PowerShell 검사를 `scripts/tests/`에 만든다. 임시 디렉터리에서 다음을 확인한다.
  - 이름이 겹칠 때 `-1`, `-2`가 붙는다.
  - 10회분만 남는다.
  - 잠긴 파일이 있으면 오류로 멈춘다.
- 실제로 시작 → 종료 → 시작 → 종료를 한 번 돌린다. 첫 시작의 `backend.out.log` 내용이 두 번째 시작 뒤 `archive/`에 남아 있는지 해시로 확인한다.
  - 실행 환경: 워크트리의 `.venv`와 `backend/.venv`는 `D:\Side_project\PocketVerse-int-fresh`의 같은 경로로 junction을 만든다.
  - `.env`는 `D:\Side_project\PocketVerse\.env`를 복사한다. 값은 출력하지 않는다.
  - `web`·`engine`의 `node_modules`는 워크트리에서 설치한다.
- 루트 README의 로그 문구는 Coordinator가 고친다. 바뀐 동작을 보고서에 적는다.

### 5. Firefox 자동 테스트 불안정
**사실:** `PHASE5_INT_REPORT.md` §3 "Firefox Mock A/B"
- `9f777f7`는 3회 중 1회, `9dc9249`는 3회 중 2회 실패했다.
- 실패 유형: 클릭 안정성 대기 시간 초과, 컨텍스트 종료 90초 초과, 탭 닫기 멈춤
  - `03-9f777f7/playwright.log`에 `Script terminated by timeout`가 `raf`·`_checkElementIsStable` 스택과 함께 있다.
- 통과한 회차를 포함한 모든 회차에서 Juggler `NS_ERROR_FAILURE`가 나왔다.

**가설 (Coordinator):**
- `web/playwright.config.ts`의 Chrome·Edge 프로젝트에는 창 가림 판정과 변화 없는 프레임 스로틀링을 끄는 인자가 있다. Firefox 프로젝트에는 같은 역할의 설정이 없다.
- headed Firefox 창이 가려지거나 뒤로 가면 `requestAnimationFrame`이 늦춰진다. 그러면 Playwright의 안정성 대기와 종료 처리가 멈춘다.

**할 일:**
1. 설치된 Playwright Firefox(159.0, 빌드 1572)에서 창 가림이나 백그라운드 스로틀링을 다루는 환경설정(pref)을 찾는다.
   - 이름을 추측하지 않는다. 각 pref가 그 빌드에 있는지와 기본값을 실제로 확인하고, 출처를 보고서에 적는다.
   - 출처 예: 그 빌드에서 읽은 값, `web/node_modules/playwright-core`의 Firefox 기본 설정 파일
2. Firefox 프로젝트의 launch 옵션에 적용한다. 옵션 이름은 `web/node_modules/playwright-core/types/types.d.ts`에서 확인한다.
3. Phase 5 A/B와 같은 조건으로 Firefox 프로젝트 Mock을 6회 실행한다.
   - 공용 GPU 잠금을 잡는다.
   - 회차마다 출력 디렉터리를 따로 쓴다.
   - 재시도, 건너뛰기, 시간 제한 연장은 하지 않는다.
   - 멈추면 200초 뒤에 그 회차의 Firefox만 종료하고 기록한다.
4. 판정:
   - 6회 모두 통과하고 멈춤이 없으면 그 설정을 채택한다.
   - 그렇지 않으면 회차별 결과를 보고서에 적고 `ask`한다. 일부만 나아졌을 때도 같다.

### 6. 테스트 브라우저 창이 사용자 화면을 가리지 않게 (2026-12-14 추가, 사용자 요청)
**문제:** 테스트를 돌리면 브라우저 창이 사용자가 쓰고 있는 화면 위에 뜬다.

**제약:** headless로 바꾸지 않는다. `AGENTS.md`는 렌더링을 GPU를 쓰는 headed 브라우저로 검증하라고 정한다. headless에서는 소프트웨어 렌더러 수치가 무효다.

**결정 (Coordinator):** 기능 테스트의 headed 창을 모니터 영역 밖에 연다. 성능 측정(`benchmark*` 명령)은 지금처럼 화면 안에서 연다. 이 작업으로 측정을 다시 하지는 않는다.

**대상:**
- 엔진: `test:browser`, `test:int`, `test:phase3`
- 웹: Mock과 실서비스의 Chrome·Edge·Firefox 프로젝트. 실서비스 스펙은 다시 실행하지 않는다.

**할 일:**
1. Chromium 계열(엔진, 웹 chrome·edge)
   - 창 위치를 정하는 실행 인자를 쓴다. 인자 이름은 추측하지 말고 출처(Chromium 소스나 문서)를 보고서에 적는다.
   - 위치는 이 PC의 전체 모니터 영역(가상 화면) 밖으로 잡는다. 어떻게 정했는지 적는다.
2. Firefox
   - 창을 화면 밖에 두는 방법을 찾는다. 후보는 pref, Playwright 옵션, 실행 인자다.
   - 출처를 확인한 방법만 쓴다.
   - 확인된 방법이 없으면 우회 코드를 만들지 말고 `ask`한다.
3. 디버깅할 때 창을 다시 화면 안에 띄울 수 있어야 하면, 환경변수 하나로만 둔다. `engine/README.md`나 `web/README.md`에 한 줄 적는다.
4. 벤치마크 명령이 계속 화면 안에서 열리는지 확인한다. 이때 실제 측정은 하지 않고, 창 위치만 확인한다.

**확인:**
- 실행 중 브라우저 창의 영역이 가상 화면(`System.Windows.Forms.SystemInformation.VirtualScreen`)과 겹치지 않는지 세 브라우저에서 측정해 기록한다. 측정 방법은 Win32 창 영역이나 페이지의 `window.screenX/screenY` 등으로 하고, 무엇을 썼는지 적는다.
- 실행 중 전경 창(foreground)이 브라우저로 바뀌는지 주기적으로 기록한다. 바뀌면 그대로 보고한다.
- 최종 검증(아래)은 이 설정으로 실행한다. 렌더링 검사가 화면 밖 창에서도 통과해야 한다.

**변경 (2026-12-14, Coordinator 결정, 최소 실행 결과 반영):**
- 창 위치를 옮기는 방법은 채택하지 않는다. Chrome과 Edge 창은 모니터 밖에 열렸지만, 실행 중 전경 표본 47/63과 46/73에서 전경을 가져갔다. Firefox는 확인된 초기 위치 설정이 없었다(Juggler `TargetRegistry.js` 601–635행).
- 대신 기능 테스트를 **하드웨어 GPU headless**로 실행한다.
  - Chrome·Edge의 통합 headless에서는 WebGL2 렌더러가 RTX 5060 Direct3D11이었고, 전경 전환은 0건이었다.
  - 테스트마다 렌더러 검사 helper를 거친다. NVIDIA가 아니거나 소프트웨어 렌더러면 실패한다.
- Firefox headless는 렌더러 문자열이 일반화된 값("GeForce GTX 980, or similar")으로 나온다. 그래서 OS 진단으로 Firefox 프로세스가 NVIDIA GPU를 쓰는지 확인한 뒤에 적용한다. 확인되지 않으면 Firefox만 headed로 두고 `ask`한다.
- 디버깅용 headed는 환경변수 하나로 켠다.
- 최종 검증에 headless Firefox Mock 6회(§5와 같은 조건)를 추가한다.

**수정 가능 경로 추가:** `engine/playwright.config.ts`. 벤치마크 경로를 화면 안에 두는 데 필요할 때만 `engine/scripts/run-benchmark.mjs`도 수정한다.

## 최종 검증 (마지막 커밋에서)
- 엔진: `npm test`, `npm run typecheck`, `npm run build`, `npm run test:phase3`(headed Chrome, `engine/README.md` 방법)
- 웹: Vitest, `tsc --noEmit`, 빌드
- Mock 세 브라우저 전체를 한 번에 실행한다. 개별 재실행은 하지 않는다.
- 변경 범위와 증거에 비밀값이 없는지 확인한다. `.env` 값을 출력하지 않는다.
- 포트 5173·8000이 비어 있는지 확인하고 쓴다. 끝나면 띄운 서비스를 `stop-pocketverse.ps1`로 끄고 GPU 잠금을 반환한다.

## 완료 기준 (증거 포함)
- [ ] `frameRendered` 이벤트, 엔진 Vitest, 웹 테스트 훅에서 내부 필드 접근 0건, Mock 캡처 콜백 검사가 세 브라우저에서 통과
- [ ] 스로틀링 helper와 합성 데이터 검사. Phase 5 회차 파일의 예전·새 판정 비교표
- [ ] 작업기가 꺼진 화면이 README와 같은 명령을 안내함(캡처)
- [ ] 로그 보관: 독립 검사와 실제 시작·종료 2회에서 이전 로그가 보존됨(해시)
- [ ] Firefox: pref 출처, 6회 결과표, 채택 여부
- [ ] 기능 테스트가 하드웨어 GPU headless로 실행됨: 렌더러 검사 helper, 세 브라우저 렌더러 기록(Firefox는 OS 진단), 전경 전환 0건, 벤치마크는 화면 안 headed 유지
- [ ] 최종 검증 전체 통과
- [ ] `docs/benchmarks/PHASE6_REPORT.md` 작성, 커밋, `worker_done`

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 같은 선택지에는 응답하지 않는다.
