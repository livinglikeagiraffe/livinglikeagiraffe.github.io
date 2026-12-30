# 클레이 기린 여름 의상

두발 기린의 체리 링거·소르베 라글란·마리나 스트라이프 반팔과, 캠프 롤업·코랄 러닝·항구 작업 반바지. 상·하의를 섞어 입힐 수 있고 몸판, 소매·밑단 배색은 스튜디오에서 바꿀 수 있다.

| 착용물 | 종류 | 삼각형 | 재질 패스 |
| --- | --- | ---: | ---: |
| 체리 링거 반팔 | 상의 | 3,442 | 2 |
| 소르베 배색 반팔 | 상의 | 3,288 | 3 |
| 마리나 줄무늬 반팔 | 상의 | 5,326 | 3 |
| 캠프 롤업 반바지 | 하의 | 2,238 | 2 |
| 코랄 러닝 반바지 | 하의 | 2,466 | 3 |
| 항구 작업 반바지 | 하의 | 2,608 | 3 |

## 제작과 피팅

기존 반팔의 어깨·팔 연결, 슬랙스의 허리와 꼬리 입구는 유지하고 반바지 길이에서 메시 자체를 잘랐다. 밑단을 만들며 새로 생긴 점의 웨이트는 최대 네 관절에 정규화했다. 별도 스트라이프 껍데기를 덧씌우지 않고 동일한 옷감의 색 영역을 나눴다. 팔 아래와 등은 슬롯이 겹치는 옷을 동시에 그리지 않게 기존 스튜디오 규칙을 쓴다. 기존 긴바지 피부 패치는 발목까지 덮으므로 반바지에서 재사용하지 않는다.

GLB는 기존 골격과 바인드 행렬만 포함한다. 캐릭터와 모션을 다시 설치하지 말고 기존 클레이 기린에 의상 파일로 붙인다. 스크립트에서는 현재 클레이 기린 GLB의 `crew-tee`와 `slacks`를 쓴다. 원본 소스가 바뀌어 모프가 생기면 이를 그대로 버리지 않고 빌드를 중단한다.

```sh
node scripts/build-clay-summer-wardrobe.mjs <클레이-기린.glb> <여름-의상.glb> <QA-기린.glb>
.venv/bin/python scripts/render-clay-summer-wardrobe.py <QA-기린.glb> <출력-디렉터리> --wearable <여름-의상.glb>
node scripts/sheet-clay-summer-wardrobe.mjs <출력-디렉터리>
```

기본 자세의 앞·뒤, 기존 Kimodo 걷기와 발굽 인사 표본으로 밑단, 겨드랑이, 꼬리 입구와 허리 경계를 확인했다. 대표 착장 사진은 세 가지 조합을 보여주며 모든 동작·체형 조합의 검수를 뜻하지는 않는다. 발행용 메시를 더 줄일 때는 밑단·줄무늬 경계, 어깨와 팔의 바인딩을 먼저 비교한다.

참고: [Blender Vertex Weights](https://docs.blender.org/manual/en/latest/modeling/meshes/properties/vertex_groups/vertex_weights.html) · [Epic Mutable: Remove Unseen Mesh Parts](https://dev.epicgames.com/community/learning/tutorials/DPO8/unreal-engine-mutable-remove-unseen-mesh-parts)
