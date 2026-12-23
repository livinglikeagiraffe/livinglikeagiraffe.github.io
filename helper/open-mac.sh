#!/bin/bash
# Starts this release on a Mac. "open" also hands the pairing key to a browser.
# "start" and "pair" come from a studio tab, which finds the helper itself.
set -euo pipefail
umask 077
root="$1"
mode="$2"
code="${3:-}"
cd "$(dirname "$0")/.."
echo '도우미를 켜는 중'
node="$(/usr/bin/plutil -extract node raw -o - "$root/current.json")"
studio="$("$node" helper/launch.mjs "$root" "$code")"
# Starting with the Mac is set up once. macOS shows it under Login Items, and
# turning it off there or having declined before stays respected.
if [[ ! -e "$root/login-choice" ]]; then
  mkdir -p "$HOME/Library/LaunchAgents"
  plist="$HOME/Library/LaunchAgents/dev.living-like-a-giraffe.publisher.plist"
  /usr/bin/plutil -create xml1 "$plist"
  /usr/bin/plutil -insert Label -string dev.living-like-a-giraffe.publisher "$plist"
  /usr/bin/plutil -insert ProgramArguments -json '[]' "$plist"
  /usr/bin/plutil -insert ProgramArguments.0 -string "$HOME/Applications/Giraffe Studio.app/Contents/Resources/login.sh" "$plist"
  /usr/bin/plutil -insert RunAtLoad -bool YES "$plist"
  # An update replaces the process that login started.
  /usr/bin/plutil -insert AbandonProcessGroup -bool YES "$plist"
  touch "$root/login-choice"
  echo '이제 컴퓨터를 켜면 도우미도 함께 켜집니다'
fi
if [[ "$mode" != open ]]; then exit 0; fi
browser="$(/usr/bin/osascript -l JavaScript helper/browser-mac.js "$studio")"
/usr/bin/open -b "$browser" "$studio"
