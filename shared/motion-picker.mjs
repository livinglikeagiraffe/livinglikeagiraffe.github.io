import { replacements } from './riragi-motion-revisions.mjs'

export const motionGroups = Object.freeze(['이동·전환', '일상·대화', '앉기', '춤·파티', '작업·소품'])
const clubDance = /하우스 (?:잭|크로스)|상체 펌프|러닝맨 셔플|페스티벌 드롭/
const preferredWalk = '70d71e825ca265b1/Kimodo · 가벼운 기본 걷기'
const display = new Map([
  [preferredWalk, '가벼운 기본 걷기'],
  ['6db0d02a6f1ae940/Kimodo · 가벼운 경쾌한 걷기', '가벼운 경쾌한 걷기'],
  ['b12c58de69aadd34/옥상 춤 · 느긋한 그루브', '옥상 그루브 · 기본'],
  ['928ca3d9ccefdf1b/옥상 춤 · 상하 바운스 강한 실험', '옥상 그루브 · 강한 바운스'],
])
// Where a clip was made is not part of what an operator calls it.
const plain = (name) => name.replace(/^Kimodo · /, '')
/** What a motion value (`file/clip`) is called. */
export const motionName = (ref) =>
  display.get(ref) ?? plain(ref.slice(ref.indexOf('/') + 1))
function category(name) {
  if (clubDance.test(name) || /DJ|춤|그루브|파티|리듬|큰 스텝|환호/.test(name)) return motionGroups[3]
  if (/벤치|방석|앉|일어나|의자|영사기/.test(name)) return motionGroups[2]
  if (/재료|작업대|대야|배추|김장|손 털고|진열대|소맷단|핏/.test(name)) return motionGroups[4]
  if (/걷|walk|조깅|jog|출발|회전|제자리.*돌|멈추|감속|비켜주/.test(name)) return motionGroups[0]
  return motionGroups[1]
}
export const isWalkLoop = (name) =>
  /걷기|걷는|조깅|\bwalk\b|\bjog\b/i.test(name) &&
  !/시작|멈춤|감속|정지|출발|start|stop/i.test(name)
const roomNames = {
  rooftop: /옥상|파티|DJ|김장|배추|대야|그루브|작업대/, sauna: /벤치/,
  supporters: /방석|바닥에 앉/, sports: /조깅|출발선|완주|영사기|의자/,
  vintage: /진열대|소맷단|핏/, plaza: /스트레칭|어깨 리듬|큰 스텝/,
}
const normalized = (x) => x.normalize('NFKC').toLocaleLowerCase('ko')
/**
 * The motions of `library`, each with what it is called and its group. `model`
 * keeps those that fit it, `room` puts what suits it first and `query` narrows
 * them. A motion replaced by a newer one shows only as the `current` value, or
 * with `previous`.
 */
export function motionChoices(library, { model, current, room, query = '', previous = false } = {}) {
  const terms = normalized(query).trim().split(/\s+/).filter(Boolean)
  const all = new Map()
  for (const file of library.motions)
    if (!model || file.matched?.[model])
      for (const clip of file.clips) {
        const value = file.id + '/' + clip.name
        all.set(value, {
          value, name: clip.name, label: motionName(value), fileId: file.id,
          file: file.name, duration: clip.duration, group: category(clip.name),
          recommended: !!roomNames[room]?.test(clip.name) || (room === 'rooftop' && clubDance.test(clip.name)),
        })
      }
  const replaced = (id) => {
    const visited = new Set([id])
    for (let next = replacements.get(id); next && !visited.has(next); next = replacements.get(next)) {
      if (all.has(next)) return true
      visited.add(next)
    }
    return false
  }
  const rows = [...all.values()].map(x => ({...x, previous: replaced(x.value)}))
    .filter(x => (previous || !x.previous || x.value === current) &&
      terms.every(q => normalized(x.label+' '+x.name+' '+x.group+' '+x.file).includes(q)))
  const counts = new Map(), fileCounts = new Map()
  for (const x of rows) {
    counts.set(x.label, (counts.get(x.label) ?? 0) + 1)
    const k = x.label + '/' + x.file
    fileCounts.set(k, (fileCounts.get(k) ?? 0) + 1)
  }
  for (const x of rows) {
    const collide = counts.get(x.label) > 1
    const sameFile = fileCounts.get(x.label + '/' + x.file) > 1
    if (collide) x.label += ' · ' + x.file
    if (sameFile) x.label += ' [' + x.value.split('/')[0].slice(0,8) + ']'
    if (x.previous) x.label += ' · 이전 버전'
  }
  if (current && !all.has(current) && !terms.length)
    rows.unshift({value:current,label:'맞지 않는 동작 · '+motionName(current),group:'현재 선택'})
  return rows.sort((a,b) => Number(b.recommended)-Number(a.recommended))
}
export function routeWalkChoice(library, model, own = []) {
  const rows = motionChoices(library, {model})
  return rows.find(x => x.value === preferredWalk)?.value ??
    rows.find(x => isWalkLoop(x.name))?.value ??
    own.find(id => rows.some(x => x.value === id)) ??
    rows[0]?.value ?? null
}
