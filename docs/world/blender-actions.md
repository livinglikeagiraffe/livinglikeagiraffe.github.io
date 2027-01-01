# Blender 원본 ZIP 자동 변환 운영

스튜디오 담당자는 [글·사진 편집과 모델 교체](../studio/web-model-guide.md), 제작자는 [원본 규칙](web-model-producer.md)을 사용한다. 이 문서는 서비스를 연결하고 유지하는 개발자용이다. 구조 선택은 [ADR 15](../adr/0015-원본-zip-변환을-비공개-검토와-분리해-실행한다.md)에 기록했다.

## 어디까지 자동인가

관리자가 로그인한 뒤 **웹 모델 교체**로 ZIP을 올리면 검사, 렌더, 웹 파일 생성, 기존 방과 글 연결까지 자동으로 진행한다. 완료 결과는 비공개 검토에 머문다. 두 화면과 행사 연결을 확인하고 **공개하기**를 누르면 기존 공개 이력에 새 모델이 추가된다. **직전 공개본 복원**은 모델을 바꾸고 현재 글, 사진과 대표 이미지를 유지한다.

- Blender 원본은 내장 자산과 전체 정사영 카메라가 있는 파일 1개를 최상위에 둔다. 원본 ZIP은 96 MiB, 내부 파일과 해제된 Blender 블록은 각각 512 MiB, 관람용 GLB는 16 MiB까지 허용한다. 이 규격은 [기존 웹용 ZIP](README.md#웹-모델-zip)과 다르다.
- 고정된 카메라의 Cycles 합성 결과를 WebP 타일로 저장하고 방 선택용 메시를 함께 보낸다. 카메라 방향, 색 관리, 조명, 재질과 그림자는 원본 설정을 따른다. 자동 실행과 드라이버를 끄고 CPU에서 해상도 100%로 현재 프레임을 계산한다. 이동, 확대, 방 및 글 선택이 가능하다. 회전하면서 달라지는 조명과 움직이는 물체는 이 배경에 포함되지 않는다.
- 처음 보이는 전체보기는 긴 변 1280픽셀 이하의 축소 이미지다. 확대용 타일은 무손실을 우선하고 파일 크기 제한에 걸리면 타일 전체와 가장자리 색상 오차를 검사해 45 dB 이상인 단계만 허용한다. 변환기의 `changedPixels`와 `maxChannelError`는 타일 중복 영역을 제외한 실제 렌더와의 비교다. 제작자의 승인 그림과 비교할 때는 같은 프레임, 버전, 카메라와 색 관리가 필요하다.
- 공개본에서 고급 → 원본 편집으로 가구와 광원을 수정하면 같은 ZIP 기준의 이동량·회전각·밝기를 적용해 다시 렌더한다. 같은 방의 동일한 가구 ID에 연결한 글은 새 위치에 맞추고 찾을 수 없는 연결은 기존 방 안의 위치에 둔다. 방이 사라지거나 소속이 모호하면 공개 검토를 중단한다. 제작 원본 ZIP은 제작자나 관리자가 별도로도 보관한다.

## 운영 배포 전의 별도 시험 환경

운영용 `main`을 바꾸지 않고 같은 공개 저장소에서 변환을 시험할 수 있다. [GitHub의 deployment 이벤트](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#deployment)는 지정한 브랜치의 실행 설정을 읽는다. 여기서 GitHub가 만드는 것은 시험 환경의 작업 기록이다. 시험용 코드에는 사이트 배포 명령이 없으며 기존 배포 워크플로의 `main` 조건을 유지한다. 이 이벤트를 받아 배포하는 외부 연동이 있는 저장소에서는 먼저 시험 환경을 제외한다.

1. `studio/blender-preview` 브랜치에 [시험 실행 설정](../../world/blend-zip/staging.yml)을 `.github/workflows/studio-preview.yml`로 두고 변환 코드와 잠금 파일을 함께 검토한다. GitHub 환경 `studio-blender-preview`의 실행 권한은 해당 브랜치로만 제한한다. 검토한 커밋의 전체 SHA를 환경 변수 `BLEND_PREVIEW_SHA`로 기록한다. 코드 변경 후에는 검토를 마친 뒤 양쪽 SHA를 함께 바꾼다.
2. [시험 Worker](../../cloud/staging-worker.mjs)에 별도 `STUDIO` D1, 공개 접근이 꺼진 `FILES` R2, 빌드 결과 `ASSETS`를 연결한다. 모든 경로에서 Worker를 먼저 실행한다. 운영 도메인, 운영용 관리자 키, 운영 D1·R2를 연결하지 않는다. `/studio`에서 시험용 관리자 키로 입장한다. 다른 화면은 시험 접근 쿠키가 있어야 열린다. `TEST_GATE`는 별도의 32바이트 이상 난수로 생성한 Worker 비밀값이다.
3. 시험 환경의 GitHub 비밀값 `BLEND_STUDIO_ORIGIN`에 시험 Worker의 HTTPS 원점만 넣는다. `BLEND_RUNNER_KEY`는 시험 전용으로 새로 만들어 해당 환경과 Worker의 비밀값으로만 보관한다. Worker의 `BLEND_PREVIEW_SHA`도 1번과 동일하게 설정한다.
4. [세분화된 토큰](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)은 소유 조직 `livinglikeagiraffe`, 선택 저장소 `livinglikeagiraffe.github.io` 하나와 [Deployments 읽기·쓰기](https://docs.github.com/en/rest/deployments/deployments#create-a-deployment) 및 기본 메타데이터 읽기로 한정한다. 이 권한은 저장소의 다른 환경에도 작업 기록을 작성할 수 있으므로 만료일을 지정하고 시험 종료 시 폐기한다. [Worker 설정의 비밀값](https://developers.cloudflare.com/workers/configuration/secrets/)에 `BLEND_PREVIEW_TOKEN`으로 보관한다. 시험 환경에는 `BLEND_DISPATCH_TOKEN`을 넣지 않는다. 두 방식이 섞이면 제출을 거부한다.
5. 시험 요청은 `task=studio-bake`, `environment=studio-blender-preview`, `auto_merge=false`, `production_environment=false`, `transient_environment=true`로 고정한다. 공개 기록에는 무작위 작업 번호만 전달한다. `studio-check`는 원본이나 변환 키를 사용하지 않고 실행 환경만 검사한다. 실제 원본 제출을 검증할 때는 관리자 접수 후 모든 창을 닫고 별도 세션에서 다시 로그인한다. 원본 삭제, 두 화면 확인, 시험 공개, 기존 주소와 글 확인, 복원까지 점검한다.

관리자에게 접수 완료가 보이면 파일 저장과 원격 요청이 끝난 상태다. 그때부터 업로드한 기기를 꺼도 된다. GitHub 실행기는 Cloudflare의 인증된 작업 경로에서 R2 원본을 한 번만 내려받는다. 버킷 접근 키는 받지 않는다. Worker가 보낸 `X-Bake-Size`와 실제 수신량을 비교한 뒤 렌더를 시작한다. 결과는 시험 버킷에 저장되고 비공개 검토 단계에 머문다. 토큰 만료나 권한 오류로 새 작업을 보낼 수 없으면 공개본을 유지한다. 재연결할 때는 시험 토큰과 저장소 승인 상태부터 확인한다.

## 운영 GitHub와 Pages 연결

**운영 배포를 승인한 뒤에만** 운영 주소를 연결한다. 이 저장소의 기존 `deploy.yml`은 `main` 푸시 시 운영 배포를 시작하므로 시험을 위해 `main`에 푸시하지 않는다. [변환 워크플로](../../.github/workflows/blender-bake.yml)는 지정된 `deployment` 이벤트만 받으며 사이트를 배포하지 않는다.

1. 승인된 릴리스에 워크플로와 변환 코드가 함께 들어가야 한다. [GitHub 작업 기록](https://docs.github.com/en/rest/deployments/deployments#create-a-deployment)은 `production_environment: false`, `transient_environment: true`로 만든다. 운영 요청은 `deploy`, `build`, `report-build-status`의 성공을 요구한다. GitHub Pages 배포 때 건너뛰는 변환 작업이 자기 실행을 막지 않도록 한다. 배포 작업의 이름이나 구성이 바뀌면 `required_contexts`와 검사를 함께 갱신한다. 허용 대상은 공개 저장소 `livinglikeagiraffe/livinglikeagiraffe.github.io`의 `main`으로 고정한다. 다른 저장소를 사용할 때는 `cloud/blend-zip.mjs`와 워크플로의 저장소 검사, 테스트를 함께 조정한다.
2. Pages의 `STUDIO` D1과 외부 공개가 꺼진 `FILES` R2를 사용한다. 기존 월드와 관리자 로그인이 필요하다. 작업 상태는 D1 월드의 선택 필드로 저장하고 테이블과 초기 데이터는 그대로 둔다. 웹과 Functions는 같은 릴리스로 적용한다. 도메인의 업로드 한도는 입력보다 커야 한다.
3. 다음 값은 실제로 작업하는 한 환경에만 연결한다. 운영용 비밀을 미리보기 브랜치에 상속하지 않는다. Pages와 Actions에 같은 실행 키를 넣고 로그, URL, Git 파일에는 남기지 않는다.

| 설정 위치 | 이름 | 값 |
| --- | --- | --- |
| Pages 비밀 | `BLEND_DISPATCH_TOKEN` | 해당 저장소에만 유효한 만료 기한이 있는 세분화된 GitHub 토큰. Deployments 읽기·쓰기와 기본 메타데이터 읽기만 허용한다. |
| Pages 비밀과 GitHub Actions 비밀 | `BLEND_RUNNER_KEY` | 새로 생성한 32바이트 이상 난수를 16진수 문자열로 인코딩한 값. 교체 시 양쪽을 함께 바꾼다. |
| GitHub Actions 변수 | `BLEND_STUDIO_ORIGIN` | 실행기가 접근할 스튜디오의 HTTPS 원점. 예를 들어 `https://studio.example.org`처럼 경로와 쿼리를 제외한다. |

4. GitHub의 `studio-bake` 환경에 브랜치 `main` 하나만 허용한다. 위 실행 키와 주소를 이 환경에 넣고, 토큰은 동기화할 때만 동일 환경의 비밀로 추가한다. [연결 관리](../../.github/workflows/studio-connection.yml)에서 `main`의 `sync`를 실행하면 운영 Pages의 두 비밀만 갱신한다. 동기화 후 GitHub 환경에서 토큰 사본을 제거하고 기존 Pages 배포를 다시 실행한다. 이후 `check`를 실행하면 운영 Pages가 `studio-check`를 요청한다. 뒤따르는 변환 워크플로의 렌더링 검사까지 확인한다. 이 검사는 별도의 예제 장면을 쓰며 월드와 검토본을 수정하지 않는다. 만료 전에 새 토큰으로 이 절차를 반복한다.
5. 해당 저장소의 Actions 사용과 GitHub 표준 Ubuntu 실행기, 체크아웃 및 Node 설정 액션을 허용한다. 저장소 쓰기 권한과 비밀값을 사용할 수 있는 워크플로 변경 권한을 제한한다. 작업 번호만 전달하고 입력 ZIP이나 결과를 저장소, 공개 로그, 캐시, Actions 아티팩트에 올리지 않는다. **실제 원격 변환 때는 원본이 GitHub 호스팅 실행기로 전송된다.** 외부 처리 권한이 있는 파일만 사용한다.
6. 운영과 격리한 시험 환경부터 확인한다. 승인된 원본으로 원본 수신, 작업 시작, 타일 전송, 두 크기 검토, 테스트 공개와 복원을 확인한다. 진행 중 취소와 재시도, 로그인하지 않은 검토 파일 접근 거절, 사용 중인 원본 보존과 미사용 파일 정리도 점검한다. 새 사이트를 배포하기 전에 기존 `deploy.yml`이 의도하지 않게 동작하지 않는지 확인한다.

[GitHub 요금 규칙](https://docs.github.com/en/billing/concepts/product-billing/github-actions)에 따라 공개 저장소의 표준 Linux 실행기만 사용한다. 저장소의 공개 여부와 기본 브랜치를 확인할 수 없으면 요청을 중단한다. 비공개 저장소나 대형 실행기로 자동 전환하지 않는다. 이 조건은 GitHub 연산 자원에만 해당한다. [Cloudflare Workers 한도](https://developers.cloudflare.com/workers/platform/limits/)와 R2의 보관량 및 요청 비용은 별도로 확인한다. 특히 무료 Workers의 요청당 CPU 한도가 짧으므로 작업 수령과 결과 검증, 기본 모델 전송의 CPU·메모리를 실제 연결 환경에서 측정한다.

## 작업 경계와 복구

- `POST /api/admin/blend-zip`은 세션과 출처, 현재 공개 상태를 확인한다. Pages는 ZIP을 R2의 `bake-source/`에 스트리밍하고 앞뒤 일부만 읽어 내부 구조와 선언 크기를 확인한다. 실제 압축 해제, CRC와 외부 자산 검사는 실행기에서 한다. 진행 상태는 `GET /api/admin/web-model`로 읽고 `DELETE /api/admin/blend-zip/{id}`로 작업을 취소한다.
- `/api/helper/blend-zip/{id}/`의 요청은 관리자 쿠키와 분리한다. 공유 키와 실행마다 생성한 난수의 해시로 수령자를 확인한다. 최초 `claim` 한 번만 ZIP을 내려받는다. `settings`는 편집값만 보낸다. `packing`은 편집할 수 있는 항목을 검증하고 `result`는 완성한 모델을 비공개로 등록한다. 연결 전용 작업은 공개 GLB의 방·가구 식별자와 위치 및 카메라를 대조한 뒤 기존 공개 개정에 원본을 연결하고 종료한다. 재질이나 광원까지 동일한지 판별하는 검사는 아니므로 최초 연결 시 정확한 제작본을 선택한다.
- `GET /api/admin/blend-zip/editor`는 현재 방과 컨트롤, 공개값과 마지막 저장값을 반환한다. 같은 주소로 편집 목록을 POST하면 공개본의 원본만 다시 사용한다. 원본 참조는 서버에서 결정한다. 취소·실패 시 이 원본을 제거하지 않는다. R2는 현재·직전·검토·처리 중인 원본을 보존하며 연결이 끊기고 업로드한 지 4시간 이상 지난 파일만 다음 저장 시 회수한다. `bake-source/`에 기간 만료 규칙을 적용하면 안 된다.
- 실행기는 자격 증명 없이 격리된 일회용 Docker 컨테이너에서 렌더와 포장을 실행한다. 입력과 출력 전용 디렉터리만 연결하며 네트워크와 루트 파일시스템 쓰기를 막는다. 상태를 20초 간격으로 확인한다. 취소된 작업이나 다른 모델의 결과는 거절한다. 처리 중 공개한 글은 완료 시점에 반영한다. 검토 후에 글이 바뀌면 최신 연결을 다시 확인한다.
- 수령 대기 20분, 수령 뒤 185분, Actions 실행 180분, Linux 렌더 145분이 상한이다. 대기 만료는 워크플로 등록, 주소와 키, 실행기 대기열을 점검한다. 렌더 실패는 내장 자료, 방과 가구 ID, 정사영 카메라, 샘플 수와 해상도를 확인한다. 결과 오류가 반복되면 승인된 작은 장면으로 저장소 용량과 실행기 설정을 구분해 점검한다.
- 장애 시 스튜디오에서 작업을 취소한다. 신규 요청을 멈추려면 Pages의 호출 토큰을 해제한다. 검토 중인 모델은 교체 취소, 이미 공개한 모델은 직전 공개본 복원으로 되돌린다. 타일 제공 코드가 없는 버전으로 되돌릴 경우 해당 버전이 읽을 수 있는 공개본부터 복원한다.

## 로컬 개발과 검증

기존 [로컬 월드 준비](../../README.md)와 npm 설치를 마친 다음 격리용 Python 환경을 준비한다. Mac에서는 `sandbox-exec`, Linux 로컬에서는 `bwrap`이 필요하다. 격리할 수 없으면 중단한다. 로컬 서버는 GitHub로 원본을 보내지 않는다. Mac의 렌더 제한은 30분이다.

```sh
python3.13 -m venv .world/blender-venv
export BLEND_ZIP_PYTHON="$PWD/.world/blender-venv/bin/python"
"$BLEND_ZIP_PYTHON" -m pip install --only-binary=:all: bpy==5.3.1 numpy==2.6.0 zstandard==0.26.0
python3 -B world/blend-zip/test_convert.py -v
npm test
npm run build
node tests/blend-zip-browser.mjs "$SOURCE_ZIP"
npm start
```

`SOURCE_ZIP`에는 시험할 비공개 ZIP 경로를 지정한다. 브라우저 검사에는 Chrome이 필요하며 별도 테스트 월드에서 실행한다. 직접 변환을 점검할 때는 비어 있는 전용 폴더에 `input.zip` 한 파일을 두고 `python3 -I -B world/blend-zip/convert.py "$JOB"` 뒤 `node world/blend-zip/pack.mjs "$JOB"`을 실행한다. 원본, 결과, 비밀값과 검증 화면을 커밋하지 않는다.
