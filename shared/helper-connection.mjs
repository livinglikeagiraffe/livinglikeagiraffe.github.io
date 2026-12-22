export const publisherVersion = '12'
export const studioOrigin = 'https://living-like-a-giraffe.pages.dev'
// A running v11 process can finish its own work while v12 is installed.
export const bridgePort = 49739
export const bridgeOrigin = 'http://127.0.0.1:' + bridgePort
export const legacyBridgeOrigin = 'http://127.0.0.1:49738'

export function taskURL(ticket, origin = studioOrigin) {
  if (typeof ticket !== "string" || !URL.canParse(ticket))
    throw Error("스튜디오에서 작업을 다시 시작하세요.");
  const url = new URL(ticket);
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.search ||
    !/^\/api\/helper\/[a-f0-9-]{36}$/.test(url.pathname) ||
    !/^#[a-f0-9]{64}$/.test(url.hash)
  )
    throw Error("이 스튜디오에서 요청한 작업만 처리할 수 있습니다.");
  return url;
}
