# PocketVerse 아키텍처

상태: v1 (2026-12-02, Coordinator). Phase 1 검증 결과로 `[검증 필요]` 항목을 갱신한다.

## 1. 시스템 구성

```
┌──────────────── Browser ─────────────────┐
│ web/ (React + TS + Vite + Tailwind +      │
│       shadcn/ui + Zustand)                │
│   └─ engine/ (@pocketverse/engine,        │
│        PlayCanvas 2.24.3, 프레임워크 무관) │
└───────────────┬──────────────────────────┘
                │ HTTPS (REST, JSON / multipart)
┌───────────────▼──────────────────────────┐        ┌──────────────────────┐
│ backend/ FastAPI + Pydantic               │◄──────►│ Supabase              │
│  - 업로드 검증, 작업 생성, 상태 조회       │        │  Auth / PostgreSQL    │
│  - Asset/World CRUD, 공유 링크             │        │  (RLS) / Storage      │
└───────────────┬──────────────────────────┘        └──────────▲───────────┘
                │ enqueue (RQ, queue "pocketverse-gpu")         │ 결과 업로드
┌───────────────▼──────┐     ┌─────────────────────────────────┴─────┐
│ Redis (Docker/WSL2)  │◄───►│ gpu_worker/ (Windows 네이티브 프로세스)│
└──────────────────────┘     │  - pocketverse_ai.IdolRunner 1회 로드  │
                             │  - 동시 작업 1개, 단계별 진행률 보고   │
                             │  - RTX 5060 8GB                         │
                             └────────────────────────────────────────┘
```

## 2. 모노레포 구조와 소유권

| 디렉터리 | 내용 | 소유 Worker | 도입 Phase |
|---|---|---|---|
| `CLAUDE.md`, `AGENTS.md`, `docs/*.md`(벤치마크 제외), `shared/schemas/` | 설계·규칙·공통 스키마 | Coordinator | 1 |
| `ai/` | `pocketverse_ai` 파이썬 패키지: Idol 래퍼, 전처리, PLY 검사, 벤치마크 | AI Engineer | 1 |
| `engine/` | `@pocketverse/engine` TS 패키지 + `engine/sandbox/` 검증 페이지 | 3D Engine Engineer | 1 |
| `docs/benchmarks/` | 측정 보고서 (AI: `PHASE1_AI_*`, 엔진: `PHASE1_ENGINE_*`) | 각 Worker | 1 |
| `backend/` | FastAPI 서버 | Backend Engineer | 2 |
| `gpu_worker/` | RQ 작업 소비자 (`pocketverse_ai` 사용). backend와의 경계는 `docs/phase2/P2-CONTRACT.md` | AI Engineer | 2 |
| `web/` | React 앱 | Frontend Engineer | 2~3 |
| `supabase/migrations/` | DB 스키마, RLS | Backend Engineer | 4 |
| `infra/`, `scripts/` | Docker Compose, Windows 실행 스크립트 | Backend Engineer (Coordinator 승인) | 2 |

## 3. 핵심 설계 결정

### D1. AI 추론은 Windows 네이티브 Python, 실패 시 WSL2
- 사용자 개발 환경이 Windows 11이고 WSL2 Ubuntu-22.04에서도 RTX 5060이 보인다 (확인됨).
- 1차: Windows 네이티브 venv. 실패 요인(아래 R2, R3)이 해결 불가하면 WSL2로 전환하고 근거를 문서화한다.

### D2. 모델은 프로세스당 1회 로드, GPU 동시 작업 1개
- `IdolPipeline`은 생성자에서 모든 하위 모델을 GPU로 올린다. GPU Worker 프로세스 시작 시 1회 생성해 재사용한다.
- CUDA 컨텍스트는 fork 후 사용할 수 없으므로, RQ의 기본 fork 기반 Worker 대신 **작업을 같은 프로세스에서 실행하는 `SimpleWorker`**를 쓴다. Windows는 fork가 없으므로 어차피 필요하다.
- rq 3.0.1 소스로 확인한 사항 (2026-12-03):
  - `rq/worker/worker_classes.py`: `SimpleWorker`는 fork하지 않는다.
  - `rq/timeouts.py`: `SIGALRM`이 없으면 기본 시간 제한이 `TimerDeathPenalty`(스레드 비동기 예외)다.
  - `rq/serializers.py`: `JSONSerializer`가 있다.
- 실제 Windows 동작은 P2-GPU 0단계에서 확인한다. 큐 계약은 `docs/phase2/P2-CONTRACT.md` §4다.

### D3. 단계별 실행과 진행률
Idol `__call__`은 내부적으로 `preprocess → image_encoder → sample_flow → decode` 순서다 (`idol/pipeline.py`). 래퍼는 이 공개 메서드들을 같은 순서로 호출해 단계별 시간·VRAM·진행률을 보고한다. 래퍼 경로와 `pipeline(...)` 직접 호출의 결과가 같은 시드에서 동일함을 테스트로 보장한다.

작업 상태: `queued → preprocessing → encoding → sampling → decoding → saving → succeeded | failed`

### D4. 8GB VRAM 대응 (최우선 위험)
- Idol 공식 피크 7.2 GB, 가중치 상주 3.7~4.4 GB. 현재 데스크톱 프로세스가 이미 약 1.8 GB를 사용 중이라 실제 가용은 약 6.3 GB.
- 대응 순서: ① 기본 설정 실측 → ② 단계별 CPU↔GPU 오프로딩(`low_vram` 모드: 각 단계에 필요한 모듈만 GPU에 올림) → ③ `num_gaussians` 축소 → ④ `steps` 축소(품질 영향 측정).
- Windows WDDM 드라이버는 VRAM 부족 시 OOM 대신 **시스템 메모리로 넘침(sysmem fallback)** 하여 극단적으로 느려질 수 있다. 벤치마크는 OOM 여부뿐 아니라 이 현상을 탐지해야 한다 (`torch.cuda.mem_get_info`, 단계별 시간 급증, 작업 관리자 "공유 GPU 메모리").
- OOM은 `torch.cuda.OutOfMemoryError`를 잡아 `GPU_OOM` 오류로 변환하고, 캐시 정리 후 다음 작업이 정상 실행되어야 한다.

### D5. 원본 PLY 불변 + 메타데이터 기반 정규화
`docs/DATA_MODEL.md` §2~3. 축/피벗 보정은 Asset 메타데이터 `normalization`으로만 표현한다.

### D6. 엔진은 React와 분리된 TS 패키지
- `engine/`은 DOM canvas만 받아 동작하고 React/Zustand에 의존하지 않는다. `web/`은 엔진의 명령 API와 이벤트로만 통신한다.
- 이유: 3D 성능 우선(React 렌더 주기와 분리), 엔진 단위 테스트·벤치마크 독립 수행, Phase 1에서 UI 없이 검증 가능.
- PlayCanvas 버전은 `2.24.3` 고정 (npm latest, SuperSplat 3.10.0도 동일 버전 사용). 엔진 master(2.25 beta) 예제의 API는 2.24.3에 존재하는지 확인 후 사용한다.

### D7. 엔진 API 계약 (Phase 1 구현 대상, 세부는 Worker가 제안 후 Coordinator 리뷰)

```ts
interface ResolvedAsset { url: string; normalization?: Normalization /* 없으면 엔진이 PLY에서 바닥 중앙 피벗 계산 */ }
interface PocketWorldOptions { canvas: HTMLCanvasElement; resolveAsset(assetId: string): ResolvedAsset | Promise<ResolvedAsset>; preview?: boolean; }
class PocketWorld {
  static create(opts: PocketWorldOptions): Promise<PocketWorld>;
  addObject(input: { assetId: string; normalization?: Normalization; name?: string; transform?: Partial<Transform> }): Promise<string /* instanceId */>;
  removeObject(instanceId: string): void;
  duplicateObject(instanceId: string): Promise<string>;
  select(instanceId: string | null): void;
  setTransform(instanceId: string, t: Partial<Transform>): void;
  setGizmoMode(mode: 'translate' | 'rotate' | 'scale'): void;
  setSnap(snap: WorldDocument['settings']['snap']): void;
  getWorldState(): WorldDocument;            // shared/schemas/world.schema.json
  loadWorldState(doc: WorldDocument): Promise<void>;
  frameObjects(): boolean;                   // 보이는 오브젝트 전체를 +Z 방향에서 화면에 맞춤. 비었으면 false
  setAutoRotate(enabled: boolean): void;     // 현재 초점 기준 16초에 1바퀴. 포인터·휠 입력 시 자동으로 꺼짐
  on(event: 'selectionChanged' | 'transformChanged' | 'objectLoaded' | 'objectError' | 'autoRotateChanged' | 'stats', cb): () => void;
  destroy(): void;                           // 모든 GPU 리소스 해제
}
```
- **미리보기 모드 (P2-WEB, 2026-12-03):**
  - `preview: true`이면 왼쪽 드래그가 궤도 회전이 되고, 그리드와 클릭 선택이 꺼진다.
  - 미리보기마다 새 캔버스를 쓴다. `destroy()`가 WebGL 컨텍스트까지 해제하기 때문이다(`WEBGL_lose_context`, headed Chrome에서 5/5 확인).
  - 구현 위치는 `engine/src/pocket-world.ts`, `preview-camera.ts`다.
- **에디터 API (P3-ENGINE, 2026-12-03):**
  - 추가된 것: `ENVIRONMENTS`, `createWorldDocument`, `WorldLoadError`, `setEnvironment`, `updateObject`, `setGrid`, `focusObject`, `undo`/`redo`, 이벤트 `historyChanged`·`worldChanged`
  - 정본은 `docs/phase3/P3-CONTRACT.md` §2다. 환경별 배치 지점과 기본 크기는 `docs/benchmarks/PHASE3_ENGINE.md`에 있다.
- **읽기 전용 보기 (P4-WEB, 2026-12-03):**
  - `PocketWorldOptions.readOnly?: boolean`. `true`이면 궤도 회전과 확대·축소만 받고, 이동·선택·Gizmo·편집 그리드를 끈다.
  - 공유 뷰어 `/s/:token`이 쓴다. 환경과 카메라는 `loadWorldState`로 복원한다. 구현 위치는 `engine/src/pocket-world.ts`다.
- **WebGL2 미지원 (P5-ENGINE, 2026-12-04):**
  - `PocketWorld.create`는 WebGL2 장치를 만들지 못하면 `name === 'WebGL2UnavailableError'`인 `Error`로 거부한다. 원래 예외는 `cause`에 남는다.
  - 웹은 `error instanceof Error && error.name === 'WebGL2UnavailableError'`로 판별하고, 계약 §8 문구를 보여준다.
  - 장치는 PlayCanvas 2.24.3 `framework/application.js`의 기본 장치 옵션(`alpha: false`, `navigator.xr`이 있으면 `xrCompatible`)을 그대로 따라 엔진이 먼저 만든다. `webgl-graphics-device.js`는 WebGL2 컨텍스트가 없으면 `Error('WebGL not supported')`를 던진다.
- `transformChanged`는 Gizmo 드래그 **시작/종료 시점의 before/after**를 담아 Phase 3 Undo/Redo 명령 스택이 그대로 쓸 수 있게 한다.
- `resolveAsset`은 Phase 2 이후 API 응답(`GET /assets/{id}`, `GET /shared/{token}`의 `assets` 맵)이 URL과 `normalization`을 한 번에 주는 구조와 맞춘 단일 resolver다. (P1-ENGINE 리뷰, 2026-12-02 확정: `resolveAssetUrl` + `resolveNormalization` 두 개를 통합)

### D9. Phase 2~3 로컬 모드 저장소 (2026-12-03)
- **로그인 전 단계:** Supabase(Phase 4) 전까지는 단일 로컬 사용자(`ownerId` = `null`, 폴더 이름 `local`)다.
- **파일:** `POCKETVERSE_DATA_DIR/storage/` 아래에 DATA_MODEL §6 키 구조 그대로 저장한다.
- **작업 상태:** Redis(RQ job + meta)에 두고, 7일 뒤 만료된다.
- **교체 대비:** backend는 저장소 접근을 인터페이스로 분리한다. Phase 4에서는 Supabase Storage와 DB 구현으로 바꾼다.
- **세부:** 레이아웃과 게시(staging → rename) 규칙은 `docs/phase2/P2-CONTRACT.md` §3이다.

### D10. Phase 4 인증·데이터 보안 모델 (2026-12-03)
- **로컬 전용:** Supabase는 Docker 로컬 스택만 쓴다. 공개 서비스 권한이 확인되기 전까지 클라우드 프로젝트는 만들지 않는다.
  - Supabase CLI(2.122.1·3.5.0)는 Windows에서 포트를 0.0.0.0에 게시했다. 그래서 공식 self-hosting Compose를 127.0.0.1 게시로 고정해 쓴다(P4-CONTRACT §0 v1.1).
- **웹의 접근 범위:** 웹은 Supabase Auth에만 직접 접근한다(공개 키). 데이터는 모두 backend API로 다룬다.
- **DB:**
  - 테이블은 Data API에 노출하지 않는 `app` schema에 둔다.
  - backend는 사용자 요청마다 `authenticated` 역할과 JWT claims로 트랜잭션을 열어 RLS가 실제로 적용되게 한다.
  - 서비스 역할은 GPU 작업기 결과 저장, 공유 링크 조회(토큰 검증 후), 테스트 준비에만 쓴다.
- **Storage:**
  - private 버킷에 사용자용 정책을 두지 않는다. 브라우저는 backend가 권한 확인 뒤 발급한 600초 서명 URL로만 파일을 읽는다.
  - 파일 경로는 DB에 저장하지 않고 `{owner_id}/{asset_id}/…`로 계산한다.
- **공유 링크의 알려진 제약 (P4-INT, 2026-12-03 판정):**
  - 공유 응답의 서명 URL 경로에는 소유자 UUID가 들어간다(`{owner_id}/{asset_id}/…`).
  - 이 UUID로 할 수 있는 일은 없다. 버킷에 사용자 정책이 없고, 서명은 경로별로 만료가 있으며, API는 JWT와 소유권을 요구하고, Data API는 없다.
  - 남는 영향은 같은 소유자의 공유 링크 여러 개를 가진 사람이 그 링크들이 같은 사람 것임을 알 수 있다는 점이다.
  - 폐기 전에 발급된 서명 URL은 만료(600초)까지 유효하다.
  - 공개 서비스 전에 다시 검토한다. 방안은 공유 파일을 backend를 거쳐 내려주거나, Storage 경로에서 소유자 접두사를 빼는 것이다.
  - **재검토 결과 (Phase 5, 2026-12-04):** 공유 파일은 backend를 거쳐 내려준다(`GET /shared/{token}/assets/{assetId}/{kind}`).
    - 요청마다 토큰을 확인하므로 폐기하면 바로 `404`가 된다. 응답에 소유자 UUID가 없다.
    - Storage 경로에서 소유자 접두사를 빼는 방안은 쓰지 않았다. 기존 파일을 옮겨야 하고, 폐기 뒤 서명 유효 문제는 남기 때문이다.
    - 소유자 본인의 파일 접근은 서명 URL을 유지한다. 세부는 `docs/phase5/P5-CONTRACT.md` §1이다.
- **업로드 원본 (Phase 5, 사용자 결정 2026-12-04):** 작업이 끝나면(성공·실패·취소·작업기 중단) 바로 지운다. 남은 것은 backend 정리 명령이 지운다(`P5-CONTRACT.md` §2·§4).
- **세부:** `docs/phase4/P4-CONTRACT.md`에 있다.

### D8. 렌더링 리소스 관리
- `assetId`당 PlayCanvas `Asset` 1개, 참조 카운트로 공유. 0이 되면 unload/remove.
- `destroy()` 및 오브젝트 삭제 후 GPU 메모리가 회수되는지 측정한다.
- SOG 압축(`splat-transform`)은 PLY 기본 렌더링 검증 후 Phase 5에서 검토한다.
- **SOG 결정 (Coordinator, 2026-12-04): 도입 보류.** 근거는 `docs/benchmarks/PHASE5_SOG_REVIEW.md`이고, 사전에 정한 기준은 `P5-CONTRACT.md` §11이다.
  - 통과한 기준:
    - 라이선스 MIT, 버전 3.13.1 고정
    - Medium 변환 0.69–1.04초
    - 크기가 PLY의 16.65–18.60%
    - 전경 PSNR 42.14–46.58 dB
    - 엔진 단독 1080p 9회 모두 기준 충족
  - 미달한 기준: 내려받기부터 첫 프레임까지의 시간. Medium 5개 중 2개의 로컬 중앙값이 PLY보다 13.7 ms, 10.1 ms 길었다(각 3회).
  - 이 차이는 약 150 ms 중 10 ms 수준이고 표본이 3회라서 측정 잡음과 구분하기 어렵다. 하지만 기준은 측정 전에 정했으므로 결과를 보고 기준을 바꾸지 않는다.
  - 지금은 127.0.0.1 로컬 전용이다. 그래서 파일이 작아져도 내려받는 시간 이득이 거의 없다.
  - 다시 검토할 시점은 원격 배포를 검토할 때(공개 서비스 권한 확인 뒤)다. 그때는 원격 네트워크 조건에서 첫 프레임을 더 많은 반복으로 측정한다.
  - 원본 PLY는 계속 정본이다(D5). `@playcanvas/splat-transform`은 엔진의 검토용 개발 의존성으로만 남는다.

## 4. 데이터 흐름 (Phase 2 이후)

1. 사용자가 이미지 업로드 → backend가 형식(JPG/PNG), 크기(≤ 20 MB), 해상도(짧은 변 ≥ 256 px, 긴 변 ≤ 8192 px) 검증 → 원본 저장 → `generation_jobs` 생성 → RQ enqueue.
2. gpu_worker가 작업 수신 → 단계별 상태를 Redis/DB에 기록 → PLY·미리보기·`meta.json` 저장 → Asset 생성.
3. web이 `GET /generations/{id}`를 폴링(1~2초) → 성공 시 엔진으로 360° 미리보기.
4. 월드 저장: web이 엔진 `getWorldState()` 결과를 `PUT /worlds/{id}`로 전송.

## 5. 위험 목록

| ID | 위험 | 영향 | Phase 1 검증 방법 |
|---|---|---|---|
| R1 | DINOv3 게이트 미승인 | 실제 추론 불가 | 사용자 HF 접근 요청. 승인 전에는 환경·코드·테스트만 진행 |
| R2 | RTX 5060(Blackwell, sm_120) 지원 PyTorch 필요 | 설치 실패 | CUDA 12.8+ 빌드 PyTorch 설치 후 capability·연산 확인 |
| R3 | Windows에서 `torch.compile`(Triton) 미지원 가능 | 최적화 경로 실패 | `optimize=True`/`False` 각각 시도, 실패 시 `--no_optimize` 경로 확정 |
| R4 | 8 GB VRAM 초과 / sysmem fallback | OOM 또는 극저속 | 품질별 피크 VRAM·시간 실측, low_vram 모드 |
| R5 | flash-attn Windows 빌드 어려움 | 없음 (SDPA 사용) | `ATTN_BACKEND=sdpa` 고정 |
| R6 | PLY 축 방향 불일치 | 뒤집힌 오브젝트 | **발생함**(P1-INT, 2026-12-03): Idol PLY는 y-down이었다. 가정으로 만든 픽스처로는 잡지 못했다. 실제 출력과 입력 사진을 비교해 확인했다. 정규화 규칙 v2(DATA_MODEL §3)로 해결하고, 픽스처는 SDK `save_ply` 변환을 그대로 거쳐 만든다 |
| R7 | 다중 Splat 렌더 FPS 저하 | 에디터 사용성 | 1/3/5/10개 × 품질별 FPS 측정 (GPU 사용 브라우저) |
