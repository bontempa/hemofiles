"""python3 -B tests/media.py [--browser] after the release build.
Requires Pillow, zstd and lz4; --browser also needs Node, playwright-core and CHROMIUM.
"""
import gzip
import io
import lzma
import json
import os
import socket
import subprocess
import sys
import tarfile
import unittest
import zipfile
from PIL import Image, PngImagePlugin
from test_acceptance import Hemofiles, HDD, REPO, HOST, stop, request


class Media(Hemofiles):
    def test_media(self):
        status, headers, _ = request(self.port, 'GET', '/')
        self.assertEqual(status, 200)
        csp = headers['Content-Security-Policy']
        self.assertIn("; script-src 'self' 'wasm-unsafe-eval';", csp)
        self.assertIn("img-src 'self' blob:;", csp)
        self.assertNotIn("data:", csp)
        self.assertNotIn("'unsafe-eval'", csp)
        status, headers, body = request(self.port, 'GET', '/favicon.svg')
        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), 'image/svg+xml')
        self.assertTrue(body.lstrip().startswith(b'<svg'))
        for asset, mime in [('hemocore/search.js', 'text/javascript'), ('hemocore/search.css', 'text/css'),
                            ('hemocore/ui.js', 'text/javascript'), ('hemocore/ui.css', 'text/css')]:
            status, headers, body = request(self.port, 'GET', '/' + asset)
            self.assertEqual(status, 200)
            self.assertEqual(headers.get_content_type(), mime)
            self.assertEqual(body, (REPO / asset).read_bytes())
            self.assertNotIn('wasm-unsafe-eval', headers['Content-Security-Policy'])
        for source in ('', 'index.blood', 'SHA256SUMS', 'search.js/', 'ui.css/', 'ui.blood', 'browser.wasm', '../package.blood'):
            self.assertEqual(request(self.port, 'GET', '/hemocore/' + source)[0], 404)
        disk = self.root / HDD
        files = {'first.txt': b'hello', 'été.bin': bytes(range(256)), 'empty': b''}
        for name, content in files.items():
            (disk / name).write_bytes(content)
        paths = [HDD + '/' + name for name in files]

        def read(name, reject=False, route='inspect', **kwargs):
            return self.call(route, path=HDD + '/' + name, reject=reject, **kwargs)

        def pack(fmt, names=paths, **kwargs):
            return self.call('archive', post={'format': fmt, 'paths': names}, **kwargs)

        for fmt in ('zip', 'tar'):
            name = 'bundle.' + fmt
            headers, wire = pack(fmt)
            self.assertIn('attachment', headers['Content-Disposition'])
            self.assertEqual(headers['Content-Type'], 'application/octet-stream')
            self.assertFalse((disk / name).exists())
            (disk / name).write_bytes(wire)
            rows = json.loads(read(name)[1])['entries']
            self.assertEqual({x['path']: x['size'] for x in rows}, {k: len(v) for k, v in files.items()})
            if fmt == 'zip':
                with zipfile.ZipFile(io.BytesIO(wire)) as z:
                    self.assertEqual({n: z.read(n) for n in z.namelist()}, files)
            else:
                with tarfile.open(fileobj=io.BytesIO(wire)) as a:
                    self.assertEqual({n: a.extractfile(n).read() for n in a.getnames()}, files)
            (disk / 'cut').with_suffix('.' + fmt).write_bytes(wire[:-700])
            read('cut.' + fmt, True)
            read(name, True, authenticated=False, status=401)
            pack(fmt, reject=True, authenticated=False, status=401)
            pack(fmt, reject=True, headers={'X-Hemofiles': None}, status=403)
            for selection in ([], paths[:1]*65, paths[:1]*2, [HDD], [HDD+'/../token']):
                pack(fmt, selection, reject=True)

        def fixture(fmt, members, bad=False):
            name = ('bad.' if bad else 'sample.') + fmt
            if fmt == 'zip':
                with zipfile.ZipFile(disk / name, 'w', zipfile.ZIP_DEFLATED) as z:
                    for key, data in members:
                        z.writestr(key, data)
            else:
                with tarfile.open(disk / name, 'w') as a:
                    for key, data in members:
                        info = tarfile.TarInfo(key)
                        if key.endswith('/'):
                            info.type = tarfile.DIRTYPE
                        info.size = len(data)
                        a.addfile(info, io.BytesIO(data))
            return read(name, bad)[1]

        for fmt in ('zip', 'tar'):
            for unsafe in ['../x', '/absolute', 'dir/../../x', 'C:/bad', r'a\b', 'nul.txt', 'file:stream']:
                fixture(fmt, [(unsafe, b'x')], True)
            fixture(fmt, [('a', b'1'), ('A', b'2')], True)
            fixture(fmt, [(str(i), b'') for i in range(257)], True)
            fixture(fmt, [('huge', b'x' * 4194305)], True)
            data = fixture(fmt, [('dir/', b''), ('dir/<img onerror=alert(1)>', b'hello')])
            self.assertTrue(json.loads(data)['entries'][0]['dir'])
        fixture('zip', [('bomb', bytes(1000000))], True)
        fixture('zip', [(str(i), os.urandom(3*1024*1024)) for i in range(11)], True)
        # Below the wire, per-entry and ratio caps; above the aggregate inflate cap.
        chunk = os.urandom(16384) * 192
        fixture('zip', [(str(i), chunk) for i in range(22)], True)
        link = zipfile.ZipInfo('link')
        link.external_attr = 0o120777 << 16
        fixture('zip', [(link, b'outside')], True)
        with tarfile.open(disk/'link.tar', 'w') as a:
            item = tarfile.TarInfo('link')
            item.type, item.linkname = tarfile.SYMTYPE, 'first.txt'
            a.addfile(item)
        read('link.tar', True)

        def compress(cmd):
            return lambda data: subprocess.check_output([cmd, '-qc'], input=data)

        for suffix, encode in [('tgz', gzip.compress), ('tar.gz', gzip.compress),
                               ('txz', lzma.compress), ('tar.xz', lzma.compress),
                               ('tar.zst', compress('zstd')), ('tar.lz4', compress('lz4'))]:
            name = 'packed.' + suffix
            packed = encode((disk/'bundle.tar').read_bytes())
            (disk/name).write_bytes(packed)
            self.assertEqual(json.loads(read(name)[1]), json.loads(read('bundle.tar')[1]))
            (disk/name).write_bytes(packed[:-6])
            read(name, True)
            (disk/name).write_bytes(encode((disk/'link.tar').read_bytes()))
            read(name, True)
            (disk/name).write_bytes(encode(bytes(1024*1024)))
            read(name, True)
        (disk/'limit.tgz').write_bytes(gzip.compress(os.urandom(750000) + bytes(67108864)))
        read('limit.tgz', True)
        damaged = (disk/'bundle.zip').read_bytes().replace(b'hello', b'HELLO')
        (disk/'broken.zip').write_bytes(damaged)
        read('broken.zip', True)
        (disk/'large').write_bytes(bytes(4194304))
        for fmt in ('zip', 'tar'):
            pack(fmt, [paths[-1], HDD+'/large'])  # exact budget with an empty member
            pack(fmt, [paths[0], HDD+'/large'], reject=True)
        for ext in ('jpg', 'png'):
            name = 'picture.' + ext
            meta = PngImagePlugin.PngInfo()
            meta.add_text('Comment', '<script>unsafe()</script>')
            Image.new('RGB', (18, 11), 'green').save(disk/name, pnginfo=meta, comment=b'<script>unsafe()</script>')
            self.assertIn(b'<script>', (disk/name).read_bytes())
            headers, wire = read(name, route='preview')
            self.assertEqual(headers['Content-Type'], 'image/png')
            self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')
            self.assertNotIn(b'<script>', wire)
            self.assertEqual(Image.open(io.BytesIO(wire)).size, (18, 11))
            read(name, True, 'preview', authenticated=False, status=401)
        for ext in ('webp', 'gif', 'bmp'):
            name = 'picture.' + ext
            Image.new('RGB', (48, 32), 'green').save(disk/name)
            self.assertEqual(Image.open(io.BytesIO(read(name, route='preview')[1])).size, (48, 32))
        for ext, opts in [('tif', {'compression': 'tiff_adobe_deflate'}),
                          ('tiff', {}), ('tga', {'compression': 'tga_rle'})]:
            name = f'picture.{ext}'
            Image.new('RGB', (2000, 1000), (23, 101, 191)).save(disk/name, **opts)
            headers, wire = read(name, route='preview')
            self.assertEqual(headers['Content-Type'], 'image/png')
            pic = Image.open(io.BytesIO(wire)).convert('RGB')
            self.assertEqual(pic.size, (1600, 800))
            self.assertEqual(pic.getpixel((750, 400)), (23, 101, 191))
            original = (disk/name).read_bytes()
            (disk/f'truncated.{ext}').write_bytes(original[:len(original)//2])
            read(f'truncated.{ext}', True, 'preview')
            (disk/f'imposter.{ext}').write_bytes((disk/'picture.png').read_bytes())
            read(f'imposter.{ext}', True, 'preview')
            with (disk/f'huge.{ext}').open('wb') as f:
                f.write(original)
                f.truncate(33554433)
            read(f'huge.{ext}', True, 'preview')
        for ext, compression in [('tiff', 'tiff_adobe_deflate'), ('tga', 'tga_rle')]:
            name = f'pixels.{ext}'
            Image.new('L', (8001, 5000)).save(disk/name, compression=compression)
            self.assertLess((disk/name).stat().st_size, 33554432)
            read(name, True, 'preview')
        (disk/'picture.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="40">'
                                        '<rect width="64" height="40" fill="red"/></svg>')
        headers, wire = read('picture.svg', route='preview')
        self.assertEqual(headers['Content-Type'], 'image/png')
        self.assertEqual(Image.open(io.BytesIO(wire)).convert('RGB').getpixel((12, 12)), (255, 0, 0))
        Image.new('1', (8001, 5000)).save(disk/'pixels.png')
        with (disk/'huge.png').open('wb') as f:
            f.truncate(33554433)
        read('huge.png', True, 'preview')
        for name in ('evil.svg', 'evil.png'):
            (disk/name).write_text('<svg onload="alert(1)"/>')
            read(name, True, 'preview')
        read('pixels.png', True, 'preview')
        for text in ('not SVG', '<svg><rect>', '<svg><g></svg>', '<svg width="8000" height="8000"/>'):
            (disk/'bad.svg').write_text(text)
            read('bad.svg', True, 'preview')
        for name, source in [('escape.png', 'picture.png'), ('escape.zip', 'bundle.zip')]:
            (disk/name).symlink_to(disk/source)
            read(name, True, 'preview' if name.endswith('png') else 'inspect')
            pack('zip', [HDD+'/'+name], reject=True)
        # Reopen our own downloads after a process restart, with a fresh session.
        stop(self.proc)
        with socket.socket() as sock:
            sock.bind((HOST, 0))
            self.port = sock.getsockname()[1]
        self.origin = f'http://{HOST}:{self.port}'
        self.proc = subprocess.Popen(['./hemofiles', '--root', self.root, '--token-file',
                                      self.base/'token', '--port', str(self.port)], cwd=REPO,
                                     start_new_session=True, stderr=subprocess.PIPE)
        self.addCleanup(self.proc.stderr.close)
        self.addCleanup(stop, self.proc)
        self.assertIn(self.origin.encode(), self.proc.stderr.readline())
        read('bundle.zip', True, status=401)
        self.cookie = self.login()
        for ext in ('zip', 'tar'):
            self.assertEqual(len(json.loads(read('bundle.'+ext)[1])['entries']), len(files))
        if '--browser' in sys.argv:
            subprocess.run(['node', 'tests/media.cjs'], cwd=REPO, check=True,
                           input=json.dumps([self.origin, self.token]), text=True, timeout=90)


if __name__ == '__main__':
    suite = unittest.TestSuite([Media('test_media')])
    sys.exit(not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful())
