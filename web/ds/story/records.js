import { el } from '../dom.js'

// The two introductory lines are editable in the same field as the original.
// Only consume a complete lead, so partial edits remain visible as ordinary text.
export function splitBrief(page) {
  const match =
    /^취지 *\| *([^\r\n]+)\r?\n프로그램 *\| *([^\r\n]+)\r?\n\s*([\s\S]+)/.exec(
      page.body || '',
    )
  if (!match) return { page }
  const [, purpose, program, body] = match
  return { page: { ...page, body }, purpose, program }
}

export function eventBrief({ purpose, program }) {
  return el(
    'div',
    { class: 'event-brief' },
    el('span', { class: 'record-label' }, '행사 개요 · AI 편집'),
    el('h2', {}, purpose),
    el('p', {}, program),
    el('span', { class: 'record-label' }, '행사 기록 · 원문'),
  )
}

// A partner can have a different role at every event. Never infer a role
// from a handle, an appearance in a photograph or a venue name.
export function partnerEvents(sections) {
  const groups = new Map()
  for (const section of sections) {
    const [header, ...lines] = section.text.split('\n')
    const [, name, date] = /^행사 *\| *([^|]+?) *\| *(.+)$/.exec(header) || []
    if (!name || !date) return null
    const key = name + ' ' + date
    if (!groups.has(key)) groups.set(key, { name, date, entries: [] })
    const [rows, ...copy] = lines
      .join('\n')
      .trim()
      .split(/\n\s*\n/)
    const roles = rows.split('\n').map((row) => row.split(/\s*\|\s*/))
    if (roles.some((row) => row.length !== 2 || !row.every((s) => s.trim())))
      return null
    groups.get(key).entries.push({ section, roles, copy })
  }
  return Array.from(groups.values())
}

export function partnerDirectory(groups, images, source) {
  const links = []
  const records = [...groups]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(({ name, date, entries }, i) => {
      const rows = [],
        notes = []
      for (const { section, roles, copy } of entries) {
        for (const [label, value] of roles)
          rows.push(el('div', {}, el('dt', {}, label), el('dd', {}, value)))
        if (copy.length)
          notes.push(
            el(
              'details',
              { class: 'partner-note' },
              el('summary', {}, '협찬 소개 원문'),
              copy.map((s) => el('p', {}, s)),
            ),
          )
        links.push(
          source(
            {
              ...section,
              text: name + ' · ' + roles.map((r) => r[0]).join(' / '),
            },
            links.length,
          ),
        )
      }
      return el(
        'section',
        {
          id: 'partner-event-' + i,
          'data-topic': name,
          class: 'partner-event',
        },
        el('span', { class: 'record-label' }, date),
        el('h2', {}, name),
        el('dl', { class: 'project-credits' }, rows),
        notes,
      )
    })
  return el(
    'div',
    { class: 'detail-body partner-directory' },
    records,
    images.length > 0 &&
      el(
        'div',
        { class: 'partner-album' },
        el('h2', {}, groups[0].name + ' · 현장 사진'),
        el('div', { class: 'partner-grid' }, images),
      ),
    el(
      'section',
      { id: 'project-sources', class: 'source-list', 'data-topic': '출처' },
      el('h2', {}, '출처'),
      links,
    ),
  )
}
