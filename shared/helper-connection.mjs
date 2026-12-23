export const publisherVersion = '13'
export const studioOrigin = 'https://living-like-a-giraffe.pages.dev'
// The port stays. Since v13 a helper replaces itself, so two releases never have
// to answer side by side.
export const bridgePort = 49740
export const bridgeOrigin = 'http://127.0.0.1:' + bridgePort
// Helpers before v13 took a new port each release and cannot update themselves.
// The studio asks these only which version is running.
export const olderBridgeOrigins = Array.from(
  { length: 9 },
  (_, n) => 'http://127.0.0.1:' + (49739 - n),
)

// Made by a studio tab, approved by the launcher, good for one key.
export const pairingCode = /^[0-9a-f]{64}$/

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
