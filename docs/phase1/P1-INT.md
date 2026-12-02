P1-INT: 실제 Idol PLY 5개 월드 통합 검증과 GPU 프레임 시간 기반 성능 재측정 (3D Engine Engineer)

# P1-INT 작업 명세

담당: 3D Engine Engineer (Codex). 선행: P1-AI(실제 PLY 5개와 manifest), P1-ENGINE(`e3fb394`까지 승인). 보고는 한국어로 한다.

## 목표
P1-AI가 RTX 5060에서 생성한 **실제 Idol PLY 5개**를 엔진 sandbox 한 월드에 배치해 Phase 1 종료 기준(렌더링, 5개 동시 표시, 선택·이동·회전·크기, 저장/복원)을 실제 데이터로 증명한다. 다음 두 가지도 확정한다.
- 실제 Idol 출력의 **의미상 정면·피벗**
- 올바른 지표로 잰 **5개 배치 품질 상한**

## 수정 가능 경로
- `engine/**` (작업 브랜치는 기존 `taehoon1223/phase1-engine`. Coordinator가 `integration/phase1`로 병합한다)
- `docs/benchmarks/PHASE1_INT_REPORT.md`, `docs/benchmarks/data/int/**` (작은 JSON, 스크린샷 PNG 6장 이내)
- 로그·원본: `D:\Side_project\PocketVerse\.data\phase1\int\`
- `ai/`, `shared/schemas/`, 그 외 `docs/*.md`는 수정 금지

## 입력
- `D:\Side_project\PocketVerse\.data\phase1\ai\outputs\p1-int-manifest.json`: 항목마다 입력 파일, 모드, 품질, PLY·meta.json 절대 경로, gaussianCount, sha256
- 각 `meta.json`(`shared/schemas/asset-metadata.schema.json`)의 `normalization`, `bounds`. 같은 폴더의 `<name>_input.png`(모델이 본 입력), `<name>_camera.json`(예측 입력 카메라: yaw, pitch(rad), radius, fov(deg))

## 작업
1. **실제 PLY 로드와 원본 불변 확인**: sandbox가 manifest를 읽어 `resolveAsset`으로 `{ url, normalization }`(meta.json 값)을 제공한다. 브라우저가 받은 바이트의 SHA-256이 manifest의 sha256과 같은지 확인한다.
2. **의미상 정면 확인 (DATA_MODEL §1, R6 잔여)**
   - 각 오브젝트를 identity 변환으로 +Z 카메라에서 렌더링하고 `_input.png`와 나란히 비교한다. `_camera.json`의 yaw/pitch가 PocketVerse 좌표계에서 어느 방향인지도 Idol 소스로 확인한다(`idol/camera.py`, 커밋 `52e558a`).
   - 결론: 입력 사진의 시점이 +Z 정면과 일치하는가. 불일치하면 필요한 보정 회전과 그 적용 위치(meta.json `normalization.rotation` 생성 규칙 vs 엔진 상수)를 제안한다. 어느 쪽이든 근거 스크린샷을 남긴다. 수정은 엔진 쪽에만 하고, AI 쪽 변경이 필요하면 `ask`로 Coordinator에게 알린다.
3. **피벗**: 5개 모두 바닥(y=0)에 놓이는지 화면과 수치로 확인한다(바닥 중앙 피벗).
4. **편집 기능 (Playwright, headed)**: 실제 PLY 5개 배치, 각기 클릭 선택, 이동·회전·크기 Gizmo, 복제, 삭제, 저장 → 새로고침 → 복원 시 변환값 일치(허용 오차 1e-4). 콘솔 오류 없음.
5. **성능 재측정 (지표 교정)**
   - P1-ENGINE 2차 측정의 무제한 `requestAnimationFrame` FPS는 GPU 처리 시간이 아니고 드문 지연에 크게 흔들린다. 그래서 **품질 상한 판단에 쓰지 않는다.** 대신 아래 두 지표를 쓴다.
     - (a) **기본 Chrome(vsync 켬, 60 Hz)** 에서 평균 FPS와 1% low
     - (b) **GPU 프레임 시간**: `EXT_disjoint_timer_query_webgl2`(지원 확인됨)로 프레임당 GPU 실행 시간의 평균, p95, p99. disjoint 발생 표본은 버린다.
   - 장면: 실제 PLY 5개 월드, 그리고 비교용으로 픽스처 5개 × 품질 4종. 해상도 1920×1080과 1280×720(DPR 1). 장면당 워밍업 2초 후 10초, 3회 반복해 중앙값을 쓴다.
   - **판단 기준 (5개 배치 권장 상한)**: 1080p에서 (a) 1% low ≥ 55 FPS, 그리고 (b) GPU 프레임 시간 p95 ≤ 10 ms. 두 기준을 모두 만족하는 최고 품질을 권장 상한으로 제안한다.
6. **보고서** `docs/benchmarks/PHASE1_INT_REPORT.md`: Phase 1 종료 기준 체크리스트(IMPLEMENTATION_PLAN.md) 중 엔진·통합 항목의 달성 여부와 증거, 정면·피벗 결론, 성능표와 권장 상한, 미해결 문제.

## GPU 측정 잠금
기존 규칙과 같다. `D:\Side_project\PocketVerse\.data\locks\gpu-benchmark`를 잡고 측정하고, 시작·종료 시 `nvidia-smi`를 기록한다.

## 완료 기준 (증거 포함)
- [ ] 실제 PLY 5개 로드, SHA-256 일치
- [ ] 정면 결론과 비교 스크린샷, 피벗 확인
- [ ] 실제 PLY 5개 편집·저장/복원 Playwright 통과 출력
- [ ] vsync 60 Hz FPS와 GPU 프레임 시간 표, 권장 상한
- [ ] Vitest·Playwright 통과 출력, 커밋, AGENTS.md §7 형식의 완료 보고
