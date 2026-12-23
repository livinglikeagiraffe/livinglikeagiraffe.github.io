// How a job of several minutes is told, wherever the editor waits for one.
import { el, GrowthBar } from '../ds/index.js'
import { system } from './helper-link.js'

/** "조명 굽기 · 34% · 약 8분 남음" from what the server or the helper reports. */
export const bakeText = ({ stage, bakePercent, minutesLeft }) =>
  [
    stage,
    Number.isInteger(bakePercent) && bakePercent + '%',
    minutesLeft && '약 ' + minutesLeft + '분 남음',
  ]
    .filter(Boolean)
    .join(' · ')

/** The bar of a job, or null in a stage that is not a bake. */
export const bakeBar = ({ stage, bakePercent }) =>
  stage?.includes('조명 굽기')
    ? GrowthBar({ label: stage, percent: bakePercent })
    : null

/** How long a new scene usually takes, before anyone starts one. */
export const bakeTime =
  system === 'mac'
    ? '조명 굽기는 보통 3~8분 걸립니다.'
    : '조명 굽기는 컴퓨터에 따라 10분 넘게 걸릴 수 있습니다.'

/** Said until the first percent: a Mac first compiles its graphics programs. */
export const firstBake = ({ stage, bakePercent }) =>
  stage?.includes('조명 굽기') && !(bakePercent > 0) && system === 'mac'
    ? '이 컴퓨터에서 처음 구울 때만 준비에 5~10분이 더 걸립니다.'
    : null

/** The card over a world that is still being made. */
export const worldProgress = (progress) =>
  el(
    'div',
    { class: 'world-progress' },
    GrowthBar({ label: progress.stage, percent: progress.bakePercent }),
    el('strong', {}, bakeText(progress)),
    el(
      'p',
      {},
      '새 월드를 처음 여는 준비입니다. 보통 2~6분 걸리고, 다음부터는 바로 열립니다.',
    ),
  )
