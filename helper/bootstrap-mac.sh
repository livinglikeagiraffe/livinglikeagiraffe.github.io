#!/bin/bash
# The app itself. It installs the first release and then only starts the current
# one; everything that may change later lives in the release.
# stdout carries one line per stage for the launcher window, stderr the reason
# of a failure.
set -euo pipefail
umask 077
mode="${1:-open}"
cd "$(dirname "$0")"
app="$(cd ../.. && pwd)"
installed="$HOME/Applications/Giraffe Studio.app"
root="$HOME/Library/Application Support/Living Like A Giraffe"
fail() { echo "$1" >&2; exit 1; }
if [[ "$(uname -sm)" != 'Darwin arm64' ]]; then
  fail '이 도우미는 Apple Silicon 맥에서만 쓸 수 있습니다.'
fi
if [[ "$app" != "$installed" ]]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$installed.new"
  /usr/bin/ditto "$app" "$installed.new"
  rm -rf "$installed"
  mv "$installed.new" "$installed"
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$installed" >&2
  exec "$installed/Contents/Resources/bootstrap.sh" "$mode"
fi
current() { /usr/bin/plutil -extract id raw -o - "$root/current.json" 2>/dev/null; }
# Opening the app by hand also repairs or updates it. A studio link only starts it.
if [[ "$mode" == open ]] || ! current >/dev/null; then
  tool() { /usr/bin/plutil -extract "node.$1" raw -o - lib/helper/tools.json; }
  node="$root/parts/node-$(tool version)"
  if [[ ! -e "$node/ready" ]]; then
    echo '실행 도구를 내려받는 중'
    rm -rf "$node"
    mkdir -p "$node"
    /usr/bin/curl --fail --silent --show-error --location --retry 3 --proto '=https' --proto-redir '=https' "$(tool mac.url)" -o "$node/download" ||
      fail '실행 도구를 내려받지 못했습니다. 인터넷 연결을 확인하고 다시 여세요.'
    echo "$(tool mac.sha256)  $node/download" | shasum -a 256 -c - >&2 ||
      fail '내려받은 실행 도구가 올바르지 않습니다. 다시 여세요.'
    tar -xzf "$node/download" -C "$node" --strip-components=1
    rm "$node/download"
    touch "$node/ready"
  fi
  # Without a connection the installed release still starts.
  "$node/bin/node" lib/helper/release.mjs "$root" || current >/dev/null || exit 1
fi
exec "$root/releases/$(current)/helper/open-mac.sh" "$root" "$mode"
