# 웹 작업 지침

- 화면은 `./ds/index.js`에서 가져온 컴포넌트로 만든다. `ds/` 내부 파일을 직접 가져오지 않는다. 사용법과 확장 절차는 [디자인 시스템](../docs/design-system/README.md)을 따른다.
- 버튼·입력·선택·팝오버·알림을 `el()`로 직접 만들지 않는다. 맞는 컴포넌트가 없으면 `ds/`에 컴포넌트·variant를 더하고 문서 표를 갱신한 뒤 쓴다.
- 색·간격·글자·그림자는 `ds/tokens.css`의 역할 토큰으로만 지정한다. 직접 값이 필요하면 토큰을 먼저 만든다.
- `views/*.css`는 `@layer views` 안에서 화면 요소를 배치만 한다. `.ui-*` 컴포넌트의 모양을 바꾸지 않고 `!important`를 쓰지 않는다.
- 컴포넌트 옵션을 바꾸거나 접근성 이름(버튼 이름·라벨)을 바꾸면 `tests/browser.mjs`의 선택자도 함께 고친다.

## 스튜디오

고치기 전에 [기능 지도](../docs/studio/README.md)에서 기능의 주인을 찾는다.

- 초안은 `studio/commands/`의 명령으로만 바꾼다. 패널·단축키·캔버스는 `editor`의 읽기 값과 명령만 쓰고, 장면(`stage.js`)은 받은 값을 그리기만 한다.
- 새 개체 종류는 `entityTypes`, `commands/`, `inspectors/index.js`, 그 영역의 `panels/`에 항목을 하나씩 더한다. 종류를 나누는 조건문을 다른 파일에 두지 않는다.
- 캔버스를 눌렀을 때의 뜻이 달라지는 기능은 `modes.js`의 방식으로 더한다. 켜짐을 나타내는 변수를 따로 두지 않는다.
- 단축키는 `shortcuts.js`의 표에 더한다. 조작 방법 도움말이 같은 표를 읽는다.
- 모든 개체의 기본값은 초안의 `defaults`에, 개체가 덮어쓴 값은 `overrides.<종류>[개체 ID]`에 둔다. 덮어쓴 줄은 `PropertyRow`의 `override`로 표시한다.
- 캐릭터의 생김새·동작·의상은 `inspectors/figure.js`(캐릭터 편집)에서만, 자리·경로·누르면 열 것은 `inspectors/character.js`에서만 바꾼다. 핏 키는 `shared/wear-fits.mjs`, 옷의 카테고리·겹침 규칙은 `shared/wear-slots.mjs`에 둔다.
- 되돌릴 수 있는 일은 확인을 묻지 않고 알림에 되돌리기를 준다. 되돌릴 수 없는 일만 `confirmDialog`로 묻는다.
- 관리자가 몰라도 되는 값(파일 안의 이름, 내부 단계)은 접거나 보조 줄에 두고, 문구는 하는 일로 적는다.
- `web/studio/` 밖의 코드는 그 안의 파일을 가져오지 않는다. 관람 화면과 함께 쓰면 `web/`이나 `shared/`로 옮긴다.

## 캐릭터

- 장면의 캐릭터 코드는 `characters/`에 있고 책임은 [ADR 0006](../docs/adr/0006-캐릭터의-상태-포즈-표현-성능-정책을-나누어-소유한다.md)대로 나뉜다. `assets.js`는 자료실 파일, `cast.js`는 캐릭터마다의 자리·시계·동작, `pose.js`는 관절 값, `view.js`는 그리기, `policy.js`는 무엇을 움직이고 어느 단계로 그릴지를 맡는다.
- 캐릭터 하나는 `outfits.js`가 만든 메시 하나다. 지오메트리와 재질은 같은 차림끼리 나눠 쓰므로 직접 고치지 않는다. 정점을 고쳐야 하면 `makeGeometryUnique()`로 복사하고, 차림이나 단계가 바뀌면 지오메트리가 교체되므로 `onRedraw`에서 다시 적용한다.
- `characters/` 밖에서는 `characters/index.js`만 가져온다. `tests/character-modules.test.mjs`가 이를 검사한다.
- 몇 마리까지 움직일지 같은 성능 수치와 판단은 `characters/policy.js`에만 둔다. 다른 파일에서 기기나 마릿수로 분기하지 않고 `characterLayer()`의 `policy`로 넘긴다.
