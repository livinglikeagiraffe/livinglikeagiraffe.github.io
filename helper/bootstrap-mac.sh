#!/bin/bash
# The app itself. It installs the first release and then only starts the current
# one; everything that may change later lives in the release.
# stdout carries one line per stage for the launcher window, stderr the reason
# of a failure.
set -euo pipefail
umask 077
mode="${1:-open}"
code="${2:-}"
code="${code// /}"
if [[ "$mode" == pair && ! "$code" =~ ^[0-9a-f]{64}$ ]]; then exit 0; fi
cd "$(dirname "$0")"
app="$(cd ../.. && pwd)"
installed="$HOME/Applications/Giraffe Studio.app"
root="$HOME/Library/Application Support/Living Like A Giraffe"
fail() { echo "$1" >&2; exit 1; }
if [[ "$(uname -sm)" != 'Darwin arm64' ]]; then
  fail '이 도우미는 Apple Silicon 맥에서만 쓸 수 있습니다.'
fi
mkdir -p "$root" "$HOME/Applications"

# Only one launcher copies the app or fetches Node at a time. exec keeps the
# process, so the installed copy continues with the lock of the downloaded one.
lock="$root/launching"
holder() { cat "$lock/pid" 2>/dev/null || true; }
while [[ "$(holder)" != $$ ]]; do
  if mkdir "$lock" 2>/dev/null; then echo $$ >"$lock/pid"; break; fi
  other="$(holder)"
  if [[ -n "$other" && "$(ps -p "$other" -o command= 2>/dev/null)" == *bootstrap.sh* ]]; then
    sleep 0.5
  else
    # Its launcher is gone, or has just made the folder and is writing its id.
    sleep 1
    if [[ "$(holder)" == "$other" ]]; then rm -rf "$lock"; fi
  fi
done
trap 'rm -rf "$lock"' EXIT

if [[ "$app" != "$installed" ]]; then
  rm -rf "$installed.new"
  /usr/bin/ditto "$app" "$installed.new"
  rm -rf "$installed"
  mv "$installed.new" "$installed"
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$installed" >&2
  exec "$installed/Contents/Resources/bootstrap.sh" "$mode" "$code"
fi

current() { /usr/bin/plutil -extract "$1" raw -o - "$root/current.json" 2>/dev/null; }
tool() { /usr/bin/plutil -extract "node.$1" raw -o - lib/helper/tools.json; }
install() {
  # Updates may have moved on to another Node than the one this app knows.
  local node; node="$(current node || true)"
  if [[ ! -x "$node" ]]; then
    local part; part="$root/parts/node-$(tool version)"
    node="$part/bin/node"
    if [[ ! -e "$part/ready" ]]; then
      echo '실행 도구를 내려받는 중'
      rm -rf "$part" "$part.partial"
      mkdir -p "$part.partial"
      /usr/bin/curl --fail --silent --show-error --location --retry 3 --proto '=https' --proto-redir '=https' "$(tool mac.url)" -o "$part.partial/download" ||
        fail '실행 도구를 내려받지 못했습니다. 인터넷 연결을 확인하고 다시 여세요.'
      echo "$(tool mac.sha256)  $part.partial/download" | shasum -a 256 -c - >&2 ||
        fail '내려받은 실행 도구가 올바르지 않습니다. 다시 여세요.'
      tar -xzf "$part.partial/download" -C "$part.partial" --strip-components=1
      rm "$part.partial/download"
      touch "$part.partial/ready"
      mv "$part.partial" "$part"
    fi
  fi
  "$node" lib/helper/release.mjs "$root"
}
start() { "$root/releases/$(current id)/helper/open-mac.sh" "$root" "$mode" "$code"; }

# Opening the app by hand also repairs or updates it; without a connection the
# installed release still starts. A studio link only starts it, unless that fails.
if [[ "$mode" == open ]] || ! current id >/dev/null; then
  install || current id >/dev/null || exit 1
  start
elif ! start; then
  install && start
fi
