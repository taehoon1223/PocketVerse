P5-GPU: 원본 삭제(성공·실패), WORKER_LOST 복구와 lease 확인, 작업기 중단 실검증 (AI Engineer)

# P5-GPU 작업 명세

담당: AI Engineer (Codex). 작업 브랜치는 `main`에서 만든 Orca 워크트리다. 보고는 한국어로 한다.

먼저 읽을 것:
- `AGENTS.md`
- **`docs/phase5/P5-CONTRACT.md` (정본)** §0·§2·§3
- `docs/phase4/P4-CONTRACT.md` §3·§5
- `shared/schemas/generation-job.schema.json` (`WORKER_LOST` 추가됨)
- `gpu_worker/README.md`, `gpu_worker/src/gpu_worker/*`
- `docs/benchmarks/PHASE4_GPU_WORKER.md`

로컬 Supabase 스택과 Compose Redis는 실행 중이다.
- 스택을 시작·중지·초기화하지 않는다.
- 비밀값은 계약 §0의 위치에서 필요한 변수만 이 워크트리의 Git 제외 `.env`로 복사한다.

## 수정 가능 경로
- `gpu_worker/**`
- `ai/**`: 필요한 경우만. 기존 테스트를 유지한다.
- `docs/benchmarks/PHASE5_GPU_WORKER.md` (신규)
- 로그·측정 원본: `D:\Side_project\PocketVerse\.data\phase5\gpu\`
- 그 외 경로는 수정 금지

## 구현
1. **원본 삭제 (계약 §2):**
   - 성공하면 게시한 뒤, 실패하면 실패 정리 중에 `uploads`의 원본을 지운다. 둘 다 최종 상태를 기록하기 전이다.
   - 삭제가 실패해도 작업 결과는 바꾸지 않는다. 로그에는 job ID와 버킷 이름만 쓴다.
   - 요청 스키마가 틀려 키를 계산할 수 없는 경우에는 지우지 않는다. 정리 작업이 처리한다.
2. **상태 불변식 (계약 §3):**
   - `busy`와 `currentJobId`는 RQ가 작업을 `started`로 바꾸기 전에 기록된다.
   - `ready`로 되돌리는 것은 RQ가 작업을 끝낸 뒤다.
   - 두 순서를 테스트로 고정한다. RQ 실행 순서는 rq 3.0.1 소스로 확인하고 출처를 적는다.
3. **재시작 복구 (계약 §3):** lease를 얻은 뒤, 새 작업을 받기 전에 한다.
   - `started`로 남은 작업을 `WORKER_LOST`로 실패 확정한다. meta의 `pocketverse.error`도 기록한다.
   - 그 작업의 원본을 지운다.
   - `{DATA}/gpu-staging/` 아래에 남은 폴더를 지운다.
   - RQ API는 소스로 확인한 공개 API만 쓴다.
4. **lease 확인 (계약 §3):**
   - Storage 업로드 직전에 상태 lease가 유효한지 확인한다.
   - 유효하지 않으면 게시하지 않는다. 그 작업을 `WORKER_LOST`로 실패 처리하고 프로세스를 끝낸다.
   - 하트비트 스레드가 lease를 잃었을 때 지금 어떻게 되는지 먼저 확인하고 보고한다.

## 테스트
- **CPU 테스트 (가짜 저장소·실제 Redis 또는 fakeredis):**
  - 성공·실패(OOM, 타임아웃, 입력 오류) 뒤 원본 삭제 호출
  - 삭제 실패 시 결과 유지
  - 상태 불변식 순서
  - 재시작 복구(started 작업 실패 확정, 원본 삭제, staging 정리)
  - lease 상실 시 게시하지 않음
- **실제 스택 GPU 테스트 (GPU 잠금):**
  - 성공 1건: 끝난 뒤 `uploads`에 그 원본이 없다.
  - 실패 1건(입력 오류 등): 끝난 뒤 원본이 없다.
- **작업기 중단 실검증 (GPU 잠금, 실제 모델):**
  - 실제 작업이 sampling 단계일 때 작업기 프로세스를 강제 종료한다.
  - 대기 작업을 하나 더 넣어 둔다.
  - backend 없이 Redis에서 다음을 기록한다.
    - 상태 키가 사라질 때까지 걸린 시간
    - 작업기를 재시작한 뒤 중단 작업이 `failed`이고 meta 오류가 `WORKER_LOST`인지
    - 그 원본이 지워졌는지
    - `gpu-staging`이 비었는지
    - 대기 작업이 정상 완료되는지
    - 고아 게시 파일이 남았는지(남으면 정리 작업 대상이다)
  - backend 판정(`GET`)은 P5-INT에서 실서비스로 확인한다.
- **기존 테스트:** gpu_worker·ai CPU 전체(Phase 4의 59개)가 통과해야 한다. 실제 스택 GPU 4개와 Phase 1 GPU 4개도 다시 실행한다.

## 완료 기준 (증거 포함)
- [ ] CPU 테스트 통과 출력 (신규 수와 전체 수)
- [ ] 실제 스택 GPU 테스트 출력, 원본 삭제를 보여 주는 Storage 목록
- [ ] 중단 실검증의 시각별 기록, `docs/benchmarks/PHASE5_GPU_WORKER.md`
- [ ] `gpu_worker/README.md` 갱신, 커밋, AGENTS.md §7 형식의 완료 보고

크레딧이 부족해지면 진행 상황을 `task-update --note`로 남기고 멈춘다. 한도 증액 요청 같은 선택지에는 응답하지 않는다.
