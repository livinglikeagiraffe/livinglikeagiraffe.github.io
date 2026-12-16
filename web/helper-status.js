// Only these two released bridge addresses can be checked. The old bridge
// answers a pairing challenge but never receives a job ID or a run request.
import {
  bridgeOrigin,
  legacyBridgeOrigin,
  publisherVersion,
} from '../shared/helper-connection.mjs'

export async function pairedStatus(secret, job, post) {
  if (!/^[a-f0-9]{64}$/.test(secret)) return null
  const raw = Uint8Array.from(secret.match(/../g), (v) => parseInt(v, 16))
  const key = await crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  for (const origin of [bridgeOrigin, legacyBridgeOrigin]) {
    const challenge = crypto.randomUUID()
    try {
      const status = await post(
        origin,
        '/status',
        origin === bridgeOrigin ? { challenge, job } : { challenge },
      )
      if (!/^[a-f0-9]{64}$/.test(status?.proof)) continue
      const proof = Uint8Array.from(status.proof.match(/../g), (v) =>
        parseInt(v, 16),
      )
      if (
        !(await crypto.subtle.verify(
          'HMAC',
          key,
          proof,
          new TextEncoder().encode(challenge),
        ))
      )
        continue
      return {
        status,
        compatible:
          origin === bridgeOrigin &&
          status.publisherVersion === publisherVersion,
      }
    } catch {
      // The current bridge may be offline while the paired v5 one is running.
    }
  }
  return null
}
