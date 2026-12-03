# PocketVerse Phase 4 실서비스 통합 검증

작업 브랜치는 `taehoon1223/phase4-web`이며 실행 기준은 `442a1fe`입니다. 계약 v1.2 문서 커밋 `1f651a8`을 fast-forward한 뒤 작업을 커밋했습니다. Windows 11에서 RTX 5060 8 GB, 로컬 Supabase Compose, 기존 Compose Redis, 실제 FastAPI와 실제 Idol GPU 작업기로 검증했습니다. 이 보고서의 증거 상대 경로는 `D:/Side_project/PocketVerse/.data/phase4/int/`를 기준으로 합니다.

## 1. Phase 4 종료 기준

| 기준 | 결과 | 원본 |
| --- | --- | --- |
| 초기화·마이그레이션·루프백 | 통과. 새 워크트리 로컬 값으로 `-Reset` 실행, 마이그레이션 1개 적용, 54321·54322·6379·8000·5173을 모두 127.0.0.1에서 확인 | `supabase-reset.log`, `fixed/netstat-ano.log`, `fixed/loopback-bindings.log` |
| 가입·세션·401 | 통과. A 가입·새로고침·로그아웃·보호 경로 복귀와 B 가입·로그인을 확인했습니다. 무토큰·변조서명·만료 토큰은 모두 401입니다. | `verified/playwright-real.log`, `verified/isolation-calls.json` |
| 사용자 격리 | 통과. B의 A API 13회는 모두 404였습니다. 직접 Storage 읽기·서명·쓰기를 막았고 목록 결과는 비었습니다. Data API와 GraphQL은 404였습니다. | `fixed/backend-pytest.log`, `verified/isolation-calls.json` |
| 익명 공유·폐기 | 통과. 로그인 없이 저장된 월드와 참조 Asset 2개를 봤습니다. 폐기된 링크는 404입니다. 서명 URL 경로와 기존 서명의 유효 기간은 §4에 기록했습니다. | `verified/share-evidence.json`, `verified/screenshots/` |
| 생성·미리보기·저장·복원 | 통과. 새 이미지 4건을 실제 생성했습니다. A의 월드에 3개를 배치·변환·저장하고 문서·DB·복원·충돌을 확인했습니다. | `verified/generation.json`, `verified/world-document-comparison.json`, `verified/conflict.json` |
| 번들과 Git 비밀값 | 통과. 서비스 역할 키, DB URL·암호, JWT 비밀값 0건 | `secret-audit.json` |
| 생성 요청 v2·GPU 캐시 반납 | P4-GPU 검증을 유지했습니다. `502c9c4` 이후 `gpu_worker`·`ai` 변경은 0건입니다. 해당 설정으로 이 실행의 실제 작업을 생성했습니다. | `gpu-source-diff.log`, `fixed/gpu-worker.log`, [P4-GPU 보고서](PHASE4_GPU_WORKER.md) |

## 2. 최종 실제 실행과 측정값

최종 증거는 수정된 백엔드와 웹 비교 수정 이후 새 A·B로 처음부터 실행한 headed Chrome 테스트 1건에서 얻었습니다. 기존 Asset을 재사용하지 않았습니다. A는 웹에서 `fig-explorer`를 업로드하고 API로 `food-donut`과 `obj-stand-mixer`를 생성했습니다. B는 API로 `obj-watering-can`을 생성했습니다. 입력 종류는 Phase 1 매니페스트를 따랐고 시드 42를 사용했습니다. 작업기는 이미 로드된 모델과 로컬 컴파일 캐시를 사용했습니다. 가입, 재로그인, 생성, 미리보기, 편집기, 충돌, 익명 뷰어, 폐기 후, B의 라이브러리·월드 목록, 삭제 거부 화면의 스크린샷 11장을 `verified/screenshots/`에 남겼습니다.

| 입력 | 종류 | 품질 | 작업 ID | Asset ID | RQ 실행 초 |
| --- | --- | --- | --- | --- | ---: |
| `fig-explorer` | synthetic | medium | `02943ae8-c5aa-4349-a156-a9988ece0cd0` | `04cad486-d933-4f02-8c10-a32bb44af624` | 68.722 |
| `food-donut` | synthetic | medium | `66f1faab-a54b-430b-9dd7-3144157eee1d` | `313f18f8-95b0-4ed2-a3ee-fe31a8270c91` | 68.808 |
| `obj-stand-mixer` | real | medium | `03a0b117-2d89-4036-ad3f-005d8edc4138` | `4df7bc5c-1709-41ad-b1ac-aa169cbf1e84` | 68.838 |
| `obj-watering-can` | synthetic | low | `c04bcd18-1243-4918-aa9b-dfaac4b5e2ce` | `09c278f9-f956-4619-b732-98a006e7220a` | 68.808 |

웹 생성 클릭에서 첫 픽셀 검증까지 70.974초가 걸렸습니다. Playwright가 캔버스 스크린샷을 읽어 배경과 다른 픽셀 9,198개를 확인한 시점입니다. 서명 URL에서 내려받은 PLY의 SHA-256을 Asset 응답의 값과 비교했습니다. Chrome WebGL 렌더러는 `ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 (0x00002D05) Direct3D11 vs_5_0 ps_5_0, D3D11)`였습니다.

캐시 반납 기본값을 적용한 채 첫 작업이 끝나고 작업기가 `ready`일 때 장치 전용 VRAM 4,574 MiB를 기록했습니다. Phase 3의 상주 작업기 측정 최대치 7,743 MiB보다 3,169 MiB 낮았습니다. 이번 값은 1회 유휴 표본이고 Phase 3 값은 벤치마크 최대치입니다. 원본은 `verified/resident-vram.csv`입니다.

## 3. 문서 비교·권한 검증

A의 방에 Asset 3개를 배치했습니다. 믹서의 위치 Z를 0.4 m, Y 회전을 32°, 균등 크기를 0.45로 바꿨습니다. 저장된 문서와 서비스 역할로 조회한 `app.worlds`·`app.world_objects` 행은 설정과 저장 순서까지 일치했습니다. 저장 직전과 API 응답의 최대 변환 오차는 1.665e-16였습니다. 새로고침 뒤 변환 오차는 0이고 카메라 오차는 2.665e-15였습니다. 첫 저장은 revision 2, ETag `"2"`였습니다. 두 탭에서 오래된 revision 2은 409였으며 최신 revision 3과 ETag `"3"`로 복구했습니다. `If-Match`를 빼면 422였고 오래된 값의 `WORLD_CONFLICT`에는 현재 revision이 있었습니다.

총 29건의 호출은 `verified/isolation-calls.json`에 경로, 주체, 기대 코드, 실제 코드와 함께 남겼습니다.

| 경로와 주체 | 실제 결과 |
| --- | --- |
| B의 A Asset GET·PATCH·DELETE와 PLY·preview·thumbnail | 6건 404 |
| B의 A World GET·PUT·DELETE, 공유 POST·DELETE | 5건 404 |
| B의 A Job GET·DELETE | 2건 404 |
| B의 World에 A Asset 참조 | 422 `VALIDATION_ERROR`. A의 월드·목록·Job은 그대로였습니다. |
| B의 직접 Storage 인증·공개 읽기, 서명, 업로드 | 4건 400. B의 직접 목록은 200, 결과 0개였습니다. |
| B의 Data API와 GraphQL | 2건 404 |
| 익명의 World PUT과 Asset GET | 2건 401 |
| 익명 공유 조회 및 폐기 후 조회 | 참조 Asset 2개, 폐기 후 404 |
| 무토큰·변조서명·만료 토큰으로 Asset 목록 호출 | 3건 401 `UNAUTHORIZED` |

브라우저 401은 테스트 A의 저장된 액세스 토큰 서명 첫 글자를 바꾼 후 새로고침해서 검증했습니다. 만료 JWT 검증은 로컬 검증용 비밀값으로 과거 만료 시각을 가진 시험 토큰을 메모리에서 만들었습니다.

믹서를 참조하는 월드에서 삭제하면 409 `ASSET_IN_USE`와 월드 링크가 보였습니다. 월드에서 제거하고 저장한 뒤에는 삭제가 성공했습니다. Asset 행 1개와 Storage 파일 5개가 사라졌습니다. 업로드 원본 1개는 생성과 Asset 삭제 후에도 남았고 정리 단계에서 지웠습니다. 원본은 `verified/cleanup.json`입니다.

## 4. 발견 사항

- 첫 실행에서 최신 `If-Match`로 현재 사용자의 Asset을 넣어 `position: [0, 0, 0.4]`를 저장하면 500 `INTERNAL`이 반환됐습니다. `backend/worlds.py`의 `executemany`에서 psycopg가 정수와 실수가 섞인 배열을 덤프하지 못했습니다. 실패 전후 revision은 1, 오브젝트 수는 0으로 롤백됐습니다. 재현은 `world-save-repro.json`과 `world-save-failure-backend.log`에 있습니다. 수정은 백엔드 커밋 `8a8142f`와 통합 커밋 `442a1fe`에 있습니다.
- 백엔드 수정 직후 다시 실행했을 때 PUT은 200이고 DB revision은 2와 오브젝트 3개였지만 편집기가 미저장 표시를 유지했습니다. 저장 응답의 정밀도 차이를 편집으로 본 것입니다. 변환 벡터의 마지막 유효 숫자 차이는 허용하고 위치가 `1e-6` 바뀌면 편집으로 판정하는 회귀를 추가했습니다. 첫 재실행의 화면 오류는 `fixed/playwright-real.log`에 있습니다.
- 이전 Mock 브라우저 실행에서 정지 프레임의 Gaussian 픽셀 비교가 306픽셀 차이로 실패했습니다. 카메라 좌표로 가운데 드래그에 따른 이동 여부를 직접 판정하고, 렌더링·회전·확대의 픽셀 검증을 유지했습니다.
- 수정된 백엔드 첫 회귀에서 2초 서명 URL 만료 테스트가 HTTP 200을 반환해 104건 통과, 1건 실패였습니다. 동일 코드·스택의 전체 재실행은 105건 모두 통과했습니다. `fixed/backend-pytest-first.log`와 `fixed/backend-pytest.log`에 있습니다.
- 익명 응답의 `ownerId`·`owner_id` 필드와 시험 이메일은 0건이었습니다. Storage 경로의 소유자 UUID는 `directOwnerIdInSignedPaths=true`로 확인했습니다. 서로 다른 공유 링크에서 같은 UUID를 비교하면 같은 소유자의 링크임을 알 수 있습니다. 공유를 폐기한 직후에도 기존 서명 URL은 200이었으며 해당 URL의 `urlsExpireAt`은 `2026-12-03T14:14:08Z`이었습니다. 기존 서명은 최대 600초의 유효 기간 동안 경로에 한해 사용할 수 있습니다. 계약 v1.2와 아키텍처 D10이 이 동작을 알려진 제약으로 규정합니다. 공개 서비스 전에 URL에서 노출되는 UUID와 폐기 후 서명의 유효 기간을 재검토합니다. 원본은 `verified/share-evidence.json`입니다.

## 5. 명령과 회귀

| 명령 | 결과 | 원본 |
| --- | --- | --- |
| `scripts/start-supabase.ps1 -Reset` | 마이그레이션 적용 및 Compose 서비스 정상 | `supabase-reset.log` |
| `pytest backend/tests` | 수정 후 105 통과 | `fixed/backend-pytest.log` |
| `pytest backend/tests -m redis` | 빈 Redis DB 14에서 1 통과, 104개 제외 | `verified/backend-redis-pytest.log` |
| `pytest -c gpu_worker/pyproject.toml gpu_worker/tests ai/tests` | CPU 59 통과, GPU 8개 제외 | `gpu-ai-cpu-pytest.log` |
| `npm test --prefix 'web'` | 47 통과 | `verified/web-vitest.log` |
| `npm test --prefix 'engine'` | 20 통과 | `engine-vitest.log` |
| `npm run typecheck --prefix 'engine'` | 종료 코드 0 | `engine-typecheck.log` |
| `npm run build --prefix 'web'` | 종료 코드 0. Vite 500 kB 초과 청크 경고 | `verified/web-build.log` |
| `npm run test:browser --prefix 'web' -- real-phase4.spec.ts` | 실제 서비스 1개 시나리오 통과. §3-1~7 수행, 5.0분 | `verified/playwright-real.log` |
| `npm run test:browser --prefix 'web'` | headed Chrome 14 통과, 기존 11건 포함 | `fixed/web-mock-playwright.log` |
| `npm run test:phase3 --prefix 'engine'` | headed Chrome 14 통과 | `engine-phase3-playwright.log` |

실서비스 실행은 `POCKETVERSE_E2E_REAL=1`, 증거 경로는 `POCKETVERSE_E2E_EVIDENCE_DIR`로 지정했습니다. Vite에 `VITE_API_MODE=real`과 `VITE_WORLD_EDITOR_TEST=1`을 설정했습니다. 렌더링 검증은 공용 GPU 잠금 아래 설치된 headed Chrome에서 실행했습니다. 엔진 회귀는 `POCKETVERSE_ENGINE_PHASE3_OUTPUT_DIR`로 이번 증거 디렉터리를 사용했습니다.

Playwright 1.65.2의 `web/node_modules/playwright/types/test.d.ts`, PlayCanvas 2.24.3의 `engine/node_modules/playcanvas/scripts/esm/camera-controls.mjs`, psycopg 3.3.9의 `backend/.venv/Lib/site-packages/psycopg/cursor.py`, RQ 3.0.1의 `backend/.venv/Lib/site-packages/rq/job.py`에서 사용한 API를 확인했습니다. 작업기 venv는 기존 Phase 3 Torch 2.9.1+cu128·Idol 의존성을 재사용하며 `gpu_worker`와 `pocketverse_ai`는 현재 워크트리의 소스를 사용했습니다.

## 6. 번들·Git 점검

서비스 역할 키, JWT 검증 비밀값, DB 접속 문자열과 DB 암호의 실제 값을 `web/dist`, `git log -p main..HEAD`, Git 추적 파일, 검증 로그에서 대조했습니다. 최종 검출은 모두 0건입니다. 번들에는 공개 키 1건이 들어 있으며 `SERVICE_ROLE`, `JWT_SECRET`, `DB_URL`, `DB_PASSWORD`, `54322` 표시는 각각 0건입니다. 최초 만료 테스트 실패의 pytest 로그 한 파일에 DB 접속 문자열과 암호가 각각 1건 나타나 값을 가렸습니다. 최종 재검사 결과만 `secret-audit.json`에 기록했습니다. `.env`와 `web/.env.local`은 Git 제외를 확인했습니다. 이번 변경에서 생성물·업로드·스크린샷·가중치 추가는 0건입니다. 기존 추적 이미지 3개는 엔진 절차적 픽스처의 벤치마크 증거입니다.

## 7. 변경·정리·Coordinator 확인

코드 커밋은 `a283573` (`int: verify Phase 4 real GPU flow and access isolation`)입니다. 이 보고서를 별도 커밋으로 남겼습니다.

- `web/playwright.config.ts`
- `web/src/editor/editing.ts`
- `web/src/pages/shared-world.tsx`
- `web/tests/browser/auth-share.spec.ts`
- `web/tests/browser/phase4-admin.py`
- `web/tests/browser/real-phase4.spec.ts`
- `web/tests/unit/world-editing.test.ts`
- `docs/benchmarks/PHASE4_INT_REPORT.md`

최종 B 계정 1개와 이전 실행의 시험 계정 4개를 정리했습니다. 이전 실행의 월드 2개와 Storage 객체 48개, 전체 실행의 시험 Job 12개가 삭제됐습니다. 남은 시험 Job과 큐 길이, GPU 상태 키는 모두 0입니다. 최종 A의 월드 1개, Asset 2개와 새 공유 링크를 남겼습니다. 링크는 `verified/review-share-url.txt`에만 보관했습니다. 검증용 backend, GPU 작업기, Vite는 종료하고 GPU 잠금을 반환했습니다. Supabase와 Compose Redis는 유지됐습니다. 원본은 `final-cleanup.json`과 `verified/service-shutdown.log`입니다.

Coordinator는 `1f651a8`에서 계약 v1.2와 아키텍처 D10의 판정을 반영했습니다. 공개 서비스 전 공유 서명 URL의 개인정보와 폐기 정책 재검토를 후속으로 남겼습니다.
