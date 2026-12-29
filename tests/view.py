"""python3 -B tests/view.py [--browser] on a disposable fixture server."""
import concurrent.futures
import hashlib
import io
import json
import subprocess
import sys
import time
import unittest
from urllib.parse import urlencode
from PIL import Image
import test_acceptance as harness

HDD = harness.HDD
ATTACK = '''# Guide

<script>window.pwned=1</script>
<img src=x onerror="window.pwned=2">

[bad](javascript:alert%281%29) [entity](java&#115;cript:alert) [relative](/api/logout)

![hidden](https://example.invalid/pixel) [safe](https://example.invalid/)

**Bold** and `inline`

[Jump to notes](#field-notes) [Missing](#path=SSD-Storage) [Jump to café](#caf%C3%A9)

''' + 'Spacer paragraph.\n\n' * 40 + '''## Field Notes

## Café
'''


def pdf(content):
    data = b'%PDF-1.4\n'
    offsets = []
    for obj in [b'<< /Type /Catalog /Pages 2 0 R >>',
                b'<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
                b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources <<>> /Contents 4 0 R >>',
                b'<< /Length %d >>\nstream\n%s\nendstream' % (len(content), content)]:
        offsets.append(len(data))
        data += b'%d 0 obj\n%s\nendobj\n' % (len(offsets), obj)
    xref = len(data)
    data += b'xref\n0 5\n0000000000 65535 f \n'
    for pos in offsets:
        data += b'%010d 00000 n \n' % pos
    return data + b'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % xref


class View(unittest.TestCase):
    setUpClass = classmethod(harness.Hemofiles.setUpClass.__func__)
    setUp = harness.Hemofiles.setUp
    login = harness.Hemofiles.login
    call = harness.Hemofiles.call

    def view(self, name, data, reject=False):
        (self.root / HDD / name).write_bytes(data)
        return json.loads(self.call('view', path=HDD+'/'+name, reject=reject)[1])

    def diff(self, a, b, reject=False):
        query = urlencode(dict(path=HDD+'/'+a, other=HDD+'/'+b))
        return json.loads(self.call('diff?'+query, reject=reject)[1])

    def test_text(self):
        result = self.view('sample.py', b'\xef\xbb\xbfdef add(x):\r\n    return x + 1\n')
        self.assertEqual(result['kind'], 'text')
        self.assertEqual(result['language'], 'py')
        self.assertEqual(result['lines'][0][0], ['Keyword', 'def'])
        self.assertEqual(''.join(s for _, s in result['lines'][1]), '    return x + 1')
        self.assertEqual(self.view('sub.srt', b'caf\xe9\x85')['lines'][0][0][1], 'café…')
        result = self.view('read.me', b'x\n'*5001)
        self.assertEqual(result['language'], 'plain')
        self.assertTrue(result['truncated'])
        self.assertEqual(len(result['lines']), 5000)
        self.view('binary.txt', b'\x00\xff', True)
        self.view('broken.js', b'\xff', True)
        self.view('long.txt', b'x'*(2097152+1), True)
        self.call('view', path=HDD+'/sample.py', authenticated=False, reject=True, status=401)

    def test_markdown(self):
        result = self.view('guide.md', ATTACK.encode())
        self.assertEqual(result['kind'], 'markdown')
        html = result['html']
        self.assertIn('<h1>Guide</h1>', html)
        self.assertIn('<strong>Bold</strong>', html)
        self.assertIn('href="https://example.invalid/"', html)
        self.assertNotRegex(html.lower(), r'<script|<img|<[^>]*onerror|href="(javascript:|/)|/pixel')

    def test_table(self):
        result = self.view('data.csv', b'a,"b,c"\r\n1,"two\nlines"')
        self.assertEqual(result, dict(kind='table', rows=[['a', 'b,c'], ['1', 'two\nlines']], truncated=False))
        result = self.view('large.tsv', b'a\t'*70+b'x\n'+('é'*2500).encode()+b'\n'*1001)
        self.assertTrue(result['truncated'])
        self.assertEqual(len(result['rows']), 1000)
        self.assertEqual(len(result['rows'][0]), 64)
        self.assertEqual(len(result['rows'][1][0].encode()), 4096)
        self.view('bad.csv', b'"incomplete', True)

    def test_pdf(self):
        result = self.view('notes.pdf', pdf(b'BT (Hello there) Tj ET'))
        self.assertEqual((result['language'], result['pages']), ('pdf', 1))
        self.assertIn('Hello there', str(result['lines']))
        self.assertIn('text', self.view('empty.pdf', pdf(b'q Q'), True)['error'])
        self.view('bad.pdf', b'not a PDF', True)
        self.view('big.pdf', bytes(16777217), True)

    def test_diff(self):
        self.view('old.txt', b'one\ntwo\n')
        self.view('new.txt', b'one\nthree\n')
        self.assertTrue(self.diff('old.txt', 'old.txt')['same'])
        result = self.diff('old.txt', 'new.txt')
        self.assertFalse(result['same'] or result['truncated'])
        self.assertTrue(result['hunks'][0]['header'].startswith('@@'))
        self.assertEqual(result['hunks'][0]['lines'], [[' ', 'one'], ['-', 'two'], ['+', 'three']])
        (self.root/HDD/'link.txt').symlink_to('old.txt')
        for name in ['link.txt', '../token']:
            for endpoint in ['view', 'checksum']:
                self.call(endpoint, path=HDD+'/'+name, reject=True)
            self.diff('old.txt', name, True)
        (self.root/HDD/'big.txt').write_bytes(b'x'*1048577)
        self.diff('big.txt', 'old.txt', True)
        (self.root/HDD/'many.txt').write_bytes(b'line\n'*5001)
        self.assertTrue(self.diff('old.txt', 'many.txt')['truncated'])

    def test_photo(self):
        Image.new('RGB', (4032, 3024), 'teal').save(self.root/HDD/'photo.jpg')
        wire = self.call('preview', path=HDD+'/photo.jpg')[1]
        self.assertEqual(Image.open(io.BytesIO(wire)).size, (1600, 1200))

    def test_checksum(self):
        chunk = bytes(range(256))*4096
        sha = hashlib.sha256()
        with (self.root/HDD/'data.bin').open('wb') as f:
            for _ in range(80):
                f.write(chunk)
                sha.update(chunk)
        with concurrent.futures.ThreadPoolExecutor() as pool:
            future = pool.submit(self.call, 'checksum', path=HDD+'/data.bin')
            time.sleep(.02)
            self.assertEqual(harness.request(self.port, 'GET', '/healthz')[0], 200)
            self.assertFalse(future.done())
            self.assertEqual(json.loads(future.result()[1]), dict(sha256=sha.hexdigest(), size=80*len(chunk)))

    @unittest.skipUnless('--browser' in sys.argv, 'pass --browser for Chromium')
    def test_browser(self):
        self.view('guide.md', ATTACK.encode())
        self.view('before.js', b'const answer = 42; // '+b'text '*45+b'\nconsole.log(answer);')
        self.view('after.js', b'const answer = 43;\nconsole.log(answer);')
        self.view('grid.csv', b'alpha,beta,gamma,delta\n1,2,3,4')
        subprocess.run(['node', 'tests/view.cjs'], cwd=harness.REPO, check=True,
                       input=json.dumps([self.origin, self.token]), text=True, timeout=90)


if __name__ == '__main__':
    unittest.main(argv=[sys.argv[0]], verbosity=2)
