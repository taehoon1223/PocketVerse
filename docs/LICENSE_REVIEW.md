# PocketVerse 라이선스 검토

- 검토일: 2026-12-02 (Coordinator)
- 근거: 각 저장소 `LICENSE`/`package.json`/`pyproject.toml` 직접 확인, Hugging Face 공개 API(`/api/models/<repo>`)의 `license`·`gated` 필드 확인
- 결론 요약: **코드 의존성은 모두 Apache-2.0/MIT로 사용 가능**. 모델 가중치 중 **DINOv3(맞춤 라이선스, 수동 승인)** 와 **FLUX.2-dev(비상업 라이선스)** 가 제약이다. FLUX.2-dev는 Apache-2.0인 FLUX.2-klein-4B VAE로 대체한다. **공개 서비스 배포 전 DINOv3 라이선스 법적 검토가 필요**하며, 그 전까지 PocketVerse는 로컬 연구·개발 용도로 제한한다.

## 1. 소스코드 의존성

| 구성요소 | 확인 버전/커밋 | 라이선스 | 사용 방식 | 의무 |
|---|---|---|---|---|
| speridlabs/idol-sdk | `52e558a` (2026-11-26) | Apache-2.0 | pip 의존성(git 커밋 고정), 수정 시 래퍼에서 처리 | LICENSE·NOTICE 보존, 변경 사항 표시 |
| playcanvas/engine (`playcanvas` npm) | `2.24.3` (npm latest) | MIT | npm 의존성 | 저작권 고지 보존 |
| playcanvas/splat-transform (`@playcanvas/splat-transform` npm) | `3.13.1` (Phase 5 P5-ENGINE이 설치본 `package.json`·`LICENSE` 확인) | MIT | 엔진 개발 의존성. SOG 검토 하네스에서만 쓴다. 도입은 보류(ARCHITECTURE D8) | 저작권 고지 보존 |
| playcanvas/supersplat | `3.10.0` | MIT | **참고 전용**. 코드 복사 금지, 설계만 참고 | 코드 일부를 가져올 경우 고지 필수 |
| idol-cuda (`demo/fast/`) | - | Apache-2.0 (README 기재) | 사용 안 함 (Phase 5에서 검토 가능) | - |

> SuperSplat은 MIT라 법적으로 복사가 가능하지만, 프로젝트 방침상 PocketVerse 에디터는 독립 구현한다. 부득이 코드를 차용하면 해당 파일 상단에 출처와 MIT 고지를 남긴다.

## 2. 모델 가중치

| 모델 | HF 저장소 | 라이선스 | 게이트 | 판단 |
|---|---|---|---|---|
| Idol DiT/Decoder/BiRefNet 가중치 | `speridlabs/idol` | Apache-2.0 | 없음 | 사용 가능 |
| BiRefNet (원본) | `ZhengPeng7/BiRefNet` | MIT | 없음 | Idol 가중치 파일에 포함되어 배포됨 |
| DINOv3 ViT-H+/16 | `facebook/dinov3-vith16plus-pretrain-lvd1689m` | `other` – DINOv3 License (https://ai.meta.com/resources/models-and-libraries/dinov3-license) | **manual** (Meta 수동 승인) | 로컬 개발 사용 가능. **공개 서비스 전 약관 법적 검토 필수** |
| FLUX.2 VAE (Idol 기본값) | `black-forest-labs/FLUX.2-dev` | `other` – FLUX Non-Commercial License | auto | **사용하지 않음** (비상업 제한) |
| FLUX.2 VAE (대체) | `black-forest-labs/FLUX.2-klein-4B` (`vae/` 하위) | Apache-2.0 | 없음 | **기본 채택** |

### FLUX.2 VAE 대체 근거와 검증 의무
- Idol README는 `image_encoders={"flux2_vae": "/models/FLUX.2-klein-4B"}` 형태로 "같은 autoencoder를 `vae/`에 가진 임의의 FLUX.2 저장소"를 쓸 수 있다고 명시한다.
- 파일 비교: FLUX.2-dev `vae/diffusion_pytorch_model.safetensors` 336,213,556 B(fp32), klein-4B 168,120,878 B(bf16 추정). Idol은 VAE를 bf16으로 캐스팅해 로드하므로 동일 가중치라면 결과가 같아야 한다.
- **Phase 1 AI Worker 의무**: klein-4B VAE로 정상 생성되는지 확인한다. 가능하면(사용자가 FLUX.2-dev 비상업 약관에 로컬 연구 목적으로 동의한 경우에 한해) 동일 입력·시드로 두 VAE의 인코딩 결과 차이를 측정해 문서화한다. 동의가 없으면 비교를 생략하고 "미검증"으로 기록한다.

## 3. 사용자 데이터·생성물
- 업로드 이미지의 저작권은 사용자에게 있다. 서비스 약관(Phase 4)에서 업로드 권한 보증 문구를 둔다.
- 생성 PLY는 사용자 소유로 취급하되, 모델 라이선스 조건(특히 DINOv3)이 생성물 사용에 미치는 영향은 공개 배포 전에 재검토한다.
- 테스트용 예시 이미지(`idol-sdk/demo/examples/*.webp`)는 저장소 라이선스 범위가 명확하지 않다. 그래서 **PocketVerse 저장소에 커밋하지 않고** 로컬 벤치마크 입력으로만 사용한다. 그 이미지로 생성한 PLY의 렌더 스크린샷과 전처리 입력(`_input.png`)도 같은 규칙을 따라 `.data`에만 둔다. 저장소의 스크린샷은 절차적 픽스처나 사용자가 권리를 가진 사진으로만 만든다. (2026-12-03: P1-INT 비교 PNG 6장을 푸시 전에 기록에서 제외)
- README 화면(`docs/images/demo-*.png`, 2026-12-14)의 입력은 Coordinator가 코드로 렌더링한 물체 이미지 3장이다(머그컵, 선인장 화분, 장난감 로켓). 실제 사진이나 다른 사람의 이미지, 캐릭터는 쓰지 않았다.
  - 로컬 실제 서비스에서 '렌더·일러스트' 모드로 생성한 뒤 화면을 캡처했다.
  - 생성 PLY는 저장소에 넣지 않고 화면 캡처만 둔다.
  - 데모 환경에 사용자가 올린 캐릭터 상품·실존 인물 이미지는 권리 문제로 README에 쓰지 않았다.

## 4. 사용자 조치가 필요한 항목
1. **DINOv3 접근 요청**: https://huggingface.co/facebook/dinov3-vith16plus-pretrain-lvd1689m 에서 약관 동의 및 접근 요청 (2026-12-02 확인 시 현재 계정은 미승인 상태). 승인 전에는 실제 Idol 추론 불가.
2. (선택) FLUX.2-dev VAE 동등성 비교를 원하면 FLUX.2-dev 비상업 약관 동의.
3. 공개 서비스 전환 시 DINOv3 License 법률 검토.

## 5. 이 저장소의 라이선스와 공개 (2026-12-08 사용자 결정)
- **결정:** 저장소를 공개하고, 이 저장소에서 작성한 코드는 MIT License(루트 `LICENSE`)로 배포한다.
- **적용 범위:** MIT는 이 저장소의 코드에만 적용된다.
  - 의존성과 모델 가중치는 1·2절의 각 라이선스를 따른다.
  - 가중치는 저장소에 넣지 않고, 실행하는 사람이 Hugging Face에서 받는다.
  - `supabase/`의 Compose 설정은 Supabase self-hosting Docker(Apache-2.0)를 고쳐 쓴 것이다. 그래서 `supabase/LICENSE`와 `supabase/README.md`의 출처·변경 표시를 유지한다.
- **저장소 공개와 서비스 공개는 별개다.** 다른 사람이 접속해 쓰는 서비스로 운영하려면 여전히 DINOv3 License 법률 검토(4절 3항)가 먼저다.
- **공개 전 점검 결과 (main 전체 기록, 2026-12-08):**
  - `.env`의 Supabase 비밀값 5종과 Hugging Face 토큰 값: 0건
  - 토큰 형태 패턴(hf_, sk-, ghp_, AKIA, 개인키, JWT): 0건
  - 1 MB를 넘는 파일, 모델·PLY·SOG 파일, `idol-sdk` 예시 이미지: 0건
  - PNG는 `docs/benchmarks/data/engine/`의 절차적 픽스처 렌더 3장뿐이며, 눈으로 확인했다.
- **공개 방식 (사용자 결정):**
  - 커밋 작성자 이메일을 GitHub noreply 주소로 바꿔 기록을 다시 쓴다.
  - Phase 1 이전 신원이 남은 옛 커밋이 기존 GitHub 저장소에 해시로 남아 있다. 그래서 기존 저장소는 이름을 바꿔 비공개로 보관하고, 같은 이름의 새 공개 저장소에 현재 main만 올린다.
  - 두 작업 모두 Phase 6이 끝난 뒤에 한다.
- **공개 완료 (2026-12-14):**
  - main의 커밋 142개에서 작성자와 커미터 이메일을 noreply로 바꿨다. 파일 내용, 메시지, 날짜는 그대로다.
  - 다시 쓴 기록을 점검했다. 비밀값, 토큰 패턴, 개인 이메일, 옛 회사 도메인 모두 0건이었다.
  - 기존 저장소는 `PocketVerse-archive`(비공개)로 이름을 바꿨다. 새 공개 저장소 `PocketVerse`에는 main만 올렸다.

## 6. 금지 사항
- 모델 가중치, HF 토큰, API Key를 Git에 커밋하지 않는다 (`.gitignore`로 차단).
- 회사 소스코드·내부 데이터를 포함하지 않는다.
- 각 의존성의 LICENSE/저작권 고지를 제거하지 않는다.
