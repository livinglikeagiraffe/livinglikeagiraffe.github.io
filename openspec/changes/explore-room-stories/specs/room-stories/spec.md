## ADDED Requirements
### Requirement: Room navigation
The visitor MUST be able to select rooms from pins and cards and read available stories.

#### Scenario: Select and read
- **WHEN** a visitor selects a room and opens its story
- **THEN** the viewport frames the room and closing the story restores exploration

#### Scenario: No article
- **WHEN** a room has no article
- **THEN** navigation is available without a broken link

### Requirement: Publication quality
The visitor bake MUST preserve height-faded transparent emission when the source matches the supported Blender shader graph.

#### Scenario: Supported beam
- **WHEN** a transparent and emission shader is mixed using the supported height and angle factors
- **THEN** the derived asset carries the numeric parameters and the visitor viewer blends the light over the room

#### Scenario: Other materials
- **WHEN** a material has an unrelated graph
- **THEN** its original rendering policy remains unchanged

### Requirement: 레거시 탐색
관람 화면은 기존 관성 이동, 확대 범위, 시점 변화와 포인터를 유지하고 방으로 바로 이동할 수 있어야 한다(MUST).

#### Scenario: 첫 방과 전체 보기
- **WHEN** 공개 첫 화면을 열면
- **THEN** 첫 카드의 방을 확대하고, ‘전체 보기’를 누르면 최대 축소 구도로 돌아가며, 방 라벨이나 방에 속한 3D 요소를 선택하면 그 방을 다시 확대한다.

#### Scenario: 자유 이동
- **WHEN** 사용자가 수평으로 끌고 확대하면
- **THEN** 좌우로 최대 10도 회전하며 고도각은 최대 10도 내려가고 현재 구도에서 최대 2.2배 확대된다.

### Requirement: 가림을 고려한 베이크
발행기는 가구별 식별자를 유지하며 보이는 표면에 Cycles 조명을 반영해야 한다(MUST).

#### Scenario: 정사영 장면 발행
- **WHEN** 정사영 카메라가 포함된 장면을 베이크하면
- **THEN** 보이는 표면은 원본 조명을 사용하고 가려진 면은 자체 조명을 유지한다.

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
