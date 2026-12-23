import { AssetGrid, el } from '../ds/index.js'
import { motionGroups, motionName } from '../../shared/motion-picker.mjs'

/** A clip's length in words, or nothing when it was not measured. */
export const seconds = (choice) =>
  typeof choice.duration === 'number' ? choice.duration.toFixed(1) + '초' : ''

/**
 * Motions as pictures of `model` in the middle of each, under the name of
 * their group. `first` is a group of its own put before the others, with the
 * values it takes from them. The 자료실 and 동작 고르기 share it.
 */
export function motionShelf(
  editor,
  { model, choices, current, first, onPick },
) {
  const early = first ? choices.filter(first.takes) : []
  const groups = [
    ...(first ? [[first.label, early]] : []),
    ...motionGroups.map((name) => [
      name,
      choices.filter((c) => c.group === name && !early.includes(c)),
    ]),
  ].filter(([, list]) => list.length)
  const names = choices.map((c) => motionName(c.value))
  const alike = (c) =>
    names.filter((name) => name === motionName(c.value)).length > 1
  return groups.map(([label, list]) =>
    el(
      'section',
      { class: 'studio-list__section', 'aria-label': label },
      el(
        'div',
        { class: 'studio-list__heading' },
        el('h3', {}, label),
        el('span', {}, String(list.length)),
      ),
      AssetGrid({
        label,
        mode: 'open',
        size: 'md',
        shape: 'portrait',
        key: 'motion',
        items: list.map((c) => ({
          value: c.value,
          label: motionName(c.value),
          // Two files may each have a motion of this name.
          hint: [seconds(c), alike(c) && c.file].filter(Boolean).join(', '),
          icon: 'motion',
          picture: model ? editor.stage.motionPicture(model, c.value) : null,
          selected: c.value === current,
        })),
        onPick,
      }),
    ),
  )
}
