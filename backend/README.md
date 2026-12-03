# PocketVerse Backend

Windows PowerShell에서 저장소 루트를 기준으로 실행한다. Python 3.11과 Linux 컨테이너를 실행하는 Docker Desktop이 필요하다.

```powershell
py -3.11 -m venv 'backend/.venv'
& 'backend/.venv/Scripts/python.exe' -m pip install -r 'backend/requirements.txt'
& 'scripts/start-redis.ps1'
& 'scripts/start-backend.ps1'
```

Redis는 `127.0.0.1:6379`, API는 `127.0.0.1:8000`에서 실행된다. 설정을 바꾸려면 루트 `.env.example`을 `.env`로 복사해 편집한다. 프로세스 환경 변수가 `.env`보다 우선한다. Redis의 데이터는 `$POCKETVERSE_DATA_DIR/redis`에 보존된다.

다른 프로세스가 6379 포트를 사용 중이면 실행 스크립트가 점유한 컨테이너나 프로세스를 표시한다. 별도 Redis로 검증할 때는 `COMPOSE_PROJECT_NAME`, `POCKETVERSE_DATA_DIR`을 기존 인스턴스와 다르게 설정하고 `POCKETVERSE_REDIS_HOST_PORT`와 `POCKETVERSE_REDIS_URL`에 같은 포트를 지정한다.

별도 터미널에서 확인한다.

```powershell
curl.exe 'http://127.0.0.1:8000/api/v1/health'
curl.exe 'http://127.0.0.1:8000/api/v1/openapi.json'
```

`/health`는 Redis 연결과 로컬 저장소 쓰기가 모두 가능하면 `status: ok`를 반환한다. GPU Worker 상태는 `gpuWorker`에 표시한다. 워커가 키를 게시하면 `/api/v1/system/gpu`에서 스키마로 검증한 상태와 대기열 길이를 확인할 수 있다.

## 검증

```powershell
& 'backend/.venv/Scripts/python.exe' -m pip install -r 'backend/requirements-test.txt'
& 'backend/.venv/Scripts/python.exe' -m pytest 'backend/tests' -m 'not redis' -q
& 'backend/.venv/Scripts/python.exe' -m pytest 'backend/tests' -m redis -q -s
```

단위·API 테스트는 fakeredis를 사용한다. Redis 통합 테스트는 실행 중인 Docker Redis 7의 전용 빈 DB 14를 기본으로 사용한다. 필요하면 `POCKETVERSE_TEST_REDIS_URL`에 다른 전용 빈 DB의 URL을 설정한다. 통합 테스트는 테스트 전용 `fake_generate`를 RQ `SimpleWorker`로 소비한다.

API 응답 형식을 변경한 경우 스냅샷을 갱신하고 일치 테스트를 실행한다.

```powershell
& 'backend/.venv/Scripts/python.exe' -c "import json; from pathlib import Path; from backend.app import app; Path('backend/openapi.json').write_text(json.dumps(app.openapi(), ensure_ascii=False, indent=2) + chr(10), encoding='utf-8')"
& 'backend/.venv/Scripts/python.exe' -m pytest 'backend/tests/test_api.py' -k openapi_snapshot -q
```
