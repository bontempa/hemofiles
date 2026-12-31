"""Run python3 -B tests/grep.py [--browser] after the release build."""
import http.client
import json
import os
import subprocess
import sys
import time
import unittest
from urllib.parse import urlencode

import test_acceptance as harness


class Grep(unittest.TestCase):
    setUpClass = classmethod(harness.Hemofiles.setUpClass.__func__)
    login = harness.Hemofiles.login
    call = harness.Hemofiles.call

    def setUp(self):
        harness.Hemofiles.setUp(self)
        self.path = harness.HDD + '/' + self._testMethodName
        self.folder = self.root / self.path
        self.folder.mkdir()

    def grep(self, q, status=200, **params):
        params.setdefault('path', self.path)
        route = 'grep?' + urlencode(dict(q=q, **params))
        return json.loads(self.call(route, status=status, reject=status != 200)[1])

    def test_lines(self):
        nested = self.folder / 'nested'
        nested.mkdir()
        (nested / 'one.srt').write_text('other\r\n🌊 café A.b a.b\r\n' + 'a.b\n' * 5)
        (self.folder / 'two.txt').write_text('a-b\n' + '界'*400 + 'a.b')
        result = self.grep('A.B')
        self.assertFalse(result['truncated'])
        first, second = result['entries']
        self.assertFalse(first['more'] or first['dir'] or first['writable'])
        self.assertEqual(first['name'], 'two.txt')
        line, = first['matches']
        self.assertEqual(len(line['text']), 200)
        self.assertEqual(line['text'][line['start']:line['end']], 'a.b')
        self.assertEqual(len(second['matches']), 5)
        self.assertTrue(second['more'])
        self.assertEqual(second['matches'][0], dict(line=2, text='🌊 café A.b a.b', start=7, end=10))
        self.assertEqual(self.grep('CAFÉ', glob='*.srt')['entries'], [dict(second, more=False,
            matches=[dict(line=2, text='🌊 café A.b a.b', start=2, end=6)])])
        self.assertEqual(self.grep('^A.B$', regex=1)['entries'][0]['matches'][0]['text'], 'a-b')
        self.assertEqual(self.grep('a.b', glob='*.srt')['entries'], [second])

    def test_rejections(self):
        self.call('grep', path=self.path, q='x', authenticated=False, status=401, reject=True)
        self.assertIn('regular expression', self.grep('[', 400, regex=1)['error'])
        self.grep('x'*256, 400, regex=1)
        self.grep('', 400)
        self.grep('x', 404, path=self.path+'/..')

    def test_skip(self):
        f = self.folder
        (f/'binary').write_bytes(b'hit\n' + b'x'*8187 + b'\0')
        (f/'bad').write_bytes(b'hit\n'*10 + b'\xff')
        (f/'large').write_bytes(b'hit\n' + b'x'*8_388_608)
        (f/'real').write_text('hit')
        os.link(f/'real', f/'link')
        target = self.root / harness.SSD / 'target'
        target.write_text('hit')
        (f/'symlink').symlink_to(target)
        (f/'cycle').symlink_to(f)
        (f/'.hf-stage-test').write_text('hit')
        result = self.grep('hit')
        self.assertEqual(result, dict(files=0, skipped=8, truncated=False, entries=[]))
        excluded = 'eMMC-Storage/backups'
        (self.root/excluded).mkdir()
        (self.root/excluded/'note').write_text('hit')
        for path in [excluded, harness.EMMC]:
            self.assertEqual(self.grep('hit', path=path)['entries'], [])

    def test_limits(self):
        for i in range(201):
            (self.folder/str(i)).write_text('hit')
        result = self.grep('hit')
        self.assertTrue(result['truncated'])
        self.assertEqual(len(result['entries']), 200)
        deep = self.folder.joinpath(*(['d']*49))
        deep.mkdir(parents=True)
        (deep/'text').write_text('deep')
        result = self.grep('deep')
        self.assertTrue(result['truncated'])
        self.assertFalse(result['entries'])

    def test_many_lines(self):
        (self.folder/'many.txt').write_text('line\n'*20_001 + 'needle\n')
        result = self.grep('needle')
        self.assertFalse(result['truncated'])
        self.assertEqual(result['entries'][0]['matches'][0]['line'], 20_002)

    def test_nested_repetition(self):
        (self.folder/'long').write_text('a'*65000 + '!\n' + 'a'*100000 + '!\nAAA')
        start = time.monotonic()
        result = self.grep('(a+)+$', regex=1)
        self.assertLess(time.monotonic()-start, 3)
        self.assertTrue(result['truncated'])
        self.assertEqual(result['entries'][0]['matches'][0]['line'], 3)

    def test_workers(self):
        (self.folder/'busy').write_bytes(b'a\n'*4_194_304)
        url = '/api/grep?' + urlencode(dict(path=self.path, q='missing'))
        clients = []
        for _ in range(4):
            c = http.client.HTTPConnection(harness.HOST, self.port, timeout=3)
            self.addCleanup(c.close)
            c.request('GET', url, headers={'Cookie': self.cookie})
            clients.append(c)
        start = time.monotonic()
        self.assertEqual(harness.request(self.port, 'GET', '/healthz')[0], 200)
        self.grep('x', 503)
        clients[0].close()
        while time.monotonic()-start < 2:
            status, _, _ = harness.request(self.port, 'GET', url+'&glob=*.txt', headers={'Cookie': self.cookie})
            if status == 200:
                return
            self.assertEqual(status, 503)
            time.sleep(.02)
        self.fail('Search slot not released')


if __name__ == '__main__':
    if '--browser' in sys.argv:
        sys.argv.remove('--browser')

        def browser(self):
            (self.folder/'notes.txt').write_text('other\n🌊 <img> Hello world\nhello again\n' + 'a'*250 + 'HELLO')
            (self.folder/'busy').write_bytes(b'hello\n'*6 + b'a\n'*4_194_000)
            subprocess.run(['node', 'tests/grep.cjs'], cwd=harness.REPO, check=True,
                           input=json.dumps([self.origin, self.token, self.path]), text=True)

        Grep.test_browser = browser
    unittest.main()
