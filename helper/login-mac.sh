#!/bin/bash
set -eu
root="$HOME/Library/Application Support/Living Like A Giraffe"
id="$(/usr/bin/plutil -extract id raw -o - "$root/current.json")"
exec "$root/releases/$id/helper/open-mac.sh" "$root" start
