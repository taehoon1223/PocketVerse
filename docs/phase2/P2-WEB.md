P2-WEB: 업로드·진행 상태·360° 미리보기·라이브러리 웹 화면과 엔진 미리보기 API (Frontend Engineer)

# P2-WEB 작업 명세

담당: Frontend Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- `docs/PRD.md` (G1~G6, 디자인 키워드)
- **`docs/phase2/P2-CONTRACT.md` (정본)**
- `docs/API_SPEC.md`
- `docs/ARCHITECTURE.md` D6~D8
- `engine/README.md`, `engine/src/index.ts`

같은 시기에 P2-BACKEND와 P2-GPU가 병렬로 진행되므로 실제 API는 아직 없다. 개발과 테스트는 계약 §8의 Mock 모드로 하되, 실제 API 경로가 기본값이어야 한다. 실제 연동 E2E는 이후 P2-INT에서 한다.

## 목표
사용자가 사진을 올리고, 생성 진행 상태를 보고, 결과 3D 오브젝트를 360° 회전 미리보기로 확인하고, 만든 오브젝트 목록을 다시 열 수 있는 웹 화면을 만든다.

## 수정 가능 경로
- `web/**`
- `engine/**` (아래 "엔진 미리보기 API" 범위만): 기존 편집 동작과 테스트를 유지하고, React 의존성을 넣지 않는다.
- 스크린샷·로그: `D:\Side_project\PocketVerse\.data\phase2\web\`
- 그 외 경로는 수정 금지

## 기술 스택
- React + TypeScript + Vite + Tailwind CSS + shadcn/ui + Zustand (ARCHITECTURE §1). 설치한 버전을 보고서에 적는다.
- 엔진은 `"@pocketverse/engine": "file:../engine"`으로 참조한다. 엔진 소스를 `web/`에 복사하지 않는다.
- PlayCanvas는 엔진의 `2.24.3` 고정을 따른다.

## 화면 (UI 문구는 한국어)
- **디자인:** PRD 키워드(Cozy, Playful, Creative, Minimal, Immersive, Modern Dark UI)를 따른다. 관리자 대시보드처럼 보이지 않게 한다. 로딩·빈 화면·오류·진행 상태를 각각 설계한다.

1. **생성 (`/`):**
   - 끌어다 놓기와 파일 선택을 지원하고, 업로드 전에 사진 미리보기를 보여 준다(G1).
   - 형식·크기·해상도는 서버와 같은 기준으로 먼저 확인하지만, 최종 판단은 서버가 한다.
   - 입력 종류: "사진"(`real`, 기본값)과 "렌더·일러스트"(`synthetic`)를 고르게 하고, 짧은 설명을 붙인다.
   - 품질: low / medium(기본) / high / ultra. 품질별 예상 파일 크기는 2.2 / 4.5 / 8.9 / 17.8 MB다.
   - "생성 시간은 품질과 거의 관계없이 약 1분"이라는 안내를 넣는다(Phase 1 실측).
   - 이름과 seed는 선택 입력이다.
2. **진행 (`/jobs/:jobId`):**
   - 대기·전처리·인코딩·샘플링·디코딩·저장 단계 표시(G4), API `progress` 기반 진행 막대, 대기 순서, 경과 시간을 보여 준다.
   - GPU 작업기 상태(`/system/gpu`)를 함께 보여 준다. offline이면 "GPU 작업기가 꺼져 있음"과 실행 안내, loading이면 "모델 불러오는 중(약 1~2분)"이다.
   - 대기 중에는 취소할 수 있다.
   - `GET /generations/{id}`를 1.5초 간격으로 확인하고, 끝난 상태가 되면 멈춘다. 새로고침해도 이어서 볼 수 있다.
   - 실패하면 계약 §7의 코드별 한국어 문구를 보여 주고, 다시 시도할 수 있게 한다. 실패를 성공처럼 보이게 하지 않는다(G5).
3. **미리보기 (`/assets/:assetId`):**
   - 엔진 `PocketWorld`에 오브젝트 하나를 놓고 자동 360° 회전으로 보여 준다(G6). 드래그로 직접 돌리면 자동 회전은 멈춘다.
   - 입력 사진(`preview`)을 작게 함께 보여 준다.
   - 메타데이터(Gaussian 수, 파일 크기, 품질, seed, 생성 시간)를 표시한다.
   - 이름 변경(PATCH)과 삭제(확인 후 DELETE)를 지원한다.
   - PLY 로드에 실패하면 오류를 보여 준다. 빈 화면을 성공처럼 두지 않는다.
4. **라이브러리 (`/assets`):** 썸네일 그리드, 빈 화면, 클릭하면 미리보기로 이동한다.

## 엔진 미리보기 API
- 미리보기에 필요한 최소 기능만 엔진에 추가한다. 예: 모든 오브젝트에 카메라 맞추기, 자동 회전 켜기/끄기(사용자 입력 시 멈춤).
- 메서드 이름과 시그니처는 보고서에 제안 형태로 적는다. ARCHITECTURE D7 갱신은 Coordinator가 한다.
- 단위 테스트를 추가하고, 기존 Vitest·Playwright가 통과해야 한다.
- 미리보기 화면을 벗어나면 `destroy()`로 GPU 리소스를 해제해야 한다.

## Mock 모드 (계약 §8)
- `VITE_API_MODE=mock`일 때만 쓰고, 화면에 "MOCK 데이터" 표시를 항상 띄운다.
- 작업 단계 진행, 성공, 실패(`GPU_OOM` 등), 대기열, GPU 작업기 상태를 흉내 낸다.
- 미리보기 PLY는 엔진의 절차적 픽스처를 쓴다. 생성 PLY는 커밋하지 않는다.

## 테스트
- **Vitest:**
  - 작업 상태 폴링 로직(끝난 상태에서 멈추는지)
  - 오류 코드 → 문구 매핑
  - 클라이언트 검증
  - 엔진 미리보기 API
- **Playwright (headed Chrome, GPU 사용), Mock 모드:**
  - 업로드 → 진행 → 미리보기 흐름. 캔버스에 실제 픽셀이 그려지는지 확인한다.
  - 실패 경로에서 한국어 오류가 보이는지
  - MOCK 표시가 보이는지
  - 미리보기 ↔ 라이브러리를 5회 오간 뒤 엔진 리소스가 해제되는지(엔진 `stats` 이벤트 등 근거)
- **스크린샷:** 화면별로 `.data/phase2/web/screenshots/`에 남긴다. 저장소에는 커밋하지 않는다.

## 완료 기준 (증거 포함)
- [ ] 네 화면과 상태별(로딩·빈·오류·진행) UI
- [ ] 엔진 미리보기 API 제안, 테스트 통과
- [ ] Vitest·Playwright 통과 출력, 스크린샷 경로
- [ ] `npm run build`(web, engine) 성공
- [ ] 커밋, AGENTS.md §7 형식의 완료 보고
