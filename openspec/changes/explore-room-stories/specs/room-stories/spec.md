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

#### Scenario: 자유 이동
- **WHEN** 사용자가 수평으로 끌고 확대하면
- **THEN** 좌우로 최대 10도 회전하며 고도각은 최대 10도 내려가고 현재 구도에서 최대 2.2배 확대된다.

### Requirement: 가림을 고려한 베이크
발행기는 가구별 식별자를 유지하며 보이는 표면에 Cycles 조명을 반영해야 한다(MUST).

#### Scenario: 정사영 장면 발행
- **WHEN** 정사영 카메라가 포함된 장면을 베이크하면
- **THEN** 보이는 표면은 원본 조명을 사용하고 가려진 면은 자체 조명을 유지한다.
