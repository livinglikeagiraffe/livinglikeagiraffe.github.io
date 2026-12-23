import { GRID, ROTATE_STEP } from './edit-ops.js'

// Every key and pointer gesture of the studio, once. The key handler runs this
// table and 조작 방법 prints it, so what the help says is what happens.

const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
export const cmd = mac ? '⌘' : 'Ctrl+'
/** Redo, written for this keyboard. */
export const redoKeys = cmd + (mac ? '⇧Z' : 'Shift+Z')
const held = mac ? '⌘' : 'Ctrl'
export const alt = mac ? '⌥' : 'Alt'

const plain = (e) => !e.metaKey && !e.ctrlKey
const withCmd = (e) => e.metaKey || e.ctrlKey
const letter = (key) => (e) => plain(e) && e.key.toLowerCase() === key
const combo =
  (key, shift = null) =>
  (e) =>
    withCmd(e) &&
    e.key.toLowerCase() === key &&
    (shift === null || e.shiftKey === shift)

/**
 * `on` recognises the event, `run(editor, e)` acts and returns false to let
 * the key through. `typing` keys also work inside a text field.
 */
const keys = [
  {
    keys: 'Esc',
    says: '지금 하던 일 취소, 선택 해제',
    typing: true,
    on: (e) => e.key === 'Escape',
    run: (editor, e, typing) => editor.escape({ typing }),
  },
  {
    keys: 'Enter',
    says: '경로 그리기 마치기',
    // Enter on a focused button presses that button.
    on: (e) => e.key === 'Enter' && plain(e) && e.target?.tagName !== 'BUTTON',
    run: (editor) => editor.modes.is('route') && editor.modes.finish(),
  },
  {
    keys: cmd + 'Z',
    says: '되돌리기',
    on: combo('z', false),
    run: (editor) => editor.undo(),
  },
  {
    keys: redoKeys,
    says: '다시 실행',
    on: (e) => combo('z', true)(e) || combo('y')(e),
    run: (editor) => editor.redo(),
  },
  {
    keys: cmd + 'D',
    says: '복제',
    on: combo('d'),
    run: (editor) => editor.act('duplicate'),
  },
  {
    keys: 'Delete',
    says: '삭제',
    on: (e) => plain(e) && (e.key === 'Delete' || e.key === 'Backspace'),
    run: (editor) => (editor.can('remove') ? editor.act('remove') : false),
  },
  {
    keys: alt + '↑ · ' + alt + '↓',
    says: GRID + 'm씩 올리고 내리기, Shift를 누르면 1m',
    on: (e) =>
      plain(e) && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown'),
    run: (editor, e) =>
      editor.can('raise')
        ? editor.act(
            'raise',
            (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : GRID),
          )
        : false,
  },
  {
    keys: '방향키',
    says: GRID + 'm씩 옮기기, Shift를 누르면 1m',
    on: (e) => plain(e) && e.key.startsWith('Arrow'),
    run: (editor, e) =>
      editor.can('nudge')
        ? editor.act('nudge', e.key, e.shiftKey ? 1 : GRID)
        : false,
  },
  {
    keys: 'Q · E',
    says: ROTATE_STEP + '°씩 돌리기, Shift를 누르면 90°',
    on: (e) => letter('q')(e) || letter('e')(e),
    run: (editor, e) =>
      editor.act(
        'rotate',
        (e.key.toLowerCase() === 'q' ? -1 : 1) *
          (e.shiftKey ? 90 : ROTATE_STEP),
      ),
  },
  {
    keys: 'F',
    says: '고른 것을 화면 가운데로',
    on: letter('f'),
    run: (editor) => editor.select(editor.selection, { frame: true }),
  },
  {
    keys: '?',
    says: '이 도움말',
    on: (e) => e.key === '?',
    run: (editor) => editor.help(),
  },
]
// Saving happens by itself; the habit of pressing it still works.
const save = {
  typing: true,
  on: combo('s'),
  run: (editor) => editor.saveNow(),
}

/** What the pointer does on the canvas (see canvas.js). */
const gestures = [
  { keys: '끌기', says: '가구·캐릭터·조명·클릭 영역 옮기기' },
  { keys: '↕ 손잡이 끌기', says: '고른 가구·캐릭터의 높이' },
  { keys: alt + ' + 끌기', says: '가구를 복제하며 옮기기' },
  { keys: held + ' + 끌기', says: '격자 맞춤을 잠시 바꾸기' },
  { keys: '빈 곳 끌기', says: '화면 이동' },
  { keys: '오른쪽 끌기', says: '시점 돌리기' },
  { keys: '휠', says: '확대·축소' },
]

export const shortcutHelp = Object.freeze([
  { title: '마우스', rows: gestures },
  { title: '키보드', rows: keys },
])

/** Runs the first shortcut that recognises `e`; true when it handled it. */
export function runShortcut(editor, e) {
  if (e.defaultPrevented) return false
  const typing =
    /INPUT|TEXTAREA|SELECT/.test(e.target?.tagName ?? '') ||
    !!e.target?.isContentEditable
  const hit = [...keys, save].find((k) => (!typing || k.typing) && k.on(e))
  if (!hit || hit.run(editor, e, typing) === false) return false
  e.preventDefault()
  return true
}
