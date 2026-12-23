// What a click on the canvas means right now. Exactly one mode is on:
//
//   select   pick and drag objects (the resting state)
//   place    a character follows the pointer until a floor click puts it down
//   route    floor clicks add points to a character's route
//   light    a click moves the selected light or aims it
//   create   one character alone on the stage, being shaped and dressed
//
// A mode is a value: `{ kind, …what it is about }`. The command module that
// owns a mode registers how it behaves; the canvas, the keyboard and the mode
// bar only ever talk to this machine, so no two modes can be half on.

const SELECT = Object.freeze({ kind: 'select' })

// What the bar over the canvas says in each mode, and its buttons. They run
// the same `finish` and `cancel` as Enter and Escape do.
const bars = {
  place: () => ({
    title: '캐릭터 놓기',
    hint: '놓을 자리의 바닥을 누르세요.',
    actions: [{ label: '지금 자리에 두기', does: 'cancel' }],
  }),
  route: ({ added }) => ({
    title: '경로 그리기',
    hint: added.length
      ? '지점 ' + added.length + '개를 더했습니다.'
      : '방 바닥을 눌러 지점을 더하세요.',
    actions: [
      { label: '취소', does: 'cancel' },
      { label: '그리기 마치기', does: 'finish', primary: true },
    ],
  }),
  light: ({ does }) => ({
    title: does === 'aim' ? '비출 곳 지정' : '조명 위치 지정',
    hint: '바닥이나 물체를 누르세요.',
    actions: [{ label: '지정 취소', does: 'cancel' }],
  }),
  create: ({ fresh }) =>
    fresh
      ? {
          title: '새 캐릭터',
          hint: '모습을 정한 뒤 장면에 놓습니다.',
          actions: [
            { label: '취소', does: 'cancel' },
            { label: '장면에 배치', does: 'finish', primary: true },
          ],
        }
      : {
          title: '캐릭터 편집',
          hint: '끌어서 돌려 보세요.',
          actions: [{ label: '완료', does: 'finish', primary: true }],
        },
}

/** `onChange(mode)` runs after every transition and every `update`. */
export function createModes({ onChange = () => {} } = {}) {
  const owners = new Map()
  let current = SELECT
  let version = 0
  const owner = () => owners.get(current.kind) ?? {}
  function become(next) {
    current = Object.freeze(next)
    version++
    onChange(current)
  }
  // The outgoing mode tidies up while the machine already rests, so an owner
  // that edits or selects in `leave` cannot leave a second time.
  function leave() {
    if (current === SELECT) return
    const left = current
    const tidy = owner().leave
    become(SELECT)
    tidy?.(left)
  }
  const machine = Object.freeze({
    get current() {
      return current
    },
    get version() {
      return version
    },
    get idle() {
      return current === SELECT
    },
    /** True while `kind` is on (for object `id`, when given). */
    is: (kind, id) =>
      current.kind === kind && (id === undefined || current.id === id),
    /**
     * Declares who runs `kind`: `finish(mode)` and `cancel(mode)` (default:
     * leave), `leave(mode)` to tidy up however it ended, and `hover(at, e)`
     * and `press(at, e)` for the pointer over the canvas.
     */
    own(kind, behaviour) {
      if (!bars[kind]) throw Error('알 수 없는 조작 방식: ' + kind)
      if (owners.has(kind)) throw Error('이미 담당이 있는 조작 방식: ' + kind)
      owners.set(kind, Object.freeze({ ...behaviour }))
    },
    enter(kind, about = {}) {
      if (!owners.has(kind)) throw Error('담당이 없는 조작 방식: ' + kind)
      leave()
      become({ ...about, kind })
    },
    /** Changes what the current mode is about (a route's added points). */
    update(about) {
      if (current !== SELECT) become({ ...current, ...about })
    },
    leave,
    finish() {
      if (current === SELECT) return false
      const finish = owner().finish
      finish ? finish(current) : leave()
      return true
    },
    cancel() {
      if (current === SELECT) return false
      const cancel = owner().cancel
      cancel ? cancel(current) : leave()
      return true
    },
    /** True when the mode took the pointer, so the canvas must not. */
    press(at, e) {
      const press = owner().press
      press?.(at, e)
      return !!press
    },
    hover(at, e) {
      const hover = owner().hover
      hover?.(at, e)
      return !!hover
    },
    /** What the bar over the canvas shows, or null at rest. */
    get bar() {
      return bars[current.kind]?.(current) ?? null
    },
    /** True when the next click lands on the floor or a surface. */
    get aiming() {
      return !!owner().press
    },
  })
  return machine
}
