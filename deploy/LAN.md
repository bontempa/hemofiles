# Direct private LAN profile — not the default

`hemofiles-lan.service` is an alternative to the loopback SSH profile. It is a
template: replace the sample address `10.20.4.10`, the prefix and the device
`eth0` with your own. Never run two file managers that write to the same data.

**Transport warning:** this endpoint is plain HTTP. The password,
session and file bytes are visible to an on-path observer. `HttpOnly` and
`SameSite` are not encryption, and an HTTP session cannot require a `Secure`
cookie. Use only a fully trusted, isolated LAN and a dedicated credential.
If the network is not trusted, use the encrypted SSH profile instead. Never
port-forward, publish this port, or proxy it through another host.

## Runtime contract

The unit launches this argument sequence **inside** a private bwrap filesystem:

```
/app/hemofiles --root /media --login-file /config/login --port 8085 --mounted --lan --interface eth0 --ip 10.20.4.10 --prefix 22 --cache-dir /cache
```

* Order matters. LAN mode requires all flags through `--prefix`. Omit both
  final cache arguments for RAM-only indexing. It never accepts `--token-file`
  or `--persist`. The existing loopback command still uses `--token-file`.
* The only LAN origin is `http://10.20.4.10:8085`. Use the numeric IP, not
  a DNS alias. Only `GET /healthz` is served on `127.0.0.1:8085`, and it is
  unavailable on the LAN. It is an HTTP liveness check, not a disk check.
* Choose the trusted **physical** Ethernet device explicitly. The server checks
  an active broadcast Ethernet-style interface with the specified private IPv4
  and exact prefix (16–30), pins its index, binds the listening socket with
  `SO_BINDTODEVICE`, and rechecks device assignment, socket binding, destination
  and on-prefix peer on accept. No wildcard, IPv6, loopback or routed off-prefix
  client access. It rejects forwarding headers and never trusts their contents.
  A veth, bridge or NAT proxy may look like a physical LAN endpoint at this
  layer; verify the device, firewall and absence of NAT/forwarding independently.
  No software check here proves physical attachment or client identity.
* The service requires exact Host, rejects mismatched Origin and requires exact
  Origin plus `X-Hemofiles: 1` on POST. Login uses `POST /api/login` JSON fields
  `username` and `password`. One random 32-byte session, peer-IP-bound, eight-hour
  absolute expiry, `HttpOnly; SameSite=Strict; Path=/api`. Successful login rotates
  the session, cancelling previous jobs; logout revokes it and restart forgets it.
  Ten failures per fixed 15-minute window **total** across peers, including
  malformed login JSON. Restart clears rate state. Login verification is
  synchronous. No credential, hash, cookie or request-body logging.

## Files supplied by an administrator

* `/opt/hemofiles` contains only trusted release files (binary, browser assets
  and notices). Linux needs libxcrypt for `crypt_r` and libsodium for
  `sodium_memcmp`. The template assumes the Arch `/usr/lib` loader layout,
  bubblewrap and unprivileged user namespaces. The service UID needs no shell,
  host capabilities or supplementary privileged groups. Check compatibility
  before any rollout; never grant `CAP_NET_RAW` as a workaround.
* Mount a dedicated private directory `/etc/hemofiles/lan` read-only at
  `/config`. Its sole file `login` must be a regular file owned by the service
  UID, mode **0400**, with one link, no symlinks. The exact byte layout is
  `username` + LF + `bcrypt hash` + LF. No CR, BOM, extra lines or whitespace.
  Username is 1–128 printable non-space ASCII bytes, matched case-sensitively.
  Hash is 60 ASCII characters (`$2a$`, `$2b$` or `$2y$`, cost 10–14). Passwords
  are nonempty, no NUL, at most 72 UTF-8 bytes; no silent bcrypt truncation.
  Create the hash **offline**, never via arguments, environment or the browser.
  Changes require a restart. Do not put credentials in the runtime tree or in a volume.
* `/var/cache/hemofiles` is a separate trusted service-owned directory, 0700,
  exclusive to this instance. It holds disposable plaintext index state. Both
  it and the credential must be outside `/media` and on devices distinct from
  all three data devices. Use private, administrator-controlled parent directories.
* Only the three individual data mounts are bound under `/media`, never the
  host parent. Require three independent devices and mount units backed by
  the reviewed filesystem UUIDs. The unit checks mount points and binds its
  lifecycle to those units. The app checks device separation and mount identity,
  not UUIDs. Inside bwrap a host unmount can leave the original mount pinned;
  stop before storage maintenance. An unmounted or substituted path in the
  server namespace cannot fall through to the underlying directory. Nested
  mounts and symlinks remain inaccessible. Search exclusions are **not** access
  control. Audit filesystem permissions independently, including private app
  data elsewhere on these disks. See [transfer recovery](README.md#transfer-and-recovery-runbook).

## Sizes of hidden folders

A folder covered by the unit's empty bind is not counted, so the folder above it
shows `≥`. To include it, run the program outside the sandbox from time to time:

```
/opt/hemofiles/hemofiles --measure /var/cache/hemofiles /media "HDD-Storage/Backup/Time Machine"
```

It writes only the total to `measured.json` in the cache directory. The server
reads that file and still cannot open the folder. Folders are relative to the
root and start with a volume.

## Without a password

Replace `--login-file /config/login` with `--passwordless` and drop the `/config`
bind. **Every device on the network can then browse, download, upload, move and
delete files on all three volumes.** The network checks above stay: listening
interface, source address inside the prefix, exact Host, and exact Origin plus
`X-Hemofiles: 1` on every POST, so another website or a VPN peer gets nothing.
There is no session: login and logout routes return 404 and one index is shared.
It is only accepted together with `--mounted --lan` and all network flags.

## Over Tailscale

End the passwordless command with `--tailscale ADDRESS NAME DEVICE,DEVICE`: this
machine's Tailscale IPv4 address, its full MagicDNS name and up to 16 device
addresses. **Those devices get the same full control from anywhere**; the rest of
the tailnet is refused. Linux must report `tailscale0` as the interface the
connection arrived on, so a listed address coming in elsewhere is refused.
Open `http://MACHINE:8085`, the full name or the address. Host, Origin and
`X-Hemofiles` checks stay. Tailscale encrypts the traffic, may start after this
service and may restart. Never publish the port with Funnel.

## Verification

Run `python3 -B tests/lan.py` after a release build. It requires Linux user,
network and mount namespaces, veth, `ip`, `nsenter`, `setpriv`, bwrap,
`systemd-analyze`, Python, Node, `playwright-core` on `NODE_PATH` and `CHROMIUM`.
It creates two isolated networks before using the sample IP, ephemeral tmpfs
roots and a generated account. It verifies the unit syntax and executes its
actual bwrap command with fixture bind sources, UID/GID 1000, no-new-privileges
and dropped capabilities. It exercises mobile Chromium and negative HTTP,
network, credential, session and storage cases. It does **not** install a unit,
verify host firewall or physical interfaces, test systemd device removal, or
access real credentials or volumes.
