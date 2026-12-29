#!/usr/bin/env bash
# Copy only runtime files from the extracted native archive, never the checkout.
set -euo pipefail
[[ $# == 3 && $2 =~ ^[0-9a-f]{40}$ ]] || {
    printf 'Usage: %s EXTRACTED_PACKAGE SOURCE_REVISION NEW_CONTEXT_DIR\n' "$0" >&2
    exit 2
}
package=$1
revision=$2
context=$3
here=$(dirname -- "${BASH_SOURCE[0]}")
[[ -s $package/hemofiles && -x $package/hemofiles ]]
mkdir -- "$context"
install -m 0755 -- "$package/hemofiles" "$context/hemofiles"
install -m 0755 -- "$here/hemofiles-entrypoint.sh" "$context/entrypoint"
install -m 0644 -- "$package/"{LICENSE,THIRD_PARTY.md} "$context/"
cp -R -- "$package/web" "$context/web"
mkdir -- "$context/hemocore"
install -m 0644 -- "$package"/hemocore/*.{css,js} "$context/hemocore/"
printf '%s\n' "$revision" > "$context/SOURCE_REVISION"
