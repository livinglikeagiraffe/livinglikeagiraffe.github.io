# 스튜디오 기능 지도

**운영자용** · [글·사진 편집과 웹 모델 교체 안내](web-model-guide.md) · [제작자에게 보낼 안내](../world/web-model-producer.md)

`/studio`에서 관리자가 하는 일과, 그 일을 맡은 코드의 주인·의존 방향을 적는다. 스튜디오 기능을 더하거나 옮기기 전에 읽는다. 화면 모양과 컴포넌트는 [디자인 시스템](../design-system/README.md), 이 구조를 고른 이유는 [ADR 0012](../adr/0012-스튜디오를-작업-영역과-단일-소유자로-나눈다.md)에 있다.

## 관리자가 하는 일

로그인하면 **공개 화면**에서 방문자가 보는 사이트를 연다. **사용 가이드**는 어느 탭에서나 열 수 있다. 원본 장면과 글을 고치거나 자료를 관리하려면 편집 영역을 선택한다.

| 영역 | 하는 일 | 자주 하는 순서 |
| --- | --- | --- |
| **공개 화면** | 현재 공개된 모델과 행사 글을 방문자와 같은 주소로 확인한다 | 방과 글 확인 → 새로고침 또는 방문자 화면 열기 |
| **고급 → 원본 편집** | 공개한 Blender 모델의 가구와 조명을 조절한다 | 방과 항목 선택 → 저장하고 자동 베이킹 → 두 화면 검토 → 공개하기 |
| **콘텐츠** | 방 카드와 행사 글·사진을 고친다 | 카드나 페이지 선택 → 가운데에서 내용 확인 → 글·사진 발행 |
| **자료실** | 모든 캐릭터가 함께 쓰는 동작·옷·모델을 살펴보고 올린다 | 그림 고르기 → 무대에서 움직임·착용 확인 → 올리기 |

수정한 내용은 초안에 자동 저장된다. [모델과 글의 공개 이력](../adr/0014-모델과-글의-공개-이력을-분리한다.md)은 따로 관리한다.

- **글·사진과 방 카드**는 **콘텐츠**에서 고친다. 공개 모델의 방에 초안의 글과 연결을 표시한다. 편집샵은 기존 빈티지 숍의 연결을 이어받고 출시 파티는 독립된 카드로 편집한다. **행사 페이지** 목록이나 가운데 카드의 **글 읽기**를 눌러 기존 두 행사도 열 수 있다. **원본 글 복원**은 글과 행사 정보를, 각 사진 구역의 **원본 복원**은 그 구역만 되돌린다. 수정한 초안은 가운데에서 보거나 **초안으로 새 창에서 보기**로 확인한다.
- **대표 이미지 지정**으로 행사 목록과 글 첫 화면에 쓸 사진을 고른다. **대표 이미지 교체**로 바꾸거나 **대표 이미지 해제**로 기본 이미지로 되돌린다. 포스터와 소개·현장 사진, 동영상은 그대로 남는다. 내장 행사는 각 행사의 기본 사진을, 일반 행사는 월드 기본 이미지를 사용한다.
- **방 카드**는 맨 위가 첫 방이다. 카드를 끌어 순서를 바꾼 뒤 글과 함께 공개한다. 대표 이미지를 바꿔도 방 순서나 연결은 유지된다.
- **글·사진 발행**에서 바뀐 항목을 확인하고 **글·사진 미리보기**로 현재 공개된 공간에서 읽어 본다. **글·사진 공개하기**를 누르면 저장된 글·사진과 방 카드 변경이 함께 공개된다. **직전 글·사진 복원**도 같은 창에서 한다. 공개 모델과 편집 중인 초안은 유지된다.
- **웹 모델 교체** 창의 **제작자용 안내**에서 규격을 복사하거나 파일로 내려받는다. 압축을 풀지 않고 ZIP 한 개를 올린다. Blender 원본 ZIP은 조명과 그림자를 담은 고정 배경을 만든다. **원본 ZIP을 받았습니다.**가 표시된 뒤에는 창을 닫아도 된다. 다시 열면 진행 단계나 미리보기가 표시된다. **작업 취소**는 진행 중인 원본 작업을 중단한다. 기존 웹용 ZIP은 검사 후 별도 렌더링 없이 미리보기가 열린다. 두 경로 모두 현재 공개된 행사 연결과 데스크톱·모바일 미리보기를 확인한 뒤 공개한다. 창을 닫으면 비공개 검토본이 남고 **교체 취소**는 검토본만 지운다. 검토 중에 글을 공개했다면 교체 창을 다시 열고 최신 연결을 확인한다. **직전 공개본 복원**은 공개된 글·사진을 유지하며 모델을 되돌린다. 편집기가 열리지 않아도 로그인 후 교체와 복원을 할 수 있다.
- **고급 → 원본 편집**에서 공개 중인 공간을 보며 제작 원본 기준의 이동·회전·밝기를 조절한다. 저장한 작업은 창을 닫아도 계속된다. 이전 장면은 복원 전용이다. 원본이 없는 웹용 ZIP은 직접 편집할 수 없다.

**공개 화면**은 같은 사이트의 `/`를 화면 크기에 맞춰 연다. 편집기로 넘어가면 방문자 창을 제거하고 돌아오면 최신 상태를 읽는다. 공개 화면에서는 원본 단축키와 발행을 사용하지 않는다.

**운영 가이드 배포** 시 비공개 PDF의 SHA-256을 `server/studio-guide.mjs`의 판본 값으로 지정한다. PDF는 커밋하거나 정적 경로에 두지 않는다. 로그인 후 **사용 가이드 → 개정판 등록**으로 해당 PDF를 한 번 등록한다. 서버가 파일을 대조해 R2의 `studio-guides/` 또는 로컬 데이터 폴더에 저장한다. 등록 후에는 PDF 열기와 다운로드만 보인다. 가이드에는 키, 초안 주소, 개인정보를 넣지 않는다.

영역은 떠날 때의 선택을 기억한다. 콘텐츠를 고치고 장면으로 돌아오면 고르던 가구와 시점이 그대로다. 장면의 목록은 한 번에 한 단계만 보여준다. 방을 고르기 전에는 방, 고른 뒤에는 그 방에 있는 것이다. Esc와 빈 곳 누르기는 한 단계씩 나온다(가구 → 방 → 월드).

### 무엇을 어디에 보여주는가

| 정도 | 두는 곳 | 예 |
| --- | --- | --- |
| 항상 필요 | 상단 막대, 목록, 캔버스 | 영역, 저장 상태, 되돌리기, 발행, 방 그림 |
| 고른 것에만 필요 | 오른쪽 속성, 고른 것 위 도구 | 위치, 색, 복제 |
| 하던 일에만 필요 | 캔버스 위 조작 안내 막대 | 경로 그리기, 캐릭터 놓기 |
| 가끔 필요 | 접힌 구역, `더보기` | 점토 질감, 파일 정보, 버전 기록 |
| 몰라도 됨 | 표시하지 않거나 보조 줄 하나 | Blender 안의 이름, 굽기 작업 번호 |

## 기능과 주인

상태마다 주인은 하나다. 다른 곳은 읽거나 명령을 부른다. 경로는 `web/studio/` 기준이다.

| 상태·규칙 | 주인 | 바꾸는 방법 |
| --- | --- | --- |
| 초안: 기록·되돌리기·미리 보이는 값·자동 저장 | `draft.js` (`history.js`, `autosave.js`) | `commands/*`가 `change`·`preview`를 부른다 |
| 배치 데이터의 편집 규칙 | `edit-ops.js` (화면을 모르는 순수 함수) | 같은 파일에 함수를 더한다 |
| 열린 영역, 영역마다의 선택, 접힘, 검색어, 자료실에서 입혀 보는 옷 | `view-state.js` | `select`, `open`, `set`, `fold` |
| 캔버스를 눌렀을 때의 뜻 | `modes.js` (한 번에 하나만 켜진다) | 맡은 `commands/*`가 `own`으로 등록하고 `enter`로 켠다 |
| 개체 종류의 이름·아이콘·상위 범위·영역 | `entities.js`의 `entityTypes` | 표에 항목을 더한다 |
| 3D 장면에 그려진 것 | `stage.js` (`canvas.js`, `clay-layer.js`, `route-guide.js`, `route-terrain.js`, `selection-preview.js`) | `show(layout)`, `follow(view)` |
| 방 바닥의 높이 | `stage.floorHeight` (방의 형상에서 재는 `shared/route-terrain.mjs`의 `floorAt`) | 놓기·옮기기·높이는 `ctx.landing`, `ctx.lift`를 쓴다. 방 바닥은 0이 아닐 수 있다(옥상은 4.5m) |
| 자료실의 무대와 동작 그림 | `characters/showroom.js`. 월드와 다른 장면이라 초안·조명·선택에 닿지 않는다 | `stage.follow`의 `exhibit` |
| 가구·방·캐릭터 그림 | `selection-preview.js`의 `placedThumbnails`, 옷은 `characters/wardrobe-thumbnails.js`. 멀리 흩어진 가구는 `main-part.js`가 가장 큰 부분을 골라 크게 그린다. 한 번 그린 그림은 `stage.js`가 보관한다 | `stage.*Picture` |
| 방문자가 읽을 카드와 페이지 | `reader-preview.js`가 관람 화면의 `RoomDeck`·`StoryArticle`·`StoryText`를 사용한다 | `shared/room-stories.mjs`가 같은 행사 ID의 원문과 수정본, 방 연결을 합친다 |
| 글 편집과 사진 올리기 | `commands/content.js`에서 처음 고칠 때 내장 글을 초안에 넣는다. `story-upload.js`가 사진의 방향·크기를 맞춰 전송한다 | `web/ds/story/photos.js`가 기존 사진·영상과 업로드한 사진을 합친다. 초안에는 원본 순번과 새 사진의 ID·크기만 기록한다. 대표 이미지는 `article.cover`에 따로 보관한다 |
| 글·사진 발행과 복원 | `story-publication.js`가 변경 목록, 저장된 초안의 미리보기, 공개와 복원을 맡는다 | `server/story-publication.mjs`가 두 서버에서 공개 모델과 초안의 최신 상태를 검사한다 |
| 원본 ZIP 작업 진행과 재접속 | `blend-zip.js`가 서버의 작업 단계를 확인한다. `web-model.js`가 원본 작업 중단, 실패 후 재시도와 미리보기 진입을 맡는다 | 창을 닫으면 진행 확인만 중단한다. 다시 열 때 서버의 최신 작업 또는 검토본을 불러온다 |
| 공개 원본 편집 | `source-editor.js`가 공개 장면을 불러오고 방별 조절값을 보낸다. `server/blend-author.mjs`는 원본과 편집값을 검증한다 | 비공개 작업의 결과를 두 화면에서 확인한 뒤 명시적으로 공개한다 |
| 관리자 사용 가이드 | `guide.js`가 세 영역과 편집기 오류 화면에서 운영 안내와 PDF를 연다 | 모델과 글의 공개·복원 동작과 함께 [운영 안내](web-model-guide.md)와 전달용 PDF를 확인한다 |
| 제작자용 안내 | `web-model-producer.js`의 **전체 복사**와 **파일 내려받기** | [제작자 안내 원문](../world/web-model-producer.md)을 고치면 창과 두 전달 방법에 함께 반영된다 |
| 새로 놓는 자리 | `commands/index.js`의 `landing`(보고 있는 바닥, 없으면 방의 한가운데) | — |
| 끌기·누르기를 명령으로 바꾸기 | `pointer.js` | — |
| 단축키와 조작 방법 도움말 | `shortcuts.js`의 표 하나 | 표에 줄을 더하면 키와 도움말이 함께 바뀐다 |
| 화면 틀과 다시 그리는 시점 | `shell.js` | — |
| 로그인이 살아 있는지 | `web/ui.js`의 `session` | 키를 묻는 화면과 창은 `session.js` |
| 웹 모델 교체, 공개와 복원 | `web-model.js`. `web-zip.js`가 내부 구성을 검사하고 `web-model-upload.js`가 원본 ZIP 전체 또는 웹용 합본과 목록을 전송한다. `web-model-preview.js`가 방과 행사 연결, 두 크기의 관람 화면과 공개 확인을 맡는다 | 편집 초안과 별도인 비공개 검토본을 서버에 저장한다 |
| 원본 장면 공개 전 미리보기와 발행 상태 | `publish.js`의 `states`, 확인 창은 `preview.js` | 표에 상태를 더한다 |
| 발행 도우미 연결 | `helper-link.js`, 문구는 `helper-status.js`, 화면은 `helper-controls.js` | — |
| 굽기 진행률의 글과 막대 | `bake-progress.js`. 발행 창, 도우미 안내, 월드를 처음 여는 카드가 함께 쓴다. 남은 시간은 `server/job-progress.mjs`가 어림한다 | — |
| 버전 기록, Blender 인계 | `versions.js`, `handoff.js` | — |

### 개체별 명령과 화면

| 개체 | 명령 | 속성 | 목록 |
| --- | --- | --- | --- |
| 월드·방 | `commands/world.js` | `inspectors/world.js` | `panels/scene.js` |
| 가구 | `commands/items.js` | `inspectors/item.js` | `panels/scene.js` |
| 캐릭터 자리 | `commands/characters.js` | `inspectors/character.js` | `panels/scene.js` |
| 캐릭터 모습·의상·동작 | `commands/characters.js` | `inspectors/figure.js` | 캐릭터 편집 화면 |
| 경로 | `commands/routes.js` | `inspectors/route.js` | 캐릭터 속성 안 |
| 조명 | `commands/lights.js` | `inspectors/light.js` | `panels/scene.js` |
| 방 카드·행사 페이지 | `commands/content.js` | `inspectors/content.js` | `panels/content.js` |
| 클릭 영역 | `commands/content.js` | `inspectors/content.js` | `panels/scene.js` |
| 캐릭터 모델·동작 파일 | `commands/library.js` | `inspectors/library.js` | `panels/library.js` |

`추가` 창은 `panels/add.js`, 여러 속성 화면이 함께 쓰는 줄은 `inspectors/shared.js`와 `inspectors/motion-rows.js`에 있다. 동작 그림 목록은 `motion-shelf.js` 하나를 자료실과 `동작 고르기` 창이 함께 쓴다.

## 의존 방향

```mermaid
flowchart TD
  index[index.js<br/>조립] --> shell & stage & commands & draft & state[view-state · modes]
  shell[shell.js] --> panels[panels · inspectors]
  panels --> editor([editor: 읽기 값과 명령])
  pointer[pointer.js · shortcuts.js] --> editor
  editor --> commands[commands/*]
  commands --> draft[draft.js]
  commands --> state
  commands --> stage[stage.js]
  draft --> ops[edit-ops.js · shared/*]
  draft -. onShow .-> stage
  stage --> scene[web/scene.js · characters/]
  shell --> reader[reader-preview.js] --> editor
```

- 편집은 한 길로만 흐른다: 화면·키·캔버스 → 명령 → 초안 → 장면과 패널. 장면은 초안을 고치지 않고, 패널은 장면을 직접 고치지 않는다. 명령이 장면을 부르는 것은 화면 이동, 놓을 자리 계산처럼 초안에 남지 않는 일뿐이다.
- 버전 되돌리기(`versions.js`)와 Blender 결과 적용(`handoff.js`)은 이 길을 지나지 않는다. 서버의 초안을 바꾸고 화면을 다시 불러온다.
- 끄는 동안의 값은 `draft.preview`다. 기록과 저장에 남지 않고, 놓을 때 `change` 한 번이 된다.
- 명령끼리는 `library → characters → routes` 한 방향으로만 의존한다. 나머지는 서로 모른다.
- 방문자 화면은 `studio/`를 가져오지 않는다. 둘이 함께 쓰는 코드는 `web/`이나 `shared/`에 둔다. `web/scene.js`가 편집용 장면도 열기 때문에, 장면이 부르는 `studio-display.js`, `studio-floor.js`, `studio-illumination.js`, `studio-marks.js`, `studio-room-focus.js`, `light-guide.js`는 `web/`에 남아 있다. 편집할 때만 내려받는다.

## 기능 사이의 영향

한쪽을 고치면 다른 쪽도 확인할 곳이다.

| 바꾸는 것 | 함께 바뀌는 것 | 처리하는 곳 |
| --- | --- | --- |
| 가구 삭제 | 가구에 붙은 클릭 영역도 지운다 | `edit-ops.js` |
| 가구·방 이동 | 지나가는 캐릭터의 경로를 다시 찾는다 | `draft.planWith` ← `route-terrain.js` |
| 일반 행사 페이지 삭제 | 초안에서 연결된 클릭 영역을 지우고 방 카드와 캐릭터의 연결을 푼다. 알림의 되돌리기로 복구한다. 공개 장면의 연결이 남아 있으면 먼저 그 연결을 해제한 장면을 발행한다 | `edit-ops.js`, `server/story-layout.mjs` |
| 내장 글·사진 수정 | 기록을 삭제하지 않고 기존 주소에 덮어쓴다. 사진을 교체해도 변경하지 않은 영상과 사진의 순서는 유지한다 | `commands/content.js` |
| 글·사진 공개 또는 복원 | 현재 모델과 검토 중인 웹 모델에 최신 공개 내용을 적용한다. 예전 창의 확인 상태를 갱신해야 한다 | `server/story-publication.mjs` |
| 캐릭터 모델 파일 교체 | 파일 안의 동작을 쓰던 캐릭터와 지점이 새 파일의 같은 동작으로 옮겨 간다. 쓰는 중인 모델과 동작은 지울 수 없다 | `commands/library.js` |
| 월드의 점토·동작 기본값 | 따로 바꾸지 않은 모든 개체 | `edit-ops.js`의 `defaults`·`overrides` |
| 편집 저장 | 만들어 둔 공개 전 미리보기가 취소된다 | 서버, 표시는 `publish.js` |
| 고른 것 삭제 | 그것이 있던 방이 선택된다 | `index.js`의 `settleSelection` |
| 선택 변경 | 켜진 조작 방식이 끝난다(캐릭터 편집은 유지) | `index.js`의 `select` |

## 기능을 더할 때

새 개체 종류는 네 곳에 항목을 하나씩 더한다: `entityTypes`, `commands/`, `inspectors/index.js`의 표, 그 영역의 목록. 캔버스를 누르는 뜻이 달라지는 기능은 `modes.js`에 안내 문구를, 맡은 명령에 `own`을 더한다. 조건문으로 종류를 나누기 시작했다면 표에 넣을 것을 빠뜨린 것이다.

순수한 상태는 `tests/studio-state.test.mjs`와 `tests/studio-entities.test.mjs`, 실제 조작은 `tests/browser.mjs`가 확인한다. 브라우저 검사는 `tests/studio-page.mjs`로 목록 줄을 찾는다.
