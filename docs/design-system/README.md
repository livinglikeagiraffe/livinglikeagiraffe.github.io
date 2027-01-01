# 디자인 시스템

관람 화면(`/`, `/events`)과 PC 스튜디오(`/studio`)의 모든 화면 요소는 이 디자인 시스템으로 만든다. 새 화면을 만들거나 기존 화면을 고칠 때는 여기 있는 토큰과 컴포넌트를 먼저 쓰고, 없으면 이 문서의 [확장 절차](#확장-절차)대로 시스템에 더한 뒤 쓴다. 이렇게 정한 이유는 [ADR 0003](../adr/0003-웹-화면을-토큰과-검증되는-컴포넌트로-구성한다.md)에 있다.

## 방향

3D 공간이 주인공이 되도록 화면 요소는 조용하게 둔다. 한글 가독성을 위해 Pretendard Variable 하나만 쓰고 제목은 자간을 좁힌다. 두 화면은 같은 컴포넌트와 역할 토큰을 쓰고 원시 값만 다르다.

| 화면 | 바탕 | 색을 쓰는 곳 |
| --- | --- | --- |
| 관람 | 민트색 3D 공간과 흰 목록·본문, 별도 행사 기록 목록은 회백색 | 제목과 주요 동작은 잉크색, 선택된 행사는 옅은 민트색, 지도 위 조작은 반투명 짙은 바탕 |
| 스튜디오(`body[data-surface='studio']`) | 차가운 회청색 책상 위에 흰 종이 세 장. 장면의 색을 그대로 판단할 수 있다 | **코발트는 누를 것과 지금 고른 것**에만 쓴다. 목록, 장면의 테두리, 캐릭터 경로가 같은 코발트다. 채운 코발트는 화면의 주 동작 하나(발행, 조작 마치기)에만 쓴다. 노랑은 로고와 강조 표시에만 남긴다 |

스튜디오에서 상태를 색만으로 알리지 않는다. 성공·경고·위험 색은 알림과 상태 글에만 쓰고, 나머지 위계는 굵기·크기·간격으로 만든다.

### 스튜디오의 모양

기린과 방은 주황·갈색·초록이 많다. 그래서 도구는 그 색들과 겹치지 않는 코발트를 쓰고, 나머지는 색을 뺀다. 이름보다 **모양이 먼저 보이게** 한다. 방·가구·캐릭터·동작·옷은 실제 모델로 그린 그림으로 고르고, 이름은 그림을 확인하는 데 쓴다.

| 정한 값 | 기준 |
| --- | --- |
| 층 | 책상(`--color-bg`) → 종이(`--color-surface`, 모서리 18) → 칸(`--color-field`, 모서리 8). 종이 사이는 `--desk-gap` 8. 구역은 선이 아니라 간격으로 나눈다 |
| 그림의 바탕 | 목록의 그림은 `--color-picture`, 따로 세운 모델의 무대는 `--color-backdrop-paper`. 캐릭터 편집·자료실·동작 고르기가 같은 무대색이다 |
| 글자 | 읽고 고치는 것 14, 곁에 붙는 설명 13, 개수 12. 제목은 22·18·15이고 굵기와 자간으로 나눈다 |
| 높이 | 컨트롤 28·32·36 |
| 여백 | 종이 안쪽 `--panel-pad` 20(좁은 창 16), 구역 사이 24~32, 줄 사이 8~12 |

레퍼런스는 Mobbin에서 모았다. 그림이 먼저인 자료실은 [Programa](https://mobbin.com/screens/6354535e-7b24-429e-823b-9134ed282dfa)와 [Air](https://mobbin.com/screens/a4c50327-6d47-4315-853e-161f6716ff3e), 책상 위의 종이와 떠 있는 도구는 [Air 캔버스](https://mobbin.com/screens/01fee1a8-90b6-4614-8c1d-ba34d2e91859)와 [FLORA](https://mobbin.com/screens/a0576fe7-faed-42a3-b8dc-0909e5084d19), 쓰면서 보는 미리보기는 [Teachable](https://mobbin.com/screens/644d17c2-2fe2-4c33-8541-b5eaa5a2e424)과 [Intercom](https://mobbin.com/screens/4b61660f-a6f3-471f-93e4-781253a65304), 속성 줄의 밀도는 [Figma](https://mobbin.com/screens/fdc52be9-a37d-44cd-a348-90ac31cb9af9)를 참고했다. 관람 화면의 지도 위 카드는 Tripadvisor, 행사 아카이브는 Notion의 지난 행사 목록이다.

## 구조

| 위치                    | 내용                                                                         |
| ----------------------- | ---------------------------------------------------------------------------- |
| `web/ds/tokens.css`     | 원시 값(`--gray-*` 등)과 역할 토큰(`--color-*`, `--space-*`, `--radius-*` …) |
| `web/ds/base.css`       | 초기화와 요소 기본값, `.sr-only`                                             |
| `web/ds/components.css` | `ui-*` 컴포넌트 스타일                                                       |
| `web/ds/*.js`           | 컴포넌트 팩토리. `index.js`가 공개 API다                                     |
| `web/views/site.css`    | 관람 화면 배치                                                               |
| `web/views/studio.css`  | 스튜디오 배치. 스튜디오 청크에만 실린다                                      |
| `web/style.css`         | CSS 층 순서와 진입점                                                         |
| `web/public/brand/`     | `Brand`와 파비콘·홈 화면 아이콘에 쓰는 기린 로고 이미지                      |

CSS 층 순서는 `reset → tokens → base → components → views`다. 뒤 층이 선택자 우선순위와 상관없이 이기므로 `!important`를 쓰지 않는다.

## 토큰

화면과 컴포넌트는 역할 토큰만 쓴다. 원시 값(`--gray-500`, `#fff` 같은 직접 값)은 `tokens.css` 밖에서 쓰지 않는다.

| 분류      | 토큰                                                                                                                                   | 용도                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 바탕      | `--color-bg`, `--color-surface`, `--color-surface-muted`, `--color-surface-sunken`, `--color-surface-glass`, `--color-surface-inverse` | 페이지, 카드·패널, 입력 바탕, 눌린 영역, 3D 위 반투명 막대, 어두운 도구 막대 |
| 글자      | `--color-text`, `-secondary`, `-tertiary`, `-inverse`                                                                                  | 본문, 설명, 보조 정보, 어두운 바탕 위                                        |
| 선        | `--color-border`, `-subtle`, `-strong`                                                                                                 | 입력 테두리, 패널 구분선, 강조 테두리                                        |
| 선택      | `--color-selected`, `-text`, `-strong`                                                                                                  | 지금 고른 것 하나. 다른 뜻으로 쓰지 않는다                                   |
| 입력      | `--color-field(-hover)`, `--color-field-border(-hover/-focus)`, `--color-focus-halo`, `--shadow-field`                                 | 고칠 수 있는 칸의 바탕과 테두리                                              |
| 동작      | `--color-action(-hover)`                                                                                                               | 화면의 주 동작을 채우는 색                                                   |
| 그림      | `--color-picture`, `--color-backdrop-paper`                                                                                            | 목록 그림의 바탕, 따로 세운 모델의 무대                                      |
| 의미      | `--color-accent(-soft)`, `--color-highlight`, `--color-marked`, `--color-success/warning/danger(-soft)`                                | 선택·완료, 행사 표시·검토 가능, 끌어서 고른 글, 상태                         |
| 글자 크기 | `--text-display`, `-h1`, `-h2`, `-h3`, `-title`, `-lead`, `-body`, `-prose`, `-ui`, `-ui-strong`, `-caption`, `-label`, `-mono`        | `font:` 축약값 하나로 크기·굵기·줄 간격을 함께 지정한다                      |
| 간격      | `--space-0-5`(2px) ~ `--space-20`(80px), `--gutter`                                                                                    | 4px 격자                                                                     |
| 크기      | `--control-xs`~`-xl`(24~48px), `--icon-xs`~`-lg`, `--studio-*`, `--property-label`                                                     | 컨트롤 높이와 아이콘, 스튜디오 틀의 너비, 속성 이름의 너비                   |
| 모서리    | `--radius-xs`(4) ~ `--radius-2xl`(22), `--radius-full`                                                                                 |                                                                              |
| 그림자    | `--shadow-xs`~`-xl`, `--ring-border`, `--ring-focus`                                                                                   | 떠 있는 정도. 포커스는 항상 `--ring-focus`                                   |
| 움직임    | `--ease-out`, `--duration-fast/base/slow`                                                                                              | 동작 줄이기 설정에서 0이 된다                                                |

## 컴포넌트

모든 컴포넌트는 `import { … } from './ds/index.js'`로 가져오고, 옵션 객체 하나를 받아 DOM 요소(또는 고정된 제어 객체)를 돌려준다.

| 컴포넌트                                                                                      | 쓰는 곳                                                                                                                                               | 주요 옵션                                                                                                                |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Button`                                                                                      | 이름이 보이는 모든 동작. `href`를 주면 링크                                                                                                           | `label`, `variant`(primary·secondary·soft·ghost·danger·inverse·link). `soft`는 목록 머리의 추가처럼 주 동작 다음으로 자주 쓰는 하나, `size`(sm·md·lg), `icon`, `iconEnd`, `shortcut`, `wide` |
| `IconButton`                                                                                  | 아이콘만 보이는 동작                                                                                                                                  | `icon`, `label`(필수, 접근성 이름·툴팁)                                                                                  |
| `DragHandle` | 장면 위에서 위아래로 끌어 값 하나를 바꾸는 손잡이. 놓는 자리와 끄는 계산은 화면이 맡고, `show(글)`로 옆에 값을 적는다 | `label`, `icon`, `shortcut`, `onGrab`, `onStep` |
| `ButtonGroup`                                                                                 | 관련 버튼 묶음                                                                                                                                        | `label`, `attached`                                                                                                      |
| `TextInput`, `TextArea`                                                                       | 글 입력. 나갈 때 저장, Enter·Esc 처리, 검증 오류 표시                                                                                                 | `label`, `value`, `validate`, `onCommit`, `appearance: 'title'`(제목처럼 보이는 입력)                                    |
| `NumberInput`, `Slider`                                                                       | 숫자. 슬라이더는 끄는 동안 `onInput`, 놓을 때 `onCommit`. 숫자 칸은 범위 밖 값을 맞추고 빈 값을 되돌리며 알림으로 알린다                                  | `prefix`(X·Y·Z), `min`, `max`, `step`, `format`                                                                          |
| `Select`, `Segmented`, `SwatchPicker`, `Toggle`, `RadioCards`, `ChoiceList`                   | 선택. 5개 이하 짧은 선택은 `Segmented`, 많으면 `Select`, 설명이 필요한 둘 중 하나는 `RadioCards`, 이름과 설명 줄이 있는 항목 목록에서 하나(`multiple` 없이) 또는 여럿을 고르면 `ChoiceList`(행의 `note`는 선택 결과 안내, `thumbnail`은 선택 표시 뒤에 놓는 이미지 공급 함수)        | `options: [{ value, label, group }]`(같은 `group`은 `Select`에서 한 묶음), 작은 선택은 `Segmented.size: 'sm'`, 패널 재구성 뒤 스위치 포커스 유지는 `Toggle.key`      |
| `Field`                                                                                       | 보이는 라벨이 필요한 글 입력(로그인 등)                                                                                                               | `label`, `control`                                                                                                       |
| `FileButton`                                                                                  | 파일 하나를 골라 올리는 버튼. 숨긴 파일 입력을 열고 고른 뒤 비운다                                                                                    | `label`, `accept`(필수), `onFile`, `variant`(`soft` 포함), `size`                                                                     |
| `FileDrop` | 파일 하나를 끌어놓거나 선택하는 영역 | `label`, `description`, `accept`, `onFile`, `onError`, `disabled` |
| `FileList`                                                                                    | 자료실에 올린 파일 목록. 행마다 아이콘·이름·설명 한 줄, 지울 수 있으면 삭제 버튼, 목록에서만 빼는 것이면 `removeIcon: 'close'`. `onSelect`가 있으면 행이 눌림 버튼이 되어 고른 파일의 설정을 엽니다 | `label`, `items: [{ name, icon, detail, removeLabel, removeIcon, onRemove, onSelect, selected }]`, `empty`                           |
| `OrderedList` | 순서가 있는 짧은 편집 목록(동작 목록, 경로 지점). 행이 둘 이상이면 번호와 손잡이가 붙는다. 손잡이를 끌어 다른 자리에 끼워 넣고(Esc 취소), 손잡이에서 ↑·↓로 한 칸씩 옮긴다. 추가 메뉴는 맨 뒤에 더한다. 끌기·개수 제한은 컴포넌트가 맡고, 화면은 `onChange`의 새 값 목록을 저장하거나 연산을 편집 명령으로 보낸다. 항목마다 설정이 여럿이면 `title`과 `children`으로 제목 줄 아래에 속성 행을 둔다 | `label`, `items: [{ value, name, control }]` 또는 `[{ value, name, title, children }]`, `onChange(values, op)`(`op`: `move`·`remove`·`add`), `ordered`(순서가 뜻이 없으면 `false`, 번호와 손잡이가 사라진다), `limit`, `empty`, `add: { label, items: () => [{ label, value }], empty } 또는 { label, choose(accept) }`, `key` |
| `AssetGrid` | 모양을 보고 고르는 것(방, 가구, 캐릭터, 동작, 옷). `mode`가 누를 때의 뜻이다: `pick`은 바로 실행, `open`은 골라서 속성을 열기, `one`은 하나, `many`는 켜고 끄기. 그림은 보일 때 그린다 | `label`, `items: [{ value, label, hint, icon, picture, selected, disabled }]`, `mode`, `size`(sm·md·lg), `shape`(square·portrait·landscape), `key`, `onPick` |
| `Chips` | 아래에 보이는 목록을 한 종류로 좁힌다. 저장하는 설정에는 `Segmented`를 쓴다 | `label`, `options: [{ value, label, count }]`, `value`, `onChange` |
| `Turntable` | 캔버스에 그려진 모델을 끌거나 방향키로 돌리고 휠로 키우는 투명한 판 | `label`, `onOrbit`, `onZoom` |
| `Tabs`, `NavLinks` | 탐색. `Tabs`의 `size: 'lg'`는 도구의 큰 영역을 상단에서 고를 때 쓴다 | `items: [{ id, label, icon, count }]`, `value`, `size`, `onChange` |
| `TreeItem`, `TreeGroup` | 목록의 한 줄과, 접을 수 있는 이름 붙은 묶음. 펼칠 것이 없는 평평한 목록은 `flat`. 아이콘 자리에 그림(`picture`)이나 그 줄이 뜻하는 색(`swatch`)을 둘 수 있다 | `label`, `key`, `icon`, `picture`, `swatch`, `meta`, `depth`, `selected`, `expanded`, `muted`, `flat`, `onSelect` · `count`, `open`, `onToggle` |
| `Breadcrumbs`                                                                                 | 선택 대상이 속한 범위(월드 › 방 › 가구). 마지막 항목이 현재 대상이고, 앞 항목은 그 범위를 연다                                                        | `label`, `items: [{ label, icon, onSelect }]`                                                                            |
| `DevicePreview` | 같은 사이트의 실제 화면을 데스크톱(1280×800) 또는 모바일(390×844) 크기로 열고, 화면 비율을 유지한 채 주어진 칸에 맞춘다 | `label`, `src`, `device`(desktop·mobile 또는 공개 화면을 실측 크기로 채우는 fluid). 고정 크기 미리보기는 `sent(event)`로 보낸 창과 출처를 확인하고 닫을 때 `dispose()`를 부른다 |
| `ObjectPreview`                                                                              | 선택 모델의 단독 보기. 공통 속성 패널은 480×336 캔버스로 그린다. 드래그·방향키로 시점을 회전. `size: 'stage'`는 캐릭터 만들기처럼 넓은 영역을 채우는 세로 무대. 캐릭터 편집 중에는 월드 렌더 패스를 무대 카메라로 전환하고, 작은 속성 보기는 별도 썸네일로 갱신한다                                                                                                                       | `label`, `onOrbit(yaw, pitch)`(라디안 증분), `size`(panel·stage)                                                                                                                  |
| `PanelHeader`, `PanelSection`, `PropertyRow`, `PanelNote`, `PanelList` | 속성 패널은 항상 이 순서로 구성. 가끔 쓰는 구역은 `PanelSection`의 `onToggle`로 접고 `summary`에 안에 든 것을 적는다. 설명은 `PanelNote` 한 문장, 읽기만 하는 이름은 `PanelList`                                                                                                                       | `PropertyRow`의 `override: { from, onReset, subject }` — 넓은 범위에서 이어받은 값을 덮어쓴 행. `stack` 행은 되돌리기를 라벨 줄에 둔다                           |
| `Toolbar`, `ToolbarDivider`                                                                   | `floating`(3D 위), `inverse`(선택 도구), `bar`                                                                                                        |                                                                                                                          |
| `ModeBar` | 장면을 누르는 뜻이 달라진 동안 장면 위에 보이는 안내와 나가는 버튼. 주 동작은 많아야 하나 | `title`, `hint`, `actions` |
| `confirmDialog(…)` | 되돌릴 수 없는 일 앞의 확인. 되돌릴 수 있으면 묻지 않고 알림의 되돌리기를 준다 | `title`, `message`, `action`(하는 일의 이름), `danger`. 누르면 `true`를 돌려준다 |
| `Popover`, `Menu`, `Dialog`                                                                   | 떠 있는 창. `Dialog`는 단계별로 `setSize`로 너비를 바꾼다. 취소할 수 없는 요청을 보낸 뒤 응답을 기다리는 동안만 `setDismissible(false)`로 닫기를 막는다                                                                                | `Menu`는 목록 하나면 `items`, 여러 종류를 추가하면 `sections: [{ heading, items }]`. 항목은 `hint`, `disabled`를 받는다  |
| `Badge`, `StatusText`, `Callout`, `Steps`, `EmptyState`, `Spinner`, `Kbd`, `ColorDot` | 상태와 안내                                                                                                                                           | `tone`(neutral·accent·success·warning·danger·highlight)                                                                  |
| `GrowthBar` | 몇 분 걸리는 일의 진행률. 로고의 기린 목이 끝까지 자란다. 남은 시간 같은 글은 화면이 곁에 적는다 | `label`, `percent`(모르면 빼면 시작 자리에서 기다린다) |
| `toast(message, { action, tone })`                                                            | 짧은 알림. 화면은 알림 요소를 직접 만들지 않는다                                                                                                      | 화면 아래에 떠 있는 도구 막대가 있으면 그 화면의 `body`에 `--toast-offset`을 주어 알림을 막대 위로 올린다                |
| `Pin`, `Brand`, `Icon`, `navigationCursor`                                                                        | 3D 위 표시(`tone: 'place' \| 'event'`, 공개 화면은 반투명 방 라벨과 작은 원형 포인터 사용), 로고, 관람 포인터, 아이콘(기록은 `history`, 이름 붙인 버전은 `bookmark`, 끌어 옮기는 손잡이는 `grip`)                                                                                                  |                                                                                                                          |

## 화면에서 쓰는 규칙

- 클릭할 수 있는 것, 입력하는 것, 상태를 알리는 것은 모두 컴포넌트로 만든다. `el('button')`이나 `el('input')`을 화면에서 직접 만들지 않는다. `el()`은 제목·문단·목록 같은 문서 구조에만 쓴다.
- 화면 CSS는 컴포넌트의 위치·간격·격자 배치만 정한다. `.ui-*` 선택자로 색·크기·모서리를 바꾸지 않는다. 컴포넌트에 `className`을 넘길 수 있지만 `ui-`로 시작하는 이름은 거부된다.
- 화면 전용 클래스는 `블록__요소` 형태로 화면 이름을 앞에 붙인다(`place-card__title`, `studio-list__body`).
- 역할이 같으면 같은 컴포넌트를 쓴다. 화면의 주 동작은 하나만 `primary`, 파괴적 동작은 `danger`, 3D 위 막대는 `Toolbar floating`이다.
- 아이콘만 있는 버튼은 `IconButton`으로 만들고 `label`에 동작을 적는다. 그 이름이 툴팁과 스크린 리더 이름이 된다.
- 다시 그려지는 패널의 입력에는 `key`를 준다. `renderKeepingFocus()`가 포커스와 커서를 되돌린다. 단추는 이름으로 찾으므로 `key`가 필요 없고, `Popover`는 이 함수로 다시 그린다. 다시 그려도 남아야 하는 화면 상태(열린 접힘, 입력 중인 외부 주소)는 DOM이 아니라 화면 상태 변수에 둔다.
- 값을 넓은 범위에서 이어받는 항목(Blender 원본 조명, 모델 원본 재질, 이후 월드 기본값)은 덮어썼을 때 `PropertyRow`에 `override`를 넘긴다. 행 이름 앞에 점이 붙고 원래 값으로 되돌리는 버튼이 붙는다. 이어받는 중이면 아무것도 넘기지 않는다. 편집기마다 덮어쓰기 표시를 따로 만들지 않는다.
- 팝오버·메뉴는 `Popover`·`Menu`로 만든다. 바깥 클릭과 Esc는 오버레이 중재자가 처리하므로 화면에서 `document`에 닫기 이벤트를 걸지 않는다.

## 설계 의도

| 패턴                       | 위치                                                   | 이유                                                                                                                                               |
| -------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facade                     | `ds/index.js`                                          | 화면은 공개 API에만 의존한다. 내부 파일을 바꿔도 화면이 깨지지 않는다                                                                              |
| Factory + 닫힌 옵션 스키마 | `ds/contract.js`의 `options()`·`is`                    | 오타 옵션, 없는 variant, 이름 없는 아이콘 버튼을 만들 때 `DesignSystemError`를 던진다                                                              |
| Flyweight                  | `ds/icon.js`                                           | 아이콘마다 SVG 원형을 한 번 만들고 복제한다. 등록되지 않은 이름은 거부한다                                                                         |
| Singleton                  | `ds/feedback.js`의 `toast`                             | 페이지에 알림 영역이 하나만 있다                                                                                                                   |
| Mediator                   | `ds/overlay.js`의 `overlays`                           | 열린 팝오버를 쌓아 두고 바깥 클릭·Esc를 한곳에서 닫는다                                                                                            |
| Registry                   | `studio/entities.js`의 `entityTypes`                   | 목록·범위 경로·선택 확인에 쓰는 찾기·이름·아이콘·상위 범위를 개체 종류별로 선언한다. 점토 대상의 `clayScope`는 속성 패널과 3D 장면이 함께 읽는다 |
| Strategy                   | `studio/inspectors/index.js`의 표 | 선택 종류마다 속성 패널 구성 함수를 하나씩 둔다. 종류를 더할 때 분기 대신 항목을 더한다              |
| Facade                     | `studio/index.js`의 `editor`                           | 목록·속성 패널은 고정된 `editor`로만 초안을 읽고 명령으로 바꾼다. 모든 변경이 편집 기록과 자동 저장을 거친다                                       |
| State                      | `studio/modes.js`, `studio/publish.js`의 `states`·`classify()`            | 캔버스를 누르는 뜻은 한 번에 하나만 켜진다. 발행 상태마다 배지·안내·주 동작·단계를 표로 둔다. 도우미 연결은 `helper-status.js`의 `linkState()`와 `helper-controls.js`의 `steps`가 같은 방식으로 맡는다                                                                                                   |

제어 객체는 `Object.freeze`로 고정해 화면이 내부 상태를 바꿀 수 없게 한다.

## 확장 절차

1. **이미 있는지 확인한다.** 위 표에서 역할이 맞는 컴포넌트·variant·tone을 찾는다. 비슷하면 그것을 쓴다.
2. **값이 필요하면 토큰부터.** 새 색·간격은 `tokens.css`에 원시 값과 역할 토큰을 함께 더한다. 역할 이름은 용도로 짓는다(`--color-danger-on-inverse`).
3. **variant·옵션을 더할 때**는 컴포넌트 JS의 스키마(`is.oneOf([...])` 등)와 `components.css`의 `.ui-이름--variant`를 같이 고친다.
4. **새 컴포넌트**는 알맞은 `ds/*.js` 파일에 `options('이름', props, { … })`로 시작하는 팩토리를 만들고, 스타일은 `components.css`의 `@layer components` 안에 `ui-이름` 블록으로 둔다. `ds/index.js`에서 내보낸다. 두 화면 이상에서 쓰거나 같은 역할이 반복될 때 컴포넌트로 만든다. 한 화면에만 있는 배치는 화면 CSS에 둔다.
5. **새 아이콘**은 `ds/icon.js`의 `lucide` 가져오기와 `glyphs` 표에 역할 이름으로 더한다(`delete`, `publish`처럼 모양이 아니라 뜻으로).
6. **이 문서의 표를 갱신한다.**

## 검증

- `npm run build`가 CSS 층과 글꼴을 함께 묶는다.
- `npm run test:browser`는 접근성 이름(`getByRole`, `getByLabel`)과 `ui-*` 클래스로 화면을 조작한다. 버튼 이름이나 라벨을 바꾸면 테스트도 함께 고친다.
- 컴포넌트 계약 위반은 브라우저 콘솔의 `[ds] 컴포넌트: …` 오류로 바로 보인다.

### 공간 탐색

| 컴포넌트 | 역할 |
| --- | --- |
| `OverviewButton` | 스튜디오 장면 점검 전용이다. 방문자 화면에서는 전체 지도 전환을 제공하지 않는다. |
| `VisitorIndex` | 왼쪽에서 행사·장소를 검색하고 방을 가리킨다. 대표 사진 옆에 제목, 설명, 날짜·장소를 각각 한 줄씩 배치한다. 빈 줄의 높이를 유지하고 긴 글은 말줄임표로 표시한다. 날짜·장소는 입력한 값만 모바일 카드와 같은 순서로 표시한다. 상세 패널 안의 `controls`로 오른쪽 모델과 글을 함께 바꾼다. 데스크톱에서 글을 열 때 최종 패널 너비로 방의 구도를 먼저 계산한 뒤 중심과 배율을 함께 이동한다. `center`는 선택한 방의 기록이나 `intro`가 만든 소개를 연다. `home`은 검토 주소를 유지한다. 방문자 메뉴에는 관리자 링크를 노출하지 않는다. |
| `expandCover(panel, source)` | 원본과 본문 사진이 같을 때만 대화상자 안에서 같은 사진의 표시 영역을 300ms 동안 넓힌다. 동작 줄이기 설정, 화면 밖 사진, 텍스트 글은 효과를 생략한다. |
| `VisitorIndex`와 `StoryPanel` 전환 | 상세의 이전·다음 방은 이동 거리에 따라 300~480ms 동안 이동한다. 목록으로 돌아올 때 사진 이동이나 페이드 없이 목록을 즉시 복원하고 지도만 460ms 동안 전체 보기로 돌아온다. 검색과 목록 스크롤 위치를 유지한다. |
| `RoomDeck` | 760px 이하 또는 작은 가로 방향 터치 화면에서 방별 카드와 점을 표시한다. 작은 카드와 중간 카드에서 제목과 설명은 같은 왼쪽 여백을 쓰고, 날짜·장소가 없어도 위쪽 정렬을 유지한다. 비어 있는 줄도 한 줄 높이를 확보한다. 방이 바뀌면 보이는 카드 위로 카메라를 맞춘다. 작은 카드를 좌우로 밀면 카드와 선택 표시가 손가락을 따라간다. 가로로 35px 이상 밀면 한 칸 이동하고, 점을 누르면 해당 방으로 이동한다. 글 없는 방에서도 공간 이름을 표시한다. |
| `StoryPanel` | 데스크톱에서는 왼쪽에 본문을 열고 오른쪽에 방을 확대한다. 모바일에서는 같은 카드를 요약, 사진, 전체 화면 본문 순서로 펼친다. 미리보기 사진 아래 중앙에 최대 5개의 점을 두고 사진 위치에 맞춰 이동한다. 바깥쪽 작은 점은 더 넘길 수 있는 사진이 있음을 나타낸다. 사진을 탭하면 확대한다. 사진 카드와 전체 상세를 오갈 때 같은 사진이 같은 경로를 따라 확대·축소된다. 탭은 양방향 380ms이며 당기면 손가락을 따른다. 열람 중의 선택은 저장된 대표 이미지를 바꾸지 않는다. 중간 카드의 제목이나 손잡이를 좌우로 밀면 손잡이와 닫기 버튼을 포함한 카드 전체가 손가락을 따라 움직인다. 두 높이 모두 같은 간격과 감속 곡선으로 이동한다. 카메라는 손가락을 따라 움직이고 놓으면 카드와 함께 도착하거나 복귀한다. 양 끝에서는 처음과 마지막 방이 이어진다. 사진을 밀면 방은 그대로 두고 사진만 바꾼다. 행사나 사진이 없는 방도 같은 높이로 안내를 표시한다. 별도 읽기 버튼 없이 제목을 누르거나 위로 밀면 본문이 열린다. 본문 맨 위에서 아래로 당기면 보던 사진 위치로 접힌다. 선택한 사진은 유지하며 다시 위로 밀면 상세를 복원한다. `E`는 열기, `Esc`는 닫기다. 글 주소로 직접 들어오면 바로 본문을 연다. 글을 내리면 목차가 나타나며 사진·포스터 확대와 영상 재생은 본문 내부에서 처리한다. |
| `StoryArticle` | 제목과 날짜·장소를 대표 사진 아래 표시한다. 항목별 글은 같은 폼으로 작성한 소개와 참여진, 출처를 읽는다. 사진과 포스터는 가장 넓은 사진이 들어가는 높이에 맞추고, 원본 비율로 가로로 나열한다. 옆으로 넘기거나 눌러 확대한다. |
| `createRecord` | 스튜디오와 상세 글에서 같은 역할은 한 줄로 묶는다. 후원과 협력은 행사별로 제목, 협력 내용, 명단, 사진, 출처를 같은 순서로 표시한다. 각 사진 목록은 위치와 장수를 따로 관리한다. |
| `sourceList` | 출처 주소의 호스트를 확인해 Instagram, YouTube, Naver를 구분하고 나머지는 공통 링크 아이콘을 쓴다. 서비스 도형은 [Simple Icons 13.21.0](https://github.com/simple-icons/simple-icons/tree/13.21.0/icons)에서 가져와 색을 지정하고 `web/public/brand`에 보관한다. |
| `storyCover(page, { draft })` | 목록과 상세에 쓸 대표 사진을 읽는다. 별도 지정이 없으면 행사별 기본 사진을 쓴다. 포스터와 본문 사진은 독립적으로 관리한다. |
| `StoryReader` | 행사와 스튜디오 글에 같은 목차를 붙인다. 제목 아래 소개, 사진, 참여진, 출처 중 내용이 있는 구역만 표시한다. 현재 위치를 밑줄로 표시하며, 방 전환 시 스크롤 관찰을 종료한다. 행사 개요와 보관 원문을 구분하고 후원과 협력 글에서는 행사별 목차를 사용한다. 업로드 사진의 가로와 세로 크기로 자리를 미리 잡아 사진을 읽는 동안 목차의 이동 위치를 유지한다. |
| `StoryText` | 행사 페이지의 제목·소개·본문과 글이 없는 방의 짧은 소개. 인스타그램 게시물은 글마다 출처를 표시하고 대표 사진이 본문에 중복되지 않게 한다. `StoryPanel`과 스튜디오의 페이지 미리보기가 함께 쓴다. 패널 밖에서는 `story-paper` 클래스가 종이색과 글자 크기를 준다. |

지도에서 가리킨 방의 이름만 표시한다. `--color-visitor-*`와 `--visitor-*`는 지도, 목록, 대표 사진 크기와 글자, `--reader-*`는 카드, `--article-*`은 행사 본문에 사용한다. 3D 공간을 그릴 때도 같은 바탕색을 읽는다.
