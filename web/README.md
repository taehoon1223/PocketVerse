# PocketVerse 웹

저장소 루트에서 의존성을 설치하고 웹 개발 서버를 실행합니다.

```powershell
npm ci --prefix 'engine'
npm ci --prefix 'web'
npm run dev --prefix 'web'
```

브라우저에서 `http://127.0.0.1:5173`을 엽니다. 기본 모드는 실제 API를 쓰며 Vite가 `/api`를 `http://127.0.0.1:8000`으로 전달합니다. 웹 빌드에서는 같은 출처에서 `/api/v1`에 접근합니다. 웹 개발 서버와 웹 빌드 명령은 먼저 로컬 엔진 패키지를 빌드합니다.

## 로컬 인증과 공유

백엔드 담당자가 실행한 로컬 Supabase 스택의 공개 설정을 Git에서 제외되는 `web/.env.local`에 입력합니다.

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_ANON_KEY=<로컬 anon 또는 publishable 공개 키>
```

이메일과 비밀번호로 가입하거나 로그인하면 처음 요청한 화면으로 이동합니다. 월드 에디터에서 링크를 만들면 `/s/:token`에서 저장된 월드를 볼 수 있습니다. 링크를 열 때 로그인은 필요하지 않습니다. 공유 뷰어는 응답의 상대 경로로 백엔드에서 파일을 읽습니다. 링크를 폐기하면 이후 파일 요청은 실패합니다. 내 라이브러리의 썸네일·미리보기·PLY 서명 URL은 만료 30초 전부터 갱신합니다.

## Mock 모드

```powershell
$env:VITE_API_MODE = 'mock'
npm run dev --prefix 'web'
```

생성 화면의 주소로 Mock 동작을 선택합니다.

| 주소 | 결과 |
| --- | --- |
| `/` | 대기 후 단계별 진행과 성공 |
| `/?mock=oom` | 샘플링 중 GPU 메모리 부족 |
| `/?mock=worker-lost` | 생성 중 작업기 중단과 브라우저 사진으로 다시 시도 |
| `/assets?mock=network` | 서버 연결 실패 |
| `/assets?mock=service-unavailable` | 서버 구성 요소 장애 |
| `/?mock=loading` | GPU 작업기 모델 로딩 후 생성 |
| `/?mock=offline` | GPU 작업기 오프라인 상태로 대기 |

라이브러리와 에디터의 검색은 앞뒤 공백을 무시하고 이름에 검색어가 포함되는지 대소문자 구분 없이 비교합니다.

Mock 작업과 축소한 입력 이미지는 현재 브라우저에 저장합니다. 미리보기에는 엔진의 절차적 PLY 픽스처를 사용합니다. 업로드한 사진에 따라 픽스처의 모양은 바뀌지 않습니다.

Mock 월드도 현재 브라우저에 저장합니다. `/worlds?mock=world-list-loading`에서 목록 로딩을 확인할 수 있습니다. 월드 에디터 주소에 `?mock=world-save-failure`를 붙이면 첫 저장이 실패하고 다시 시도할 수 있습니다.

Mock 로그인 또는 가입에는 테스트 이메일과 비밀번호를 입력합니다. 월드 에디터 주소에 `?mock=world-conflict` 또는 `?mock=world-save-unauthorized`를 붙이면 각각 첫 저장의 충돌 또는 세션 만료를 확인할 수 있습니다. Mock 공유 링크는 월드가 저장된 브라우저에서 열 수 있습니다.

## 검증

```powershell
npm test --prefix 'web'
node 'web/node_modules/playwright/cli.js' install firefox
npm run test:browser --prefix 'web'
npm run build --prefix 'web'
```

Mock 브라우저 테스트는 Chrome·Edge·Playwright Firefox를 하드웨어 WebGL2를 검사하는 headless 모드로 실행합니다. 디버깅할 때는 `POCKETVERSE_TEST_HEADED=1`로 창을 띄웁니다.

프로젝트 공용 GPU 잠금 `locks/gpu-benchmark`를 잡고 실행하세요. FPS 확인은 Chrome 프로젝트에서만 합니다. 브라우저별 화면과 지연 로딩 요청 목록은 `POCKETVERSE_DATA_DIR/phase5/web/`에 저장합니다. 기본 데이터 경로는 `D:\Side_project\PocketVerse\.data`입니다. Safari와 WebKit은 미검증입니다.

로그인·라이브러리·월드 목록에서는 PlayCanvas를 내려받지 않습니다. 엔진은 오브젝트 미리보기, 월드 에디터, 공유 뷰어에서 불러옵니다. WebGL2를 사용할 수 없거나 엔진 생성이 실패하면 뷰포트에서 안내와 다시 불러오기 동작을 제공합니다.

실행 중인 로컬 Supabase Auth에서 가입·로그인·로그아웃·세션 갱신을 검증하려면 다음 명령을 실행합니다. 이 테스트는 Vite를 시작하며 GPU를 쓰지 않습니다.

```powershell
$env:POCKETVERSE_E2E_REAL = 'phase4'
$env:POCKETVERSE_E2E_AUTH_ONLY = '1'
npm run test:browser --prefix 'web' -- -g 'phase4-real-auth:'
```

Phase 4 백엔드 API가 실행 중이면 공용 GPU 잠금을 잡고 `POCKETVERSE_E2E_REAL=phase4`, `POCKETVERSE_E2E_AUTH_ONLY=0`으로 `-g 'phase4-real-auth-share:'`를 실행합니다. 월드 저장·충돌, 익명 공유, 401 처리를 확인하며 Vite는 테스트가 시작합니다. 시험 계정 이메일은 증거 경로의 `test-accounts.log`에 기록합니다.

## Phase 2·3 실서비스 E2E

Compose Redis, 백엔드, GPU 작업기, 실제 API 모드의 Vite를 켠 상태에서 실행합니다. GPU 작업은 프로젝트의 공용 GPU 잠금 아래에서 진행합니다. 실서비스 테스트는 Vite를 따로 띄우지 않으며, 기본 데이터 경로의 `phase1/ai/inputs/obj-stand-mixer.png`를 읽습니다.

```powershell
$env:POCKETVERSE_E2E_REAL = '1'
npm run test:browser --prefix 'web' -- -g 'real-invalid'
npm run test:browser --prefix 'web' -- -g 'real-success'
```

`real-success`는 첫 작업이 실행 중일 때 두 번째 작업을 올려 대기 취소도 검증합니다. 나머지 사례는 서비스 상태를 바꿔 하나씩 실행합니다.

| 테스트 선택 | 실행 전 서비스 상태 |
| --- | --- |
| `-g real-timeout` | 백엔드만 `POCKETVERSE_JOB_TIMEOUT_S=5`로 재시작 |
| `-g real-recovery` | 같은 GPU 작업기를 유지하고 백엔드 기본 타임아웃 복원 |
| `-g real-offline` | GPU 작업기 터미널에서 Ctrl+C로 정상 종료 |
| `-g real-resume` | GPU 작업기 재시작. 바로 앞 테스트가 남긴 대기 작업을 이어서 확인 |

스크린샷과 JSON 증거는 `POCKETVERSE_DATA_DIR/phase2/int/`에 저장합니다. `POCKETVERSE_E2E_EVIDENCE_DIR`로 검증 출력 경로를 바꿀 수 있습니다.
