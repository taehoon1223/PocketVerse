# PocketVerse 엔진

`@pocketverse/engine`은 DOM canvas와 PLY URL resolver를 받는 TypeScript 패키지다. PlayCanvas `2.24.3`과 WebGL2를 사용한다.

## 실행

```powershell
cd 'engine'
npm ci
npm run fixtures
npm run dev
```

Sandbox 주소는 `http://127.0.0.1:5173/sandbox/`다. 기본 책상 장면에서 32,768 Gaussian 픽스처 5개가 하나의 Asset을 공유한다.

- 좌클릭으로 선택하고 우클릭 드래그로 회전한다. 가운데 버튼 드래그로 이동하고 휠로 확대·축소한다.
- W/E/R로 이동·회전·크기 Gizmo를 바꾼다. Ctrl+D로 선택을 복제하고 Delete로 삭제한다. Snap 체크박스가 현재 월드의 스냅 설정을 적용한다.
- Environment에서 환경을 바꾼다. Object 목록에는 숨긴 인스턴스도 표시되며 Visible과 Locked에서 표시와 잠금을 편집한다. Ctrl+Z로 실행을 취소하고 Ctrl+Shift+Z 또는 Ctrl+Y로 다시 실행한다.
- Save와 Restore는 localStorage를 사용한다. 저장된 월드는 새로고침 시 복원된다. Download JSON은 월드 문서를 내려받는다.

외부 PLY는 `ply` 파라미터를 반복해 전달한다. 각 URL 값은 URL 인코딩한다. 다른 출처의 PLY는 해당 서버에서 CORS 읽기를 허용해야 한다.

```text
http://127.0.0.1:5173/sandbox/?ply=%2Fdata%2Fphase1%2Fintegration%2Ffirst.ply&ply=%2Fdata%2Fphase1%2Fintegration%2Fsecond.ply
```

개발 서버의 `/data/`는 `POCKETVERSE_DATA_DIR` 아래의 PLY를 제공한다. 기본 경로는 `D:\Side_project\PocketVerse\.data`다. `npm run fixtures`는 Idol SDK와 같은 방식으로 인코딩한 픽스처를 `phase1/int/fixtures/`에 생성한다.

`http://127.0.0.1:5173/sandbox/?manifest`는 `phase1/ai/outputs/p1-int-manifest.json`에 지정된 실제 Idol PLY 5개를 불러온다. 각 Asset은 매니페스트가 가리키는 `meta.json`의 정규화를 사용한다.

## 앱에서 사용

`npm run build`로 `dist/`에 ESM과 타입 선언을 생성한다. 앱은 패키지의 `PocketWorld`를 가져온다.

```ts
const { createWorldDocument, PocketWorld } = await import('@pocketverse/engine');

const world = await PocketWorld.create({
    canvas,
    resolveAsset(assetId) {
        const asset = assetCatalog.get(assetId)!;
        return { url: asset.plyUrl, normalization: asset.normalization };
    },
});
await world.loadWorldState(createWorldDocument(crypto.randomUUID(), 'env.desk', 'My Desk'));
const instanceId = await world.addObject({ assetId, name: 'Desk ornament' });
world.select(instanceId);
const document = world.getWorldState();
await world.loadWorldState(document);
world.destroy();
```

`world.on('frameRendered', listener)`는 매 `postrender`에서 1부터 세는 `frame`을 전달한다. 해당 프레임에서 Splat을 그린 카메라·레이어 조합이 하나 이상이고 모두 정렬과 로딩을 마쳤을 때 `splatsReady`가 참이다. `loadingCount`는 마지막으로 받은 값이며 첫 Splat 신호 전에는 `null`이다. 해당 프레임의 캔버스를 저장하려면 수신기 안에서 캡처한다.

3D 화면이 열릴 때 패키지를 동적 `import()`로 불러올 수 있다. 엔진은 `PocketWorld.create`를 호출할 때 canvas의 WebGL2 장치를 초기화한다. 장치 초기화에 실패하면 `PocketWorld.create`가 `WebGL2UnavailableError`라는 이름의 `Error`로 거부된다. 호출부에서 `error instanceof Error && error.name === 'WebGL2UnavailableError'`로 판별하고 “이 브라우저에서는 3D 화면을 표시할 수 없어요. 최신 Chrome, Edge, Firefox를 사용해 주세요.”를 표시한다. `error.cause`에 장치 초기화 실패의 원인이 들어 있다.

Asset ID는 UUID를 사용한다. `resolveAsset`이 반환하는 PLY URL은 필수이며 정규화 메타데이터는 선택이다. 정규화는 Splat 자식에 적용한다. Idol 파일의 위 방향은 −Y다. 메타데이터가 없으면 `IDOL_AXIS_CORRECTION = [1, 0, 0, 0]`으로 X축 180° 회전을 적용하고, 회전한 PLY 중심점 AABB의 바닥 중심을 원점으로 옮긴다. `addObject`의 정규화 오버라이드는 해당 Asset을 참조하는 동안 유지된다. 월드 문서는 Instance 변환과 Asset ID를 저장하므로 복원 시에도 필요한 정규화는 `resolveAsset`이 반환해야 한다.

## 검증

```powershell
npm run typecheck
npm test
npm run test:browser
$env:POCKETVERSE_ENGINE_INTEGRATION = '1'
npm run test:int
npm run benchmark:int
npm run fixtures -- phase3
npm run test:phase3
npm run benchmark:phase3
```

기능 테스트는 하드웨어 WebGL2를 검사하는 headless Chrome에서 실행한다. 디버깅할 때는 `POCKETVERSE_TEST_HEADED=1`로 창을 띄운다.

통합 벤치마크는 headed Chrome에서 GPU 잠금과 `nvidia-smi`를 사용하고 1280×720 및 1920×1080에서 60 Hz 프레임 간격과 WebGL2 GPU 타이머 시간을 기록한다. P1-INT 원본 로그와 스크린샷은 `phase1/int/`에 저장한다. [Phase 1 통합 보고서](../docs/benchmarks/PHASE1_INT_REPORT.md)

Phase 3 실행은 같은 GPU 잠금 아래에서 환경별 편집과 1080p 성능을 검증하고, 새 로그와 증거를 `phase3/engine/`에 기록한다. Sandbox에 `?phase1`을 붙이면 초기 그리드 장면을 연다. [Phase 3 엔진 보고서](../docs/benchmarks/PHASE3_ENGINE.md)

Phase 5 검증은 `engine/`에서 아래 명령으로 실행한다. Phase 3 실제 Medium 매니페스트와 Phase 1 품질별 PLY가 필요하다. Firefox는 `npm exec -- playwright install firefox`로 설치한다.

```powershell
$env:POCKETVERSE_ENGINE_PHASE3_OUTPUT_DIR = 'D:/Side_project/PocketVerse/.data/phase5/engine/regression'
npm run test:phase3
npm run build
$env:POCKETVERSE_ENGINE_ASSET_MANIFEST = 'D:/Side_project/PocketVerse/.data/phase3/int/real-assets-manifest.json'
node scripts/run-benchmark.mjs phase5-browser
node scripts/run-benchmark.mjs phase5-performance
node scripts/review-sog.mjs
node scripts/run-benchmark.mjs phase5-sog
$env:POCKETVERSE_ENGINE_SOG = '1'
node scripts/run-benchmark.mjs phase5-performance
Remove-Item Env:POCKETVERSE_ENGINE_SOG
```

결과 경로와 수치의 해석은 보고서에서 확인할 수 있다. [Phase 5 엔진 보고서](../docs/benchmarks/PHASE5_ENGINE.md), [SOG 검토](../docs/benchmarks/PHASE5_SOG_REVIEW.md)
