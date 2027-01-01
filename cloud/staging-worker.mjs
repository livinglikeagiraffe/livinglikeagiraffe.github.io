// Test-only entry point. No production bindings or fallback to the main workflow.
import { createHash, timingSafeEqual } from 'node:crypto'
import { onRequest } from '../functions/api/[[path]].js'

const digest = (value) => createHash('sha256').update(value).digest()
const matches = (value, expected) =>
  !!value && !!expected && timingSafeEqual(digest(value), digest(expected))
const blocked = () => new Response(null, { status: 404 })
const gateCookie = '__Host-studio-trial'
const cookie = (gate) => digest('trial-session/' + gate).toString('hex')
const form = (failed) =>
  new Response(
    '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>리라지 비공개 시험</title><h1>리라지 비공개 시험</h1>' +
      '<p>시험용 관리자 키를 입력하세요. 여기서 공개하거나 복원해도 운영 사이트에는 반영되지 않습니다.</p>' +
      (failed
        ? '<p role="alert">시험용 키를 확인하고 다시 시도하세요.</p>'
        : '') +
      '<form action="/_studio_trial" method="post"><label>시험용 키 <input type="password" name="key" required autocomplete="current-password" maxlength="128"></label> <button>스튜디오 열기</button></form></html>',
    {
      status: failed ? 403 : 200,
      headers: {
        'Content-Type': 'text/html;charset=utf-8',
        'Content-Security-Policy':
          "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
      },
    },
  )

function api(request, env, ctx) {
  const path = new URL(request.url).pathname.slice(5).split('/')
  return onRequest({
    request,
    env,
    params: { path },
    waitUntil: (p) => ctx.waitUntil(p),
    next: blocked,
  })
}

async function serve(request, env, ctx) {
  const url = new URL(request.url)
  const { pathname } = url
  if (
    !env.STUDIO ||
    !env.FILES ||
    !env.ASSETS ||
    !(env.TEST_GATE?.length >= 32) ||
    !(env.BLEND_RUNNER_KEY?.length >= 32) ||
    env.BLEND_DISPATCH_TOKEN !== undefined ||
    !/^[a-f0-9]{40}$/.test(env.BLEND_PREVIEW_SHA)
  )
    return blocked()
  if (pathname === '/_studio_trial' && request.method === 'POST') {
    const len = Number(request.headers.get('Content-Length'))
    if (
      request.headers.get('Origin') !== url.origin ||
      !(len > 0 && len <= 1024) ||
      !request.headers
        .get('Content-Type')
        ?.startsWith('application/x-www-form-urlencoded')
    )
      return blocked()
    const key = new URLSearchParams(await request.text()).get('key')
    const login = await api(
      new Request(url.origin + '/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      }),
      env,
      ctx,
    )
    if (!login.ok || !login.headers.get('Set-Cookie')) return form(true)
    const headers = new Headers({ Location: '/studio' })
    headers.append('Set-Cookie', login.headers.get('Set-Cookie'))
    headers.append(
      'Set-Cookie',
      gateCookie +
        '=' +
        cookie(env.TEST_GATE) +
        '; Path=/; Max-Age=28800; HttpOnly; Secure; SameSite=Strict',
    )
    return new Response(null, { status: 303, headers })
  }
  const pass =
    matches(request.headers.get('X-Studio-Test'), env.TEST_GATE) ||
    matches(
      /(?:^|;\s*)__Host-studio-trial=([a-f0-9]{64})(?:;|$)/.exec(
        request.headers.get('Cookie') ?? '',
      )?.[1],
      cookie(env.TEST_GATE),
    )
  const runner =
    pathname.startsWith('/api/helper/blend-zip/') &&
    matches(
      request.headers.get('Authorization'),
      'Bearer ' + env.BLEND_RUNNER_KEY,
    )
  if (!pass && !runner)
    return request.method === 'GET' && pathname === '/studio'
      ? form(false)
      : blocked()
  if (pathname.startsWith('/api/')) return api(request, env, ctx)
  if (!['GET', 'HEAD'].includes(request.method)) return blocked()
  return env.ASSETS.fetch(
    new Request(request.url, {
      method: request.method,
      headers: {
        Accept: request.headers.get('Accept') || '*/*',
      },
    }),
  )
}

export default {
  async fetch(request, env, ctx) {
    const response = await serve(request, env, ctx)
    const result = new Response(response.body, response)
    result.headers.set('Cache-Control', 'private, no-store')
    result.headers.set('Referrer-Policy', 'no-referrer')
    result.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
    return result
  },
}
