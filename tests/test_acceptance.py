"""Run from the checkout: python3 -B tests/test_acceptance.py -v

Only starts ./run.sh, never attaches to a supplied service. Use --self-check
instead to exercise the harness alone. If the app has a configured directory
exclusion, set HEMO_TEST_EXCLUDED to its single basename to check it too.
"""
import http.client
import json
import os
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import urlencode

REPO = Path(__file__).resolve().parents[1]
HOST = '127.0.0.1'
HDD, SSD, EMMC = VOLUMES = ('HDD-Storage', 'SSD-Storage', 'eMMC-Storage')


def fixtures(base):
    root = base / 'volumes'
    for name in VOLUMES:
        (root / name).mkdir(parents=True)
    token = base / 'token'
    token.touch(mode=0o600)
    token.write_text(secrets.token_hex(32), encoding='ascii')
    return root, token


def request(port, method, url, body=None, headers=None):
    conn = http.client.HTTPConnection(HOST, port, timeout=10)
    try:
        conn.request(method, url, body=body, headers=headers or {})
        response = conn.getresponse()
        return response.status, response.headers, response.read()
    finally:
        conn.close()


def stop(proc):
    try:
        os.killpg(proc.pid, signal.SIGTERM)
        proc.wait(timeout=5)
    except (ProcessLookupError, subprocess.TimeoutExpired):
        pass
    finally:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait(timeout=5)


class Hemofiles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(prefix='hemofiles-')
        cls.addClassCleanup(tmp.cleanup)
        cls.base = Path(tmp.name).resolve()
        cls.root, token = fixtures(cls.base)
        cls.token = token.read_text()
        with socket.socket() as s:
            s.bind((HOST, 0))
            cls.port = s.getsockname()[1]
        cls.origin = f'http://{HOST}:{cls.port}'
        cls.proc = subprocess.Popen(
            ['./run.sh', '--root', str(cls.root), '--token-file', str(token),
             '--port', str(cls.port)], cwd=REPO, start_new_session=True)
        cls.addClassCleanup(stop, cls.proc)
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            if cls.proc.poll() is not None:
                raise RuntimeError(f'run.sh exited: {cls.proc.returncode}')
            try:
                status, _, data = request(cls.port, 'GET', '/healthz')
            except (OSError, http.client.HTTPException):
                time.sleep(.1)
                continue
            if status == 200 and json.loads(data) == {'status': 'ok'}:
                return
            raise RuntimeError(f'healthz: {status} {data[:120]!r}')
        raise TimeoutError('No health response after 180s')

    def setUp(self):
        self.cookie = None
        if self._testMethodName != 'test_public_assets_and_listener':
            self.cookie = self.login()

    def call(self, endpoint, *, path=None, q=None, post=None, headers=None,
             authenticated=True, reject=False, status=None):
        query = {k: v for k, v in [('path', path), ('q', q)] if v is not None}
        url = '/api/' + endpoint + ('?' + urlencode(query) if query else '')
        h = {}
        if authenticated and self.cookie:
            h['Cookie'] = self.cookie
        body = None
        if post is not None:
            h.update({'Origin': self.origin, 'X-Hemofiles': '1'})
            if isinstance(post, bytes):
                body = post
                h['Content-Type'] = 'application/octet-stream'
            else:
                body = json.dumps(post, ensure_ascii=False).encode()
                h['Content-Type'] = 'application/json'
        for key, value in (headers or {}).items():
            if value is None:
                h.pop(key, None)
            else:
                h[key] = value
        self.assertIsNone(self.proc.poll(), 'run.sh stopped')
        code, response, data = request(self.port, 'POST' if post is not None else 'GET', url, body, h)
        self.assertNotIn('Access-Control-Allow-Origin', response)
        detail = f'{url} returned {code}'
        if status is not None:
            self.assertEqual(code, status, detail)
        if reject:
            self.assertTrue(400 <= code < 600, detail)
            error = json.loads(data)['error']
            self.assertIsInstance(error, str)
            self.assertTrue(error.strip())
        else:
            self.assertTrue(200 <= code < 300, f'{detail}: {data[:150]!r}')
        return response, data

    def test_theme_cookie(self):
        theme = 'hemo_theme=light'
        self.call('volumes', headers={'Cookie': theme}, reject=True, status=401)
        session = self.login(headers={'Cookie': theme})
        for cookies in (f'{theme}; {session}', f'{session}; {theme}'):
            self.call('volumes', headers={'Cookie': cookies}, status=200)

    def login(self, headers=None):
        h, _ = self.call('login', post={'token': self.token}, authenticated=False, headers=headers)
        cookies = SimpleCookie()
        for header in h.get_all('Set-Cookie', []):
            cookies.load(header)
        for cookie in cookies.values():
            if cookie['httponly'] and cookie['samesite'].lower() == 'strict' and cookie.value:
                return f'{cookie.key}={cookie.coded_value}'
        self.fail('No HttpOnly SameSite=Strict session cookie')

    def entries(self, path, q=None, *, truncated=False):
        result = json.loads(self.call('list' if q is None else 'search', path=path, q=q)[1])
        self.assertIs(result['truncated'], truncated)
        self.assertIsInstance(result['entries'], list)
        by_path = {}
        for item in result['entries']:
            key = item['path']
            self.assertNotIn(key, by_path)
            self.assertTrue(key.startswith(path + '/'))
            self.assertEqual(item['name'], key.rsplit('/', 1)[1])
            self.assertIsInstance(item['dir'], bool)
            self.assertIsInstance(item['writable'], bool)
            self.assertIn(type(item['modified']), (int, float))
            if item['size'] is not None:
                self.assertIn(type(item['size']), (int, float))
                self.assertGreaterEqual(item['size'], 0)
            by_path[key] = item
        return by_path

    def test_public_assets_and_listener(self):
        for url in ('/', '/app.js', '/style.css'):
            code, _, data = request(self.port, 'GET', url)
            self.assertEqual(code, 200, url)
            self.assertTrue(data.strip(), url)
            self.assertNotIn(self.token.encode(), data)
        # Linux socket table: do not connect to any non-loopback interface.
        if Path('/proc/net/tcp').exists():
            listeners = []
            for table in map(Path, ('/proc/net/tcp', '/proc/net/tcp6')):
                if table.exists():
                    for row in table.read_text().splitlines()[1:]:
                        fields = row.split()
                        addr, port = fields[1].split(':')
                        if fields[3] == '0A' and int(port, 16) == self.port:
                            listeners.append(addr)
            self.assertEqual(set(listeners), {socket.inet_aton(HOST)[:: -1].hex().upper()})

    def test_session(self):
        path = HDD + '/session.txt'
        (self.root / path).write_bytes(b'private')
        self.call('login', post={'token': secrets.token_hex(32)}, authenticated=False, reject=True)
        for endpoint, kwargs in [('volumes', {}), ('list', dict(path=HDD)),
                                 ('search', dict(path=HDD, q='session')),
                                 ('download', dict(path=path)),
                                 ('upload', dict(path=path + '.new', post=b'x')),
                                 ('mkdir', dict(post={'path': path + '.dir'})),
                                 ('copy', dict(post={'path': path, 'to': path + '.copy'})),
                                 ('move', dict(post={'path': path, 'to': path + '.move'})),
                                 ('delete', dict(post={'path': path, 'confirm': True}))]:
            with self.subTest(endpoint=endpoint):
                self.call(endpoint, authenticated=False, reject=True, status=401, **kwargs)
        self.call('volumes')
        self.call('logout', post={})
        self.call('volumes', reject=True, status=401)  # replay the old cookie
        self.assertEqual((self.root / path).read_bytes(), b'private')
        self.assertEqual(list((self.root / HDD).glob('session.txt.*')), [])

    def test_browser_policy(self):
        foreign = 'https://other.invalid'
        for changes in ({'Origin': None}, {'Origin': foreign}, {'Origin': 'null'},
                        {'Origin': self.origin + '.invalid'}, {'X-Hemofiles': None},
                        {'X-Hemofiles': '0'}):
            with self.subTest(changes=changes):
                self.call('mkdir', post={'path': SSD + '/blocked'}, headers=changes, reject=True)
                self.assertFalse((self.root / SSD / 'blocked').exists())
        self.call('login', post={'token': self.token}, headers={'Origin': foreign},
                  authenticated=False, reject=True)
        self.call('logout', post={}, headers={'X-Hemofiles': None}, reject=True)
        self.call('volumes')
        self.call('upload', path=SSD + '/blocked', post=b'x', headers={'Origin': foreign}, reject=True)
        self.assertFalse((self.root / SSD / 'blocked').exists())
        _, h, _ = request(self.port, 'OPTIONS', '/api/upload', headers={
            'Origin': foreign, 'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'X-Hemofiles'})
        self.assertNotIn('Access-Control-Allow-Origin', h)

    def test_volumes(self):
        volumes = json.loads(self.call('volumes')[1])['volumes']
        self.assertCountEqual([v['name'] for v in volumes], VOLUMES)
        for v in volumes:
            stat = os.statvfs(self.root / v['name'])
            self.assertEqual(v['total'], stat.f_blocks * stat.f_frsize)
            self.assertTrue(0 <= v['free'] <= v['total'])
            self.assertTrue(0 <= v['used'] <= v['total'] - v['free'])

    def test_listing_and_deep_search(self):
        scope = HDD + '/catalog'
        deep = scope + '/books/fiction/series'
        (self.root / deep).mkdir(parents=True)
        hit = deep + '/blue needle + café.txt'
        (self.root / hit).write_bytes(b'abc')
        (self.root / deep / 'other').write_bytes(b'needle')
        (self.root / HDD / 'needle-outside').touch()
        (self.root / SSD / 'needle-other').touch()
        listing = self.entries(scope)
        self.assertEqual(set(listing), {scope + '/books'})
        folder = listing[scope + '/books']
        self.assertIs(folder['dir'], True)
        self.assertEqual(folder['size'], 9)
        excluded = os.environ.get('HEMO_TEST_EXCLUDED')
        if excluded:
            self.assertNotIn(excluded, ('.', '..', 'books'))
            self.assertEqual(Path(excluded).name, excluded)
            hidden = self.root / scope / excluded
            hidden.mkdir()
            (hidden / 'needle-excluded').touch()
        hits = self.entries(scope, 'needle')
        self.assertEqual(set(hits), {hit})
        self.assertIs(hits[hit]['dir'], False)
        self.assertEqual(hits[hit]['size'], 3)
        self.assertAlmostEqual(hits[hit]['modified'], (self.root / hit).stat().st_mtime, delta=2)
        self.assertEqual(self.entries(scope, 'absent'), {})

    def test_file_actions(self):
        directory = SSD + '/new folder'
        self.call('mkdir', post={'path': directory})
        self.assertEqual(self.entries(directory), {})
        src, dst, moved = [directory + '/' + name for name in ('a', 'b', 'c')]
        (self.root / src).write_bytes(b'original')
        self.call('copy', post={'path': src, 'to': dst})
        self.assertEqual((self.root / dst).read_bytes(), b'original')
        self.call('move', post={'path': dst, 'to': moved})
        self.assertFalse((self.root / dst).exists())
        self.assertEqual((self.root / moved).read_bytes(), b'original')
        (self.root / moved).write_bytes(b'changed')
        for op in ('copy', 'move'):
            self.call(op, post={'path': src, 'to': moved}, reject=True)
        self.call('upload', path=moved, post=b'overwrite', reject=True)
        self.assertEqual((self.root / src).read_bytes(), b'original')
        for extra in ({}, {'confirm': False}):
            self.call('delete', post={'path': moved, **extra}, reject=True)
        self.assertEqual((self.root / moved).read_bytes(), b'changed')
        for path in (moved, src, directory):
            self.call('delete', post={'path': path, 'confirm': True})
            self.assertFalse((self.root / path).exists())

    def test_transfer_integrity(self):
        path = EMMC + '/data #1 + 50% & café.html'
        data = b'<html>fiction</html>\r\n' + bytes(range(256)) * 1025 + b'\0end'
        self.call('upload', path=path, post=data)
        self.assertEqual((self.root / path).read_bytes(), data)
        h, body = self.call('download', path=path, status=200)
        self.assertEqual(h.get_content_disposition(), 'attachment')
        self.assertEqual(body, data)
        for start, end in ((0, 0), (65531, 131083), (len(data)-5, len(data)-1)):
            h, body = self.call('download', path=path, headers={'Range': f'bytes={start}-{end}'}, status=206)
            self.assertEqual(h['Content-Range'], f'bytes {start}-{end}/{len(data)}')
            self.assertEqual(body, data[start:end+1])
        empty = EMMC + '/empty.bin'
        self.call('upload', path=empty, post=b'')
        self.assertEqual(self.call('download', path=empty)[1], b'')

    def test_if_range(self):
        path = EMMC + '/resume.bin'
        file = self.root / path
        data = bytes(range(256)) * 300
        file.write_bytes(data)
        try:
            headers, body = self.call('download', path=path, status=200)
            self.assertEqual(body, data)
            tag = headers['ETag']
            self.assertIsNotNone(tag, 'fixture must return a strong validator')
            self.assertRegex(tag, r'^"[^"]+"$')
            self.assertEqual(headers['Accept-Ranges'], 'bytes')

            def read(value, status, interval='bytes=20001-'):
                return self.call('download', path=path, status=status,
                                 reject=status >= 400,
                                 headers={'Range': interval, 'If-Range': value})

            headers, prefix = read(tag, 206, 'bytes=0-20000')
            self.assertEqual(headers['ETag'], tag)
            headers, suffix = read(tag, 206)
            self.assertEqual(headers['ETag'], tag)
            self.assertEqual(headers['Content-Range'], f'bytes 20001-{len(data)-1}/{len(data)}')
            self.assertEqual(prefix + suffix, data)
            headers, _ = read(tag, 416, 'bytes=999999-')
            self.assertEqual(headers['Content-Range'], f'bytes */{len(data)}')
            for invalid in ('W/'+tag, '', f'{tag}, {tag}', 'Wed, 21 Oct 2015 07:28:00 GMT'):
                headers, body = read(invalid, 200)
                self.assertNotIn('Content-Range', headers)
                self.assertNotIn('ETag', headers)
                self.assertEqual(body, data)

            # Same inode and size, with mtime restored after changing bytes.
            old = file.stat()
            changed = data[::-1]
            file.write_bytes(changed)
            os.utime(file, ns=(old.st_atime_ns, old.st_mtime_ns))
            headers, body = read(tag, 200, 'bytes=999999-')
            self.assertNotIn('Content-Range', headers)
            self.assertNotEqual(headers['ETag'], tag)
            self.assertEqual(body, changed)

            # A writer already holding the file prevents a stable read lease.
            with file.open('r+b'):
                unstable, body = read(headers['ETag'], 200)
                self.assertNotIn('ETag', unstable)
                self.assertNotIn('Content-Range', unstable)
                self.assertEqual(body, changed)
        finally:
            file.unlink()

    def test_large_range_skips_prehash(self):
        path = HDD + '/large-sparse'
        file = self.root / path
        size = 8 * 1024**3
        try:
            with file.open('wb') as f:
                f.truncate(size)
            started = time.monotonic()
            headers, body = self.call('download', path=path, status=206,
                                      headers={'Range': 'bytes=4096-8191'})
            elapsed = time.monotonic() - started
            self.assertLess(elapsed, 5, 'plain Range seek waited for a full prehash')
            self.assertEqual(headers['Content-Range'], f'bytes 4096-8191/{size}')
            self.assertNotIn('ETag', headers)
            self.assertEqual(body, bytes(4096))
        finally:
            file.unlink(missing_ok=True)

    def test_containment(self):
        box = self.root / HDD / 'containment'
        box.mkdir()
        outside = self.base / 'outside'
        outside.mkdir()
        marker = outside / 'private-marker'
        marker.write_bytes(b'not in a volume')
        (box / 'alias').symlink_to(outside, target_is_directory=True)
        (box / 'shortcut').symlink_to(marker)
        src = HDD + '/containment/source'
        (self.root / src).write_bytes(b'keep')
        scope = HDD + '/containment'
        (box / 'public-marker').write_bytes(b'visible')
        self.assertEqual(self.entries(scope, 'private-marker', truncated=True), {})
        self.assertEqual(set(self.entries(scope, 'marker', truncated=True)),
                         {scope + '/public-marker'})
        self.call('download', path=HDD + '/containment/shortcut', reject=True)
        for parent in (HDD + '/../../outside', HDD + '/containment/alias', str(outside)):
            with self.subTest(parent=parent):
                self.call('list', path=parent, reject=True)
                self.call('search', path=parent, q='private-marker', reject=True)
                self.call('download', path=parent + '/private-marker', reject=True)
                self.call('upload', path=parent + '/new', post=b'x', reject=True)
                self.call('mkdir', post={'path': parent + '/dir'}, reject=True)
                for op in ('move', 'copy'):
                    self.call(op, post={'path': src, 'to': parent + '/' + op}, reject=True)
                self.call('delete', post={'path': parent + '/private-marker', 'confirm': True}, reject=True)
                self.assertEqual(list(outside.iterdir()), [marker])
                self.assertEqual(marker.read_bytes(), b'not in a volume')
                self.assertEqual((self.root / src).read_bytes(), b'keep')
        self.call('list', path='Unknown-Storage', reject=True)
        self.call('list', path='/' + HDD, reject=True)
        self.call('list', path=HDD + '/../' + SSD, reject=True)

    def test_volume_root_protection(self):
        marker = self.root / EMMC / 'preserve'
        marker.write_bytes(b'keep')
        self.call('upload', path=EMMC, post=b'x', reject=True)
        self.call('move', post={'path': EMMC, 'to': SSD + '/relocated'}, reject=True)
        self.call('delete', post={'path': EMMC, 'confirm': True}, reject=True)
        self.assertEqual(marker.read_bytes(), b'keep')
        self.assertFalse((self.root / SSD / 'relocated').exists())


def self_check():
    # Exercise real loopback transport and process cleanup, not app behavior.
    with tempfile.TemporaryDirectory(prefix='hemofiles-check-') as tmp:
        base = Path(tmp).resolve()
        root, token = fixtures(base)
        assert token.stat().st_mode & 0o077 == 0 and len(token.read_bytes()) >= 32
        assert set(p.name for p in root.iterdir()) == set(VOLUMES)
        data = bytes(range(256)) * 1025
        (root / HDD / 'sample').write_bytes(data)
        proc = subprocess.Popen([sys.executable, '-u', '-m', 'http.server', '0', '--bind', HOST],
                                cwd=root, start_new_session=True, stdout=subprocess.PIPE, text=True)
        try:
            port = int(proc.stdout.readline().split(' port ')[1].split()[0])
            status, _, result = request(port, 'GET', '/' + HDD + '/sample')
            assert status == 200 and result == data
        finally:
            stop(proc)
            proc.stdout.close()
    assert not base.exists() and proc.poll() is not None
    tests = unittest.defaultTestLoader.getTestCaseNames(Hemofiles)
    assert tests
    print(f'Harness OK: {len(tests)} acceptance tests discovered; app not run')


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-check']:
        self_check()
    else:
        unittest.main()
