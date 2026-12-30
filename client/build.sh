#!/bin/sh
# Run from any directory; an explicit output path must be absolute.
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
out=${1:-$here/../web/client.wasm}
case "$out" in /*) ;; *) printf '%s\n' 'Use an absolute output path.' >&2; exit 2;; esac
stage=$(mktemp -d "$(dirname -- "$out")/.client-build.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT HUP INT TERM
cd "$here"
blood build files_client.call --emit cdylib --target wasm32-unknown-unknown --opt z --lto full -o "$stage/client.wasm"
test -s "$stage/client.wasm"
mv -f "$stage/client.wasm" "$out"
