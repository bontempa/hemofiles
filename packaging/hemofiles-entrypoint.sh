#!/bin/bash
set -euo pipefail
umask 077

# Explicit arguments select the upstream native CLI. In token mode the
# server binds IPv4 loopback and refuses non-loopback peers, even in Docker.
if (( $# )); then exec /app/hemofiles "$@"; fi

root=/state/demo
token=${HEMOFILES_TOKEN_FILE:-/state/token}
mkdir -p -- "$root/"{HDD-Storage,SSD-Storage,eMMC-Storage}
if [[ $token == /state/token && ! -e $token && ! -L $token ]]; then
    # noclobber keeps existing tokens from being replaced.
    (set -o noclobber; openssl rand -hex 32 > "$token")
fi
exec /app/hemofiles --root "$root" --token-file "$token" --port 8765
