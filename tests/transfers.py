"""Run with python3 -B tests/transfers.py (allow 600 MiB of scratch and ~90s)."""
import hashlib
import http.client
import json
import os
import select
import socket
import time
import unittest
from pathlib import Path

import test_acceptance as harness

MIB = 1024 * 1024
BLOCK = bytes(range(256)) * 4096


class Transfers(harness.Hemofiles):
    def begin(self, name, size):
        c = http.client.HTTPConnection(harness.HOST, self.port, timeout=30)
        self.addCleanup(c.close)
        c.putrequest('POST', '/api/upload?path=' + name)
        c.putheader('Origin', self.origin)
        c.putheader('Cookie', self.cookie)
        c.putheader('X-Hemofiles', '1')
        c.putheader('Content-Length', str(size))
        c.endheaders()
        return c

    def barrier(self):
        # Health is independent; wait for the worker to release its inode.
        self.assertEqual(harness.request(self.port, 'GET', '/healthz')[0], 200)
        deadline = time.monotonic() + 3
        while self.pending() and time.monotonic() < deadline:
            time.sleep(.005)
        self.assertFalse(self.pending())

    def has_descriptor(self, matches):
        return self.descriptor_holder(matches) is not None

    def descriptor_holder(self, matches, *, children_only=False):
        pid = self.proc.pid
        jobs = [int(job) for job in Path(f'/proc/{pid}/task/{pid}/children').read_text().split()]
        for job in jobs if children_only else [pid, *jobs]:
            deadline = time.monotonic() + .25
            while True:
                try:
                    for fd in Path(f'/proc/{job}/fd').iterdir():
                        try:
                            if matches(fd):
                                return job
                        except FileNotFoundError:
                            continue
                    break
                except FileNotFoundError:
                    break
                except PermissionError:
                    # Linux may deny fd access during exit, before state Z.
                    # Never treat a live, inaccessible worker as idle.
                    if job == pid:
                        raise
                    try:
                        state = Path(f'/proc/{job}/stat').read_text().rsplit(')', 1)[1].split()[0]
                    except FileNotFoundError:
                        break
                    if state in ('Z', 'X'):
                        break
                    if time.monotonic() >= deadline:
                        raise
                    time.sleep(.005)

        return None

    def pending(self):
        return self.has_descriptor(lambda fd: str(fd.readlink()).endswith(' (deleted)') and fd.stat().st_size)

    def wait_for_write(self):
        deadline = time.monotonic() + 2
        while not self.pending():
            self.assertLess(time.monotonic(), deadline, 'no private file data')
            time.sleep(.001)

    def test_concurrent(self):
        dest = harness.SSD + '/busy'
        c = self.begin(dest, MIB + 1)
        c.send(BLOCK)
        self.wait_for_write()
        start = time.monotonic()
        self.call('list', path=harness.HDD)
        self.call('volumes')
        self.call('mkdir', post={'path':dest}, reject=True, status=503)
        self.assertLess(time.monotonic() - start, 1)
        self.assertTrue(self.pending())
        self.call('logout', post={})
        self.barrier()
        self.call('volumes', reject=True, status=401)
        self.assertFalse((self.root / dest).exists())

    def test_interrupted(self):
        dest = harness.SSD + '/aborted'
        c = self.begin(dest, 1 << 34)
        c.send(BLOCK)
        self.wait_for_write()
        self.assertFalse((self.root / dest).exists())
        c.close()
        self.barrier()
        self.assertFalse((self.root / dest).exists())
        self.call('upload', path=dest, post=b'retry')
        self.assertEqual((self.root / dest).read_bytes(), b'retry')

    def test_changed_destination(self):
        folder = self.root / harness.SSD / 'parent'
        folder.mkdir()
        for race in ('conflict', 'rename'):
            c = self.begin(harness.SSD + '/parent/' + race, MIB + 1)
            c.send(BLOCK)
            self.wait_for_write()
            if race == 'conflict':
                (folder / race).write_bytes(b'winner')
            else:
                folder.rename(folder.with_name('old'))
                folder.mkdir()
            c.send(b'!')
            with c.getresponse() as r:
                self.assertEqual(r.status, 409)
            self.barrier()
        self.assertEqual((folder.with_name('old') / 'conflict').read_bytes(), b'winner')
        self.assertFalse((folder.with_name('old') / 'rename').exists())
        self.assertFalse((folder / 'rename').exists())

    def test_cancel_copy(self):
        src = harness.HDD + '/sparse'
        dest = harness.SSD + '/cancelled'
        with (self.root / src).open('wb') as f:
            f.truncate(257 * MIB)
        c = http.client.HTTPConnection(harness.HOST, self.port, timeout=10)
        self.addCleanup(c.close)
        c.request('POST', '/api/copy', json.dumps({'path': src, 'to': dest}),
                  {'Origin': self.origin, 'Cookie': self.cookie, 'X-Hemofiles': '1'})
        self.wait_for_write()
        c.close()
        self.barrier()
        self.assertFalse((self.root / dest).exists())
        self.assertEqual((self.root / src).stat().st_size, 257 * MIB)

    def test_large(self):
        src, dest = harness.HDD + '/.large', harness.SSD + '/copied'
        expected = hashlib.sha256()
        c = self.begin(src, 257 * MIB + 3)
        for i in range(257):
            block = i.to_bytes(4, 'big') + BLOCK[4:]
            c.send(block)
            expected.update(block)
        self.assertFalse((self.root / src).exists())
        pid = self.proc.pid
        jobs = Path(f'/proc/{pid}/task/{pid}/children').read_text().split()
        self.assertEqual(len(jobs), 1)
        worker = Path(f'/proc/{jobs[0]}/status').read_text()
        self.assertLess(int(worker.split('VmHWM:')[1].split()[0]), 64 * 1024)
        c.send(b'end')
        expected.update(b'end')
        with c.getresponse() as r:
            self.assertEqual(r.status, 200, r.read())
        self.call('copy', post={'path': src, 'to': dest})
        for name in (src, dest):
            with (self.root / name).open('rb') as f:
                self.assertEqual(hashlib.file_digest(f, 'sha256').digest(), expected.digest())
        status = Path(f'/proc/{self.proc.pid}/status').read_text()
        peak = int(status.split('VmHWM:')[1].split()[0])
        print(f'Peak parent RSS: {peak} KiB')
        self.assertLess(peak, 64 * 1024)
        self.barrier()

    def download(self, path):
        c = http.client.HTTPConnection(harness.HOST, self.port, timeout=15)
        self.addCleanup(c.close)
        c.connect()
        # Limit read-ahead so a throttled reader actually blocks server writes.
        c.sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 65536)
        c.request('GET', '/api/download?path=' + path, headers={'Cookie': self.cookie})
        r = c.getresponse()
        self.addCleanup(r.close)
        self.assertEqual(r.status, 200)
        self.assertEqual(int(r.headers['Content-Length']), (self.root / path).stat().st_size)
        return r

    def serving(self, path):
        return self.has_descriptor(lambda fd: fd.readlink() == self.root / path)

    def test_reader_slots_and_logout(self):
        paths = [f'{harness.HDD}/reader-{i}' for i in range(5)]
        for path in paths:
            fixture = self.root / path
            self.addCleanup(fixture.unlink, missing_ok=True)
            with fixture.open('wb') as f:
                f.truncate(32 * MIB)
        readers = [self.download(path) for path in paths[:4]]
        for path in paths[:4]:
            self.assertTrue(self.serving(path))
        self.call('download', path=paths[4], reject=True, status=503)
        dest = f'{harness.SSD}/independent-writer'
        self.call('upload', path=dest, post=b'written despite full reader pool')
        self.assertEqual((self.root / dest).read_bytes(), b'written despite full reader pool')
        worker = self.descriptor_holder(lambda fd: fd.readlink() == self.root / paths[0],
                                        children_only=True)
        self.assertIsNotNone(worker, 'no worker holds the first download')
        worker_fd = os.pidfd_open(worker)
        try:
            readers[0].close()
            deadline = time.monotonic() + 3
            while self.serving(paths[0]):
                self.assertLess(time.monotonic(), deadline, 'closed reader retained its file')
                time.sleep(.005)
            # The slot is released by reaping the worker, not by its file close.
            remaining = deadline - time.monotonic()
            self.assertGreater(remaining, 0, 'closed reader retained its slot')
            exited, _, _ = select.select([worker_fd], [], [], remaining)
            self.assertTrue(exited, 'closed reader worker did not exit')
        finally:
            os.close(worker_fd)
        readers.append(self.download(paths[4]))
        self.assertEqual(readers[-1].read(4096), bytes(4096))
        self.call('logout', post={})
        self.call('download', path=paths[4], reject=True, status=401)
        deadline = time.monotonic() + 3
        while any(self.serving(path) for path in paths):
            self.assertLess(time.monotonic(), deadline, 'logout left a worker holding a file')
            time.sleep(.005)

    def test_long_download(self):
        path = harness.HDD + '/paced'
        fixture = self.root / path
        self.addCleanup(fixture.unlink, missing_ok=True)
        with fixture.open('wb') as f:
            for i in range(68):
                f.write(i.to_bytes(4, 'big') + BLOCK[4:])
            f.write(b'end')
        with self.download(path) as r, fixture.open('rb') as f:
            started = time.monotonic()
            count = 0
            checked = False
            while chunk := f.read(65536):
                time.sleep(max(0, started + count / MIB - time.monotonic()))
                if not checked and time.monotonic() - started > 61:
                    self.assertTrue(self.serving(path), 'server stopped before client finished')
                    checked = True
                self.assertTrue(r.read(len(chunk)) == chunk, f'mismatch at byte {count}')
                count += len(chunk)
            self.assertTrue(checked)
            self.assertEqual(r.read(), b'')
            print(f'Verified {count} bytes in {time.monotonic() - started:.2f}s')
        self.barrier()

    def test_write_breaks_tagged_download(self):
        path = harness.HDD + '/lease-break'
        fixture = self.root / path
        self.addCleanup(fixture.unlink, missing_ok=True)
        with fixture.open('wb') as f:
            f.truncate(32 * MIB)
        with self.download(path) as response:
            self.assertIsNotNone(response.headers['ETag'])
            self.assertEqual(response.read(4096), bytes(4096))
            # This nonblocking open requests a lease break without writing.
            with self.assertRaises(BlockingIOError):
                fd = os.open(fixture, os.O_WRONLY | os.O_NONBLOCK)
                os.close(fd)
            with self.assertRaises(http.client.IncompleteRead) as error:
                response.read()
            self.assertFalse(any(error.exception.partial), 'served bytes from a different version')
        self.barrier()
        with fixture.open('r+b') as writer:
            writer.write(b'new version')

    def test_download_interruptions(self):
        path = harness.HDD + '/interrupt'
        with (self.root / path).open('wb') as f:
            f.write(BLOCK)
            f.truncate(32 * MIB)
        with self.download(path) as r:
            self.assertEqual(r.read(4096), BLOCK[:4096])
            self.assertTrue(self.serving(path))
        self.barrier()
        deadline = time.monotonic() + 6
        while self.serving(path) and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertFalse(self.serving(path))
        # Leave the socket open but stop reading until SO_SNDTIMEO fires.
        with self.download(path):
            self.assertTrue(self.serving(path))
            start = time.monotonic()
            self.call('list', path=harness.SSD)
            self.assertLess(time.monotonic()-start, 1)
            self.assertTrue(self.serving(path))
            deadline = time.monotonic() + 15
            while self.serving(path):
                self.assertLess(time.monotonic(), deadline, 'stalled reader blocked server')
                time.sleep(.1)
            self.barrier()
        _, data = self.call('download', path=path, headers={'Range': 'bytes=4096-8191'}, status=206)
        self.assertEqual(data, BLOCK[4096:8192])

    def test_limits(self):
        c = self.begin(harness.SSD + '/overflow', 2**64 - 1)
        with c.getresponse() as r:
            self.assertEqual(r.status, 413)
        self.call('mkdir', post=b' ' * 16385, status=413, reject=True)
        self.barrier()


if __name__ == '__main__':
    suite = unittest.TestSuite(Transfers(n) for n in vars(Transfers) if n.startswith('test_'))
    raise SystemExit(not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful())
