P5-WEB: 화면 완성도(로딩·빈 상태·오류), 새 오류 코드, 공유 뷰어 경로, 엔진 지연 로딩, 브라우저 호환 (Frontend Engineer)

# P5-WEB 작업 명세

담당: Frontend Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase5/P5-CONTRACT.md` (정본)** §1·§2·§3·§5·§8·§10
- `docs/phase4/P4-CONTRACT.md` §6
- `docs/PRD.md` §4·§5
- `docs/ARCHITECTURE.md` D7
- `web/README.md`, `web/src/**`, `web/playwright.config.ts`, `web/vite.config.ts`
- `docs/benchmarks/PHASE4_INT_REPORT.md`

backend의 공유 프록시와 새 오류 코드는 P5-BACKEND가 만든다. 엔진의 환경 다듬기와 WebGL2 오류는 P5-ENGINE이 만든다.
- 그 전에는 계약대로 Mock 모드에서 개발하고 테스트한다.
- 실제 API·엔진이 필요한 확인은 Coordinator가 병합할 브랜치를 알려 준 뒤에 한다.
- Supabase 스택은 실행 중이다. 쓰기만 하고 시작·중지·초기화하지 않는다.
- 비밀값은 계약 §0의 위치에서 필요한 변수만 `web/.env.local`로 복사한다.

## 수정 가능 경로
- `web/**`
- 로그·화면 캡처: `D:\Side_project\PocketVerse\.data\phase5\web\`
- 그 외 경로는 수정 금지. `engine/` 변경이 필요하면 `ask`한다.

## 구현
1. **상태 화면 (계약 §10, PRD §5):** 모든 화면에 로딩, 빈 상태, 오류 상태를 따로 설계해 넣는다.
   - 대상 화면: 로그인·가입, 생성, 작업 진행, Asset 상세, 라이브러리, 월드 목록, 에디터, 공유 뷰어
   - 오류 상태에는 다음 행동(다시 시도, 목록으로, 다시 로그인)을 둔다.
   - 시각 방향은 PRD §5다: Cozy, Playful, Modern Dark. 관리자 화면처럼 보이지 않게 한다.
   - Phase 2~4에서 굳힌 동작은 바꾸지 않는다: 진행률, 충돌 안내, 401 복귀, MOCK 표시.
2. **라이브러리 검색 (PRD §4.3):** 라이브러리 화면에 이름 검색을 넣는다. 에디터 패널과 같은 비교 규칙을 쓴다.
3. **오류 코드 (계약 §5):**
   - `SERVICE_UNAVAILABLE`과 `WORKER_LOST` 문구를 넣는다.
   - 모르는 코드는 `INTERNAL` 문구로 보인다.
   - 작업 진행 화면에서 `WORKER_LOST`는 실패로 보이고, '다시 시도'를 줄 수 있어야 한다.
4. **공유 뷰어 (계약 §1):**
   - 공유 응답의 backend 경로 `urls`를 그대로 쓴다. 공유 항목에 `urlsExpireAt`이 없다.
   - 서명 만료에 기대던 코드가 있으면 정리한다.
   - Mock API도 새 형식으로 바꾼다.
5. **업로드 안내 (계약 §2):** 권리 확인 옆에 "원본 사진은 생성이 끝나면 서버에서 삭제돼요"를 넣는다.
6. **엔진 지연 로딩 (계약 §10):**
   - 미리보기, 에디터, 공유 뷰어에서만 엔진을 동적으로 불러온다.
   - 로그인, 라이브러리, 월드 목록 화면은 PlayCanvas 청크를 내려받지 않아야 한다.
   - 청크 크기 한도 조정은 계약 §10의 조건에서만 한다.
7. **3D 표시 불가 (계약 §8):**
   - 엔진 생성이 실패하면 안내 문구를 보인다. 빈 화면이나 끝나지 않는 로딩으로 남기지 않는다.
   - P5-ENGINE의 이름 있는 오류는 병합 뒤에 연결한다. 그 전에는 일반 생성 실패로 처리한다.
8. **브라우저 (계약 §8):**
   - Playwright Mock 스위트를 Chrome, Edge(`channel: msedge`), Firefox 세 프로젝트로 돌린다.
   - FPS 측정 테스트는 Chrome만 둔다.

## 테스트
- **Vitest:** 전체(Phase 4의 47개)와 새 테스트(오류 문구, 공유 경로 처리, 검색, 3D 표시 불가 처리)
- **Mock headed (GPU 잠금):**
  - Phase 4의 14개를 세 브라우저에서 통과시킨다.
  - 새 상태 화면은 화면 캡처를 남긴다(빈 라이브러리, 서버 연결 실패, `WORKER_LOST`, 3D 표시 불가 등).
- **지연 로딩:** 로그인·라이브러리·월드 목록 화면에서 PlayCanvas 청크 요청이 없음을 네트워크 기록으로 보인다.
- **빌드:** `npm run build` 출력에 남은 경고를 그대로 보고한다.

## 완료 기준 (증거 포함)
- [ ] Vitest 통과 출력 (신규 수와 전체 수)
- [ ] Mock headed 세 브라우저 통과 출력, 상태 화면 캡처 목록
- [ ] 지연 로딩 네트워크 기록, 빌드 출력과 청크 크기 표
- [ ] `web/README.md` 갱신, 커밋, AGENTS.md §7 형식의 완료 보고

실제 API·엔진과 연결하는 확인은 Coordinator가 병합 브랜치를 알려 준 뒤에 한다. 그 뒤 P5-INT를 이어서 맡을 수 있다.

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
