// Send the validated model and its descriptions together. The rest of the ZIP
// stays on the operator's computer and never enters the upload pipeline.
export function webModelBody(token, { metadata, model }) {
  const header = new TextEncoder().encode(JSON.stringify({ token, metadata }))
  const size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, header.byteLength, true)
  return new Blob([size, header, model], { type: 'application/octet-stream' })
}

// XMLHttpRequest reports actual upload progress. Match the response fields
// used by withSession so a sign-in can replay this same body.
export function uploadWebModel(path, body, signal, progress) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const request = new XMLHttpRequest()
    const abort = () => request.abort()
    request.open('POST', '/api/' + path)
    request.responseType = 'json'
    request.timeout = 10 * 60_000
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        progress(Math.floor((100 * event.loaded) / event.total))
    }
    request.onload = () =>
      resolve({
        status: request.status,
        ok: request.status >= 200 && request.status < 300,
        data: request.response,
      })
    request.onerror = request.ontimeout = () =>
      reject(Error('인터넷 연결을 확인하고 다시 시도하세요.'))
    request.onabort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    request.onloadend = () => signal.removeEventListener('abort', abort)
    request.send(body)
  })
}
