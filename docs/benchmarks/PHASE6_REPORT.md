# Phase 6 이월 항목 검증

작업 브랜치는 `taehoon1223/phase6-carryover`다. 원본 증거는 `D:/Side_project/PocketVerse/.data/phase6/carryover-1796694218049/`에 있다. 이 문서의 증거 경로는 해당 폴더 기준이다.

| 커밋 | 변경 |
| --- | --- |
| `9e44f31` | `engine: publish per-frame splat readiness` |
| `0e263a6` | `engine: detect repeated one-second frame delays` |
| `b5246fb` | `web: show the managed startup command when the worker is offline` |
| `18575a1` | `scripts: archive managed service logs before restart` |
| `16c52e6` | `tests: run functional browsers headless with hardware WebGL` |

| 완료 기준 | 결과 |
| --- | --- |
| 렌더링 이벤트와 웹 캡처 | 내부 필드 접근 0건, 세 브라우저 캡처 통과 |
| 화면 갱신 지연 판별 | 합성 검사 통과, 저장된 48건 중 방 1회차만 재분류 |
| 작업기 오프라인 안내 | README 명령과 일치, Chrome 캡처 보존 |
| 서비스 로그 보관 | 독립 검사 3개와 실제 시작·종료 2회 통과, 두 로그 해시 일치 |
| Firefox 반복 | headed 후보 4/6으로 미채택, 하드웨어 headless 6/6 통과 |
| 사용자 화면과 GPU | 하드웨어 headless에서 세 브라우저의 GPU 사용 확인, 테스트 브라우저 전경 표본 0개 |
| 최종 회귀 | 엔진·웹 타입 검사와 빌드, 엔진 Phase 3, 세 브라우저 Mock 통과 |

## 1. 엔진 렌더링 준비 이벤트

`PocketWorld.on('frameRendered', …)`는 앱의 `postrender`마다 프레임 번호를 증가시킨다. 같은 프레임에 준비 신호를 보낸 카메라·레이어 조합이 모두 준비되고 로딩 개수가 0이면 `splatsReady`가 참이다. 로딩 개수의 초기값은 `null`이다. 종료 시 PlayCanvas 수신기 두 개를 해제한다.

PlayCanvas 2.24.3 설치본의 `engine/node_modules/playcanvas/build/playcanvas/src/framework/components/gsplat/system.d.ts`에서 `EVENT_FRAMEREADY`의 `frame:ready(camera, layer, ready, loadingCount)`를 확인했다. 앱의 인자 없는 `postrender`는 같은 설치본의 `src/framework/app-base.js`에서 확인했다.

웹 훅은 `objectLoaded`, `worldChanged`, `frameRendered`를 구독한다. `web/src`에서 `world['app']` 접근은 0건이다. `worlds.spec.ts`의 Mock 캡처 검사는 준비 프레임 콜백에서 직접 캔버스를 읽고 오브젝트 표시 전후 픽셀 차이를 검사한다. Chrome, Edge, Firefox 각 1개가 통과했다. `step1-mock.log`와 `step1-mock/screenshots/{chrome,edge,firefox}/mock-object-{visible,hidden}.png`에 기록했다. 실서비스 Playwright 스펙은 재실행하지 않았다.

## 2. 화면 갱신 지연 판별

두 성능 스펙은 900–1100 ms 프레임이 두 개 이상이면 해당 시도를 버린다. 합성 검사에서 402개의 16.7 ms 프레임과 950·1000·1017 ms를 섞은 시도는 제외됐고, 1000 ms 하나와 250 ms 멈춤은 각각 유지됐다. GPU 벤치마크는 재실행하지 않았다.

| Phase 5 원본 디렉터리 | 회차 파일 수 | 이전 제외 | 새 제외 |
| --- | ---: | ---: | ---: |
| `int/final/resume-perf-data/phase5/engine/performance` | 19 | 5 | 6 |
| `engine/performance` | 9 | 0 | 0 |
| `engine/baseline/performance` | 10 | 1 | 1 |
| `engine/sog/performance` | 10 | 1 | 1 |

`env.room-1-attempt-2.json`만 유지에서 제외로 바뀌었다. 이전 범위에 든 프레임은 1개이고 새 범위에 든 프레임은 3개다. P5-INT 보고서 §4에서 이 회차의 1% low는 1.64 FPS였다. 계약 §7의 합격 판정에는 방 재측정 5회를 사용했으며 판정에 사용한 회차의 분류는 유지됐다. 원본 측정 파일은 `D:/Side_project/PocketVerse/.data/phase5/` 아래에 있다. 비교 코드와 결과는 `compare.mjs`, `phase5-attempts.json`에 있다.

## 3. GPU 작업기 오프라인 안내

작업 화면은 루트 README §3과 같은 명령을 복사할 수 있는 `<code>`로 표시한다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 'scripts/start-pocketverse.ps1'
```

headed Chrome Mock에서 안내 검사 1개가 통과했다. `step3-chrome.log`와 `step3-chrome/screenshots/chrome/02-job-offline.png`에 기록했다.

## 4. 서비스 로그 보관

`Start-ManagedProcess`는 시작할 서비스의 현재 stdout·stderr를 `.data/logs/archive/`로 옮긴다. 두 파일의 마지막 수정 시각이 서로 다르면 stdout 파일명에는 stdout의 UTC 수정 시각을, stderr 파일명에는 stderr의 UTC 수정 시각을 각각 쓴다. 이름이 충돌하면 `-1`, `-2`를 붙인다. 두 보관본에 같은 파일 생성 시각(UTC)을 부여해 파일명 시각이 달라도 같은 기동의 로그로 묶는다. 이 묶음을 기준으로 `backend`, `gpu-worker`, `web` 각각의 최근 10회분을 남긴다. 옮길 수 없는 로그가 있으면 파일 경로를 포함한 오류를 내고 시작을 멈춘다. 기동 완료 메시지에 보관 경로가 포함된다. 루트 README §3 로그 안내 갱신은 Coordinator 담당이다.

`powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'scripts/tests/service-logs.ps1'`에서 이름 충돌, 서비스별 10회 보존, 파일 잠김 검사가 모두 통과했다. 잠김 검사는 stderr가 잠긴 상태에서 stdout과 stderr의 기존 내용도 유지되는지 확인한다.

실제 시작 2회와 종료 2회는 모두 종료 코드 0이었다. 첫 종료 직후의 로그와 두 번째 시작이 만든 보관본을 SHA-256으로 대조했다. stdout은 0바이트였고 stderr에는 202바이트의 시작 기록이 있었다. `service-verified-1797205513245/rotation-hashes.json`에 파일명과 전체 해시가 있고 같은 폴더에 보관본 사본, `cycle-status.log`, 회차별 시작·종료 로그가 있다. 종료 후 5173·8000과 공유 GPU 잠금이 비어 있었다.

처음 재개할 때 Windows PowerShell 5.1에서 출력 리다이렉션을 사용한 `Start-Process -PassThru`가 `ExitCode`를 `null`로 반환하는 현상을 재현했다. 검증 스크립트는 대기 전에 프로세스 핸들을 확보하도록 고쳤다. `resume-1797205449805/`의 기동·종료는 이후 종료 코드 0을 반환했고, 비어 있는 stdout을 실패로 취급한 검증 스크립트의 단정문에서 중단됐다. 최종 실행에서는 두 스트림의 존재와 해시를 대조하고, 실제 기동 메시지가 있는 stderr의 크기도 확인했다.

## 5. Firefox Mock 반복 검증

Playwright 1.65.2의 `web/node_modules/playwright-core/browsers.json`에서 설치 대상 Firefox 159.0, 리비전 1572를 확인했다. 설치본 `D:/dev-cache/ms-playwright/firefox-1572/firefox/playwright.cfg` 99행은 창 가림 추적을 `false`로 설정하고, 436행은 백그라운드 메인 스레드 우선순위 하향을 `false`로 설정한다. 같은 설치본의 Firefox 프로필을 띄워 Marionette로 `Services.prefs`의 기본값과 적용값을 읽었다. 기본 프로필에서 두 설정은 모두 `false`였다.

| 설정 | 설치 빌드 기본값 | 기본 실행 | 후보 실행 |
| --- | ---: | ---: | ---: |
| `widget.windows.window_occlusion_tracking.enabled` | `false` | `false` | `false` |
| `threads.lower_mainthread_priority_in_background.enabled` | `false` | `false` | `false` |
| `layout.throttled_frame_rate` | `1` | `1` | `60` |

`layout.throttled_frame_rate`는 설치본 `xul.dll`에도 있다. Mozilla의 `nsRefreshDriver`는 이 값을 사용해 비활성 화면 갱신 타이머의 간격을 정한다. 활성 화면의 기본 `layout.frame_rate`는 `-1`이다. 캡처한 기본값과 후보 적용값은 `browser-tools-1797205835335/marionette-{defaults,candidate}/observed.json`에 있다. [Mozilla `nsRefreshDriver.cpp`](https://searchfox.org/firefox-main/source/layout/base/nsRefreshDriver.cpp#3591-3627)

후보는 Firefox 프로젝트에서만 `launchOptions.firefoxUserPrefs`로 `layout.throttled_frame_rate: 60`을 지정한다. Playwright 옵션 키와 숫자 값 지원은 설치본 `web/node_modules/playwright-core/types/types.d.ts` 25962행에서 확인했다. Phase 5의 동일한 headed Mock 명령, 1 worker, timeout 90초, 재시도 0과 브라우저 진단 로그를 사용한다. 테스트 결과가 200초간 갱신되지 않으면 해당 회차 전용 프로필의 Firefox만 종료하도록 감시한다.

첫 번째 headed 실행의 Firefox 프로필에도 `user_pref("layout.throttled_frame_rate", 60);`이 기록됐다. `firefox-series-1797206171449/01/effective-refresh-pref.txt`에 보존했다.

| 회차 | headed 통과/전체 | headed 소요 초 | headed 시작 GPU MiB | headed 첫 실패 | headed Playwright 강제 종료 | headed 200초 감시 종료 | 하드웨어 headless 통과/전체 · 소요 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | --- |
| 1 | 17/18 | 367.24 | 1,452 | `worlds.spec.ts:400` 컨텍스트 종료 90초 초과 | 1 | 0 | 18/18 · 198.53초 |
| 2 | 18/18 | 201.77 | 1,417 | 없음 | 0 | 0 | 18/18 · 212.61초 |
| 3 | 18/18 | 199.78 | 1,507 | 없음 | 0 | 0 | 18/18 · 196.75초 |
| 4 | 18/18 | 203.73 | 1,771 | 없음 | 0 | 0 | 18/18 · 204.11초 |
| 5 | 18/18 | 219.72 | 1,542 | 없음 | 0 | 0 | 18/18 · 193.19초 |
| 6 | 17/18 | 352.48 | 1,447 | `studio.spec.ts:72` 컨텍스트 종료 90초 초과 | 1 | 0 | 18/18 · 198.83초 |

`node web/node_modules/@playwright/test/cli.js test --config web/playwright.config.ts --project firefox`에서 6회 중 4회가 통과했다. 테스트 합계는 106/108이며 건너뛰기와 재시도는 0건이다. Playwright는 1·6회차에서 컨텍스트 종료 시간 초과 뒤 해당 Firefox를 강제 종료했다. 200초 감시기 종료와 minidump는 0건이고, Juggler `NS_ERROR_FAILURE`는 성공 회차를 포함해 회차당 39–40줄이었다. 회차별 로그, 트레이스, 시작 GPU 메모리, 설정 SHA-256은 `firefox-series-1797206171449/{01,02,03,04,05,06}/`와 `comparison-6.json`에 있다.

채택 기준인 6회 모두 통과를 충족하지 못했다. 후보 설정은 브랜치에서 제거했다. 재현용 패치는 `firefox-series-1797206171449/candidate.patch`다. 회차 완료 후 5173·8000 포트와 공유 GPU 잠금이 비어 있었다.

Firefox에 창 가림 추적과 백그라운드 메인 스레드 우선순위 하향 설정이 없다는 Phase 5의 가설은 설치본 확인 결과와 일치하지 않았다. Playwright Firefox는 두 설정을 이미 `false`로 적용하고 있어 이 실행의 실패를 Windows 창 가림 추적으로 설명할 수 없다. 재현된 실패는 브라우저 컨텍스트 종료가 90초를 초과한 것이다. `layout.throttled_frame_rate=60`에서는 6회 중 4회가 통과했다. 같은 세션에서 기존 설정을 대조군으로 실행하지 않아 후보 설정의 효과는 판단할 수 없다.

§6에서 채택한 하드웨어 headless 설정으로 같은 Firefox Mock 명령을 다시 6회 실행했다. 6/6회, 108/108개가 통과했다. 제한 시간은 기존 90초였고 재시도와 건너뛰기는 0건이었다. 컨텍스트 종료 시간 초과, Playwright 강제 종료, 200초 감시 종료, minidump는 모두 0건이었다. Juggler `NS_ERROR_FAILURE`는 각 회차에 39줄 남았다. 100 ms 간격 전경 창 표본 11,296개에서 전경 창이 바뀐 경우는 45건이었고 테스트 Firefox가 전경인 경우는 0건이었다. 회차별 원본은 `headless-final-1797209084880/firefox-six/{01,02,03,04,05,06}/`와 `comparison-6.json`에 있다. 이번 headless 검증에서는 기존 headed 컨텍스트 종료 실패가 재현되지 않았다.

## 6. headed 테스트 창 배치

Windows의 `System.Windows.Forms.SystemInformation.VirtualScreen`은 이 PC에서 왼쪽 −1920, 위 0, 오른쪽 1920, 아래 1080이었다. Chromium 창 위치 후보는 가상 화면 오른쪽 경계에 100을 더해 `--window-position=2020,0`을 전달했다. 벤치마크에는 위치 인자를 추가하지 않고 기존 창 모드 옵션을 사용했다. `--window-position` 이름은 Playwright 1.65.2 설치본 `web/node_modules/playwright-core/lib/coreBundle.js` 35592행과 Chromium의 창 초기 위치 처리에서 확인했다. [Chromium `browser_window_state.cc`](https://github.com/chromium/chromium/blob/main/chrome/browser/ui/browser_window_state.cc#L141-L182) · [Microsoft `VirtualScreen`](https://learn.microsoft.com/en-us/dotnet/api/system.windows.forms.systeminformation.virtualscreen)

Firefox 159.0 빌드 1572의 `browser/omni.ja` 안 `BrowserContentHandler.sys.mjs`는 일반 기동 창을 만드는 경로에서 `left`, `top` 인자를 해석한다. Playwright는 `-juggler-pipe -silent`로 시작하고 `omni.ja` 안 `chrome/juggler/content/TargetRegistry.js` 601–635행에서 별도로 테스트 창을 연다. 이 경로는 `chrome,dialog=no,all`만 창 기능에 전달하며 일반 기동의 위치 인자를 사용하지 않는다. 설치된 빌드에서 테스트 창의 초기 위치를 지정하는 지원 경로를 확인하지 못했다. 소스 발췌와 실제 테스트 설정을 읽은 결과는 `offscreen-research-1797208281755/`에 있다.

Chrome 158.0.8127.108과 Edge 159.0.4402.55를 각각 한 번 띄웠다. 브라우저 PID로 Win32 최상위 창을 식별한 뒤 `GetWindowRect`의 창 영역과 `GetForegroundWindow`의 전경 창을 100 ms마다 기록했다. Chrome과 Edge의 안정된 창 영역은 모두 `[2020, 0, 3476, 1048]`이었고 가상 화면과 겹친 표본은 없었다. 두 브라우저에서 WebGL2 렌더러는 ANGLE D3D11의 RTX 5060이었다.

| 위치 검사 | 가상 화면 겹침 | 테스트 창이 전경인 표본 | 원본 폴더 |
| --- | --- | ---: | --- |
| Chrome | 없음 | 47/63 | `single-chrome/` |
| Edge | 없음 | 46/73 | `single-edge/` |
| Firefox | 미측정 | 미측정 | 확인된 위치 설정 경로 없음 |
| Chrome Phase 3 벤치마크 창 | 있음 | 12/32 | `benchmark-position-only/` |

Phase 3 벤치마크 설정은 위치 강제 인자 없이 기존 `--start-maximized`를 전달했다. 빈 창의 실제 최대화 영역 `[-8, -8, 1928, 1040]`은 가상 화면과 겹쳤다. FPS와 GPU 타이머는 측정하지 않았다. 창 위치 실험 원본은 `offscreen-research-1797208281755/` 아래에 있다.

Coordinator는 화면 밖 Chromium 창이 사용자 입력을 가져갈 수 있어 위치 후보를 미채택했다. `18575a1` 기준 후보 코드와 디버깅용 `POCKETVERSE_TEST_WINDOWS_VISIBLE` 변경은 `headless-gpu-1797208744736/offscreen-chromium.patch`에 보존하고 브랜치에서 되돌렸다.

### 하드웨어 WebGL headless 확인

Playwright 1.65.2 설치본 `web/node_modules/playwright-core/lib/coreBundle.js` 45211–45216행에서 지정된 채널 이름을 실행 파일 검색에 사용하고, 채널이 없는 Chromium headless일 때 `chromium-headless-shell`을 선택하는 것을 확인했다. 41592–41601행은 이 이름을 실행 파일 레지스트리에서 조회한다. Windows의 `chrome.exe`와 `msedge.exe` 채널 경로는 각각 34922–34925행과 34950–34953행에 있다. 45178–45184행은 `headless: true`일 때 `--headless`를 붙인다. 실제 실행 로그도 두 제품의 설치 경로와 `--headless`를 기록했다. 두 버전은 일반 Chromium 실행 파일의 통합 headless 모드다. Firefox에는 설치본 47780–47800행대로 `-headless`가 전달됐다. [Chrome Headless 문서](https://developer.chrome.com/docs/chromium/headless)

Chrome·Edge에는 Chromium 문서의 `--enable-gpu`와 Chromium 소스의 `--disable-software-rasterizer`를 사용했다. Firefox에는 headless 기본 인자를 사용했다. 브라우저별로 빈 페이지 한 개에서 WebGL 1과 2를 각각 만들고, `WEBGL_debug_renderer_info.UNMASKED_RENDERER_WEBGL`과 실제로 그린 픽셀을 읽었다. 장치 조회에서 확인한 GPU는 NVIDIA RTX 5060이며 드라이버는 621.24였다. 전경 창 핸들은 시작 전부터 종료 직후까지 100 ms 간격으로 기록했다. [Chromium의 headless 하드웨어 GPU 설정](https://chromium.googlesource.com/chromium/src/+/main/docs/gpu/using-gpu-hardware-in-headless-chrome.md) · [Chromium 소프트웨어 래스터라이저 스위치](https://github.com/chromium/chromium/blob/main/content/public/common/content_switches.cc#L219-L220)

| 브라우저 | headless 모드 | WebGL2 `UNMASKED_RENDERER_WEBGL` | 전경 창 전환 |
| --- | --- | --- | --- |
| Chrome 158.0.8127.108 | 일반 `chrome.exe`, 통합 headless | `ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 (0x00002D05) Direct3D11 vs_5_0 ps_5_0, D3D11)` | 0/37 표본 |
| Edge 159.0.4402.55 | 일반 `msedge.exe`, 통합 headless | `ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 (0x00002D05) Direct3D11 vs_5_0 ps_5_0, D3D11)` | 0/56 표본 |
| Firefox 159.0 (1572) | `firefox.exe -headless` | `ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar` | 0/79 표본 |

Chrome·Edge는 RTX 5060 D3D11 기준을 충족했다. 세 브라우저 모두 WebGL 1·2에서 같은 렌더러 문자열을 반환했고 녹색 픽셀 `[0, 255, 0, 255]`을 읽었다. 관측 표본에서 전경 전환과 브라우저의 표시 창은 0건이었다. Mozilla 소스에서 Gecko는 여러 NVIDIA 모델의 렌더러 문자열을 `GeForce GTX 980`으로 일반화한다. Firefox의 WebGL 동작과 NVIDIA D3D11 계열 문자열을 확인했고, 실제 어댑터 모델은 그 문자열로 판별할 수 없다. [Mozilla `SanitizeRenderer.cpp`](https://searchfox.org/firefox-main/source/dom/canvas/SanitizeRenderer.cpp#793-809)

브라우저별 단일 실행의 렌더러, 실행 파일, 전경 원본은 `headless-gpu-1797208744736/{chrome,msedge,firefox}/`와 `summary.json`에 있다. headed 창과 전체 회귀는 이 확인 단계에서 실행하지 않았다.

### Firefox GPU 프로세스 확인과 적용

Windows에서 `GPU Engine`의 `Utilization Percentage`와 `GPU Process Memory`의 `Dedicated Usage`를 직접 조회했다. 1초 간격 `Get-Counter` 실행에서는 Firefox 프로세스는 관측했으나 해당 프로세스의 GPU 표본을 잡지 못했다. 같은 두 카운터의 CIM 클래스 `Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine`, `Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory`를 반복 조회하면서 `worlds.spec.ts:36`의 headless Mock 렌더링 검사를 실행해 1개를 통과했다. Playwright가 띄운 Firefox는 PID `22756`이었고, 해당 프로세스 트리의 PID `39392`에서 RTX 5060 전용 메모리 최대 97,611,776바이트(93.09 MiB)와 3D 엔진 사용률 최대 2%를 관측했다. `IDXGIFactory1::EnumAdapters1`과 `IDXGIAdapter1::GetDesc1`이 반환한 RTX 5060의 LUID `0x00000000_0x0000ebd6`를 카운터 인스턴스와 대조했다. Microsoft Basic Render Driver의 LUID는 `0x00000000_0x00012c86`이었다. 전경 창 전환은 173개 표본에서 0건이었다. 원본과 프로세스 계보는 `headless-final-1797209084880/firefox-gpu-cim/`에 있다. [Microsoft DXGI 어댑터 열거](https://learn.microsoft.com/en-us/windows/win32/api/dxgi/nf-dxgi-idxgifactory1-enumadapters1) · [Microsoft 어댑터 LUID](https://learn.microsoft.com/en-us/windows/win32/api/dxgi/ns-dxgi-dxgi_adapter_desc1)

엔진 `test:browser`, `test:int`, `test:phase3`과 웹 Chrome·Edge·Firefox 기능 테스트는 하드웨어 GPU headless로 실행한다. 공통 `requireHardwareWebGl`가 테스트 페이지에서 WebGL2 렌더러를 읽고 Chrome·Edge는 NVIDIA, Firefox는 NVIDIA 또는 GeForce를 요구한다. SwiftShader, WARP, Microsoft Basic Render, llvmpipe 또는 확인할 수 없는 렌더러는 실패 이유를 표시한다. 렌더러 판정 13건을 확인했다. 벤치마크는 화면 안에서 headed를 사용한다. 엔진과 웹의 기능 테스트 창을 디버깅할 때는 `POCKETVERSE_TEST_HEADED=1`을 설정한다. 실서비스 `real-phase5-*`도 같은 기능 테스트 설정을 사용하며 실서비스 스펙은 재실행하지 않았다. 기존 GPU 없는 인증 전용 실행은 기존 설정을 사용한다.

브라우저를 시작하지 않는 Playwright `--list`로 엔진 기능 테스트 세 경로의 `headless: true`와 `--enable-gpu`, 벤치마크 세 경로와 디버그 실행의 `headless: false`, 실서비스 Phase 5 세 브라우저의 `headless: true`를 확인했다. 해석된 옵션은 `headless-final-1797209084880/config-*-flags.json`에 있다.

## 최종 회귀 검증

Coordinator 결정(2026-12-14): 후보 미채택, 기존 설정 유지, 미해결로 기록.

위 결정은 §5의 headed Firefox 스로틀링 후보에 적용된다. 이후 별도 결정으로 기능 테스트를 하드웨어 headless로 전환했다.

아래 결과는 §6 추가 지시 전에 `18575a1`에서 실행했다. 엔진 Phase 3은 새 증거 폴더에서 `npm run fixtures -- phase3`으로 픽스처를 만든 뒤 README의 `npm run test:phase3`을 실행했다. 테스트 스크립트가 공용 GPU 잠금을 잡고 headed Chrome을 실행했다. 원본은 `final-engine-web-1797207806892/`에 있다.

| 작업 디렉터리 | 명령 | 결과 | 로그 |
| --- | --- | --- | --- |
| `engine` | `npm test` | 4개 파일, 27개 통과 | `engine-vitest.log` |
| `engine` | `npm run typecheck` | 종료 코드 0 | `engine-typecheck.log` |
| `engine` | `npm run build` | 종료 코드 0 | `engine-build.log` |
| `engine` | `npm run fixtures -- phase3` | 종료 코드 0 | `engine-phase3-fixtures.log` |
| `engine` | `npm run test:phase3` | 14개 통과, Playwright 44.7초 | `engine-phase3.log` |
| `web` | `npm test` | 8개 파일, 56개 통과 | `web-vitest.log` |
| `web` | `node node_modules/typescript/lib/tsc.js --noEmit` | 종료 코드 0 | `web-typecheck.log` |
| `web` | `npm run build` | 종료 코드 0, 청크 크기 경고 | `web-build.log` |

세 브라우저 전체 Mock은 `18575a1`에서 `node web/node_modules/@playwright/test/cli.js test --config web/playwright.config.ts`를 한 번 실행했다. Chrome 18/18, Edge 18/18, Firefox 17/18로 총 53/54가 통과했다. 세 브라우저 모두 에디터 프레임 캡처 검사를 통과했다. Firefox `auth-share.spec.ts:169`가 컨텍스트 종료 90초 초과로 실패했고 Playwright가 그 Firefox를 강제 종료했다. 개별 재실행 없이 625.73초에 종료 코드 1을 반환했다. 원본은 `final-mock-1797207900129/01/`과 `comparison-1.json`에 있다. 이 결과는 §6 이전 설정의 일괄 실행이다.

### 하드웨어 headless 설정 재검증

검증 대상 코드 커밋은 `16c52e6`다. 명령별 출력, 종료 코드, 전경 표본은 `headless-final-1797209084880/final-engine-web/`에 있다.

| 작업 디렉터리 | 명령 | 결과 |
| --- | --- | --- |
| `engine` | `npm test` | 4개 파일, 27개 통과 |
| `engine` | `npm run typecheck`, `npm run build`, `npm run fixtures -- phase3` | 모두 종료 코드 0 |
| `engine` | `npm run test:phase3` | headless Chrome 14개 통과, Playwright 38.1초 |
| `web` | `npm test` | 8개 파일, 56개 통과 |
| `web` | `node node_modules/typescript/lib/tsc.js --noEmit`, `npm run build` | 모두 종료 코드 0 |

엔진 Phase 3은 100 ms 간격으로 374개 전경 창 표본을 남겼다. 전경 창이 6번 바뀌었고 테스트 Chrome이 전경인 표본은 0개였다.

전체 Mock은 `node web/node_modules/@playwright/test/cli.js test --config web/playwright.config.ts` 한 번으로 Chrome 18/18, Edge 18/18, Firefox 18/18을 통과했다. 전체 54개, 458.02초, 종료 코드 0이다. 세 브라우저 모두 편집기 프레임 콜백 캡처 검사와 오프라인 안내 검사를 통과했다. 개별 재실행은 없었다. 전경 창 표본 4,297개에서 다른 전경 창으로 바뀐 경우는 31번이었고 테스트 브라우저가 전경인 표본은 0개였다. 원본은 `headless-final-1797209084880/final-mock/01/`과 `comparison-1.json`에 있다.

`stop-pocketverse.ps1` 실행 후 5173·8000·4173의 수신 프로세스와 공용 GPU 잠금이 비어 있었다. 종료 기록은 `headless-final-1797209084880/stop-pocketverse.log`에 있다. 루트 README의 로그 안내와 `AGENTS.md`의 실행 규칙 문구는 Coordinator가 갱신한다.

최종 검사에서 변경 파일 33개가 모두 수정 가능 경로에 있었고 추적된 비공개 경로와 실험 설정은 0건이었다. 변경 파일과 증거 7,473개에서 로컬 `.env`의 비밀값과 일치한 내용도 0건이었다. 원본은 `headless-final-1797209084880/scope-check.log`와 `final-secret-scan.log`에 있다.

## 변경 파일

| 범위 | 파일 |
| --- | --- |
| 엔진 API | `engine/src/pocket-world.ts`, `engine/tests/unit/engine.test.ts` |
| 엔진 성능 하네스 | `engine/tests/browser/int-performance.spec.ts`, `engine/tests/browser/phase3-performance.spec.ts`, `engine/tests/display-throttling.ts`, `engine/tests/unit/display-throttling.test.ts` |
| 웹 에디터·작업 화면 | `web/src/editor/engine.ts`, `web/src/pages/job.tsx` |
| 웹 브라우저 테스트 | `web/tests/browser/real-phase5-browsers.spec.ts`, `web/tests/browser/real.spec.ts`, `web/tests/browser/studio.spec.ts`, `web/tests/browser/world-browser-helpers.ts`, `web/tests/browser/worlds.spec.ts` |
| 서비스 실행 | `scripts/pocketverse-processes.ps1`, `scripts/start-pocketverse.ps1`, `scripts/tests/service-logs.ps1` |
| GPU 기능 테스트 | `engine/playwright.config.ts`, `web/playwright.config.ts`, `engine/tests/browser/hardware-test.ts`, `web/tests/browser/hardware-test.ts`, `scripts/tests/hardware-webgl.ts` |
| GPU 검사를 연결한 스펙 | `engine/tests/browser/{sandbox,int-integration,phase3}.spec.ts`, `web/tests/browser/{auth-share,phase5-states,real-auth-share,real-phase4,real-worlds,worlds,studio,real,real-phase5-browsers,real-phase5-ops}.spec.ts` |
| 브라우저 실행 안내 | `engine/README.md`, `web/README.md` |
| 보고서 | `docs/benchmarks/PHASE6_REPORT.md` |

## 부록. Phase 5 회차별 판정

이전과 새 구간에 해당하는 프레임 수를 각 회차에 표시했다. 그룹은 §2의 원본 디렉터리 표 순서와 같다.

| 그룹 | 회차 파일 | 995–1005 ms | 900–1100 ms | 이전 | 새 판정 |
| --- | --- | ---: | ---: | --- | --- |
| INT | `env.desk-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.desk-2-attempt-1.json` | 9 | 10 | 제외 | 제외 |
| INT | `env.desk-2-attempt-2.json` | 10 | 10 | 제외 | 제외 |
| INT | `env.desk-2-attempt-3.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.desk-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.gallery-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.gallery-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.gallery-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.room-1-attempt-1.json` | 10 | 10 | 제외 | 제외 |
| INT | `env.room-1-attempt-2.json` | 1 | 3 | 유지 | 제외 |
| INT | `env.room-2-attempt-1.json` | 10 | 10 | 제외 | 제외 |
| INT | `env.room-2-attempt-2.json` | 7 | 8 | 제외 | 제외 |
| INT | `env.room-2-attempt-3.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.room-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.room-4-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.room-5-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.room-6-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.room-7-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| INT | `env.room-8-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.desk-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.desk-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.desk-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.gallery-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.gallery-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.gallery-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.room-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.room-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| ENGINE | `env.room-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.desk-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.desk-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.desk-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.gallery-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.gallery-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.gallery-3-attempt-1.json` | 4 | 4 | 제외 | 제외 |
| Baseline | `env.gallery-3-attempt-2.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.room-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.room-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| Baseline | `env.room-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.desk-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.desk-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.desk-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.gallery-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.gallery-2-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.gallery-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.room-1-attempt-1.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.room-2-attempt-1.json` | 10 | 10 | 제외 | 제외 |
| SOG | `env.room-2-attempt-2.json` | 0 | 0 | 유지 | 유지 |
| SOG | `env.room-3-attempt-1.json` | 0 | 0 | 유지 | 유지 |
