// Rows are stored as editable text and URL pairs, never HTML.
export function profileUrl(input) {
  const value = input.trim()
  return /^@[a-zA-Z0-9._]{1,30}$/.test(value)
    ? 'https://www.instagram.com/' + value.slice(1) + '/'
    : value
}

// Preserve the original byline if its archived profile is unavailable.
// An explicit replacement in Studio always takes precedence.
const unavailable = new Set(['@nnninnhl', '@kmsones'])
export function archivedProfile(name) {
  if (
    !/^@[a-zA-Z0-9._]{1,30}$/.test(name) ||
    unavailable.has(name.toLowerCase())
  )
    return ''
  return profileUrl(name)
}

export function readCredits(text = '') {
  return text.split('\n').flatMap((line) => {
    const start = line.includes('|') ? line.indexOf('|') : line.indexOf('@')
    if (!line.trim()) return []
    const role = start < 0 ? '' : line.slice(0, start).trim()
    const names = (
      start < 0 ? line : line.slice(start).replace(/^\|/, '')
    ).trim()
    return names
      .split(/\s+(?=@)/)
      .filter(Boolean)
      .map((name) => ({
        role,
        name,
        url: archivedProfile(name),
      }))
  })
}

export function emptyRecord() {
  return { intro: '', date: '', venue: '', people: [], sources: [] }
}

export function recordForForm(page) {
  if (page.article?.record) return page.article.record
  const links = [page.url, page.extraUrl].filter(Boolean)
  return {
    ...emptyRecord(),
    date: page.date ?? '',
    venue: page.venue ?? '',
    intro: page.body ?? '',
    people: readCredits(page.credits),
    sources: links.map((url, i) => ({
      url,
      label: i ? '현장 기록' : '행사 원문',
    })),
  }
}
