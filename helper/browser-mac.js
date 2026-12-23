// Picks the browser to pair: the default one, unless it is Safari, which cannot
// reach the helper. Then a browser that is open, or else one that is installed.
ObjC.import('AppKit')
function run([link]) {
  const space = $.NSWorkspace.sharedWorkspace
  const idOf = (url) => ObjC.unwrap($.NSBundle.bundleWithURL(url).bundleIdentifier)
  const chosen = idOf(space.URLForApplicationToOpenURL($.NSURL.URLWithString(link)))
  if (chosen !== 'com.apple.Safari') return chosen
  const others = [
    'com.google.Chrome',
    'com.microsoft.edgemac',
    'com.naver.Whale',
    'com.brave.Browser',
    'company.thebrowser.Browser',
    'org.mozilla.firefox',
  ].filter((id) => !space.URLForApplicationWithBundleIdentifier(id).isNil())
  const open = others.find(
    (id) => $.NSRunningApplication.runningApplicationsWithBundleIdentifier(id).count > 0,
  )
  return open ?? others[0] ?? chosen
}
