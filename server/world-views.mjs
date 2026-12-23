import { migrate } from './layout.mjs'

export function editorView(snap, model) {
  return {
    id: snap.id,
    model: snap.model,
    layout: migrate(snap.layout),
    rooms: model.rooms,
    view: model.view,
    render: 'editor',
    options: model.options,
    kinds: [...new Map(model.items.map((i) => [i.kind, i.label]))].map(
      ([kind, label]) => ({ kind, label }),
    ),
    lights: model.lights,
    sourceLights: model.sourceLights,
    asset: '/api/admin/model/' + snap.model,
  }
}

export function visitorView(snap, model, asset) {
  return {
    id: snap.id,
    layout: snap.layout,
    rooms: model.rooms,
    view: model.view,
    render: 'visitor',
    asset,
  }
}

export function publishedState(state, snapshot) {
  const same =
    state.published.id === snapshot.id &&
    state.published.asset === snapshot.asset &&
    JSON.stringify(state.published.cast ?? null) ===
      JSON.stringify(snapshot.cast ?? null)
  return {
    ...state,
    published: snapshot,
    previous: same ? state.previous : state.published,
    job: { ...state.job, status: '공개 완료' },
  }
}

/** Swaps the two public scenes. A preview is made from the draft alone, so it
    goes on. A job that publishes by itself would undo this, and a finished one
    describes a scene that is not public any more. */
export function restoredState({ job, ...state }) {
  const preview = job?.kind === 'review' && job.status !== '공개 완료'
  return {
    ...state,
    published: state.previous,
    previous: state.published,
    job: preview ? job : null,
  }
}
