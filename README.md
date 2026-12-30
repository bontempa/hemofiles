# hemofiles

[![CI](https://github.com/bontempa/hemofiles/actions/workflows/ci.yml/badge.svg)](https://github.com/bontempa/hemofiles/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-0.1.0-blue)](package.blood)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

hemofiles is a web file manager for the disks of one Linux machine. Browse, search, upload, download, copy, move and delete from a computer or phone. It is a single program written in [Blood](https://github.com/anomalyco/blood), with a small web page and no database server.

[Hemo Suite](https://github.com/bontempa/hemo-suite) · [Hemodock](https://github.com/bontempa/hemodock) · [Hemofiles](https://github.com/bontempa/hemofiles) · [HemoGate](https://github.com/bontempa/hemogate) · [Hemoscout](https://github.com/bontempa/hemoscout) · [Hemovane](https://github.com/bontempa/hemovane)

[Try it with sample files](#try-it) · [Run it in Docker](#docker) · [Disk and access requirements](#before-you-use-it)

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

CI builds and tests Linux amd64 and arm64 archives on temporary files, then starts a Docker image made from each tested archive. It also exercises the packaged WebAssembly client in Chromium on amd64. A `vX.Y.Z` tag in `bontempa/hemofiles` publishes the multi-architecture image to GitHub Container Registry and uploads both native archives and `SHA256SUMS` to [Releases](https://github.com/bontempa/hemofiles/releases).

Download the archive for your processor and `SHA256SUMS`. Run `sha256sum -c SHA256SUMS --ignore-missing`, extract the archive and change into its directory before trying the example below. The binary needs glibc, libxcrypt and libsodium (Ubuntu 24.04: `libc6 libcrypt1 libsodium23`). Keep `web/` and `hemocore/` beside the binary.

## Docker

Choose a release that publishes an image in [GitHub Container Registry](https://github.com/bontempa/hemofiles/pkgs/container/hemofiles). The image tag drops the `v` from the release tag and selects Linux amd64 or arm64 automatically.

Run the demo on Linux 5.8 or later. The token profile binds to IPv4 loopback inside the container, so use Linux host networking, not `-p` or Compose `ports`. This example uses temporary storage, no host files and no Docker socket:

```sh
version=0.1.0
docker run -d --rm --name hemofiles-demo --network host \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /state:uid=10001,gid=10001,mode=0700,size=32m \
  "ghcr.io/bontempa/hemofiles:$version"
curl -fsS --retry 8 --retry-connrefused http://127.0.0.1:8765/healthz
docker exec hemofiles-demo cat /state/token
```

Open `http://127.0.0.1:8765/`, not `localhost`, and sign in with the generated token. Run `docker stop hemofiles-demo` to remove the container and its temporary state.

The image runs as `10001:10001` with `HOME=/state`. It creates three empty demo folders under `/state/demo` and generates `/state/token` on first start without replacing an existing token. To retain state across container replacements, use a writable volume at `/state` owned by `10001:10001`. Set `HEMOFILES_TOKEN_FILE` to use an existing private file instead. Give UID `10001` read access, use mode `0600` and keep the token outside the browsing root, image and logs.

Arguments after the image name replace the demo command and go directly to the native executable. For example, `--root /demo --token-file /run/hemofiles-token --port 8765` requires an existing three-folder `/demo` and a provisioned token file. The default demo does not use the native `--mounted` profile, which requires separate devices.

### Build a local image from a native archive

Use the extracted, verified archive for your Docker host’s architecture. From this checkout, set `package` to the extracted directory and `revision` to the full source commit that produced the archive. The staging script copies the executable, browser assets and license notices into a new build context. Docker installs only runtime dependencies and does not compile the application.

```sh
package=/path/to/extracted/archive
read -r -p 'Full source commit for the archive: ' revision
work=$(mktemp -d)
bash packaging/stage-image.sh "$package" "$revision" "$work/context" &&
  docker build --provenance=false --build-arg "SOURCE_REVISION=$revision" \
    -t hemofiles:local -f Dockerfile "$work/context"
rm -r -- "$work"
```

## Build

You need Linux, Blood 0.0.28, Clang 16 or newer, LLD, and the development files of libxcrypt and libsodium.

```sh
blood pkg fetch
blood check
blood lint
blood test
blood build --release -o hemofiles
(cd client && blood check && blood lint && blood test --engine vm)
sh client/build.sh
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
