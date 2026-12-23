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

[[ -w "$root" ]] || fail '도우미 폴더에 쓸 수 없습니다. 이 Mac의 관리자에게 문의하세요.'

# Only one launcher copies the app or installs at a time. The system drops the
# lock when descriptor 9 closes, however this ends, so the helper that stays
# running must not inherit it. The installed copy continues with it.
if [[ -z "${GIRAFFE_LOCKED:-}" ]]; then
  exec 9>"$root/launching.lock"
  /usr/bin/perl -e 'open(my $lock, ">&=", 9) or exit 1; flock($lock, 2) or exit 1' || fail '도우미를 열지 못했습니다. 다시 여세요.'
fi

if [[ "$app" != "$installed" ]]; then
  rm -rf "$installed.new"
  /usr/bin/ditto "$app" "$installed.new"
  rm -rf "$installed"
  mv "$installed.new" "$installed"
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$installed" >&2
  GIRAFFE_LOCKED=1 exec "$installed/Contents/Resources/bootstrap.sh" "$mode" "$code"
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
      # A failure anywhere leaves only the partial folder. `set -e` does not
      # reach into a function whose result is tested.
      rm -rf "$part" "$part.partial"
      mkdir -p "$part.partial"
      /usr/bin/curl --fail --silent --show-error --location --retry 3 --proto '=https' --proto-redir '=https' "$(tool mac.url)" -o "$part.partial/download" ||
        fail '실행 도구를 내려받지 못했습니다. 인터넷 연결과 저장 공간을 확인하고 다시 여세요.'
      echo "$(tool mac.sha256)  $part.partial/download" | shasum -a 256 -c - >&2 ||
        fail '내려받은 실행 도구가 올바르지 않습니다. 다시 여세요.'
      { tar -xzf "$part.partial/download" -C "$part.partial" --strip-components=1 &&
        rm "$part.partial/download" &&
        touch "$part.partial/ready" &&
        mv "$part.partial" "$part"; } ||
        fail '실행 도구를 풀지 못했습니다. 저장 공간을 비우고 다시 여세요.'
    fi
  fi
  "$node" lib/helper/release.mjs "$root" 9>&-
}
start() { "$root/releases/$(current id)/helper/open-mac.sh" "$root" "$mode" "$code" 9>&-; }

# Opening the app by hand also repairs or updates it; without a connection the
# installed release still starts. A studio link only starts it, unless that fails.
# The last line of stderr is what the person reads: why installing failed says
# more than a release that cannot start.
if [[ "$mode" != open ]] && current id >/dev/null && start; then exit 0; fi
exec 3>&1
if reason="$(install 2>&1 >&3)"; then
  start
elif [[ "$mode" != open ]] || ! current id >/dev/null || ! start; then
  fail "$reason"
fi
