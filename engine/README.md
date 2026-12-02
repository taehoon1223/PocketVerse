# PocketVerse 엔진

`@pocketverse/engine`은 DOM canvas와 PLY URL resolver를 받는 TypeScript 패키지다. PlayCanvas `2.24.3`과 WebGL2를 사용한다.

## 실행

```powershell
cd 'engine'
npm ci
npm run fixtures
npm run dev
```

Sandbox 주소는 `http://127.0.0.1:5173/sandbox/`다. 기본 장면에서 32,768 Gaussian 픽스처 5개가 하나의 Asset을 공유한다.

- 좌클릭으로 선택하고 우클릭 드래그로 회전한다. 가운데 버튼 드래그로 이동하고 휠로 확대·축소한다.
- W/E/R로 이동·회전·크기 Gizmo를 바꾼다. Ctrl+D로 선택을 복제하고 Delete로 삭제한다. Snap 체크박스가 현재 월드의 스냅 설정을 적용한다.
- Save와 Restore는 localStorage를 사용한다. 저장된 월드는 새로고침 시 복원된다. Download JSON은 월드 문서를 내려받는다.

외부 PLY는 `ply` 파라미터를 반복해 전달한다. 각 URL 값은 URL 인코딩한다. 다른 출처의 PLY는 해당 서버에서 CORS 읽기를 허용해야 한다.

```text
http://127.0.0.1:5173/sandbox/?ply=%2Fdata%2Fphase1%2Fintegration%2Ffirst.ply&ply=%2Fdata%2Fphase1%2Fintegration%2Fsecond.ply
```

개발 서버의 `/data/`는 `POCKETVERSE_DATA_DIR` 아래의 PLY를 제공한다. 기본 경로는 `D:\Side_project\PocketVerse\.data`다. 픽스처와 로그는 그 아래 `phase1/engine/`에 생성된다.

## 앱에서 사용

`npm run build`로 `dist/`에 ESM과 타입 선언을 생성한다. 앱은 패키지의 `PocketWorld`를 가져온다.

```ts
import { PocketWorld } from '@pocketverse/engine';

const world = await PocketWorld.create({
    canvas,
    resolveAsset(assetId) {
        const asset = assetCatalog.get(assetId)!;
        return { url: asset.plyUrl, normalization: asset.normalization };
    },
});
const unsubscribe = world.on('transformChanged', ({ instanceId, before, after }) => {
    history.record(instanceId, before, after);
});
const instanceId = await world.addObject({ assetId, name: 'Desk ornament' });
world.select(instanceId);
const document = world.getWorldState();
await world.loadWorldState(document);
unsubscribe();
world.destroy();
```

Asset ID는 UUID를 사용한다. `resolveAsset`이 반환하는 PLY URL은 필수이며 정규화 메타데이터는 선택이다. 정규화는 Splat 자식에 적용한다. 기본 정규화는 PLY 중심점 AABB의 바닥 중심을 원점으로 옮기고 `IDOL_AXIS_CORRECTION`을 적용한다. `addObject`의 정규화 오버라이드는 해당 Asset을 참조하는 동안 유지된다. 월드 문서는 Instance 변환과 Asset ID를 저장하므로, 복원 시에도 필요한 정규화는 `resolveAsset`이 반환해야 한다.

## 검증

```powershell
npm run typecheck
npm test
npm run test:browser
npm run benchmark
```

브라우저 검증은 설치된 headed Chrome에서 실행한다. 벤치마크는 GPU 잠금과 `nvidia-smi`를 사용하고 프레임률 제한을 해제한 뒤 1280×720과 1920×1080에서 RTX 5060 사용 여부를 확인한다. 측정 결과는 [Phase 1 엔진 벤치마크](../docs/benchmarks/PHASE1_ENGINE_BENCHMARK.md)에 있다.
