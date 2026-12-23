import { Color3 } from '@babylonjs/core/Maths/math.color'

// What the studio draws into the scene to point something out, in the colours
// its panels use for the same meaning (see ds/tokens.css).

/** Selected: the cobalt of a selected tile, as light. */
const SELECTED = '#3d6bff'
/** Under the pointer, not selected yet. */
const HOVERED = '#ffffff'
/** Lettering and outlines on top of the two. */
export const INK = '#1b1c1f'

export const selectedColor = Color3.FromHexString(SELECTED)
export const hoveredColor = Color3.FromHexString(HOVERED)
