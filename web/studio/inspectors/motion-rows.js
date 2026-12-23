import {
  OrderedList,
  PropertyRow,
  Segmented,
  Select,
  Slider,
} from '../../ds/index.js'
import { motionChoices } from '../../../shared/motion-picker.mjs'
import { openMotionPicker } from '../motion-picker.js'
import { times } from './shared.js'

// A motion value and its play order, the same for the world default, a
// character and a stop on its route.

const MOTION_LIMIT = 8
/** Clips of a motion value: one string, a list, or null for standing still. */
export const clipsOf = (motion) => (motion == null ? [] : [motion].flat())
const motionOf = (list) => (list.length > 1 ? list : (list[0] ?? null))
const clipName = (value) => value.split('/').slice(1).join('/')
/** The first clip and how many follow, in a few words. */
export function motionSummary(motion) {
  const [first, ...rest] = clipsOf(motion)
  if (!first) return '서 있기'
  return clipName(first) + (rest.length ? ' 외 ' + rest.length : '')
}

/**
 * `override(key, subject)` gives a row's override; `prefix` names the
 * controls ('기본' in the world, '캐릭터', 'n번 지점' on a stop, which always
 * plays in order and passes no `onOrder`).
 */
export function motionRows(
  editor,
  {
    prefix,
    key,
    motion,
    order,
    model,
    actor,
    empty,
    override,
    onMotion,
    onOrder,
  },
) {
  const list = clipsOf(motion)
  const several = list.length > 1
  const own = override?.('motion', '동작')
  return [
    PropertyRow({
      // The section already says these are motions; the label only carries
      // the mark and the reset of a value of its own.
      label: own ? '동작' : '',
      override: own,
      stack: true,
      children: [
        OrderedList({
          label: prefix + ' 동작 목록',
          key: key + '-motions',
          ordered: order !== 'random',
          limit: MOTION_LIMIT,
          empty,
          items: list.map((value, i) => {
            const name = prefix + ' ' + (i + 1) + '번째 동작'
            return {
              value,
              name,
              control: Select({
                label: name,
                key: key + '-motion-' + i,
                size: 'sm',
                value,
                options: motionChoices(editor.library.value, {
                  model,
                  current: value,
                }),
                onChange: (v) =>
                  onMotion(motionOf(list.map((x, k) => (k === i ? v : x)))),
              }),
            }
          }),
          onChange: (next) => onMotion(motionOf(next)),
          add: {
            label: '동작 추가',
            empty: '이 모델에 맞는 동작이 없습니다.',
            choose: (onSelect) =>
              openMotionPicker(editor, { model, actor, onSelect }),
          },
        }),
      ],
    }),
    several &&
      onOrder &&
      PropertyRow({
        label: '순서',
        override: override?.('order', '순서'),
        children: [
          Segmented({
            label: prefix + ' 동작 순서',
            key: key + '-order',
            size: 'sm',
            value: order,
            options: [
              { value: 'sequence', label: '차례대로' },
              { value: 'random', label: '무작위' },
            ],
            onChange: onOrder,
          }),
        ],
      }),
  ].filter(Boolean)
}

export const speedRow = ({ label, key, value, override, set }) =>
  PropertyRow({
    label: '속도',
    override,
    children: [
      Slider({
        label,
        key,
        min: 0.1,
        max: 3,
        step: 0.05,
        value,
        format: times,
        onInput: (v) => set(v, true),
        onCommit: (v) => set(v),
      }),
    ],
  })
