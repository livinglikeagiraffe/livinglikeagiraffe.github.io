// Used by both launchers: starts the current release and prints the link that
// pairs a browser with it. Checks the answer is ours before printing the key.
// With a code from a studio tab, it approves that tab to fetch the key itself.
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHmac, randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import {
  bridgeOrigin,
  pairingCode,
  publisherVersion,
  studioOrigin,
} from '../shared/helper-connection.mjs'
import { Installation } from './installation.mjs'

const [, , root, code] = process.argv
const post = async (route, body) =>
  (
    await fetch(bridgeOrigin + route, {
      method: 'POST',
      headers: { Origin: studioOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(1500),
    })
  ).json()
const installation = new Installation(root)
installation.startBridge()
const began = Date.now()
while (Date.now() - began < 30000) {
  try {
    const secret = (
      await fs.readFile(path.join(installation.root, 'connection.key'), 'utf8')
    ).trim()
    const challenge = randomUUID()
    // Naming our version makes an earlier release that is still running here
    // hand over to this one. While it finishes a job it stays, and will do.
    const status = await post('/status', {
      challenge,
      version: publisherVersion,
    })
    const sign = (text) =>
      createHmac('sha256', Buffer.from(secret, 'hex'))
        .update(text)
        .digest('hex')
    if (
      status.proof === sign(challenge) &&
      (status.publisherVersion === publisherVersion ||
        Date.now() - began > 8000)
    ) {
      if (pairingCode.test(code))
        await post('/approve', { code, proof: sign('pair ' + code) })
      process.stdout.write(studioOrigin + '/studio#helper=' + secret)
      process.exit(0)
    }
  } catch {
    /* The process may still be loading. */
  }
  await setTimeout(250)
}
console.error(
  '도우미가 응답하지 않습니다. 컴퓨터를 다시 시작한 뒤 열어 주세요.',
)
process.exitCode = 1
