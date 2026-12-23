// One job's line to the studio. Hides a shaky connection from the job, and
// ends the job as soon as the studio no longer wants its result.
import { setTimeout as wait } from 'node:timers/promises'
import { publisherVersion, taskURL } from '../shared/helper-connection.mjs'

// A laptop that just woke up or changed networks is back within a few minutes.
const retries = [2000, 5000, 15000, 30000, 60000, 60000]
// 96 MiB takes this long on a slow home connection.
const patience = 15 * 60 * 1000
const interval = 15000

export function studioTask(
  ticket,
  origin,
  { delays = retries, every = interval } = {},
) {
  const url = taskURL(ticket, origin)
  const headers = {
    'X-Publisher-Version': publisherVersion,
    Authorization: 'Bearer ' + url.hash.slice(1),
  }
  url.hash = ''
  const stopped = new AbortController()
  let timer

  async function send(action, method, body, extra) {
    let response, bytes
    try {
      response = await fetch(url.href + '/' + action, {
        method,
        body,
        headers: { ...headers, ...extra },
        redirect: 'error',
        signal: AbortSignal.timeout(patience),
      })
      // A connection can also end halfway through a large file.
      bytes = await response.arrayBuffer()
    } catch (cause) {
      throw Error(
        '인터넷 연결이 끊겨 작업을 마치지 못했습니다. 연결을 확인하고 다시 시도하세요.',
        { cause },
      )
    }
    if (response.ok) return new Response(bytes, response)
    const answer = await new Response(bytes).json().catch(() => null)
    throw Object.assign(
      Error(answer?.error || '요청 실패 ' + response.status),
      {
        status: response.status,
        retry: answer?.retry,
        outdated: answer?.outdated,
      },
    )
  }

  // `once`: repeating it when no answer came could look like a second helper.
  async function request(action, method, body, { extra, once } = {}) {
    for (const delay of [...delays, null])
      try {
        return await send(action, method, body, extra)
      } catch (error) {
        if (error.cause)
          console.error(action, String(error.cause), error.cause.cause ?? '')
        // An answer below 500 is the studio's decision, not the connection's.
        if (error.status < 500 && !error.retry) throw error
        if (once && !error.retry) throw error
        if (delay === null) throw error
        await wait(delay)
      }
  }

  async function watch() {
    try {
      await send('wanted', 'GET')
    } catch (error) {
      if ([403, 409].includes(error.status)) return stopped.abort(error)
    }
    if (timer) timer = setTimeout(watch, every)
  }

  return {
    request,
    signal: stopped.signal,
    async start(claimWaiting) {
      const answer = await (
        await request('start', 'POST', undefined, {
          extra: claimWaiting && { 'X-Publisher-Claim': 'waiting' },
          once: !headers['X-Publisher-Attempt'],
        })
      ).json()
      headers['X-Publisher-Attempt'] = answer.attempt
      clearTimeout(timer)
      timer = setTimeout(watch, every)
      return answer
    },
    close() {
      clearTimeout(timer)
      timer = null
    },
  }
}
