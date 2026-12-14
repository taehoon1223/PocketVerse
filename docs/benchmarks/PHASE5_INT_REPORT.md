# PocketVerse Phase 5 통합 검증

기준은 `integration/phase5`의 `c9c5e14`입니다. `taehoon1223/phase5-web`에서 fast-forward한 뒤 `D:/Side_project/PocketVerse-int-fresh`에 분리 HEAD 워크트리를 만들었습니다. 초기 통합 검증은 `9f777f7`, 실서비스 렌더링 리뷰는 `355fe41`, 계층 패널 리뷰의 최종 코드는 `c55b086`입니다. 각 리뷰 증거는 `firefox-render-review/`와 `hierarchy-layout-review/`에 있고, 나머지 최종 실서비스 증거는 `final/`에 있습니다. 증거 파일의 상대 경로는 `D:/Side_project/PocketVerse/.data/phase5/int/` 기준입니다.

## 1. README 재현

| 단계 | 실행 | 종료 코드 | 소요 시간 | 기록 |
| --- | --- | ---: | ---: | --- |
| 새 설치 | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup.ps1` | 0 | 547.38초 | `setup-first.log`, `setup-secret-names.log` |
| 기존 스택용 설치 | 원래 체크아웃의 `.env` 복사 후 같은 명령 | 0 | 91.65초 | `setup-second.log` |
| Hugging Face CLI | `.venv/Scripts/hf.exe auth login --help` | 0 | 0.67초 | `hf-help.log` |
| 기존 캐시 생성 | `python -m pocketverse_ai.generate --image obj-stand-mixer.png --mode real --quality medium --out-dir <int>/setup-check` | 0 | 311.22초 | `offline-model.log`, `setup-check/` |
| 첫 기동 | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-pocketverse.ps1` | 재호출 0 | GPU 잠금부터 작업기 준비까지 173.10초 | `start-first.log`, `start-first-exit-check.log` |
| Docker 포함 종료 | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/stop-pocketverse.ps1 -IncludeDocker` | 0 | 3.57초 | `stop-docker.log` |
| 수정 전 Docker 냉기동 | 시작 명령 재실행 | 1 | 17.69초 | 단발 Auth 요청 3초 타임아웃, `start-after-docker.log` |
| 수정 전 복구 | Auth의 HTTP 200을 관찰한 뒤 시작 명령 재실행 | 0 | 136.24초 | `after-docker-auth-diagnosis.log`, `start-after-auth-ready.log` |
| 수정 뒤 Docker 포함 종료 | 같은 `-IncludeDocker` 명령 | 0 | 2.98초 | `cold-final-stop.log` |
| 수정 뒤 Docker 냉기동 | 같은 시작 명령 | 0 | 153.86초 | `cold-final-start.log`, `cold-final-result.json` |
| 냉기동 후 사용자 데이터 | 기존 계정 로그인과 월드 목록 | 0 | 상태 캡처 포함 8.26초 | `final/cold-data-retained.json` |
| 12월 7일 PC 재시작 후 첫 기동 | 같은 시작 명령 | 0 | 준비 출력까지 약 183초, 호출 반환까지 656.99초 | `final/resume-start.log`, `final/resume-start-result.json`, `final/resume-start-bindings.log` |
| 12월 7일 종료 코드 확인 | 같은 시작 명령, stdout·stderr를 개별 파일에 연결 | 0 | 7.06초 | `final/resume-start-exit-result.json`, `final/resume-start-exit.out.log` |

첫 설치는 로컬 Supabase 변수 6개를 생성했습니다. 이름과 존재 여부만 기록했습니다. 기존 스택에 연결하기 전에 이를 지우고 `D:/Side_project/PocketVerse/.env`를 복사했습니다. pip·npm·Playwright 캐시는 사용자 환경에 지정된 `D:/dev-cache/`를 사용했고 임시 디렉터리도 D로 지정했습니다. 설치의 GPU 하위 로그는 통합 증거 경로에 모았습니다. npm은 `webgpu@0.6.2`의 설치 스크립트 허용 목록 경고를 냈습니다. 설치, 엔진 빌드, 렌더링 회귀는 통과했습니다.

CLI 생성은 기존 캐시와 `HF_HUB_OFFLINE=1`을 사용했습니다. Windows에서 GPU 재현을 위해 P5-GPU 보고의 스레드 설정을 적용하고 TorchInductor와 Triton의 신규 캐시를 D에 두었습니다. 첫 기동의 Vite를 실행할 때 통합 테스트에서 월드 상태와 엔진 정리를 관찰할 수 있도록 `VITE_WORLD_EDITOR_TEST=1`을 설정했습니다.

첫 기동은 출력의 마지막 준비 메시지 이후에도 호출자의 출력 파이프가 열린 상태였습니다. 같은 명령을 파일 리다이렉션으로 다시 실행해 7.17초에 종료 코드 0을 얻었습니다. 실제 기동 단계의 시각은 `start-first.log`에 있고, 포트 54321·54322·6379·8000·5173의 수신 주소는 모두 `127.0.0.1`입니다. `loopback-bindings.log`와 `initial-process-records/`에 원본을 남겼습니다.

``stop-pocketverse.ps1``은 관리 프로세스 3개를 종료했고 8000·5173은 비었습니다. Docker의 포트 3개는 열려 있었습니다. `-IncludeDocker`는 3.57초에 종료 코드 0을 반환했습니다. 직후 기동은 Supabase 포트 준비 뒤 Auth HTTP 호출의 3초 제한에서 종료 코드 1로 끝났습니다. 서비스 상태가 healthy인 뒤 동일한 Auth 주소를 호출해 200을 확인했습니다. 재현 원본은 `start-after-docker.log`와 `after-docker-auth-diagnosis.log`입니다.

Auth가 200을 반환한 뒤 파일 리다이렉션으로 같은 시작 명령을 다시 실행했고 종료 코드 0으로 136.24초가 걸렸습니다. 기존 Docker Auth·DB·Storage 볼륨을 그대로 사용했습니다. 복구 출력은 `start-after-auth-ready.log`에 있습니다.

Coordinator가 `integration/phase5`의 `e762d3c`로 시작 스크립트의 Auth 준비 재시도를 병합했습니다. Kong 2.8.1의 `kong health`는 이미지의 `kong/cmd/health.lua`에서 Nginx PID를 확인하므로 프록시를 통한 Auth 응답보다 먼저 healthy가 될 수 있습니다. 첫 실패에서는 healthy 표시부터 첫 200까지 34.32초였습니다.

수정 후 `9f777f7`에서 냉기동을 다시 검증했습니다. `-IncludeDocker` 종료는 2.98초, 다시 시작은 153.86초였고 두 명령 모두 종료 코드 0이었습니다. 독립 프로브는 Compose gateway 상태와 Auth HTTP 응답을 약 1초 간격으로 기록했습니다.

| 사건 | 시각 UTC |
| --- | --- |
| 시작 명령 실행 | 10:18:02.725 |
| gateway healthy 최초 관측 | 10:18:12.128 |
| 독립 프로브 첫 HTTP 200 | 10:18:14.471 |
| 스크립트의 `Supabase Auth ready` 출력 | 10:18:14.491 |

독립 프로브의 첫 200은 시작 후 11.746초, 처음 healthy가 보인 뒤 2.343초였습니다. 원본은 `cold-final-stop.log`, `cold-final-start.log`, `cold-final-probes.jsonl`, `cold-final-result.json`입니다.

12월 7일 재개 시 시작 스크립트가 Docker Desktop을 켰고 Supabase·Redis·backend·작업기·웹을 순서대로 준비했습니다. 다섯 포트의 수신 주소를 모두 `127.0.0.1`로 확인했습니다. 첫 호출은 준비 후에도 PowerShell의 병합 출력 파이프를 기다리다가 관리 프로세스를 종료할 때 코드 0으로 반환했습니다. 개별 파일에 stdout·stderr를 연결한 재호출은 동작 중인 서비스를 확인하고 7.06초에 코드 0으로 반환했습니다.

## 2. 실서비스 결과

Chrome 실서비스 회귀는 `npm run test:browser --prefix web -- --project=chrome real-phase4.spec.ts`에서 1개 통과했습니다. 가입·로그아웃·재로그인·401 복귀, 실제 생성과 첫 픽셀, 에디터 저장과 복원(변환 오차 ≤ 1e-4), 저장 충돌, B의 A Asset·World·Job 조회 404, 참조 중 삭제 거부를 확인했습니다. `final/real-chrome-main.log`, `final/isolation-calls.json`, `final/world-document-comparison.json`에 원본이 있습니다.

A 공유 월드는 Medium 3개와 Ultra 1개를 포함했습니다. 네 PLY의 SHA-256을 공유 응답, 소유자 PLY 리다이렉트 응답의 헤더, Storage 원본에서 각각 대조했습니다. Medium은 각 4,456,863바이트, Ultra는 17,826,208바이트였고 모두 `Content-Length`와 일치했습니다. 뷰어의 파일 요청은 프록시 PLY 4건과 Storage 직접 요청 0건이었습니다. 오브젝트를 하나씩 숨긴 화면은 기준 화면과 각각 4,439, 10,316, 5,896, 4,989픽셀이 달랐습니다. 소유자 UUID·`owner_id`·이메일·`storage/v1`·`/object/`·`54321` 검색은 모두 0건이었습니다. 폐기 직후 PLY·preview·thumbnail은 각각 404였고 뷰어 새로고침에서도 404 안내를 확인했습니다. `final/share-evidence.json`, `final/screens/07-anonymous-viewer.png`, `final/screens/08-revoked.png`에 원본이 있습니다.

| 업로드 원본 | 관측 | 원본 |
| --- | --- | --- |
| 성공 | 생성 6건의 Storage 목록이 모두 비었음 | `final/generation.json`, `final/uploads-success.json` |
| 시간 초과 | backend의 `POCKETVERSE_JOB_TIMEOUT_S=5`로 생성한 1건이 `JOB_TIMEOUT` 안내를 표시하고 원본 삭제 | `final/uploads-timeout.json`, `final/screens/real-job-timeout.png` |
| 취소 | 대기 중인 두 번째 작업을 웹에서 취소하자 원본 1개가 삭제됨 | `final/uploads-canceled.json`, `final/screens/real-job-canceled.png` |
| 작업기 중단 | 중단 직전 원본 1개, 재시작 및 복구 후 0개 | `final/worker-loss.json`, `final/screens/real-worker-lost.png` |

시간 초과 검증은 관리 backend만 내린 뒤 같은 실행 인자로 8000 포트에 다시 띄웠습니다. 시험 직후 프로세스를 내리고 환경 재정의를 제거한 뒤 기본 backend를 다시 띄웠습니다. `final/operation-timeout.log`, `final/operation-default.log`, `final/timeout-backend.err.log`에 원본이 있습니다.

Medium 샘플링 중 Low를 대기열에 넣고 PID 기록을 따라 `taskkill /T /F`를 실행했습니다. 재시작 후 RQ에 `failed / WORKER_LOST`가 기록됐고, 중단 작업의 원본과 staging 폴더가 없어졌습니다. 대기 중인 Low는 정상 종료했습니다. 중단·복구·정리 스펙은 1개 통과했습니다. 원본은 `final/real-worker-ops.log`, `final/worker-loss.json`, `final/operation-start.log`입니다.

| 사건 | 시각 UTC (2026-12-04) | 종료 후 시간 |
| --- | --- | ---: |
| 강제 종료 | 10:31:47.828 | 0초 |
| UI가 `WORKER_LOST` 표시 | 10:32:14.729 | 26.901초 |
| API가 `failed / WORKER_LOST` 반환 | 10:32:14.754 | 26.926초 |
| 재시작 뒤 RQ 확정 및 원본·staging 정리 확인 | 10:34:08.565 | |
| 대기 중이던 Low 생성 완료 | 10:35:39.469 | |

`python -m backend.cleanup` dry-run에서 업로드 2건, 고아 Asset 1건, 누락 파일 0건을 찾았습니다. 고아 Asset은 테스트 파일의 생성 시각을 1시간 앞당겨 준비했습니다. Medium 생성 중 `--apply`가 dry-run 대상 3건을 삭제했고 활성 작업 원본 1개는 유지됐습니다. 이후 게시 파일 5개와 Asset 행 1개를 확인했고 두 번째 dry-run의 세 범주가 모두 0건이었습니다. 대상 ID와 전후 목록은 `final/cleanup-dry.json`, `final/cleanup-applied.json`에 있습니다.

| 중단한 Compose 서비스 | 화면과 API | 복구 |
| --- | --- | --- |
| Redis | 생성에 503 `SERVICE_UNAVAILABLE`, `details.service=queue`, 생성 중단 안내. 라이브러리 조회는 200 | 서비스 재시작 후 정상 응답 |
| Storage | 라이브러리 서명 URL 발급에 503 `SERVICE_UNAVAILABLE`, `details.service=storage`, Storage 연결 안내 | 서비스 재시작 후 정상 응답 |
| DB | 월드 목록에 503 `SERVICE_UNAVAILABLE`, `details.service=database`, DB 연결 안내 | 서비스 재시작 후 정상 응답 |

장애 스펙은 1개 통과했습니다. `final/real-outages.log`, `final/outages.json`, `final/screens/real-503-*.png`에 원본이 있습니다.

12월 4일 실서비스 장애 당시 backend stdout·stderr 파일은 12월 7일 재기동에서 갱신됐습니다. 보존된 장애 증거와 현재 서비스 로그를 비밀값 검사에 포함했습니다. `backend/tests/test_phase5.py`의 `test_downstream_failure_is_sanitized`는 비밀값이 포함된 모의 장애에서 응답과 로그 마스킹을 검증하며 backend 회귀 결과에 포함됩니다.

## 3. 브라우저와 화면

초기 실서비스 브라우저 실행에서 Chrome 핵심 흐름과 WebGL2 안내, Edge 핵심 흐름이 통과했습니다. Firefox는 미리보기와 세 환경의 렌더링·저장·복원을 마쳤지만, Playwright 탭 종료 명령 이후 콘솔에서 `destroy()`를 확인하는 검사가 실패했습니다. 별도 비렌더링 진단에서 Playwright의 Firefox 종료 명령은 `beforeunload`, `pagehide`, `unload`를 전달하지 않았고 브라우저에서 연 탭의 `window.close()`는 세 이벤트를 전달했습니다. 최종 실서비스 테스트는 브라우저에서 연 에디터 탭을 닫고, 살아 있는 같은 출처의 탭에서 종료와 `destroy()`를 관찰합니다. 초기 결과와 진단 원본은 `real-browsers.log`, `firefox-editor-close-first.json`, `firefox-close-diagnostic.log`에 있습니다.

냉기동 재검증 뒤 기존 계정의 로그인과 기존 월드 목록을 확인했습니다. 로그인 대기, 작업·Asset·월드 목록·에디터·공유 로딩 화면은 실제 요청을 일시 보류해 캡처했습니다. `final/cold-data-retained.json`, `final/retention-and-states.log`, `final/screens/startup-*.png`에 있습니다.

이전 실서비스 Firefox 방 캡처 `final/screens/firefox-real-room.png`는 계층에 다섯 개가 있고 뷰포트에는 방만 있었습니다. 리뷰 재실행에서 `objectLoaded`가 모두 온 직후 첫 `postrender`는 프레임 22였고, 그때까지 준비 프레임이 0회였습니다. 그 프레임을 저장해 같은 빈 방을 재현했습니다. 준비 신호를 확인한 프레임 54 뒤에는 같은 방에서 다섯 Splat이 보였고, 인스턴스를 하나씩 숨겼다가 표시하자 각각 8,522·6,749·12,008·4,865·7,270픽셀이 달라졌습니다. 증상은 캡처 시점 문제였습니다. 전후 캡처는 `firefox-render-review/screens/firefox-real-room-first-frame.png`와 `firefox-render-review/screens/firefox-real-room.png`입니다.

개발 서버의 `VITE_WORLD_EDITOR_TEST=1`에서만 에디터 테스트 훅이 신호를 읽습니다. 문서에 있는 다섯 인스턴스 모두에 대해 엔진 `objectLoaded`를 관측하고, PlayCanvas `app.systems.gsplat`의 `frame:ready`에서 `ready=true`와 `loadingCount=0`이 온 프레임의 `postrender`를 기다렸습니다. PlayCanvas 2.24.3 설치본 `build/playcanvas/src/framework/components/gsplat/system.d.ts`는 이 조건을 정렬이 반영된 프레임의 캡처 조건으로 명시합니다.

세 브라우저 모두 각 환경에서 복원한 다섯 오브젝트를 계층에서 하나씩 숨겼다가 표시했습니다. 각 상태 변경 후 준비된 프레임을 기다려 같은 캔버스에서 캡처했습니다. 채널 차의 합이 35보다 큰 픽셀을 세고 인스턴스마다 100픽셀 초과를 요구했습니다. 저장·복원 검증에서 마지막 오브젝트의 X 이동량은 기본 배치에서 0.05로 조정해 책상에서도 비교할 다섯 오브젝트를 화면 안에 두었습니다.

| 브라우저 | 방 최소 차이 픽셀 | 책상 최소 차이 픽셀 | 전시장 최소 차이 픽셀 | 실서비스 스펙 |
| --- | ---: | ---: | ---: | --- |
| Chrome | 4,865 | 2,520 | 3,432 | 핵심 흐름과 WebGL2 안내 통과 |
| Edge | 4,865 | 2,520 | 3,432 | 핵심 흐름 통과, WebGL2 안내 제외 |
| Firefox | 4,865 | 2,520 | 3,432 | 핵심 흐름 통과, WebGL2 안내 제외 |

세 브라우저 45개 픽셀 비교가 모두 통과했습니다. `POCKETVERSE_E2E_REAL=1`로 `node web/node_modules/@playwright/test/cli.js test --config web/playwright.config.ts real-phase5-browsers.spec.ts`를 실행한 결과 4개 통과, 2개 제외, 종료 코드 0, 100.61초였습니다. Firefox의 팝업 에디터는 255 ms에 닫혔고 `pagehide.persisted=false`와 엔진 `destroy()`를 다시 확인했습니다. 콘솔, 프레임 진행, 인스턴스별 픽셀 차이는 `firefox-render-review/*-real-browser.json`, 테스트 출력은 같은 디렉터리의 `real-browsers.log`와 `firefox-editor-close.json`에 있습니다. Safari는 미검증입니다.

브라우저마다 프레임·캡처를 따로 기록했으며, 같은 GPU와 ANGLE D3D11, 같은 카메라를 사용해 픽셀 차이 15개가 세 브라우저에서 일치한 것으로 보입니다.

초기 통합의 Mock은 관리 서비스를 내린 뒤 Worker 워크트리에서 `node web/node_modules/@playwright/test/cli.js test --config web/playwright.config.ts`로 실행했습니다. 새 워크트리의 Mock Vite를 사용해 Chrome·Edge·Firefox 각각 17개, 총 51개가 한 번에 통과했습니다. 종료 코드 0, 전체 456.64초였습니다. `final/mock-three-browsers.log`, `final/mock-three-browsers-result.json`, `final/mock/`에 원본이 있습니다.

Chrome에서 canvas의 `getContext('webgl2')`만 `null`을 반환하도록 준비했습니다. 미리보기·에디터·공유 뷰어가 모두 계약의 안내 문구와 다시 불러오기 버튼을 표시했습니다. 다른 초기화 오류는 기존 오류 처리로 전달합니다. 실서비스 로그인·라이브러리·월드 목록에서 PlayCanvas 요청은 0건이고 미리보기 진입 후 요청을 확인했습니다. 최신 캡처와 요청 기록은 `firefox-render-review/screens/chrome-real-webgl2-*.png`, `firefox-render-review/real-lazy-network.json`에 있습니다.

`screens/final/`에 통합 캡처 50개를 보존했습니다. 리뷰 캡처 19개는 `screens/firefox-render-review/`에 모았고 복사본과 원본의 SHA-256이 모두 일치했습니다. 파일 목록은 `final/screen-inventory.txt`와 `firefox-render-review/screen-inventory.txt`입니다.

| 자료 | 파일 |
| --- | --- |
| 로그인·생성·공유·폐기·충돌 | `01-signup.png`부터 `11-asset-in-use.png`까지 |
| 로딩·누락·로그인 오류 | `startup-*.png` |
| 새 사용자 B 빈 라이브러리·월드 | `B-library-empty.png`, `B-worlds-empty.png` |
| Chrome·Edge·Firefox 미리보기와 공유 | `firefox-render-review/screens/*-preview.png`, `firefox-render-review/screens/*-real-shared.png` |
| 세 환경의 실서비스 에디터 | `firefox-render-review/screens/*-real-{room,desk,gallery}.png`. 각 화면에 실제 Asset 네 종류로 만든 오브젝트 5개 |
| Firefox 방의 준비 전후 | `firefox-render-review/screens/firefox-real-room-first-frame.png`, `firefox-render-review/screens/firefox-real-room.png` |
| WebGL2 | `firefox-render-review/screens/chrome-real-webgl2-*.png` |
| 서비스 503·작업 오류 | `real-503-*.png`, `real-job-*.png`, `real-worker-lost.png` |

### 계층 패널

이전 `firefox-render-review/screens/*-real-room.png`에서 계층 목록의 자동 최소 폭이 긴 이름과 액션의 폭을 합산해 패널을 넘겼습니다. 버튼을 누르면 패널이 가로로 이동해 이름 앞부분이 잘렸습니다. 목록과 이름 열의 최소 폭을 0으로 설정하고 이름 변경·표시·잠금 버튼에 각자의 열을 줬습니다. 같은 이름 열에서 이름을 말줄임으로 표시하거나 편집할 수 있고, 전체 이름은 기존 접근 가능한 이름과 `title`로 확인할 수 있습니다.

제품 변경은 `web/src/worlds.css`의 패널 레이아웃에 한정됩니다. 실서비스 렌더링·API 동작에 변화가 없어 실서비스 스펙은 다시 실행하지 않았습니다. 회귀 검사는 `web/tests/browser/worlds.spec.ts`에 추가했습니다.

최초 전체 실행은 52개 통과, Firefox 2개 실패였습니다. 새 계층 검사에서는 첫 캡처 전 브라우저가 `Page crashed`를 반환했고, 기존 카메라 검사에서는 저장 전후 프레임이 약 0.00004855만큼 달랐습니다. 탭 종료의 원인은 확인되지 않았습니다. 계층 검사는 오브젝트 두 개가 들어 있는 Mock 월드를 열고 Splat 준비 프레임을 기다리도록 바꿨습니다. 카메라 검사는 저장하기 전에 5프레임 간격에서 카메라 값이 안정됐음을 확인하고 기존 1e-12 허용치를 유지했습니다. 최초 실행과 트레이스는 `hierarchy-layout-review/mock-three-browsers.log`, `hierarchy-layout-review/playwright-results/`에 있습니다.

`970fc8e` 첫 실행은 Chrome 테스트 10개 통과 시점에 세션이 종료됐습니다. 완료 결과가 없는 부분 기록은 `hierarchy-layout-review/interrupted/`에 보관했습니다. 같은 커밋에서 전체 스위트를 다시 실행한 결과 51개 통과, Firefox 3개 실패였습니다. 계층 검사의 같은 `locator.evaluateAll` 호출에서 탭 종료가 재현됐습니다. 별도 기존 스펙에서는 작업기 중단 테스트의 컨텍스트 종료가 90초를 넘겼고 미리보기 테스트의 픽셀 조건이 5초 안에 충족되지 않았습니다. 다음 실행을 준비할 때 디렉터리 이름 변경이 실패한 뒤 출력을 재사용해 그 실행의 로그와 트레이스가 덮어써졌습니다. 종료 결과 JSON과 터미널에서 확인한 실패 요약은 `hierarchy-layout-review/selector-crash/`에 있습니다.

`c55b086`에서는 계층 패널 내부에서 행과 아이콘의 위치를 한 번에 읽고, 상태별 화면을 측정 직전에 캡처합니다. 폭, 가로 스크롤 위치, 이름과 아이콘의 경계 검사는 그대로 적용합니다.

긴 이름과 공백 없는 이름을 Mock 월드에 배치했습니다. 숨기기·잠금 조작 전후와 이름 입력 상태에서 가로 스크롤 위치는 항상 0이었고, 모든 행에서 이름과 아이콘 세 개가 각자의 영역에 들어갔습니다. 이름 변경을 완료한 뒤에는 갱신된 전체 이름을 `title`로 확인했습니다.

| 브라우저 | 데스크톱 계층 `scrollWidth/clientWidth` | 390px 화면의 이름 입력 `scrollWidth/clientWidth` |
| --- | ---: | ---: |
| Chrome | 237/237 | 187/187 |
| Edge | 237/237 | 187/187 |
| Firefox | 237/237 | 194/194 |

같은 공백 없는 이름으로 에디터 라이브러리 타일과 별도 라이브러리 카드는 말줄임을, 월드 목록 카드는 줄바꿈과 카드 내부 폭을 확인했습니다. 세 브라우저에서 가로 넘침이 없어 카드 스타일 수정이 필요하지 않았습니다. 측정값은 `hierarchy-layout-review/final/*-hierarchy-layout.json`에 있습니다. 각 브라우저의 숨기기·잠금 전후와 이름 입력 캡처 3개씩은 `screens/hierarchy-layout-review/{chrome,edge,firefox}/worlds-hierarchy-long-{before,after,editing}.png`에 있습니다.

최종 코드에서 `node web/node_modules/@playwright/test/cli.js test --config web/playwright.config.ts`로 전체 Mock을 한 번에 실행했습니다. Chrome 18개, Edge 18개, Firefox 17개가 통과했습니다. 계층 검사는 세 브라우저 모두 통과했고, 기존 Firefox의 다른 탭에서 Asset을 삭제하는 검사 1개가 `library.close()`와 컨텍스트 종료에서 시간 초과했습니다. 진행이 멈춘 지 207초 뒤 이 실행이 띄운 Firefox 프로세스만 종료했고 Playwright가 다음 테스트부터 계속 실행했습니다. 개별 재실행은 없었습니다. 전체 결과는 53개 통과, 1개 실패, 종료 코드 1, 676.16초입니다. 로그, 트레이스, 프로세스 종료 기록은 `hierarchy-layout-review/final/`에 있습니다. 실행 뒤 Mock Vite가 종료됐고 공용 GPU 잠금이 반환됐습니다.

### Firefox Mock A/B

재부팅 뒤 12월 7일에 관측한 간헐적 실패를 분리하기 위해 새 D 드라이브 워크트리에서 `9f777f7 → 9dc9249`를 세 번 번갈아 검증했습니다. Windows가 기록한 마지막 부팅은 12월 4일 11:15:38 UTC였고, A/B 당시 Windows 11 빌드 26300과 RTX 5060 드라이버 621.24를 사용했습니다. 매회 해당 커밋을 분리 HEAD로 체크아웃하고 `node web/node_modules/@playwright/test/cli.js test --config web/playwright.config.ts --project firefox`를 실행했습니다. 테스트는 Playwright 1.65.2에 설치된 headed Firefox 159.0, 빌드 1572를 사용하며 프로젝트 기본 재시도 0, 기본 시간 제한 90초를 적용했습니다.

공용 GPU 잠금을 시리즈 시작 전에 획득하고 각 실행 직전 GPU 작업기, 다른 브라우저 테스트 프로세스 및 관리 포트가 비어 있는지 확인했습니다. 같은 워크트리의 테스트와 Mock Vite를 사용했습니다. `firefox-ab/<순번>-<커밋>/`마다 `preflight.json`, `gpu-start.csv`, `playwright.log`, `playwright-results/`를 분리했습니다. 두 커밋에서 같은 `DEBUG=pw:browser`로 브라우저 stdout·stderr를 수집하고 실행별 D 드라이브 임시 프로필의 minidump를 확인했습니다.

| 실행 | 커밋 | 통과/전체 | 실패 테스트와 첫 오류 | 시작 GPU 메모리 MiB | 소요 초 |
| --- | --- | ---: | --- | ---: | ---: |
| 01 | `9f777f7` | 17/17 | 없음 | 3,455 | 183.61 |
| 02 | `9dc9249` | 17/18 | `phase5-states.spec.ts:16` 지연 로딩·네트워크 복구. `Tearing down "context" exceeded the test timeout of 90000ms.` | 1,687 | 329.27 |
| 03 | `9f777f7` | 16/17 | `auth-share.spec.ts:31` 로그인·공유·폐기. `Test timeout of 90000ms exceeded.` | 1,706 | 255.31 |
| 04 | `9dc9249` | 17/18 | `auth-share.spec.ts:31` 로그인·공유·폐기. `Test timeout of 90000ms exceeded.` | 1,578 | 377.67 |
| 05 | `9f777f7` | 17/17 | 없음 | 1,427 | 184.66 |
| 06 | `9dc9249` | 18/18 | 없음 | 1,474 | 189.75 |

전체 6회에서 건너뛴 테스트는 0개였습니다.

- **02**에서 Playwright가 컨텍스트 종료 시간 초과 뒤 Firefox의 정상 종료를 30초 더 기다린 다음 해당 브라우저를 강제 종료했습니다. `02-9dc9249/playwright.log`의 139–146행과 `02-9dc9249/playwright-results/phase5-states-loads-login--33ec1-vers-from-a-network-failure-firefox/trace.zip`에 있습니다.
- **03**은 로그인 버튼이 표시된 뒤 클릭 안정성 대기에서 시간 초과했습니다. 에디터가 열리기 전이었고 해당 Firefox는 종료 코드 0으로 닫혔습니다. `03-9f777f7/playwright.log`의 37–54행과 `03-9f777f7/playwright-results/auth-share-logs-in-checks--8db8f-viewer-and-revokes-the-link-firefox/trace.zip`에 있습니다.
- **04**는 공유 뷰어 조작 뒤 홈으로 이동한 이후 진행이 멈췄고, 테스트와 컨텍스트 종료가 각각 90초를 초과했습니다. 첫 테스트 결과 없이 205.45초가 지난 시점에 실행 소유 Firefox 트리만 종료해 나머지 17개가 계속 실행됐습니다. `04-9dc9249/firefox-recovery.jsonl`과 `04-9dc9249/playwright-results/auth-share-logs-in-checks--8db8f-viewer-and-revokes-the-link-firefox/trace.zip`에 있습니다.

모든 회차에서 Firefox Juggler의 `Helper.js:82`가 `nsIWebProgress.removeProgressListener`에 대한 `NS_ERROR_FAILURE`를 남겼습니다. 통과한 회차도 포함해 회차당 35–38줄이 관측됐습니다. 6회에서 `Page crashed`와 브라우저의 자발적 충돌 메시지 재현은 0건이었고, minidump와 테스트 Firefox에 귀속되는 Windows 오류 보고 이벤트도 각각 0건이었습니다. 실행별 `observations.json`에 오류 첫 줄, 브라우저 로그 줄 번호, 트레이스 경로를 모았습니다. 통합 집계와 Windows 확인은 `firefox-ab/comparison.json`, `firefox-ab/windows-crash-check.json`입니다.

**판정은 현 환경에서 기존 Playwright Firefox 불안정 재현입니다.** 훅과 계층 검사 추가 전인 `9f777f7`의 실패율은 실행 기준 1/3, 테스트 기준 1/51(1.96%)이었습니다. `9dc9249`는 실행 기준 2/3, 테스트 기준 2/54(3.70%)였습니다. 기준 커밋에서도 로그인 단계가 멈춰 새 코드 없이 실패가 발생했습니다. 표본은 두 커밋의 실패율 차이를 코드에 귀속하거나 이전 `Page crashed`의 원인 및 일반 Firefox에서의 재현 여부까지 판정하기에는 부족합니다. A/B 여섯 회차로 진단을 마쳤고 공용 GPU 잠금과 Mock Vite가 정리됐습니다.

## 4. 상주 작업기 성능

12월 4일 `final/performance.log`의 실패는 측정 전 자산 로딩 단계에서 발생했습니다. P5-ENGINE과 같은 `POCKETVERSE_ENGINE_ASSET_MANIFEST`를 사용했지만 통합 실행의 `POCKETVERSE_DATA_DIR`은 출력 격리용 디렉터리였습니다. 설치본 `engine/vite.config.ts`가 PLY와 메타데이터의 실제 경로를 그 데이터 루트 아래로 제한하므로 원래 Phase 3 매니페스트가 가리킨 파일을 거부했습니다. 동일 Phase 3 자산의 PLY와 메타데이터를 새 D 드라이브 증거 경로로 복사한 다음 복사본을 가리키도록 매니페스트를 만들었습니다. 65,536 Gaussian씩인 실제 Medium PLY 다섯 개의 SHA-256은 모두 원본 매니페스트와 일치했습니다. 엔진 하네스는 수정하지 않았습니다. 복사 검증은 `final/performance-assets.log`에 있습니다.

재기동한 작업기의 실제 Low 생성이 성공한 뒤 작업기 `ready`와 대기열 0을 확인했습니다. 캐시 반납은 기본값을 사용했습니다. 대기열 감시는 측정 전 유휴 구간부터 하네스 종료까지 약 1초 간격으로 322회 관측했고 모두 `ready`와 대기열 0이었습니다. `final/resume-warmup.json`과 `final/performance-queue.jsonl`에 기록했습니다.

새 워크트리의 `engine/`에서 `node scripts/run-benchmark.mjs phase5-performance`를 실행했습니다. RTX 5060, headed Chrome 158.0.8127.108, 1920×1080, DPR 1, 60 Hz 조건에서 다섯 자산의 합은 327,680 Gaussian이었습니다. 결과는 종료 코드 0과 Playwright 1개 통과였습니다. 실제 명령 소요 시간은 314.59초입니다.

| 환경·회차 | 평균 FPS | 1% low FPS | GPU p95 ms | 기준 |
| --- | ---: | ---: | ---: | --- |
| 방 1 | 41.43 | 1.64 | 0.743 | 미달 |
| 방 2 | 60.00 | 59.41 | 1.757 | 통과 |
| 방 3 | 60.00 | 59.41 | 1.706 | 통과 |
| 방 재측정 1 | 60.00 | 59.52 | 1.966 | 통과 |
| 방 재측정 2 | 60.00 | 59.52 | 1.282 | 통과 |
| 방 재측정 3 | 60.00 | 59.35 | 1.199 | 통과 |
| 방 재측정 4 | 60.00 | 59.41 | 0.678 | 통과 |
| 방 재측정 5 | 60.00 | 59.46 | 1.730 | 통과 |
| 책상 1 | 60.00 | 59.52 | 1.793 | 통과 |
| 책상 2 | 60.00 | 59.29 | 1.689 | 통과 |
| 책상 3 | 60.00 | 59.41 | 1.635 | 통과 |
| 전시장 1 | 60.00 | 58.94 | 1.559 | 통과 |
| 전시장 2 | 60.00 | 59.52 | 1.618 | 통과 |
| 전시장 3 | 60.00 | 59.52 | 1.635 | 통과 |

방의 첫 회차는 표시 스로틀링으로 1% low 55 FPS 기준을 놓쳤습니다. 회차 원본 `env.room-1-attempt-2.json`의 415개 프레임 중 402개는 16–17 ms였습니다. 950 ms 프레임은 측정 구간의 처음, 약 1000 ms와 1017 ms 프레임은 끝에 있었습니다. 세 지연 중 995–1005 ms에 들어온 것은 한 프레임이라서 하네스의 1 Hz 판별 조건인 두 프레임 이상을 충족하지 않았습니다. 계약 §7에 따라 방만 5회 더 측정했고 모두 1% low 55 FPS 이상 및 GPU p95 10 ms 이하였습니다. 책상과 전시장 최초 3회도 각각 기준을 충족했습니다. 하네스의 표본 유효성 검사는 1 Hz 프레임이 반복된 별도 시도 5건을 제외했습니다. 제외 원본도 보관했습니다.

| 환경 | 엔진 단독 1% low FPS / GPU p95 ms | 상주 측정 1% low FPS / GPU p95 ms |
| --- | ---: | ---: |
| 방 | 59.41 / 0.666 | 59.46 / 1.282 |
| 책상 | 59.41 / 0.855 | 59.41 / 1.689 |
| 전시장 | 59.41 / 0.641 | 59.52 / 1.618 |

상주 측정 표는 계약 판정 회차의 중앙값입니다. 엔진 단독 수치는 P5-ENGINE의 Chrome 158.0.8127.38에서 얻었습니다. 작업기 대기 중과 벤치마크 렌더링 구간의 장치 전용 VRAM은 다음과 같습니다.

| 구간 | 1초 간격 표본 | 범위 MiB | 평균 MiB |
| --- | ---: | ---: | ---: |
| 작업기 대기 | 8 | 5,325–5,325 | 5,325.00 |
| 작업기가 상주한 에디터 벤치마크 실행 구간 | 313 | 5,168–5,639 | 5,371.47 |

명령 출력은 `final/resume-performance.log`에 있습니다. 지표와 회차별 RAF 및 GPU 타이머 표본은 `final/resume-perf-data/phase5/engine/performance/`에 있습니다. VRAM 원본은 `final/resume-resident-idle-vram.csv`와 `final/resume-perf-data/phase5/engine/vram.csv`입니다.

## 5. 회귀와 증거

| 검증 | 결과 | 원본 |
| --- | --- | --- |
| `pytest backend/tests -q -s -W error::starlette.exceptions.StarletteDeprecationWarning` | 112개 통과, 45.75초 | `backend-tests.log` |
| `python -m pytest -c gpu_worker/pyproject.toml gpu_worker/tests ai/tests -m "not gpu"` | 68개 통과, GPU 9개 제외, 53.83초 | `gpu-ai-cpu.log` |
| 엔진 `npm test`, `npm run typecheck`, `npm run build` | 22개 통과, 타입 검사와 빌드 종료 코드 0 | `engine-vitest.log`, `engine-typecheck.log`, `engine-build.log` |
| 엔진 `npm run test:phase3` | headed Chrome 14개 통과, 49.0초 | `engine-phase3.log`, `engine-phase3/` |
| 웹 `npm test`, `npx tsc --noEmit`, `npm run build` | 56개 통과, 타입 검사와 빌드 종료 코드 0 | `web-vitest.log`, `web-typecheck.log`, `web-build.log` |
| 리뷰 코드 `node node_modules/typescript/bin/tsc --noEmit` | 종료 코드 0 | Worker 워크트리의 `web/`에서 실행 |
| 계층 패널 수정 뒤 새 워크트리 웹 `npm test`, `node node_modules/typescript/bin/tsc --noEmit`, `npm run build` | Vitest 56개 통과, 타입 검사·빌드 종료 코드 0 | `hierarchy-layout-review/final/{vitest,typecheck,build}.log` |

`git diff --stat 95499eb HEAD -- gpu_worker ai`는 출력이 없었습니다. GPU 테스트는 P5-GPU 검증과 이 통합 실행의 실제 GPU 생성으로 확인합니다. 엔진 회귀의 출력은 `POCKETVERSE_ENGINE_PHASE3_OUTPUT_DIR`로 새 위치를 지정했습니다.

웹 빌드의 초기 앱 청크는 433.73 kB, gzip 137.29 kB였습니다. 500 kB 경고가 나온 동적 PlayCanvas 청크의 크기는 2,224.48 kB, gzip 570.40 kB였습니다. P5-WEB의 2,223.30 kB에서 1.18 kB 늘었습니다. Vite 기본 한도를 사용했으며 경고 원문은 `web-build.log`에 있습니다.

계층 패널 수정 뒤 빌드의 초기 앱 청크는 433.46 kB, gzip 137.08 kB였습니다. PlayCanvas 청크는 2,224.48 kB, gzip 570.40 kB였고 500 kB 경고가 유지됐습니다.

설치본 버전은 Playwright 1.65.2, Vite 8.4.1, PlayCanvas 2.24.3, RQ 3.0.1, httpx 0.29.0, psycopg 3.3.9입니다. 버전 출력은 `final/versions.log`에 있습니다. 브라우저 테스트는 설치본 `web/node_modules/playwright-core/types/types.d.ts`의 브라우저·페이지·컨텍스트 API를 사용합니다. RQ 상태와 작업 정리는 `backend/.venv/Lib/site-packages/rq/job.py`의 `Job.fetch`, `get_status`, `delete`를 사용합니다.

### 비밀값과 Git 추적 파일

| 검사 범위 | Service Role Key | JWT 비밀값 | DB 접속 문자열 | DB 암호 |
| --- | ---: | ---: | ---: | ---: |
| `web/dist` | 0 | 0 | 0 | 0 |
| `git log -p main..HEAD` | 0 | 0 | 0 | 0 |
| Git 추적 파일 | 0 | 0 | 0 | 0 |
| 원래 체크아웃과 새 워크트리의 `.data/logs/` | 0 | 0 | 0 | 0 |
| 보존된 장애 증거 로그 | 0 | 0 | 0 | 0 |
| 통합 증거 전체와 ZIP 항목 | 0 | 0 | 0 | 0 |

`web/dist`에서 `SERVICE_ROLE`, `JWT_SECRET`, `DB_URL`, `DB_PASSWORD`, `54322`도 각각 0건이었습니다. Git 추적 파일에서 업로드 경로, 3D 생성물, `.env`·`.env.local`, JWT 형식 토큰, 모델 가중치는 각각 0건입니다. 이미지 세 개는 `main`에 이미 있던 Phase 1 엔진 벤치마크 자료이며 Phase 5 이미지 추가는 0개입니다. 읽지 못한 파일은 0개입니다. 증거는 `final/secret-audit-final.json`과 새 브라우저 자료를 확인한 `firefox-render-review/secret-audit.json`입니다.

## 6. 정리와 남은 항목

초기와 최종 실행에서 식별한 시험 작업 23건과 재기동 후 준비 작업 1건을 지웠습니다. 준비 작업이 만든 Asset과 원본의 잔여 목록은 모두 비었습니다. 초기 A·B와 최종 B의 계정, 월드, Asset, Storage 객체는 모두 0건입니다. 최종 A에는 월드 1개, Asset 4개, Storage 객체 20개가 남았고 익명 공유 API에서 Asset 4개를 확인했습니다. 공유 주소는 `final/review-share-url.txt`에만 기록했습니다. 정리 근거는 `final/owned-test-cleanup.log`, `final/resume-warmup-cleanup.json`, `final/review-share-verified.json`입니다.

`stop-pocketverse.ps1`은 종료 코드 0과 1.02초를 기록했습니다. 종료 직후와 Mock 종료 후 8000·5173은 비었고 Redis·Supabase의 세 포트는 루프백에 열려 있었습니다. Docker의 다섯 컨테이너는 healthy였고 공용 GPU 잠금이 반환됐습니다. `final/resume-stop-result.json`, `final/resume-stop.out.log`, `final/post-stop-listeners.json`, `final/post-mock-listeners.json`에 있습니다. 새 D 드라이브 워크트리는 보관했습니다.

렌더링 리뷰 재실행의 시작 명령은 114.27초, 종료 명령은 1.01초였고 모두 종료 코드 0이었습니다. 종료 뒤에도 Supabase·Redis 다섯 컨테이너는 healthy였으며 관리 포트 8000·5173은 비었습니다. `firefox-render-review/start-result.json`, `firefox-render-review/stop-result.json`, `firefox-render-review/post-stop-listeners.json`에 있습니다.

### 변경 파일

초기 통합과 리뷰 재검증은 `taehoon1223/phase5-web`에서 수행했습니다. 실서비스 렌더링 리뷰 `355fe41`는 `web/src/editor/engine.ts`와 `web/tests/browser/real-phase5-browsers.spec.ts`를 변경했습니다. 계층 패널 리뷰 `792c0b0`, `970fc8e`, `c55b086`는 `web/src/worlds.css`와 `web/tests/browser/worlds.spec.ts`를 변경했습니다. 각 리뷰 결과는 이 보고서에 반영했습니다. `integration/phase5` 이후의 제품·테스트 변경 파일은 다음과 같습니다.

- `web/playwright.config.ts`
- `web/src/editor/engine.ts`, `web/src/pages/world-editor.tsx`, `web/src/viewport-engine.ts`
- `web/src/worlds.css`
- `web/tests/browser/phase4-admin.py`, `web/tests/browser/phase5-ops.ps1`, `web/tests/browser/phase5-real-helpers.ts`
- `web/tests/browser/real-phase4.spec.ts`, `web/tests/browser/real-phase5-browsers.spec.ts`, `web/tests/browser/real-phase5-ops.spec.ts`
- `web/tests/browser/worlds.spec.ts`
- `web/tests/unit/phase5.test.ts`

설치·기동, Chrome 실서비스 회귀, 브라우저 3종 핵심 흐름, 공유 프록시, 원본 삭제, 작업기 복구, 정리 명령, 503 응답, 화면 자료, 성능 재측정 기준을 확인했습니다. 최종 Mock에서 계층 수정은 세 브라우저 모두 통과했고 전체 스위트에는 기존 Firefox 다중 탭 테스트의 종료 시간 초과 1건이 남았습니다. 12월 4일 장애 시점 backend 로그는 재대조할 수 없으며 Safari는 미검증입니다.
