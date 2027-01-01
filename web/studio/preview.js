import {
  characterSheet,
  displayLibrary,
} from '../../shared/character-sheet.mjs'
import { api, stage } from '../ui.js'
import { stories, tourRooms } from '../room-stories.js'
import {
  el,
  Button,
  Dialog,
  Badge,
  confirmDialog,
  RoomDeck,
  OverviewButton,
} from '../ds/index.js'
import { openLayoutPreview, openVisitorScene } from '../scene.js'

export function previewLayout(saved, layout) {
  return showPreview(
    { ...saved, layout },
    {
      title: '배치 미리보기',
      description: '저장한 초안을 방문자 화면처럼 둘러봅니다.',
      open: openLayoutPreview,
    },
  )
}

export function previewCandidate(state) {
  return showPreview(state, {
    title: '제작본 검토',
    description:
      '고른 값으로 합친 결과입니다. 아직 초안에 적용되지 않았습니다.',
    open: openLayoutPreview,
  })
}

export async function previewReview(id, afterPublication, replaceWebModel) {
  const state = await api('admin/reviews/' + id)
  return showPreview(
    { ...state, layerURL: state.asset, asset: state.asset + '?base=1' },
    {
      title: '공개 전 미리보기',
      description:
        '방문자에게 공개될 파일 그대로입니다. 방과 안내 표시를 눌러 확인하세요.',
      open: openVisitorScene,
      approve: async () => {
        if (
          replaceWebModel &&
          !(await confirmDialog({
            title: '공개 중인 웹 모델을 원본으로 교체할까요?',
            message:
              '방문자에게 지금 검토한 원본 장면이 보입니다. 원본에 없는 방은 사라집니다. 글과 사진만 바꾸려면 취소하고 콘텐츠에서 발행하세요.',
            action: '원본으로 교체',
            cancel: '취소',
          }))
        )
          return false
        await api(
          'admin/reviews/' + id + '/publish',
          'POST',
          replaceWebModel ? { replaceWebModel } : undefined,
        )
        await afterPublication()
      },
    },
  )
}

async function showPreview(state, { title, description, open, approve }) {
  const target = stage()
  target.host.classList.add('preview-stage')
  const note = el('p', { class: 'preview-note', role: 'status' })
  let viewer
  const pages = stories(state.layout)
  const rooms = tourRooms(state, pages)
  const { deck, sync, destroy } = RoomDeck({
    rooms,
    select: (id) => viewer?.selectRoom(id),
    open: (page) => {
      note.textContent = page.title + ' · ' + page.summary
    },
  })
  const publish =
    approve &&
    Button({
      label: '이 결과 공개',
      variant: 'primary',
      icon: 'publish',
      disabled: true,
      onClick: async () => {
        publish.disabled = true
        try {
          if ((await approve()) === false) publish.disabled = false
          else dialog.close()
        } catch (error) {
          note.textContent = error.message
          publish.disabled = false
        }
      },
    })
  const mapControl = OverviewButton(() => viewer?.toggleOverview(), true)
  const dialog = Dialog({
    title,
    description,
    size: 'xl',
    flush: true,
    headerActions: [
      approve ? Badge({ label: '비공개', tone: 'warning', dot: true }) : null,
    ].filter(Boolean),
    children: [target.host, note],
    footer: [
      mapControl.button,
      el('span', { class: 'dialog-spacer' }),
      publish,
    ].filter(Boolean),
    onClose: () => {
      destroy()
      viewer?.dispose()
      viewer = undefined
    },
  })
  target.host.append(deck)
  dialog.open()
  // Characters of the reviewed world, drawn from the library as it is now.
  let cast = null
  try {
    viewer = await open(target, state, {
      tour: true,
      onRoom: (id, opts) => {
        if (!opts?.keepCard) sync(id)
      },
      onOverview: mapControl.setOverview,
      onReady: () => {
        if (publish && dialog.isOpen) publish.disabled = false
      },
      onPick: (owner) => !!cast?.pick(owner),
      onSpot: (s) => {
        const page = pages.find((p) => p.id === s.action.page)
        note.textContent =
          s.label + ' · ' + (page?.summary || s.action.url || '연결 확인 필요')
      },
    })
    if (open === openLayoutPreview && state.layout.characters?.length) {
      const catalog = await api('admin/characters')
      state.characters = {
        ...characterSheet(state.layout, displayLibrary(catalog)),
        base: '/api/admin/characters/files/',
      }
    }
    if (state.characters && dialog.isOpen)
      cast = (await import('../visitor-characters.js')).visitorCharacters(
        viewer,
        state,
        {
          onPage: (page, c) => {
            const p = pages.find((x) => x.id === page)
            note.textContent = c.label + ' · ' + (p?.summary || p?.title || '')
          },
        },
      )
    if (!dialog.isOpen) {
      viewer?.dispose()
      viewer = undefined
    }
  } catch (e) {
    dialog.close()
    throw e
  }
}
