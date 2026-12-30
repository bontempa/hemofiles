"""Disposable native integration checks. Build the release binary first."""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from urllib.parse import urlencode

import test_acceptance as h


class Persistent(unittest.TestCase):
    call = h.Hemofiles.call
    login = h.Hemofiles.login
    entries = h.Hemofiles.entries

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="hemofiles-kv-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.root, self.key = h.fixtures(self.base)
        self.token = self.key.read_text()
        self.cache = self.root / '.hemofiles-index'
        self.cache.mkdir(mode=0o700)
        self.disk = self.root / h.HDD
        self.folder = self.disk / 'Summer'
        self.folder.mkdir()
        self.file = self.folder / 'Night Sky.txt'
        self.file.write_bytes(b'abc')

    def launch(self, reject=False, binary='./run.sh'):
        with socket.socket() as s:
            s.bind((h.HOST, 0))
            port = s.getsockname()[1]
        proc = subprocess.Popen([binary, '--root', str(self.root), '--token-file',
                                 str(self.key), '--port', str(port), '--persist'],
                                cwd=h.REPO, start_new_session=True)
        if reject:
            try:
                self.assertEqual(proc.wait(timeout=4), 1)
            finally:
                if proc.poll() is None:
                    h.stop(proc)
            return
        self.proc = proc
        self.addCleanup(lambda: h.stop(proc) if proc.poll() is None else None)
        self.port = port
        self.origin = f'http://{h.HOST}:{port}'
        for _ in range(200):
            self.assertIsNone(proc.poll())
            try:
                if h.request(port, 'GET', '/healthz')[0] == 200:
                    break
            except OSError:
                time.sleep(.02)
        self.cookie = self.login()

    def fuzzy(self, q, path=h.HDD):
        url = '/api/search?' + urlencode(dict(path=path, q=q, fuzzy=1))
        code, _, raw = h.request(self.port, 'GET', url, headers={'Cookie': self.cookie})
        self.assertEqual(code, 200)
        return json.loads(raw)

    def size(self):
        return self.entries(h.HDD)[h.HDD + '/Summer']['size']

    def usage(self):
        return sum(p.stat().st_size for p in self.cache.rglob('*') if p.is_file())

    def test_cache_controls(self):
        self.cache.chmod(0o755)
        self.launch(reject=True)
        self.cache.rmdir()
        self.cache.symlink_to(self.folder)
        self.launch(reject=True)
        self.cache.unlink()
        self.cache.mkdir(mode=0o700)
        self.launch()
        self.launch(reject=True)
        self.assertEqual(self.size(), 3)
        self.call('list', path='.hemofiles-index', reject=True)
        self.call('download', path='HDD-Storage/../.hemofiles-index/CURRENT', reject=True)
        self.assertTrue(all(not p.stat().st_mode & 0o077 for p in self.cache.rglob('*')))

    def test_restart_and_stale(self):
        self.launch()
        empty = self.usage()
        self.assertEqual(self.size(), 3)
        used = self.usage()
        self.assertGreater(used, empty)
        self.proc.kill()
        self.proc.wait(timeout=3)
        self.launch()
        self.assertEqual(self.size(), 3)
        self.assertEqual(self.usage(), used, 'unchanged reconciliation rewrote snapshot')
        h.stop(self.proc)
        self.file.write_bytes(b'abcdef')  # parent mtime unchanged
        self.launch()
        self.assertEqual(self.size(), 6)
        self.assertGreater(self.usage(), used)
        h.stop(self.proc)
        self.file.rename(self.folder / 'Renamed')
        self.launch()
        self.assertFalse(self.entries(h.HDD, 'sky'))
        self.assertEqual(len(self.entries(h.HDD, 'renamed')), 1)
        h.stop(self.proc)
        self.folder.rename(self.base / 'outside')
        self.folder.symlink_to(self.base / 'outside')
        self.launch()
        self.assertEqual(self.entries(h.HDD, 'renamed', truncated=True), {})

    @unittest.skipIf(os.geteuid() == 0, 'requires unprivileged user')
    def test_permission_loss_across_restart(self):
        self.launch()
        self.assertEqual(self.size(), 3)
        h.stop(self.proc)
        self.folder.chmod(0)
        try:
            self.launch()
            self.assertEqual(self.entries(h.HDD, 'sky', truncated=True), {})
            self.assertTrue(self.entries(h.HDD, truncated=True)[h.HDD + '/Summer']['partial'])
        finally:
            self.folder.chmod(0o700)
        self.assertEqual(self.size(), 3)

    def test_fuzzy(self):
        (self.folder / 'nsk').touch()
        hidden = self.disk / 'Backup' / 'Time Machine'
        hidden.mkdir(parents=True)
        (hidden / 'nsk-private').touch()
        self.launch()
        self.assertEqual(self.size(), 3)
        for p in self.cache.rglob('*'):
            if p.is_file():
                self.assertNotIn(b'nsk-private', p.read_bytes())
                self.assertNotIn(b'Time Machine', p.read_bytes())
        self.assertFalse(self.entries(h.HDD, 'ngsk'))
        hits = self.fuzzy('NsK')
        self.assertFalse(hits['truncated'])
        self.assertEqual([r['name'] for r in hits['entries']], ['nsk', self.file.name])
        self.assertEqual(self.fuzzy('nsk', h.HDD + '/Backup/Time Machine')['entries'], [])
        self.assertEqual(self.fuzzy('smr')['entries'][0]['size'], 3)
        backup = self.disk / 'Backup' / 'Time Machine'
        (backup / 'nsk').write_bytes(b'ignored')
        self.assertEqual(self.fuzzy('bkp')['entries'][0]['size'], 7)
        self.assertNotIn('Time Machine', [e['name'] for e in self.fuzzy('tmc')['entries']])
        for i in range(1100):
            (self.folder / f'namesake-{i}').touch()
        hits = self.fuzzy('nsk')
        self.assertTrue(hits['truncated'])
        self.assertEqual(len(hits['entries']), 1000)

    def test_fuzzy_work_cap(self):
        for i in range(750):
            (self.folder / ('a'*240 + str(i))).touch()
        self.launch()
        result = self.fuzzy('a'*222)
        self.assertTrue(result['truncated'])
        self.assertGreater(len(result['entries']), 0)
        self.assertLess(len(result['entries']), 750)
        self.assertEqual(self.size(), 3)

    def test_events_and_cost(self):
        for i in range(4000):
            (self.folder / f'doc-{i}').touch()
        self.launch()
        t = time.monotonic()
        self.assertEqual(self.size(), 3)
        cold = time.monotonic() - t
        proc = Path('/proc') / str(self.proc.pid)
        def idle_fds():
            # HTTPResponse.read() ends at Content-Length, possibly before the
            # serial server closes the accepted socket. Wait for an actual EOF
            # on a subsequent connection before counting descriptors.
            with socket.create_connection((h.HOST, self.port), timeout=5) as sock:
                sock.sendall(f'GET /healthz HTTP/1.1\r\nHost: {h.HOST}:{self.port}\r\n\r\n'.encode())
                with sock.makefile('rb') as stream:
                    self.assertTrue(stream.read().startswith(b'HTTP/1.1 200 '))
            return len(list((proc / 'fd').iterdir()))

        fds = idle_fds()
        t = time.monotonic()
        for _ in range(30):
            self.assertEqual(self.size(), 3)
        warm = (time.monotonic() - t)/30
        for n in range(1, 17):
            self.file.write_bytes(b'x'*n)
            self.assertEqual(self.size(), n)
        self.assertEqual(idle_fds(), fds)
        rss = int((proc / 'status').read_text().split('VmHWM:')[1].split()[0])
        print(f'4001 files: cold={cold:.4f}s warm={warm:.4f}s peak={rss}KiB fds={fds} kv={self.usage()}B')
        self.assertLess(self.usage(), 24*1024*1024)
        self.assertLess(rss, 256*1024)
        self.call('logout', post={})
        self.assertLess(idle_fds(), fds)

    def test_large_event_reconciliation(self):
        # A full invalidation after the write would need at least two
        # requests. Verify the watch coalescer's in-place path actually ran.
        for i in range(21000):
            (self.folder / str(i)).touch()
        self.launch()
        empty = self.usage()
        for _ in range(20):
            result = json.loads(self.call('list', path=h.HDD)[1])
            if not result['truncated']:
                break
        self.assertFalse(result['truncated'])
        self.file.write_bytes(b'new bytes')
        self.file.write_bytes(b'final')
        self.assertEqual(self.size(), 5)
        self.assertGreater(self.usage(), empty)
        self.assertLess(self.usage() - empty, 8192, "large snapshot saved file rows")
        self.file.rename(self.folder / 'moved')
        partial = json.loads(self.call('list', path=h.HDD)[1])
        self.assertTrue(partial['truncated'])
        self.assertTrue(partial['entries'][0]['partial'])

    def test_kv_recovery(self):
        self.launch()
        self.assertEqual(self.size(), 3)
        h.stop(self.proc)
        wal, = self.cache.rglob('wal-*.log')
        with wal.open('r+b') as f:
            f.truncate(wal.stat().st_size - 1)
        self.launch()
        self.assertEqual(self.size(), 3)
        h.stop(self.proc)
        current, = self.cache.rglob('CURRENT')
        current.write_bytes(b'corrupt')
        self.launch(reject=True)
        self.assertEqual(self.file.read_bytes(), b'abc')

    def test_namespace_race(self):
        self.launch()
        self.assertEqual(self.size(), 3)
        outside = self.base / 'external'
        outside.mkdir()
        (outside / 'secret').write_bytes(b'no')
        done = threading.Event()
        def swap():
            while not done.is_set():
                self.folder.rename(self.disk / 'held')
                self.folder.symlink_to(outside)
                self.folder.unlink()
                (self.disk / 'held').rename(self.folder)
        worker = threading.Thread(target=swap)
        worker.start()
        try:
            for _ in range(50):
                self.assertEqual(self.fuzzy('scrt')['entries'], [])
        finally:
            done.set()
            worker.join()
        self.assertEqual(self.size(), 3)


if __name__ == '__main__':
    unittest.main()
