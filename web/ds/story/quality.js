// Fix quality for this session; resizing must not reload heavy desktop assets.
export const mobile = matchMedia(
  '(pointer: coarse), (max-width: 650px)',
).matches
