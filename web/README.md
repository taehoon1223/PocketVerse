# PocketVerse 웹

저장소 루트에서 의존성을 설치하고 웹 개발 서버를 실행합니다.

```powershell
npm ci --prefix 'engine'
npm ci --prefix 'web'
npm run dev --prefix 'web'
```

브라우저에서 `http://127.0.0.1:5173`을 엽니다. 기본 모드는 실제 API를 쓰며 Vite가 `/api`를 `http://127.0.0.1:8000`으로 전달합니다. 웹 빌드에서는 같은 출처에서 `/api/v1`에 접근합니다. 웹 개발 서버와 웹 빌드 명령은 먼저 로컬 엔진 패키지를 빌드합니다.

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
| `/?mock=loading` | GPU 작업기 모델 로딩 후 생성 |
| `/?mock=offline` | GPU 작업기 오프라인 상태로 대기 |

Mock 작업과 축소한 입력 이미지는 현재 브라우저에 저장합니다. 미리보기에는 엔진의 절차적 PLY 픽스처를 사용합니다. 업로드한 사진에 따라 픽스처의 모양은 바뀌지 않습니다.

Mock 월드도 현재 브라우저에 저장합니다. `/worlds?mock=world-list-loading`에서 목록 로딩을 확인할 수 있습니다. 월드 에디터 주소에 `?mock=world-save-failure`를 붙이면 첫 저장이 실패하고 다시 시도할 수 있습니다.

## 검증

```powershell
npm test --prefix 'web'
npm run test:browser --prefix 'web'
npm run build --prefix 'web'
```

브라우저 테스트는 설치된 Chrome을 GPU가 켜진 headed 모드로 실행하고 Mock 서버를 시작합니다. 스크린샷은 `POCKETVERSE_DATA_DIR/phase3/web/screenshots/`에 저장합니다. 기본 데이터 경로는 `D:\Side_project\PocketVerse\.data`입니다.

## 실서비스 E2E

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
