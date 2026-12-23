// The browser can submit one encrypted, revision-scoped ticket. It gets the
// pairing key from the desktop launcher: in the link that opens the studio, or
// by naming the code that it just handed to the launcher in a giraffe-studio:
// link. Only this computer's owner can have approved that code.
import http from 'node:http'
import {
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  bridgePort,
  pairingCode,
  publisherVersion,
  studioOrigin,
  taskURL,
} from '../shared/helper-connection.mjs'
import { Installation } from './installation.mjs'
import { publish } from './publish.mjs'
import { installLatest } from './release.mjs'
import { updates } from './updates.mjs'
import { progress } from '../server/job-progress.mjs'
import { stayAwake } from './stay-awake.mjs'

export function bridge({
  key,
  origin = studioOrigin,
  port = bridgePort,
  run = publish,
  notice = () => undefined,
}) {
  const jobs = new Map()
  const approved = new Map()
  const sign = (text) => createHmac('sha256', key).update(text).digest('hex')
  let tail = Promise.resolve()
  const server = http.createServer(
    { requestTimeout: 10000, headersTimeout: 10000 },
    async (req, res) => {
      function send(status, data) {
        res.writeHead(status, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify(data))
      }
      if (
        req.headers.host !== '127.0.0.1:' + (port || req.socket.localPort) ||
        req.headers.origin !== origin
      )
        return send(403, {})
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'POST')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
        return send(204, null)
      }
      if (
        req.method !== 'POST' ||
        req.headers['content-type'] !== 'application/json'
      )
        return send(405, {})
      try {
        const chunks = []
        let size = 0
        for await (const part of req) {
          if ((size += part.length) > 2048) return send(413, {})
          chunks.push(part)
        }
        const data = JSON.parse(Buffer.concat(chunks))
        if (req.url === '/status' && /^[0-9a-f-]{36}$/.test(data.challenge)) {
          const proof = sign(data.challenge)
          const job = jobs.get(data.job)
          return send(200, {
            proof,
            publisherVersion,
            update: notice(data.version),
            ...job?.progress.view,
            error: job?.error,
          })
        }
        if (req.url === '/approve' && pairingCode.test(data.code)) {
          const proof = Buffer.from(sign('pair ' + data.code))
          const given = Buffer.from(String(data.proof))
          if (proof.length !== given.length || !timingSafeEqual(proof, given))
            return send(403, {})
          approved.set(data.code, Date.now() + 120000)
          return send(200, {})
        }
        if (req.url === '/pair' && pairingCode.test(data.code)) {
          const until = approved.get(data.code)
          approved.delete(data.code)
          return send(
            200,
            until > Date.now() ? { key: key.toString('hex') } : {},
          )
        }
        if (req.url !== '/run') return send(404, {})
        const sealed = Buffer.from(data.sealed, 'base64')
        const decipher = createDecipheriv(
          'aes-256-gcm',
          key,
          sealed.subarray(0, 12),
        )
        decipher.setAuthTag(sealed.subarray(-16))
        const ticket = Buffer.concat([
          decipher.update(sealed.subarray(12, -16)),
          decipher.final(),
        ]).toString()
        const url = taskURL(ticket, origin)
        const id = url.pathname.split('/').pop()
        const now = Date.now()
        for (const [id, entry] of jobs)
          if (entry.finished < now - 7200000) jobs.delete(id)
        if (!jobs.has(id) || (data.retry === true && jobs.get(id).error)) {
          const entry = { progress: progress() }
          jobs.set(id, entry)
          tail = tail.then(async () => {
            const rest = stayAwake()
            try {
              await run(ticket, {
                local: origin !== studioOrigin,
                claimWaiting: data.retry !== true,
                onStage: entry.progress.at,
              })
              entry.progress.at('완료')
            } catch (e) {
              if (e.outdated) {
                // The tab hands the job over again, by then to the new release.
                entry.progress.at('도우미를 업데이트한 뒤 이어서 합니다')
                notice.refused().then((reason) => (entry.error = reason))
                setTimeout(() => jobs.delete(id), 20000).unref()
              } else {
                entry.error = String(e.message).slice(0, 300)
                entry.progress.at('처리 중단')
              }
            } finally {
              rest()
              entry.finished = Date.now()
            }
          })
        }
        return send(202, jobs.get(id).progress.view)
      } catch {
        return send(400, { error: '도우미를 다시 연결하세요.' })
      }
    },
  )
  return Object.assign(server, {
    /** Runs `work` once every job is finished, including later ones. */
    async afterJobs(work) {
      let last
      do await (last = tail)
      while (last !== tail)
      return work()
    },
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const installation = new Installation(process.argv[2])
  const file = path.join(installation.root, 'connection.key')
  if (!fs.existsSync(file)) {
    try {
      fs.writeFileSync(file, randomBytes(32).toString('hex'), {
        flag: 'wx',
        mode: 0o600,
      })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  const key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex')
  if (key.length !== 32) throw Error('도우미 연결 정보를 읽지 못했습니다.')
  const server = bridge({
    key,
    notice: updates({
      id: path.basename(path.resolve(import.meta.dirname, '..')),
      version: publisherVersion,
      install: (onStage) => installLatest(installation, onStage),
      restart: () =>
        server.afterJobs(async () => {
          const closed = new Promise((resolve) => server.close(resolve))
          server.closeAllConnections()
          await closed
          installation.startBridge()
          process.exit(0)
        }),
    }),
  })
  // Another helper already answers here. It hands over when asked for a newer
  // version, so this one has nothing to do.
  server.on('error', (e) => process.exit(e.code === 'EADDRINUSE' ? 0 : 1))
  server.listen(bridgePort, '127.0.0.1', () =>
    installation.sweep().catch((e) => console.error(e.message)),
  )
}
