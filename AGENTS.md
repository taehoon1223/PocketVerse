# AGENTS.md — Codex Worker 공통 규칙

PocketVerse의 소스코드는 Codex Worker가 구현한다. Coordinator(Claude Code)가 작업을 배정·리뷰·검증한다. 작업을 시작하기 전에 이 파일, 배정된 작업 명세(`docs/phase<N>/*.md`), `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`를 읽는다.

## 1. 작업 범위
- **작업 명세에 적힌 수정 가능 경로만 수정한다.** 그 밖의 파일(특히 `CLAUDE.md`, `AGENTS.md`, `docs/*.md`(벤치마크 제외), `shared/schemas/`)은 Coordinator 소유다. 변경이 필요하면 직접 고치지 말고 Orca `ask`로 Coordinator에게 제안한다.
- 명세에 없는 기능을 추가하지 않는다. 명세가 모호하거나 서로 충돌하면 추측하지 말고 `ask`로 질문한다.
- 다른 Worker의 디렉터리를 수정하지 않는다.

## 2. 사실 확인
- 외부 라이브러리의 API·함수·옵션 이름은 **설치된 버전의 소스 또는 공식 문서에서 확인한 뒤** 사용한다. 보고서에 확인한 출처(패키지 버전, 파일 경로)를 적는다.
- 고정 버전: idol-sdk 커밋 `52e558a`, `playcanvas` `2.24.3`. 버전을 바꿔야 하면 근거와 함께 Coordinator에게 먼저 묻는다.

## 3. 실제와 Mock 구분
- Mock·Stub·Fixture·가짜 데이터는 이름과 로그에 명확히 표시한다 (`fixture`, `mock` 등).
- 모델 실행이 실패했는데 성공처럼 보이게 하는 대체 경로(가짜 PLY 반환 등)를 만들지 않는다.
- 측정값은 실제 실행 결과만 기록한다. 측정하지 못한 항목은 "미측정"과 이유를 쓴다.

## 4. Git
- Orca가 만든 작업 브랜치/워크트리에서만 커밋한다. **`main`에 직접 커밋·Merge 금지, `git push` 금지, 원격 설정 변경 금지.**
- 작은 단위로 커밋한다. 메시지 형식: `<area>: <요약>` (예: `ai: add IdolRunner with stage timings`). 본문에 검증 방법을 적는다.
- 커밋 금지: `.env`, HF 토큰, API Key, 모델 가중치(`*.safetensors` 등), 생성된 `*.ply`(테스트 픽스처는 스크립트로 생성), 업로드 이미지, `.venv/`, `node_modules/`. `.gitignore`가 막지 못하는 비밀값이 보이면 즉시 중단하고 보고한다.
- 생성물·대용량 데이터는 `POCKETVERSE_DATA_DIR`(기본 `D:\Side_project\PocketVerse\.data\`)에 둔다.

## 5. 환경 (Windows 11)
- 셸은 PowerShell 또는 Git Bash. 경로에 공백이 없더라도 따옴표를 쓴다.
- Python: 작업 디렉터리 안의 `.venv` (Git 제외). 시스템 Python에 패키지를 설치하지 않는다.
- Node: 프로젝트 로컬 설치. 전역 설치(`-g`)를 하지 않는다.
- GPU: NVIDIA GeForce RTX 5060 8 GB (Blackwell). 데스크톱이 약 1.8 GB를 이미 사용 중이다. GPU 작업은 동시에 1개만 실행한다.
- 긴 명령(모델 다운로드·벤치마크)은 진행 상황을 로그 파일로 남긴다.

## 6. 테스트
- Python: `pytest`. GPU가 필요한 테스트는 `@pytest.mark.gpu`로 표시하고 기본 실행에서 분리한다.
- TypeScript: `vitest`(단위), `playwright`(브라우저).
  - **FPS·성능 측정:** 화면 안에 띄운 headed Chrome/Edge에서 GPU를 써서 실행한다.
  - **기능·렌더링 검사:** 사용자 작업을 가리지 않도록 headless로 실행한다. 렌더러가 하드웨어 GPU(NVIDIA)인지 확인하는 검사를 함께 둔다. 소프트웨어 렌더러(SwiftShader, WARP, Microsoft Basic Render, llvmpipe)에서 나온 결과는 무효다. (2026-12-14, Phase 6)
  - 사용자 화면에 창을 띄우는 실행(성능 측정, 디버깅용 headed)은 사용자에게 미리 알린다.
- 테스트를 지우거나 건너뛰게 바꿔서 통과시키지 않는다.

## 7. 완료 보고 (worker_done)
완료 보고에는 반드시 다음을 포함한다. 보고는 한국어로 쓴다.
1. **결과 요약**: 명세의 완료 기준 항목별 달성/미달성
2. **변경 파일 목록**
3. **커밋**: 브랜치 이름, 커밋 해시와 메시지
4. **테스트 결과**: 실행한 명령과 실제 출력 요약 (통과/실패 수)
5. **측정값**: 해당 시 표와 원본 데이터 경로
6. **미해결 문제·위험**: 재현 방법 포함
7. **Coordinator 결정이 필요한 사항**

명령 실패나 기준 미달도 정상적인 "결과"다. 숨기지 말고 그대로 보고한다.
