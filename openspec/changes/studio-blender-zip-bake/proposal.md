## Why

제작자가 전달한 조명과 합성 설정을 보존하면서 관리자가 원본 하나로 웹 모델을 교체할 수 있어야 한다. 장시간 계산은 페이지 요청 밖에서 처리한다.

## What Changes

- 원본 ZIP과 웹 ZIP을 같은 창에서 구별하고 원본은 격리된 변환 대기열에 보낸다.
- 대기, 변환, 포장, 실패와 취소를 표시하고 성공하면 기존 비공개 검토와 명시적 발행, 복원으로 연결한다.
- 표준 Linux 실행기용 수동 호출 워크플로와 로컬 실행기를 제공한다.

## Capabilities

### New Capabilities

- `studio-blender-zip` — 원본 하나의 제출과 변환, 검토 및 공개

### Modified Capabilities

없음.

## Impact

스튜디오, 로컬 서버, Pages Functions, D1, 비공개 R2, GitHub Actions, 기존 관람용 타일 전송 경로에 적용한다. [ADR 15](../../../docs/adr/0015-원본-zip-변환을-비공개-검토와-분리해-실행한다.md)를 따른다.
