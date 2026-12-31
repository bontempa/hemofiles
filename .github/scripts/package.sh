#!/usr/bin/env bash
# Run at the build root. Package only the release payload, not arbitrary files in web/.
set -euo pipefail
if [[ $# != 2 || ! $1 =~ ^hemofiles-[0-9a-zA-Z.-]+-linux-(amd64|arm64)$ ]]; then
  printf 'Usage: %s hemofiles-VERSION-linux-ARCH ARCHIVE.tar.gz\n' "$0" >&2
  exit 2
fi
[[ -x hemofiles && -s web/client.wasm ]]
tar -czf "$2" --transform="s,^,$1/," -- \
  hemofiles web/index.html web/favicon.svg web/style.css web/app.js web/client.js web/client.wasm \
  hemocore/ui.css hemocore/ui.js hemocore/search.css hemocore/search.js \
  LICENSE THIRD_PARTY.md README.md docs deploy
