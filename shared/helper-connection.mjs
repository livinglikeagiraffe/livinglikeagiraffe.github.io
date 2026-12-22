export const publisherVersion = '13'
export const studioOrigin = 'https://living-like-a-giraffe.pages.dev'
// A running v12 process can finish its own work while v13 is installed.
export const bridgePort = 49740
export const bridgeOrigin = 'http://127.0.0.1:' + bridgePort
// Each release that must not share a port with the previous one takes the next
// number. The studio asks every earlier port only which version is running.
const firstBridgePort = 49731
export const olderBridgeOrigins = Array.from(
  { length: bridgePort - firstBridgePort },
  (_, n) => 'http://127.0.0.1:' + (bridgePort - 1 - n),
)

export function taskURL(ticket, origin = studioOrigin) {
  if (typeof ticket !== 'string' || !URL.canParse(ticket))
    throw Error('스튜디오에서 작업을 다시 시작하세요.')
  const url = new URL(ticket)
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.search ||
    !/^\/api\/helper\/[a-f0-9-]{36}$/.test(url.pathname) ||
    !/^#[a-f0-9]{64}$/.test(url.hash)
  )
    throw Error('이 스튜디오에서 요청한 작업만 처리할 수 있습니다.')
  return url
}
