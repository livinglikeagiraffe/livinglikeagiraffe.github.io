// Only released bridge addresses can be checked. The current one also hears which
// version this studio needs and updates itself to it. A bridge from before v13
// cannot; it answers a pairing challenge and never receives a job.
import {
  bridgeOrigin,
  olderBridgeOrigins,
  publisherVersion,
} from '../../shared/helper-connection.mjs'

const fromHex = (hex) =>
  Uint8Array.from(hex.match(/../g), (v) => parseInt(v, 16))

export const busy = Symbol('busy')

export async function pairedStatus(secret, job, post) {
  if (!/^[a-f0-9]{64}$/.test(secret)) return null
  const key = await crypto.subtle.importKey(
    'raw',
    fromHex(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  async function ask(origin, extra) {
    const challenge = crypto.randomUUID()
    try {
      const status = await post(origin, '/status', { challenge, ...extra })
      const proven =
        /^[a-f0-9]{64}$/.test(status?.proof) &&
        (await crypto.subtle.verify(
          'HMAC',
          key,
          fromHex(status.proof),
          new TextEncoder().encode(challenge),
        ))
      return proven ? status : null
    } catch (error) {
      // A closed port refuses at once. No answer in time means the helper is
      // running but busy, e.g. optimizing the baked model.
      return error?.name === 'TimeoutError' ? busy : null
    }
  }
  const current = await ask(bridgeOrigin, { job, version: publisherVersion })
  if (current === busy) return busy
  if (current)
    return {
      status: current,
      compatible: current.publisherVersion === publisherVersion,
    }
  const older = await Promise.all(olderBridgeOrigins.map((o) => ask(o)))
  const status = older.find((answer) => answer && answer !== busy)
  return status ? { status, compatible: false } : null
}

// Names the one situation the editor is in. `attempt` is what they last asked
// for: 'install', 'start', 'pair' (open the installed app once more so it hands
// over its key), or 'missed' when that got no answer in time. 'update' covers the
// moment in which an updating helper restarts and does not answer. `stranger` is
// a helper that runs here but shares no key with this browser.
export function linkState({
  found,
  stranger,
  checked,
  secret,
  permission,
  attempt,
  system,
  browserSupported,
}) {
  if (found?.compatible) return 'ready'
  if (!system) return 'unsupported'
  if (!browserSupported) return 'browser'
  if (permission === 'denied') return 'blocked'
  if (secret && permission === 'prompt') return 'permission'
  if (found?.status.update?.studioChanged) return 'stale'
  if (found?.status.update?.error) return 'updateFailed'
  if (found?.status.update || attempt === 'update') return 'updating'
  if (stranger && attempt !== 'pair') return 'unpaired'
  if (attempt === 'install') return 'installing'
  if (found) return 'outdated'
  if (attempt === 'start') return 'starting'
  if (attempt === 'pair') return 'pairing'
  if (attempt === 'missed') return 'missing'
  if (!secret) return 'absent'
  return checked ? 'off' : 'checking'
}
