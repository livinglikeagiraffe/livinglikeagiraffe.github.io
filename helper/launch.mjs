// Used by both launchers: starts the current release and prints the link that
// pairs a browser with it. Checks the answer is ours before printing the key.
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHmac, randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import {
  bridgeOrigin,
  publisherVersion,
  studioOrigin,
} from '../shared/helper-connection.mjs'
import { Installation } from './installation.mjs'

const installation = new Installation(process.argv[2])
installation.startBridge()
for (let n = 0; n < 120; n++) {
  try {
    const secret = (
      await fs.readFile(path.join(installation.root, 'connection.key'), 'utf8')
    ).trim()
    const challenge = randomUUID()
    // Naming our version makes an earlier release that is still running here
    // hand over to this one.
    const r = await fetch(bridgeOrigin + '/status', {
      method: 'POST',
      headers: { Origin: studioOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge, version: publisherVersion }),
      signal: AbortSignal.timeout(1500),
    })
    const proof = createHmac('sha256', Buffer.from(secret, 'hex'))
      .update(challenge)
      .digest('hex')
    const status = await r.json()
    if (status.proof === proof && status.publisherVersion === publisherVersion) {
      process.stdout.write(studioOrigin + '/studio#helper=' + secret)
      process.exit(0)
    }
  } catch {
    /* The process may still be loading. */
  }
  await setTimeout(250)
}
console.error('도우미가 응답하지 않습니다. 컴퓨터를 다시 시작한 뒤 열어 주세요.')
process.exitCode = 1
