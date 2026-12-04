# PocketVerse Backend

Windows PowerShell에서 저장소 루트를 기준으로 실행한다. Python 3.11과 Linux 컨테이너를 실행하는 Docker Desktop이 필요하다.

```powershell
py -3.11 -m venv 'backend/.venv'
& 'backend/.venv/Scripts/python.exe' -m pip install -r 'backend/requirements.txt'
& 'scripts/start-redis.ps1'
& 'scripts/start-supabase.ps1'
& 'scripts/start-backend.ps1'
```

Redis는 `127.0.0.1:6379`, API는 `127.0.0.1:8000`에서 실행된다. Supabase Compose가 생성한 로컬 자격 증명은 루트 `.env`에 있다. 다른 작업트리에서 API를 시작할 때는 `.env.example`의 백엔드용 Supabase 변수들을 해당 작업트리의 `.env`에 설정한다. 프로세스 환경 변수가 `.env`보다 우선한다. Redis의 데이터는 `$POCKETVERSE_DATA_DIR/redis`에 보존된다. [로컬 Supabase 실행과 초기화](../supabase/README.md)

다른 프로세스가 6379 포트를 사용 중이면 실행 스크립트가 점유한 컨테이너나 프로세스를 표시한다. 별도 Redis로 검증할 때는 `COMPOSE_PROJECT_NAME`, `POCKETVERSE_DATA_DIR`을 기존 인스턴스와 다르게 설정하고 `POCKETVERSE_REDIS_HOST_PORT`와 `POCKETVERSE_REDIS_URL`에 같은 포트를 지정한다.

별도 터미널에서 확인한다.

```powershell
curl.exe 'http://127.0.0.1:8000/api/v1/health'
curl.exe -H "Authorization: Bearer $accessToken" 'http://127.0.0.1:8000/api/v1/openapi.json'
```

`$accessToken`에는 Supabase Auth 로그인으로 받은 사용자 액세스 토큰을 넣는다. `/health`와 공유 링크 조회는 익명으로 호출할 수 있다. `/health`는 Redis와 Supabase Storage에 연결할 수 있으면 `status: ok`를 반환한다. 워커가 상태를 게시하면 `/api/v1/system/gpu`에서 스키마로 검증한 상태와 대기열 길이를 확인할 수 있다.

World를 저장할 때 최신 레코드의 `ETag`를 `If-Match`로 보낸다. Asset 응답의 파일 URL은 600초 동안 유효하다. 공유 응답의 파일 경로는 익명 백엔드 프록시로 연결된다. 공유를 폐기하면 다음 파일 요청부터 HTTP 404가 반환된다.

## Windows 전체 실행

```powershell
& 'scripts/setup.ps1'
& 'scripts/start-pocketverse.ps1'
& 'scripts/stop-pocketverse.ps1'
```

설정 스크립트는 backend와 GPU 작업기의 가상 환경을 만들고 engine 및 web 의존성을 설치한다. 최초 실행 때 루트 `.env`와 로컬 Supabase 자격 증명을 준비한다. GPU 가중치 준비는 [GPU 작업기 안내](../gpu_worker/README.md)를 따른다.

시작 스크립트는 리스너의 루프백 바인딩을 확인한 뒤 주소를 출력하고, 서비스 로그와 프로세스 ID를 `.data/logs/`에 기록한다. Supabase 게이트웨이가 준비되면 Auth 경로가 HTTP 200을 반환할 때까지 최대 60초 동안 재시도한다. GPU 작업기를 띄우기 전에 공용 GPU 잠금을 최대 15분 기다린다. 준비 확인이 끝나면 잠금을 반환한다. `stop-pocketverse.ps1 -IncludeDocker`는 Compose의 Redis와 Supabase도 중지하고 볼륨을 보존한다.

## Storage 정리

```powershell
& 'backend/.venv/Scripts/python.exe' -m backend.cleanup
& 'backend/.venv/Scripts/python.exe' -m backend.cleanup --apply
```

첫 번째 명령은 대상 건수와 ID를 표시한다. `--apply`는 10분이 지난 고아 및 종료 작업의 업로드 원본과 `JOB_TIMEOUT_S + 10분`이 지난 고아 Asset 파일을 삭제한다. 파일이 빠진 Asset 행은 보고한다. Redis에 연결하지 못하면 삭제 전 오류로 종료한다. 두 명령은 루트 `.env`에서 서비스 역할 자격 증명을 읽는다.

## 검증

```powershell
& 'backend/.venv/Scripts/python.exe' -m pip install -r 'backend/requirements-test.txt'
& 'backend/.venv/Scripts/python.exe' -m pytest 'backend/tests' -q -s
```

API 테스트는 실행 중인 Supabase에서 테스트용 사용자를 가입시키고 자기 데이터만 정리한다. API 테스트의 대기열은 fakeredis를 사용한다. Redis 통합 테스트는 Docker Redis 7의 전용 빈 DB 14에서 테스트 전용 `fake_generate`를 RQ `SimpleWorker`로 소비한다. 필요하면 `POCKETVERSE_TEST_REDIS_URL`에 다른 전용 빈 DB의 URL을 설정한다.

API 응답 형식을 변경한 경우 스냅샷을 갱신하고 일치 테스트를 실행한다.

```powershell
& 'backend/.venv/Scripts/python.exe' -c "import json; from pathlib import Path; from backend.app import app; Path('backend/openapi.json').write_text(json.dumps(app.openapi(), ensure_ascii=False, indent=2) + chr(10), encoding='utf-8')"
& 'backend/.venv/Scripts/python.exe' -m pytest 'backend/tests/test_api.py' -k openapi_snapshot -q
```
