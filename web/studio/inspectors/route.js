import {
  Button,
  Callout,
  IconButton,
  NumberInput,
  OrderedList,
  PanelNote,
  PanelSection,
  PropertyRow,
  Segmented,
  Select,
  Slider,
  Toggle,
} from '../../ds/index.js'
import {
  routeDefaults,
  routeLegs,
  routeLimits,
} from '../../../shared/character-route.mjs'
import { isWalkLoop, motionChoices } from '../../../shared/motion-picker.mjs'
import * as ops from '../edit-ops.js'
import { clipsOf, motionRows, motionSummary } from './motion-rows.js'

// 경로: where a character walks and what it does on the way.

const STILL = '__still'
const seconds = (v) => (Math.round(v * 10) / 10).toString() + '초'
const nth = (i) => i + 1 + '번'

export function routeSection(c, editor) {
  const { route } = c
  const drawing = editor.modes.is('route', c.id)
  if (!route)
    return PanelSection({
      title: '경로',
      children: [
        PanelNote('바닥에 지점을 찍으면 그 순서대로 걷습니다.'),
        Button({
          label: '경로 그리기',
          icon: 'pointer',
          size: 'sm',
          wide: true,
          key: 'route-draw',
          disabled: drawing,
          onClick: () => editor.routes.draw(c.id),
        }),
      ],
    })
  const info = editor.stage.route(c.id)
  const playing = editor.state.get('routePlay')
  return PanelSection({
    title: '경로',
    meta:
      '지점 ' +
      route.points.length +
      '개' +
      (info?.duration ? ' · 한 바퀴 ' + seconds(info.duration) : ''),
    action: IconButton({
      icon: 'delete',
      label: '경로 지우기',
      size: 'sm',
      key: 'route-remove',
      onClick: () => editor.routes.remove(c.id),
    }),
    children: [
      warnings(route, editor.stage.routeWarnings(c.id)),
      info?.loaded &&
        !info.ready &&
        Callout({
          tone: 'warning',
          message:
            '걷기 동작을 읽지 못해 첫 지점에 서 있습니다. 이 모델에 맞는 걷기 동작을 고르세요.',
        }),
      PropertyRow({
        children: [
          Button({
            label: playing ? '처음으로' : '경로 재생',
            icon: playing ? 'reset' : 'play',
            size: 'sm',
            key: 'route-play',
            onClick: () => editor.state.set({ routePlay: !playing }),
          }),
          Button({
            label: '지점 더하기',
            icon: 'pointer',
            size: 'sm',
            key: 'route-draw',
            disabled: drawing,
            onClick: () => editor.routes.draw(c.id),
          }),
        ],
      }),
      // Dragging a point changes the order it is walked in; adding one
      // happens on the floor.
      OrderedList({
        label: '경로 지점',
        key: 'route-points',
        items: route.points.map((p, i) => ({
          value: i,
          name: nth(i) + ' 지점',
          title: nth(i) + ' 지점 · ' + stopSummary(p.stop),
          children: pointRows(c, editor, p, i),
        })),
        onChange: (_, op) =>
          op.type === 'move'
            ? editor.routes.reorderPoint(c.id, op.from, op.to)
            : editor.routes.removePoint(c.id, op.index),
      }),
      ...walkRows(c, editor, info),
    ],
  })
}

function walkRows(c, editor, info) {
  const { route } = c
  const set = (values, temporary) =>
    editor.routes.patch(c.id, values, temporary)
  const model = editor.characters.model(c)?.id
  const choices = (current) =>
    motionChoices(editor.library.value, { model, current })
  const walks = choices(route.walk)
    .map((x) => ({
      ...x,
      group: isWalkLoop(x.name ?? '') ? '걷기·조깅' : '다른 동작',
    }))
    .sort(
      (a, b) =>
        Number(b.group === '걷기·조깅') - Number(a.group === '걷기·조깅'),
    )
  const { min, max } = routeLimits.speed
  const speed = route.speed ?? info?.speed ?? routeDefaults.speed
  return [
    PropertyRow({
      label: '반복',
      children: [
        Segmented({
          label: '경로 반복 방식',
          key: 'route-mode',
          size: 'sm',
          value: route.mode ?? routeDefaults.mode,
          options: [
            { value: 'loop', label: '돌아오기' },
            { value: 'pingpong', label: '왕복' },
          ],
          onChange: (mode) => set({ mode }),
        }),
      ],
    }),
    PropertyRow({
      label: '속도',
      override: route.speed !== undefined && {
        from: '걸음에 맞춘 속도',
        subject: '속도',
        onReset: () => set({ speed: undefined }),
      },
      children: [
        Slider({
          label: '경로 걷는 속도',
          key: 'route-speed',
          min,
          max,
          step: 0.05,
          value: Math.min(max, Math.max(min, speed)),
          format: (v) => v.toFixed(2) + 'm/s',
          onInput: (v) => set({ speed: v }, true),
          onCommit: (v) => set({ speed: v }),
        }),
      ],
    }),
    info?.ready &&
      (info.pace < 0.5 || info.pace > 2) &&
      Callout({
        tone: 'warning',
        message:
          '걸음과 맞지 않는 속도라 발이 미끄러져 보일 수 있습니다. 걸음에 맞는 속도는 ' +
          info.natural.toFixed(2) +
          'm/s입니다.',
      }),
    PropertyRow({
      label: '걷기',
      children: [
        Select({
          label: '경로 걷기 동작',
          key: 'route-walk',
          size: 'sm',
          value: route.walk,
          options: walks,
          onChange: (walk) => set({ walk }),
        }),
      ],
    }),
    PropertyRow({
      label: '멈출 때',
      children: [
        Select({
          label: '경로에서 서 있을 때 동작',
          key: 'route-idle',
          size: 'sm',
          value: route.idle ?? STILL,
          options: [{ value: STILL, label: '서 있기' }, ...choices(route.idle)],
          onChange: (v) => set({ idle: v === STILL ? undefined : v }),
        }),
      ],
    }),
    Toggle({
      label: '가구와 벽 피하기',
      key: 'route-avoid',
      wide: true,
      pressed: route.avoid !== false,
      hint: '끄면 지점 사이를 곧게 걷습니다.',
      onChange: (on) => set({ avoid: on ? undefined : false }),
    }),
  ]
}

// What a point does, in a few words, for its heading.
function stopSummary(stop) {
  if (!stop) return '지나가기'
  const parts = ['멈추기']
  if (clipsOf(stop.motion).length)
    parts.push(
      motionSummary(stop.motion) +
        ((stop.repeat ?? 1) > 1 ? ' ×' + stop.repeat : ''),
    )
  if (stop.wait) parts.push(seconds(stop.wait) + ' 대기')
  return parts.join(' · ')
}

// Rows of one point: pass or stop, and what a stop does in order — face,
// motion (and how many times), wait.
function pointRows(c, editor, { stop }, i) {
  const name = nth(i) + ' 지점'
  const key = 'route-' + i
  const passes = PropertyRow({
    label: '할 일',
    children: [
      Segmented({
        label: name + '에서 할 일',
        key: key + '-kind',
        size: 'sm',
        value: stop ? 'stop' : 'pass',
        options: [
          { value: 'pass', label: '지나가기' },
          { value: 'stop', label: '멈추기' },
        ],
        onChange: (v) =>
          editor.routes.setStop(c.id, i, v === 'stop' ? { wait: 1 } : null),
      }),
    ],
  })
  if (!stop) return [passes]
  // Only the changed fields go out; the panel's `stop` may be a frame old.
  const set = (values) => editor.routes.patchStop(c.id, i, values)
  const facing = typeof stop.face === 'number'
  const number = (label, control) =>
    PropertyRow({ label, children: [NumberInput(control)] })
  return [
    passes,
    PropertyRow({
      label: '방향',
      children: [
        Segmented({
          label: name + '에서 바라볼 방향',
          key: key + '-face',
          size: 'sm',
          value: facing ? 'angle' : 'next',
          options: [
            { value: 'next', label: '다음 지점' },
            { value: 'angle', label: '직접' },
          ],
          onChange: (v) =>
            set({ face: v === 'angle' ? Math.round(c.yaw) : undefined }),
        }),
        facing &&
          NumberInput({
            label: name + '에서 바라볼 각도',
            suffix: '°',
            key: key + '-angle',
            step: ops.ROTATE_STEP,
            min: -360,
            max: 360,
            value: stop.face,
            onCommit: (face) => set({ face }),
          }),
      ].filter(Boolean),
    }),
    ...motionRows(editor, {
      prefix: name,
      actor: c.id,
      key,
      model: editor.characters.model(c)?.id,
      motion: stop.motion ?? null,
      empty: '동작 없이 서 있습니다.',
      onMotion: (motion) => set({ motion: motion ?? undefined }),
    }),
    stop.motion != null &&
      number('반복', {
        label: name + ' 동작 반복 횟수',
        suffix: '회',
        key: key + '-repeat',
        step: 1,
        ...routeLimits.repeat,
        value: stop.repeat ?? 1,
        onCommit: (repeat) => set({ repeat: Math.round(repeat) }),
      }),
    number('대기', {
      label: name + ' 대기 시간',
      suffix: '초',
      key: key + '-wait',
      step: 0.5,
      ...routeLimits.wait,
      value: stop.wait ?? 0,
      onCommit: (wait) => set({ wait: wait || undefined }),
    }),
  ].filter(Boolean)
}

// What the route walks through, one sentence a cause. A leg that ends at a
// blocked point is fixed by moving that point, so it is not named as well.
function warnings(route, found) {
  if (!found.length) return null
  const legs = routeLegs(route)
  const points = found.filter((w) => w.point !== undefined)
  const bad = new Set(points.map((w) => w.point))
  const named = [
    ...points,
    ...found.filter(
      (w) => w.leg !== undefined && !legs[w.leg].some((i) => bad.has(i)),
    ),
  ]
  const causes = [
    [
      (w) => w.reason === 'apart',
      ' 지점은 캐릭터 자리에서 걸어서 갈 수 없습니다.',
    ],
    [
      (w) => w.reason !== 'apart' && w.point !== undefined,
      ' 지점이 가구나 벽과 겹칩니다. 바닥의 번호를 빈 곳으로 끌어 옮기세요.',
    ],
    [(w) => w.reason === 'noway', ' 구간은 돌아갈 길이 없어 곧게 걷습니다.'],
    [
      (w) => w.reason !== 'noway' && w.point === undefined,
      ' 구간이 가구나 벽을 지나갑니다.',
    ],
  ]
  const place = (w) =>
    w.point !== undefined ? nth(w.point) : legs[w.leg].map(nth).join(' → ')
  return Callout({
    tone: 'warning',
    title: '막힌 곳을 지나는 경로',
    message: causes
      .map(([is, says]) => [named.filter(is), says])
      .filter(([of]) => of.length)
      .map(([of, says]) => of.map(place).join(', ') + says)
      .join(' '),
  })
}
