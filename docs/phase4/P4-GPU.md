P4-GPU: GPU 작업기의 Supabase Storage·DB 연동(요청 v2)과 VRAM 반납 측정 (AI Engineer)

# P4-GPU 작업 명세

담당: AI Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase4/P4-CONTRACT.md` (정본)** §0·§2·§3·§5·§7
- `docs/phase2/P2-CONTRACT.md` §4·§5
- `shared/schemas/generation-job.schema.json`(요청 v2), `asset-metadata.schema.json`
- `gpu_worker/README.md`, `gpu_worker/src/*`
- `docs/benchmarks/PHASE2_GPU_WORKER.md`, `docs/benchmarks/PHASE3_INT_REPORT.md` §4

로컬 Supabase 스택과 마이그레이션은 P4-BACKEND가 만든다. 실제 스택이 필요한 검증은, Coordinator가 병합할 브랜치를 알려 준 뒤에 한다. 그 전에는 저장 계층을 인터페이스로 분리하고 가짜 구현으로 단위 테스트한다. 스택을 시작·중지·초기화하지 않는다.

## 수정 가능 경로
- `gpu_worker/**`
- `ai/**`: 필요한 경우만, 기존 테스트 유지
- `docs/benchmarks/PHASE4_GPU_WORKER.md` (신규)
- 로그·측정 원본: `D:\Side_project\PocketVerse\.data\phase4\gpu\`
- 그 외 경로는 수정 금지

## 구현
1. **요청 v2:** `inputPath`는 없다.
   - `ownerId`·`jobId`·`inputExt`로 업로드 키를 계산하고 Storage에서 내려받는다.
   - 스키마를 통과하지 못하거나 업로드가 없으면 `INPUT_INVALID`다.
2. **결과 게시 (계약 §5):**
   - 처리 순서: 임시 폴더에서 생성 → Storage에 파일 5개 업로드 → `app.assets` 행 삽입(게시) → 임시 폴더 삭제
   - 실패하면 올린 파일을 지운다. 행이 없는 고아 파일과 파일이 없는 행이 남지 않아야 한다.
   - `meta.json`의 `ownerId`는 요청의 값이다.
   - `app.assets`의 목록용 열(`name`, `quality`, `gaussian_count`, `file_size_bytes`, `created_at`)은 메타데이터와 같아야 한다.
3. **비밀값:**
   - 서비스 역할 키와 DB 접속 문자열은 루트 `.env`(Git 제외)에서 읽는다.
   - 로그에 키·토큰·접속 문자열을 출력하지 않는다(테스트로 확인).
4. **클라이언트 선택:**
   - Storage는 HTTP API를, DB는 Postgres 직접 연결을 쓴다. 쓰는 라이브러리와 API 이름은 설치 버전에서 확인하고 출처를 적는다.
   - torch venv에 넣는 의존성은 최소로 한다.
5. **VRAM 반납 (Phase 3 이월):**
   - 작업 종료 시 CUDA 캐시 반납 여부를 측정으로 판단한다.
   - 반납하지 않을 때와 할 때 각각, Medium 생성 3회 뒤 대기 상태의 `nvidia-smi` 전용 VRAM과 다음 작업 시간을 잰다.
   - 결과에 따라 기본값을 정하고, 근거를 보고서에 적는다.
   - 설정으로 끌 수 있게 하려면 환경 변수 이름을 보고서에 제안한다.

## 테스트
- **CPU 단위 테스트(가짜 저장 계층):**
  - 키 계산
  - 잘못된 `ownerId`, `inputExt`, 남은 필드
  - 업로드 일부 실패 시 정리
  - 행 삽입 실패 시 파일 정리
  - 로그 비밀값 노출 없음
- **실제 스택 테스트(병합 후, GPU 잠금 보유):**
  - 서비스 역할로 업로드를 넣고 요청 v2로 enqueue한다.
  - 실제 Idol Medium 생성 → Storage 파일 5개와 DB 행 확인
  - SHA-256이 `meta.json`과 일치하는지 본다.
  - OOM·시간 초과 뒤 같은 PID로 복구되는지 본다(Phase 2와 같은 방식).
- **기존 회귀:** Phase 1·2 CPU 회귀와 GPU 테스트

## 완료 기준 (증거 포함)
- [ ] 요청 v2와 Storage·DB 게시, 실패 시 정리 테스트 통과
- [ ] 실제 스택에서 생성·게시·복구 GPU 테스트 통과
- [ ] VRAM 반납 측정표와 결정 근거
- [ ] `docs/benchmarks/PHASE4_GPU_WORKER.md`, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
