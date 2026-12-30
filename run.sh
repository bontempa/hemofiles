#!/bin/sh
set -eu
if [ "$#" -lt 6 ] || [ "$#" -gt 16 ] || [ "$1" != --root ] || { [ "$3" != --token-file ] && [ "$3" != --login-file ]; } || [ "$5" != --port ]; then
    printf '%s\n' 'Usage: ./run.sh --root DIR --token-file FILE --port PORT [--persist] [--mounted]' \
        '   or: ./run.sh --root DIR --login-file FILE --port PORT --mounted --lan --interface DEVICE --ip IPv4 --prefix N [--cache-dir DIR]' >&2
    exit 2
fi
case $2 in '') exit 2;; /*) root=$2;; *) root=$PWD/$2;; esac
case $4 in '') exit 2;; /*) key=$4;; *) key=$PWD/$4;; esac
cd -P -- "$(dirname -- "$0")"
for src in ./*.blood ./hemocore/*.blood ./package.lock ./*.c; do
    if [ ! -x ./hemofiles ] || [ "$src" -nt ./hemofiles ]; then
        stage=$(mktemp -d ./.hemofiles-build.XXXXXXXX)
        trap 'rm -rf -- "$stage"' EXIT
        blood pkg fetch
        blood build --release -o "$stage/hemofiles"
        test -x "$stage/hemofiles"
        mv -f -- "$stage/hemofiles" ./hemofiles
        rmdir "$stage"
        trap - EXIT
        break
    fi
done
for src in ./client/*.blood ./client/build.sh; do
    if [ ! -s ./web/client.wasm ] || [ "$src" -nt ./web/client.wasm ]; then
        sh ./client/build.sh
        break
    fi
done
credential=$3
shift 4
exec ./hemofiles --root "$root" "$credential" "$key" "$@"
