# hemofiles

[![CI](https://github.com/bontempa/hemofiles/actions/workflows/ci.yml/badge.svg)](https://github.com/bontempa/hemofiles/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-0.1.0-blue)](package.blood)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

hemofiles is a web file manager for the disks of one Linux machine. Browse, search, upload, download, copy, move and delete from a computer or phone. It is a single program written in [Blood](https://github.com/anomalyco/blood), with a small web page and no database server.

[Hemo Suite](https://github.com/bontempa/hemo-suite) · [Hemodock](https://github.com/bontempa/hemodock) · [Hemofiles](https://github.com/bontempa/hemofiles) · [HemoGate](https://github.com/bontempa/hemogate) · [Hemoscout](https://github.com/bontempa/hemoscout) · [Hemovane](https://github.com/bontempa/hemovane)

[Try it with sample files](#try-it) · [Disk and access requirements](#before-you-use-it)

![The file list with folder sizes and disk usage](docs/overview.png)

(Example files.)

- Folder sizes that fill in while you browse.
- Search by file name, literal or fuzzy, or search the text inside files, with optional regular expressions.
- Uploads and downloads run alongside browsing.
- Lists ZIP and compressed or plain TAR archives, and packs selected files.
- Previews images, code, Markdown, tables and PDF text. Compares two text files and calculates SHA-256 checksums.
- Never overwrites a file and never follows a link out of a disk.

## Before you use it

- **It expects exactly three folders or disks**, named `HDD-Storage`, `SSD-Storage` and `eMMC-Storage`. To use other names, change `volumes()` in `storage.blood` and build again; the tests use the original names. Two backup folders are left out of search; see `excluded()` in the same file.
- **Delete is permanent.** There is no trash and no undo.
- **It speaks plain HTTP.** Keep it on the machine itself, behind the SSH tunnel, or on a network you trust. Never put it on the internet.
- It has been used on one Arch Linux machine. Try it on copies first and keep backups.

## Releases

CI builds and tests Linux amd64 and arm64 archives on temporary files. It also runs Chromium on amd64. Pushing a `vX.Y.Z` tag publishes both tested archives and `SHA256SUMS` to [Releases](https://github.com/bontempa/hemofiles/releases).

Download the archive for your processor and `SHA256SUMS`. Run `sha256sum -c SHA256SUMS --ignore-missing`, extract the archive and change into its directory before trying the example below. The binary needs glibc, libxcrypt and libsodium (Ubuntu 24.04: `libc6 libcrypt1 libsodium23`). Keep `web/` and `hemocore/` beside the binary.

## Build

You need Linux, Blood 0.0.25, Clang 16 or newer, LLD, and the development files of libxcrypt and libsodium.

```sh
blood pkg fetch
blood test
blood build --release -o hemofiles
```

Set `BLOOD_CPU=generic` when building for an older processor than your own.

## Try it

This uses a temporary folder, so nothing of yours is touched:

```sh
sandbox=$(mktemp -d)
mkdir "$sandbox/HDD-Storage" "$sandbox/SSD-Storage" "$sandbox/eMMC-Storage"
(umask 077; openssl rand -hex 32 > "$sandbox/key")
echo sample > "$sandbox/HDD-Storage/example.txt"
./hemofiles --root "$sandbox" --token-file "$sandbox/key" --port 8765
```

Open http://127.0.0.1:8765/ and sign in with the token in `$sandbox/key`. Stop with Ctrl-C.

## Run it for real

Start it from the folder that holds `web/` and `hemocore/`. Three ways to reach it:

| Access | Sign-in | Guide |
|---|---|---|
| This machine, or an SSH tunnel to it | token | [deploy/README.md](deploy/README.md) |
| Your home network | username and password | [deploy/LAN.md](deploy/LAN.md) |
| Your home network and chosen Tailscale devices | none | [deploy/LAN.md](deploy/LAN.md#without-a-password) |

**Without a password, every device on that network can read, change and delete your files.**

## More

- [docs/details.md](docs/details.md): limits, transfers, archives and the search index.
- [docs/api.md](docs/api.md): the HTTP API.

## Tests

After a release build, `python3 -B tests/test_acceptance.py` runs the main checks on temporary files. The other files in `tests/` cover transfers, search, mounts, networks and the page; each names what it needs at the top.

## Thanks

The features follow the documented behaviour of [NextExplorer](https://github.com/nxzai/NextExplorer). No code or artwork from it is used.

## Licence

[MIT](LICENSE). The Blood packages it links are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
