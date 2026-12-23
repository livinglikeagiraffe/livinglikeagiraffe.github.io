// Keeps the running helper on the release the studio serves. It looks when a
// studio is talking to it: at once when that studio needs another version, and
// now and then to pick up fixes that keep the version.
const soon = 15000
const routine = 10 * 60 * 1000

export function updates({ id, version, install, restart, now = Date.now }) {
  let state = {},
    working = null,
    checked = -Infinity,
    checkedFor

  async function update() {
    const latest = await install((stage) => {
      state = { stage }
    })
    if (latest !== id) {
      state = { stage: '하던 작업을 마치는 대로 업데이트합니다' }
      return restart()
    }
    // This is what the studio serves now, so the asking tab is an older studio.
    state = { studioChanged: true }
  }

  // `wanted` is the version the asking studio works with. The answer is what to
  // tell it, or undefined when this helper can already take its jobs.
  function notice(wanted) {
    const outdated = wanted !== undefined && wanted !== version
    const due =
      (outdated && wanted !== checkedFor) ||
      now() - checked >= (outdated ? soon : routine)
    if (!working && due) {
      // Looking again for the same older tab changes nothing for it.
      if (!state.studioChanged || wanted !== checkedFor)
        state = { stage: '새 버전을 확인하는 중' }
      checked = now()
      checkedFor = wanted
      working = update()
        .catch((error) => {
          state = { error: error.message }
        })
        .finally(() => {
          working = null
        })
    }
    return outdated ? state : undefined
  }
  /** The studio refused this version: look now, whoever asked last. Resolves to
      why updating failed; a successful update replaces this process instead. */
  notice.refused = async () => {
    checked = -Infinity
    notice(version)
    await working
    return state.error
  }
  return notice
}
