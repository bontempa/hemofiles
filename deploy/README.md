# Install behind an SSH tunnel

Test on three **disposable filesystems** under a trusted parent first.
There is no auto-mount, disk repair or ownership change.

This page describes the loopback/SSH profile. For the separate, opt-in
username/password service on a trusted Ethernet LAN see [LAN.md](LAN.md).
Do not run the two profiles against the same storage.

## Storage and process boundary

* Review `hemofiles.service` as a template. It expects the release executable,
  `web/`, `hemocore/ui.{js,css}`, `hemocore/search.{js,css}` and notices under
  `/opt/hemofiles`, owned and maintained outside the service account. Give `hemofiles` no login,
  capabilities, docker group, private keys or access to other app state. Grant
  only the required filesystem permissions; **never recursively chown disks**.
  Provision a dedicated random hex token (32 random bytes) in a new regular
  `/etc/hemofiles/token`, service-readable, 0400 or 0600, no other links.
  Keep secrets and the trusted mount parent on storage distinct from all data.
* The three exact paths in the unit must be direct mounts, on three different
  devices as reported by `statx`, beneath `/srv/hemofiles/roots`. Require
  `nodev,nosuid,noexec`, case-sensitive Linux filesystem semantics, `O_TMPFILE`,
  `linkat`, directory fsync and no-replace rename. Use trusted mount units tied
  to the **intended** filesystem UUIDs. `--mounted` rejects a missing mount,
  same-device aliases and state/token device overlap. It checks identities,
  not UUIDs or contents. Do not substitute a different disk at startup.
  Bind-mounting three directories on one device is deliberately unsupported.
  Do not make any private subtree readable by this account: search exclusions
  are **not** access policy. No host root, home, sockets, app secrets or cache
  inside the served roots. Avoid other writers, including other instances.
* The service uses no persistent index. For optional `--persist --mounted`,
  separately provision the private `.hemofiles-index` under the trusted parent
  and allow writes only to that sibling in addition to the data mounts.
  Back up deployment config and credentials separately; discard/rebuild cache.
  Do not run a compiler or `run.sh` as the service. Keep runtime files immutable.
* Request processing rechecks mount and inode identities in the **server's
  mount namespace**. A missing/replaced mount rejects API calls with 503, not
  fallback to the underlying tree. Health is process-only. Existing transfers
  can continue reading pinned inodes. Private namespaces may retain mounts
  removed on the host; stop before unmount or maintenance, and restart after
  checking the mount table. An I/O failure can still block kernel calls.

## Authenticated private proxy

The supplied proxy is an **OpenSSH TCP forward**, not a public reverse proxy.
It keeps both ends on IPv4 loopback; the remote hop is encrypted, authenticates
both host and client keys, and carries the original HTTP Host, Origin, cookies
and request body unchanged. It needs no header trust or cookie rewriting.

1. Review `sshd.conf` within the administrator's existing policy for a separate
   unprivileged **tunnel-only** account, not the file-service UID. Allow only a
   dedicated public key, no shell or other targets; keep this endpoint behind
   the private LAN/VPN policy. Validate effective `Match` settings before use.
   Do not install test keys or replace an existing sshd configuration.
2. On a trusted client customize `HostName`, username and key path in a private
   copy of `ssh_config`. Pin the host key out of band in known_hosts. With
   port 18765 unused locally, run `ssh -F ./ssh_config hemofiles-private` in
   the foreground. Use `http://127.0.0.1:18765/` exactly, not `localhost`.
   Log in with the separate app token. Open another tab at that same URL to
   browse during transfers. Logout cancels active jobs; close the SSH client
   to close the tunnel. Closing SSH alone does **not** revoke a session.
3. The app still requires its token, session, exact Host, same Origin and
   `X-Hemofiles: 1` for POST. A new login replaces the only session. Use a
   dedicated browser profile on trusted single-user machines: loopback cookies
   are not port-isolated. No public bind, plaintext LAN hop, arbitrary forwarded
   headers, port sharing, TLS endpoint, phone client or dashboard integration.

## Transfer and recovery runbook

`copy` accepts a regular file or a folder. `move` within a volume is an atomic
no-replace rename. Across named volumes it publishes a full private copy first,
then moves the original **on its own filesystem** to
`<source-parent>/.hf-recovery-<random-id>/<old-name>`. The API returns that
`recovery` path and the UI reports it. This intentionally does **not** free
source space. Only an operator who has verified the destination and independent
backup should retire retained data. No automatic purge, hidden trash service,
recursive delete or replay. Empty recovery directories can be removed normally.

* Check the exact source, destination, and source parent's recovery folders
  after any timeout, disconnect, logout, 409/507, process kill or lost response.
  Before publication the source is unchanged. A regular-file temporary inode
  vanishes on close. Folder staging `.hf-stage-<id>` in the destination parent
  is reserved, API-inaccessible and may remain, consume space and cause partial
  index results. Stop the service, identify and inspect such folders offline;
  never automatically remove a path based on a prefix.
* After publication but before source relocation, both names may exist. Do not
  retry blindly: compare bytes and metadata first. Neither path is overwritten.
  If relocation completed, restore by **moving the retained original** to its
  old parent on the same volume only when the old name is free. This does not
  alter the published destination. No startup job replays incomplete work.
* File bytes only; metadata, links, sparse extents, ACLs and owner are not
  reproduced. New directories/files are private. A tree with unreadable,
  unsupported, linked or mounted members fails as a whole. Bounds: 48 levels
  beneath source, 100,000 recorded entries, 16 MB of relative names, 4,095-byte
  logical paths, eight hours soft. The worker checks source and staged identities,
  sizes, modes and nanosecond timestamps, syncs data and directories, and uses
  atomic no-replace publication. This is not a snapshot, byte-for-byte readback,
  distributed transaction, permanent journal or protection against a hostile
  concurrent local writer. Keep the trees quiescent during transfers.

## Verification without installation

From a release checkout on Linux:

```
python3 -B tests/mounts.py
python3 -B tests/proxy.py
python3 -B tests/transfers.py
```

The first needs unprivileged user/mount/network namespaces, tmpfs, `ip`,
`setpriv` and `unshare`; it mounts only disposable scratch directories inside
that namespace and drops the service capability bounding set. The second checks
the unit with a relocated binary, launches its strict `--mounted` command on
three private tmpfs mounts and runs `ssh` and a separate temporary
`sshd` on loopback with generated keys and dynamic ports. It does not install
or start a systemd unit or exercise real VPN, host firewall, accounts, device
hotplug, hardware failure, or power loss. Python and Node are test tools only.
