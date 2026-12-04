# Phase 5 SOG 검토

원본 경로는 `D:/Side_project/PocketVerse/.data/phase5/engine/sog/`다. 아래 경로는 이 디렉터리를 기준으로 한다. 변환 입력은 Phase 3의 실제 Medium 5개와 Phase 1의 `food-donut` Low·High·Ultra 각 1개다. `conversion.json`에 모든 PLY의 경로와 검증한 SHA-256, normalization, 시간 및 바이트를 남겼다.

## 설치 및 로더

`@playcanvas/splat-transform` 3.13.1을 프로젝트의 로컬 devDependency로 고정했다. 패키지의 `package.json`과 `LICENSE`에서 MIT를 확인했다. MIT 라이선스와 고정 버전 요건을 충족한다. 설치본의 `README.md`에서 CPU 옵션과 묶음 SOG를, `bin/cli.mjs`에서 CLI 진입점을 확인했다. Windows의 Node 26.13.1에서 CPU 모드를 사용했고 기본 SOG 포맷은 v3다. 측정 시간에는 CLI 프로세스 시작, PLY 읽기, 변환 및 묶음 쓰기가 모두 포함된다.

```powershell
node node_modules/@playcanvas/splat-transform/bin/cli.mjs -g cpu -w '<input.ply>' '<output.sog>'
```

PlayCanvas 2.24.3의 `framework/handlers/loader.js`는 `Asset.file.filename`을 로더의 원래 파일명으로 전달한다. `framework/handlers/gsplat.js`가 등록한 `framework/parsers/sog-bundle.js`는 확장자 `.sog`를 선택하고 묶음의 `meta.json` 및 WebP를 로드한다. 설치본의 묶음 파서는 v2와 v3을 지원한다. Sandbox에서만 `gsplat` 자산 파일명을 `model.sog`로 지정해 엔진과 동일한 unified 렌더 경로로 비교했다. 두 형식에 같은 원본 PLY 메타데이터의 normalization을 적용했다.

## 변환 결과

| 자산 | 품질 | Gaussians | 변환 초 | PLY 바이트 | SOG 바이트 | SOG/PLY |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| fig-explorer | Medium | 65,536 | 1.038 | 4,456,863 | 816,662 | 18.32% |
| food-donut | Medium | 65,536 | 0.812 | 4,456,863 | 797,605 | 17.90% |
| obj-stand-mixer | Medium | 65,536 | 0.864 | 4,456,863 | 803,033 | 18.02% |
| fur-trunk-steamer | Medium | 65,536 | 0.849 | 4,456,863 | 798,189 | 17.91% |
| obj-watering-can | Medium | 65,536 | 0.685 | 4,456,863 | 769,678 | 17.27% |
| food-donut | Low | 32,768 | 0.720 | 2,228,639 | 414,438 | 18.60% |
| food-donut | High | 131,072 | 0.977 | 8,913,312 | 1,539,918 | 17.28% |
| food-donut | Ultra | 262,144 | 1.286 | 17,826,208 | 2,967,979 | 16.65% |

Medium 5개 모두 Windows에서 10초 이내에 변환됐고, 8개 모두 원본의 50% 이하다. 변환 CLI 출력은 `convert.log`에 있다.

## 시각 차이와 첫 프레임

같은 카메라 및 900×600 캔버스에서 한 자산씩 렌더링했다. 나란히 놓은 이미지의 왼쪽은 PLY, 오른쪽은 SOG다. PSNR은 오브젝트 없는 화면에서 RGB 중 한 채널이라도 12 넘게 달라진 픽셀을 두 형식에서 합친 영역에서 계산한다. 이렇게 하면 그대로인 배경이 오차를 희석하지 않는다. 첫 프레임 시간은 같은 Vite HTTP 서버에서 각 형식·자산을 새 브라우저 컨텍스트로 세 번 열고, Resource Timing의 `fetchStart`부터 unified splat `frame:ready` 후 `postrender`까지 측정한다. 원본 표본에는 응답 종료 시간과 전송 바이트 및 정규화 후 Gaussian 중심점의 AABB도 있다.

headed Chrome 158.0.8127.38에서 8개 자산의 PSNR은 42.14–46.58 dB였다. 나란히 놓은 화면에서도 색과 윤곽의 차이가 작았다. 모든 자산에서 PLY와 SOG의 정규화된 바닥 y 좌표 차이는 0.001 mm 미만이었다.

| 자산 | 품질 | 전경 PSNR dB | RGB 절대 오차 평균 (0–255) | PLY 중앙값 ms | SOG 중앙값 ms | 비교 화면 |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| fig-explorer | medium | 45.24 | 0.94 | 158.3 | 150.4 | `compare/1f61e37e-b2b4-4230-b4eb-5c96ce187c54.png` |
| food-donut | medium | 42.14 | 0.94 | 155.4 | 135.3 | `compare/5a8eebfe-a800-45ef-acc5-60a8d0303b7c.png` |
| obj-stand-mixer | medium | 43.99 | 0.99 | 138.6 | 152.3 | `compare/405feb8a-d970-4b2c-a3e5-b7acf82f3830.png` |
| fur-trunk-steamer | medium | 44.89 | 0.89 | 151.3 | 118.3 | `compare/a9aea195-51f7-48ac-8f89-39e7cb52c367.png` |
| obj-watering-can | medium | 42.39 | 1.14 | 144.3 | 154.4 | `compare/71c31ccd-c363-4fbb-874c-ffdb73a508a5.png` |
| food-donut | low | 46.58 | 0.77 | 152.4 | 123.7 | `compare/81470be0-6eaf-4a46-a8dd-acedc5f44a26.png` |
| food-donut | high | 46.10 | 0.80 | 226.9 | 151.8 | `compare/46908311-a943-4494-a913-7db9f3acdbd7.png` |
| food-donut | ultra | 45.07 | 0.85 | 321.9 | 145.6 | `compare/915012ad-e306-43e0-920a-f14671c55c20.png` |

6개는 SOG 중앙값이 더 짧았다. Medium 믹서와 물뿌리개에서는 각각 13.7 ms와 10.1 ms 더 걸려 자산별 로딩 기준은 미달했다. 각 형식·자산의 반복은 3회이며 결과는 Windows 로컬 HTTP 조건에서의 관측이다. 브라우저 원본은 `browser-review.json`, Playwright 출력은 `browser.log`에 있다.

## 1080p 렌더링

실제 Medium SOG 5개를 방·책상·전시장에 기본 순서로 배치했다. RTX 5060에서 headed Chrome 158.0.8127.38, 1920×1080, 60 Hz, 2초 워밍업과 10초 카메라 왕복 조건으로 각 환경을 3회 측정했다.

| 환경·회차 | 평균 FPS | 1% low FPS | GPU p95 ms |
| --- | ---: | ---: | ---: |
| 방 1 | 60.00 | 59.46 | 0.670 |
| 방 2 | 60.00 | 59.35 | 0.679 |
| 방 3 | 60.00 | 59.52 | 0.668 |
| 책상 1 | 60.00 | 59.41 | 0.619 |
| 책상 2 | 60.00 | 59.46 | 0.618 |
| 책상 3 | 60.00 | 59.17 | 0.618 |
| 전시장 1 | 60.00 | 59.35 | 0.640 |
| 전시장 2 | 60.00 | 59.52 | 0.638 |
| 전시장 3 | 60.00 | 59.52 | 0.632 |

유효한 9회가 모두 1% low 55 FPS 이상, GPU p95 10 ms 이하였다. 방 2회차의 첫 시도는 약 1초 간격의 프레임 10개가 있어 표시 스로틀링 기준에 따라 폐기했고, 다음 시도가 통과했다. 원본은 `performance/summary.json`과 `performance/env.*-*-attempt-*.json`이며 장치 전용 메모리는 `vram.csv`의 147개 표본에서 828–1088 MiB였다. PLY의 같은 조건 수치는 엔진 보고서에 있다. [Phase 5 엔진 보고서](PHASE5_ENGINE.md)

## 도입 판정

| 계약 §11 기준 | 판정 |
| --- | --- |
| 라이선스 및 도구 버전 고정 | 통과. MIT, 3.13.1 |
| Windows의 Medium 변환 10초 이내 | 통과. 5개 각 0.685–1.038초 |
| 크기 50% 이하 | 통과. 8개 각 16.65–18.60% |
| 시각 차이가 작음 | 통과. 전경 PSNR 42.14–46.58 dB 및 동일 카메라 비교 이미지 |
| 내려받기부터 첫 프레임까지 PLY 이하 | 미달. Medium 5개 중 2개의 중앙값이 PLY보다 길었다 |
| §7의 프레임·GPU 시간 기준 | 엔진 단독 통과. 1080p 9회. 작업기 상주 SOG 측정은 미측정이며 이번 검토 범위는 로컬 sandbox였다 |

**권고는 도입 보류다.** 현재 계약은 기준을 모두 만족해야 도입을 권고할 수 있다. 파일 크기는 줄었으나 Medium 두 자산의 Windows 로컬 첫 프레임 시간이 늘었다. 이 측정은 원격 네트워크에서 파일 크기 감소가 미치는 영향을 다루지 않았다.
