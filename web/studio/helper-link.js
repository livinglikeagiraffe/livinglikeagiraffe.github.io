// This tab's one connection to the desktop helper. It owns the pairing key, the
// browser permission, and starting or installing the app. Screens read `state`,
// call one of the actions, and never decide by themselves whether it is running.
import {
  bridgeOrigin,
  publisherVersion,
} from '../../shared/helper-connection.mjs'
import { busy, linkState, pairedStatus } from './helper-status.js'
import { el } from '../ds/index.js'

const pairing = 'giraffe.studio.helper'
const agent = navigator.userAgent
// Chrome tells an Intel Mac apart, which cannot run the helper, after a moment.
let intel = false
export const system = /Windows/.test(agent)
  ? 'windows'
  : /Macintosh/.test(agent)
    ? 'mac'
    : null
// WebKit blocks an HTTPS page from reaching http://127.0.0.1.
const browserSupported = !(/Safari/.test(agent) && !/Chrom/.test(agent))
const downloads = {
  mac: '/downloads/giraffe-publisher-mac.zip?v=' + publisherVersion,
  windows: '/downloads/giraffe-publisher-windows.exe?v=' + publisherVersion,
}
// How long an answer may take. Pairing waits for a person to press a button.
const patience = { start: 20000, pair: 90000, update: 60000, install: Infinity }

// The launcher opens /studio#helper=<key>. Keep the key and drop it from the URL.
const fragment = /^#helper=([0-9a-f]{64})$/.exec(location.hash)
let arrived = !!fragment && location.pathname.replace(/\/$/, '') === '/studio'
if (arrived) {
  localStorage.setItem(pairing, fragment[1])
  history.replaceState(history.state, '', location.pathname + location.search)
}

const secret = () => localStorage.getItem(pairing)
const listeners = new Set()
const waiting = 'giraffe.studio.installing'
let found = null,
  checked = false,
  // Reloading the tab does not end an installation.
  attempt = sessionStorage.getItem(waiting) && 'install',
  code = null,
  strangerSince = 0,
  deadline = 0,
  timer = 0,
  issued = 0,
  applied = 0,
  // Set once the bridge answered in this tab, so a one-time permission or a
  // page that needs none is not mistaken for one that still has to ask.
  reached = false

// Browsers without this permission reject the name; they are checked directly.
const permission = navigator.permissions
  ?.query({ name: 'loopback-network' })
  .then((status) => {
    status.addEventListener('change', () => check())
    return status
  })
  .catch(() => null)
let permissionStatus = null
const permissionState = () =>
  reached && permissionStatus?.state === 'prompt'
    ? 'granted'
    : permissionStatus?.state

const current = () =>
  linkState({
    found,
    // A new installation hands its key to the default browser on its own. Ask
    // for a click here only when that turned out to be another one.
    stranger:
      strangerSince > 0 &&
      (attempt !== 'install' || Date.now() - strangerSince > 10000),
    checked,
    secret: secret(),
    permission: permissionState(),
    attempt,
    system: intel ? null : system,
    browserSupported,
  })
let last = current()
function settle() {
  if (found?.compatible) attempt = null
  if (attempt !== 'install') sessionStorage.removeItem(waiting)
  const next = current()
  if (next === last) return
  last = next
  for (const listener of listeners) listener(next)
}

if (system === 'mac')
  navigator.userAgentData
    ?.getHighEntropyValues(['architecture'])
    .then(({ architecture }) => {
      intel = architecture === 'x86'
      settle()
    })
    .catch(() => {})

async function post(origin, route, value, patienceMs = 4500) {
  const response = await fetch(origin + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    targetAddressSpace: 'loopback',
    body: JSON.stringify(value),
    signal: AbortSignal.timeout(patienceMs),
  })
  if (!response.ok) throw Error('도우미 연결을 확인하세요.')
  return response.json()
}

// Returns the compatible helper's status, `busy` when a connected helper is
// working too hard to answer, or null. Never raises the browser's permission
// question; only connect() does.
async function check(job) {
  permissionStatus = await permission
  const number = ++issued
  const allowed = !['denied', 'prompt'].includes(permissionState())
  if (allowed && code) await collectKey()
  const key = secret()
  const result = allowed && key ? await pairedStatus(key, job, post) : null
  const stranger = allowed && !result && (await answers())
  if (result === busy && found?.compatible) return busy
  if (number > applied) {
    applied = number
    found = result === busy ? null : result
    strangerSince = stranger ? strangerSince || Date.now() : 0
    reached ||= !!found || stranger
    checked = true
    // Keep asking through the restart that ends an update.
    if (found?.status.update?.stage) begin('update')
    else settle()
  }
  // A helper waiting to be replaced still finishes, and reports, its job.
  const { stage, error } = result?.status ?? {}
  return result?.compatible || (stage && !error) ? result.status : null
}

const answers = (patienceMs) =>
  post(
    bridgeOrigin,
    '/status',
    { challenge: crypto.randomUUID() },
    patienceMs,
  ).then(
    () => true,
    () => false,
  )
// The launcher approved this tab's code; the key comes back once.
async function collectKey() {
  const answer = await post(bridgeOrigin, '/pair', { code }).catch(() => null)
  if (!/^[0-9a-f]{64}$/.test(answer?.key)) return
  code = null
  localStorage.setItem(pairing, answer.key)
}

async function connect() {
  reached = await answers(60000)
  await check()
}

function watch() {
  clearTimeout(timer)
  timer = setTimeout(async () => {
    // Whoever waits for the helper to appear expects the browser's question.
    // Browsers ask it once the helper answers, not while its port is closed.
    const asks =
      ['install', 'pair'].includes(attempt) && permissionState() === 'prompt'
    if (!document.hidden) await (asks ? connect() : check())
    if (!(attempt in patience)) return
    if (Date.now() > deadline) {
      attempt = 'missed'
      settle()
    } else watch()
  }, 1500)
}
function begin(next) {
  attempt = next
  deadline = Date.now() + patience[next]
  settle()
  watch()
}
// Custom schemes need the click that is still being handled.
function start() {
  location.assign('giraffe-studio://start')
  begin('start')
}
function pair() {
  code = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  location.assign('giraffe-studio://pair/' + code)
  begin('pair')
}
const reload = () => location.reload()
const copyAddress = () =>
  navigator.clipboard.writeText(location.origin + '/studio')
function security() {
  location.assign(
    'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security',
  )
}
function install() {
  el('a', { href: downloads[system], download: '' }).click()
  sessionStorage.setItem(waiting, 'yes')
  begin('install')
}

async function run(ticket, retry) {
  const raw = Uint8Array.from(secret().match(/../g), (v) => parseInt(v, 16))
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [
    'encrypt',
  ])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(ticket),
  )
  const sealed = btoa(String.fromCharCode(...iv, ...new Uint8Array(cipher)))
  return post(bridgeOrigin, '/run', { sealed, retry })
}

// Another tab received the key from the launcher. Someone who asked for that here
// expects the browser's question now and need not press anything for it.
addEventListener('storage', (event) => {
  if (event.key !== pairing || !event.newValue) return
  const asked = attempt !== null
  attempt = null
  if (asked && permissionState() === 'prompt') connect()
  else check()
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && checked && last !== 'ready') check()
})

if (attempt) begin(attempt)

export const helperLink = Object.freeze({
  get state() {
    return current()
  },
  get paired() {
    return !!secret()
  },
  get update() {
    return found?.status.update
  },
  check,
  run,
  actions: Object.freeze({
    connect,
    start,
    pair,
    install,
    security,
    reload,
    copyAddress,
  }),
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
})

// The launcher can only open a new tab. When the studio is already open in
// another one, that tab continues and this one just says so.
const tabs = new BroadcastChannel('giraffe.studio.tabs')
export function answerNewTabs() {
  tabs.onmessage = ({ data }) => {
    if (data === 'open?') tabs.postMessage('here')
  }
}
export function openedBesideStudio() {
  if (!arrived) return Promise.resolve(false)
  arrived = false
  return new Promise((resolve) => {
    const none = setTimeout(() => resolve(false), 300)
    tabs.onmessage = ({ data }) => {
      if (data !== 'here') return
      clearTimeout(none)
      resolve(true)
    }
    tabs.postMessage('open?')
  })
}
