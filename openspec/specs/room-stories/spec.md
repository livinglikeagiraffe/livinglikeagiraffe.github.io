# room-stories Specification

## Purpose
방문자가 방을 옮겨 다니며 둘러보고, 방의 카드에서 행사 사진과 글로 이어서 읽게 한다.

## Requirements

### Requirement: Room navigation
The visitor MUST be able to select rooms from pins and cards and read available stories.

#### Scenario: Select and read
- **WHEN** a visitor selects a room and opens its story
- **THEN** the viewport frames the room and closing the story restores exploration

#### Scenario: No article
- **WHEN** a room has no article
- **THEN** navigation is available without a broken link

### Requirement: 고정 시점 탐색
관람 화면은 일반 배율에서 자유 확대·축소와 회전을 금지하고 전체 보기로 모든 방을 선택할 수 있게 해야 한다(MUST).

#### Scenario: 전체 보기
- **WHEN** 전체 보기 버튼을 누른다
- **THEN** 모든 방을 한눈에 볼 수 있게 물러난다. 방을 선택하면 해당 방으로 이동하고 돌아가기를 누르면 직전 위치를 복원한다.

#### Scenario: 모바일 방 전환
- **WHEN** 전체 보기에서 방 이름을 여러 번 선택한다
- **THEN** 전체 해상도의 모든 타일을 로드하지 않고 선택한 방의 넓어진 기본 시점으로 돌아온다.

#### Scenario: 자유 이동
- **WHEN** 클릭이나 한 손가락 탭으로 상호작용이 없는 지점을 선택한다
- **THEN** 해당 지점을 가시 영역 중앙으로 옮긴다. 드래그와 두 손가락 입력은 탭으로 처리하지 않는다.

### Requirement: 가림을 고려한 베이크
발행기는 가구별 식별자를 유지하며 정사영 배경에 제작자의 조명과 반사, 투명 발광을 포함해야 한다(MUST).

#### Scenario: 정사영 장면 발행
- **WHEN** 정사영 카메라가 포함된 장면을 베이크한다
- **THEN** 원본의 최종 렌더에 빛줄기가 포함되고 웹에서 중복 합성하지 않는다.

#### Scenario: 이전 발행본
- **WHEN** 배경 없이 지원하는 빛줄기 매개변수가 있는 발행본을 연다
- **THEN** 웹에서 그 매개변수로 빛줄기를 합성한다.

### Requirement: 카드에서 사진과 글로 이동
모바일에서는 선택한 카드를 끌어 사진과 본문을 연속으로 볼 수 있어야 한다(MUST).

#### Scenario: 카드와 방 이동
- **WHEN** 모바일에서 카드를 좌우로 넘기면
- **THEN** 페이지 표시가 스크롤 위치를 따라가며 카드가 중앙을 넘으면 스크롤이 끝나기 전에 새 방으로 카메라가 이동하기 시작한다. 점을 눌러 여러 칸 이동하면 목적지 방만 선택한다.

#### Scenario: 사진 단계
- **WHEN** 기록이 있는 카드를 위로 당기면
- **THEN** 같은 공간 제목이 유지되고 해당 글의 사진을 옆으로 넘길 수 있다. 위로 더 당기면 본문을 읽고 아래로 당기면 카드로 돌아온다.

### Requirement: 관람 모델 최적화
발행기는 실제 3D 형태와 가구 식별자를 보존하고 보이는 유리와 표면의 원본 조명을 반영해야 한다(MUST).

#### Scenario: 정사영 원본
- **WHEN** 원본의 표면 위치와 모델이 대응하면
- **THEN** 가구와 반사면에서도 원본의 조명을 사용하고 웹용 텍스처의 용량을 줄인다.
