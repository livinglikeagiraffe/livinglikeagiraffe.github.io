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
