import test from 'node:test'
import assert from 'node:assert/strict'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js'
import { Scene } from '@babylonjs/core/scene.js'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js'
import { webPackageFixture } from './web-package-fixture.mjs'
import { validateWebPackage } from '../shared/web-package.mjs'
import { webScene } from '../shared/web-scene.mjs'
import { stories, tourRooms } from '../web/room-stories.js'
import { placeWebItems } from '../web/web-placements.js'

const table = {
  id: 'shop-table',
  label: '진열대',
  room: 'vintage',
  position: [1, 0, 2],
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
  color: 'original',
  finish: 'original',
}
const catalog = {
  rooms: [
    { id: 'vintage', label: '빈티지 숍', position: [0, 0, 0] },
    { id: 'sauna', label: '멘탈 사우나' },
    { id: 'sports', label: '운동회' },
  ],
  items: [table],
}
function delivery(ids = ['release', 'sports', 'sauna', 'shop']) {
  const { metadata, bytes } = webPackageFixture(ids)
  return validateWebPackage(metadata, bytes)
}
function published() {
  const page = {
    id: 'previous',
    title: '패션 행사',
    summary: '소개',
    body: '기록',
    url: 'https://example.org/',
  }
  const action = { type: 'page', page: page.id }
  return structuredClone({
    rooms: catalog.rooms,
    layout: {
      items: [table],
      pages: [page],
      spots: [
        { anchor: 'vintage', action },
        { anchor: table.id, action },
      ],
      characters: [
        {
          id: 'guest',
          room: 'vintage',
          position: [1, 0, -4],
          route: { points: [{ at: [0, 0] }, { at: [2, 0] }] },
          page: page.id,
        },
      ],
      roomTours: [
        { room: 'vintage', order: 1, page: page.id, title: '옷장' },
        { room: 'sports', order: 400 },
      ],
    },
  })
}

test('같은 카드 순서·글·공유 주소와 방 안의 자리·경로를 유지하고 새 공간을 마지막에 둔다', () => {
  const current = published()
  const before = structuredClone(current)
  const result = webScene(current, delivery(), catalog)
  assert.deepEqual(current, before)
  assert.deepEqual(result.layout.pages, before.layout.pages)
  assert.deepEqual(
    result.layout.spots.map((s) => s.anchor),
    ['shop', table.id],
  )
  assert.deepEqual(result.layout.characters, [
    { ...before.layout.characters[0], room: 'shop' },
  ])
  assert.equal(result.layout.items[0].room, 'shop')
  assert.deepEqual(result.view.placements, [])
  assert.deepEqual(result.view.exploration, [0, 0, 2, 15, 10, 15, 15])
  const deck = tourRooms(result, stories(result.layout))
  assert.deepEqual(
    deck.map((r) => r.id),
    ['shop', 'sauna', 'sports', 'release'],
  )
  assert.equal(deck[0].title, '옷장')
  assert.equal(deck[0].pages[0].id, 'previous')
  assert.equal(deck[1].pages[0].id, 'mental-sauna')
  assert.equal(deck[2].pages[0].id, 'sports-day')
  assert.deepEqual(deck[3].pages, [])
  assert.equal(result.report.cameraCount, 4)
  assert.deepEqual(result.report.rooms[0], {
    id: 'shop',
    name: '편집샵',
    from: '빈티지 숍',
    stories: ['패션 행사'],
    renamed: true,
  })
  assert.equal(result.report.rooms.at(-1).from, null)
  assert.match(result.report.warnings.join(' '), /위치가 바뀐 방/)
})

test('다음 교체에는 새로 더한 방도 누락 검사와 순서 비교에 포함한다', () => {
  const current = published()
  const first = webScene(current, delivery(), catalog)
  const again = webScene(current, delivery(), catalog, first.rooms)
  assert.deepEqual(again.rooms, first.rooms)
  assert.deepEqual(again.layout, first.layout)
  assert.ok(again.report.rooms.every((r) => r.from && !r.renamed))
  assert.throws(
    () =>
      webScene(
        current,
        delivery(['shop', 'sports', 'sauna']),
        catalog,
        first.rooms,
      ),
    /출시 파티/,
  )
  assert.throws(
    () =>
      webScene(
        current,
        delivery(['shop', 'sports', 'sauna', 'release', 'vintage']),
        catalog,
        first.rooms,
      ),
    /빈티지 숍이 함께/,
  )
})

test('이름이 겹치는 방과 사라진 방·글의 연결은 발행 후보로 만들지 않는다', () => {
  const current = published()
  const incoming = delivery()
  assert.throws(
    () => webScene(current, delivery(['shop', 'sports']), catalog),
    /멘탈 사우나/,
  )
  const duplicate = {
    ...current,
    rooms: [...current.rooms, { id: 'shop', label: '상점' }],
  }
  assert.throws(() => webScene(duplicate, incoming, catalog), /겹칩니다/)
  current.layout.pages = []
  assert.throws(() => webScene(current, incoming, catalog), /행사 글/)
})

test('없는 가구를 알려 주고 글을 여는 위치는 기존 방 기준으로 유지한다', () => {
  const current = published()
  const incoming = delivery()
  delete incoming.items[table.id]
  const { layout, report } = webScene(current, incoming, catalog)
  assert.deepEqual(layout.items[0], { ...table, room: 'shop' })
  assert.equal(layout.spots[1].anchor, table.id)
  assert.match(report.warnings.join(' '), /진열대/)
  assert.deepEqual(report.rooms[0].stories, ['패션 행사'])
})

test('운영자가 바꾼 값만 새 모델에 적용하고 함께 쓰던 재질을 보호한다', () => {
  const current = published()
  const removed = { ...table, id: 'sports-table', room: 'sports' }
  const color = '#ff0000',
    position = [4, 1, -2]
  Object.assign(current.layout.items[0], {
    color,
    position,
    rotation: [0, 0, 0, -1],
  })
  const { view } = webScene(current, delivery(), { items: [table, removed] })
  assert.deepEqual(view.placements, [
    { id: table.id, position, color },
    { id: removed.id, hidden: true },
  ])
  const engine = new NullEngine()
  try {
    const scene = new Scene(engine)
    const node = new TransformNode('가구', scene)
    const child = MeshBuilder.CreateBox('재질', {}, scene)
    child.parent = node
    const old = new PBRMaterial('공용', scene)
    child.material = old
    const hidden = new TransformNode('삭제한 가구', scene)
    placeWebItems(
      new Map(),
      new Map([
        [table.id, node],
        [removed.id, hidden],
      ]),
      view.placements,
    )
    assert.deepEqual(node.position.asArray(), position)
    assert.equal(hidden.isEnabled(), false)
    assert.deepEqual(old.albedoColor.asArray(), [1, 1, 1])
    assert.deepEqual(child.material.albedoColor.asArray(), [1, 0, 0])
  } finally {
    engine.dispose()
  }
})

test('웹 전용 카드가 있는 모델을 교체해도 출시 파티를 중복 추가하지 않는다', () => {
  const current = published()
  const release = { room: 'release', order: 2, title: '파티', page: 'previous' }
  current.layout.roomTours.push(release)
  const result = webScene(current, delivery(), catalog)
  assert.deepEqual(
    result.layout.roomTours.filter((c) => c.room === 'release'),
    [release],
  )
  assert.equal(result.layout.roomTours[0].room, 'shop')
})
