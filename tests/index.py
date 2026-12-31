"""Run python3 -B tests/index.py after wiring the Session index hook."""
import json
import os
import shutil
import threading
import time
import unittest
from urllib.parse import urlencode

import test_acceptance as harness


class Index(unittest.TestCase):
    # Share only the disposable fixture server and authenticated request helpers.
    setUpClass = classmethod(harness.Hemofiles.setUpClass.__func__)
    setUp = harness.Hemofiles.setUp
    login = harness.Hemofiles.login
    call = harness.Hemofiles.call
    entries = harness.Hemofiles.entries

    def result(self, path, q=None):
        endpoint = 'list' if q is None else 'search'
        result = json.loads(self.call(endpoint, path=path, q=q)[1])
        rows = {e['path']: e for e in result['entries']}
        self.assertEqual(len(rows), len(result['entries']))
        return result['truncated'], rows

    def test_excluded_search_and_size(self):
        for volume, rel in [('HDD-Storage', 'Backup/Time Machine'),
                            ('eMMC-Storage', 'backups')]:
            with self.subTest(rel=rel):
                path = volume + '/' + rel
                ignored = self.root / path
                visible = self.root / (path + '-more')
                for directory in (ignored, visible):
                    directory.mkdir(parents=True)
                    (directory / '.Needle').write_bytes(b'abc')
                root = str(ignored.parent.relative_to(self.root))
                self.assertEqual(set(self.entries(root, 'nEeDlE')), {path + '-more/.Needle'})
                self.assertEqual(self.entries(root)[path]['size'], 3)
                self.assertEqual(set(self.entries(root, 'needle')), {path + '-more/.Needle'})
                self.assertEqual(self.entries(path, 'needle'), {})
                self.assertIn(path + '/.Needle', self.entries(path))
                if '/' in rel:
                    top = volume + '/' + rel.split('/')[0]
                    self.assertNotIn(path + '/.Needle', self.entries(volume, 'needle'))
                    self.assertEqual(self.entries(volume, top.split('/')[1])[top]['size'], 6)
                (visible / '.Needle').unlink()

    def test_live_edits(self):
        path = 'SSD-Storage/live'
        nested = self.root / path / 'a' / 'b'
        nested.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, self.root / path)
        f = nested / 'item'
        f.write_bytes(b'abc')
        self.assertEqual(self.entries(path)[path + '/a']['size'], 3)
        f.write_bytes(b'abcd')  # child contents only, no directory mtime change
        self.assertEqual(self.entries(path)[path + '/a']['size'], 4)
        f.rename(nested / 'renamed')
        self.assertEqual(self.entries(path, 'item'), {})
        self.assertEqual(set(self.entries(path, 'name')), {path + '/a/b/renamed'})
        if os.geteuid() != 0:
            nested.chmod(0)
            try:
                self.assertEqual(self.result(path, 'name'), (True, {}))
                self.assertTrue(self.result(path)[1][path + '/a']['partial'])
            finally:
                nested.chmod(0o700)
        (nested / 'renamed').unlink()
        self.assertEqual(self.entries(path)[path + '/a']['size'], 0)
        nested.rmdir()
        nested.symlink_to(self.base, target_is_directory=True)
        self.assertEqual(self.result(path, 'token'), (True, {}))
        truncated, rows = self.result(path)
        self.assertTrue(truncated)
        self.assertEqual((rows[path + '/a']['size'], rows[path + '/a']['partial']), (0, False))

    def listing(self, path):
        result = json.loads(self.call('list', path=path)[1])
        return result, {e['name']: (e['size'], e['partial']) for e in result['entries']}

    def test_unlisted_items_do_not_blank_sizes(self):
        path = 'SSD-Storage/odd'
        root = self.root / path
        inner = root / 'top' / 'inner'
        inner.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, root)
        (inner / 'plain').write_bytes(b'12345')
        (inner / 'link').symlink_to('/etc')
        (inner / 'dangling').symlink_to('missing')
        (inner / 'one').write_bytes(b'123')
        os.link(inner / 'one', inner / 'two')
        os.mkfifo(inner / 'pipe')
        (inner / 'back\\slash').write_bytes(b'1234')
        result, rows = self.listing(path)
        self.assertEqual(rows, {'top': (15, False)})
        self.assertEqual((result['pending'], result['omitted']), (False, 0))
        result, rows = self.listing(path + '/top/inner')
        self.assertEqual(rows, {'plain': (5, False)})
        self.assertEqual(result['omitted'], 6)

    @unittest.skipIf(os.geteuid() == 0, 'root reads everything')
    def test_unreadable_folder_keeps_the_rest(self):
        path = 'SSD-Storage/closed'
        root = self.root / path
        shut = root / 'top' / 'shut'
        shut.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, root)
        (root / 'top' / 'open').write_bytes(b'1234567')
        shut.chmod(0)
        self.addCleanup(shut.chmod, 0o700)
        result, rows = self.listing(path)
        self.assertEqual(rows, {'top': (7, True)})
        self.assertFalse(result['pending'])

    def test_live_metadata_and_parent_access(self):
        path = 'SSD-Storage/metadata'
        root = self.root / path
        inner = root / 'inner'
        inner.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, root)
        item = inner / 'item'
        item.write_bytes(b'abc')
        result, rows = self.listing(path)
        self.assertEqual(rows, {'inner': (3, False)})
        detail = json.loads(self.call('list', path=path+'/inner')[1])
        entry, = detail['entries']
        self.assertEqual(entry['size'], 3)
        self.assertAlmostEqual(entry['modified'], item.stat().st_mtime, delta=2)
        self.assertTrue(entry['writable'])
        hit = self.entries(path, 'item')[path+'/inner/item']
        self.assertAlmostEqual(hit['modified'], item.stat().st_mtime, delta=2)
        self.assertTrue(hit['writable'])
        if os.geteuid() != 0:
            inner.chmod(0o555)
            self.addCleanup(inner.chmod, 0o755)
            self.assertFalse(self.entries(path, 'item')[path+'/inner/item']['writable'])
            self.assertFalse(json.loads(self.call('list', path=path+'/inner')[1])['entries'][0]['writable'])
            inner.chmod(0o755)
            self.assertTrue(self.entries(path, 'item')[path+'/inner/item']['writable'])

    def test_listing_survives_steady_writes(self):
        path = 'SSD-Storage/active'
        root = self.root / path
        for i in range(200):
            (root / 'still' / str(i)).mkdir(parents=True)
            (root / 'still' / str(i) / 'f').write_bytes(b'abc')
        (root / 'grow').mkdir()
        self.addCleanup(shutil.rmtree, root)
        stop = threading.Event()

        def churn():
            n = 0
            with open(root / 'grow' / 'log', 'ab', 0) as f:
                while not stop.is_set():
                    f.write(b'x')
                    n += 1
                    if n % 50 == 0:  # also create and delete names
                        extra = root / 'grow' / f'part{n}'
                        extra.touch()
                        extra.unlink()
                    time.sleep(.0005)

        writer = threading.Thread(target=churn)
        writer.start()
        try:
            for _ in range(25):
                result, rows = self.listing(path)
                self.assertEqual(set(rows), {'still', 'grow'})
                self.assertEqual(rows['still'], (600, False))
                self.assertFalse(result['pending'])
        finally:
            stop.set()
            writer.join()
        self.assertEqual(self.listing(path)[1]['grow'], ((root / 'grow' / 'log').stat().st_size, False))

    def test_two_folders_and_writes_during_a_long_scan(self):
        roots = [self.root / 'HDD-Storage' / name for name in ('left', 'right')]
        for root in roots:
            (root / 'many').mkdir(parents=True)
            self.addCleanup(shutil.rmtree, root)
            for i in range(21000):  # more than one request may visit
                (root / 'many' / str(i)).touch()
            (root / 'many' / 'data').write_bytes(b'123456')
        for name in ('w', 'x', 'y', 'z'):  # fill every slot first
            (self.root / 'SSD-Storage' / name).mkdir()
            self.addCleanup((self.root / 'SSD-Storage' / name).rmdir)
            self.listing('SSD-Storage/' + name)
        done = {}
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            for root in roots:
                (root / 'many' / 'data').write_bytes(b'123456')
                name = root.name
                if name not in done:
                    result, rows = self.listing('HDD-Storage/' + name)
                    self.assertIn('many', rows)
                    if not result['pending']:
                        done[name] = rows['many']
            if len(done) == 2:
                break
        self.assertEqual(done, {'left': (6, False), 'right': (6, False)})

    def test_search_modes_keep_independent_progress(self):
        path = 'eMMC-Storage/modes'
        root = self.root / path
        root.mkdir()
        self.addCleanup(shutil.rmtree, root)
        for i in range(21000):
            (root / f'{i}.txt').touch()
        for name in ('needle', 'n-e-e-d-l-e'):
            (root / name).touch()
        done = {}
        for _ in range(20):
            for fuzzy in (False, True):  # same session as two tabs, same path
                params = {'path': path, 'q': 'needle', **({'fuzzy': 1} if fuzzy else {})}
                data = json.loads(self.call('search?' + urlencode(params))[1])
                if not data['pending']:
                    self.assertFalse(data['truncated'])
                    done[fuzzy] = {e['name'] for e in data['entries']}
            if len(done) == 2:
                break
        self.assertEqual(done, {False: {'needle'}, True: {'needle', 'n-e-e-d-l-e'}})

    def test_row_cap(self):
        path = 'eMMC-Storage/cap'
        root = self.root / path
        root.mkdir()
        self.addCleanup(shutil.rmtree, root)
        for i in range(1000):
            (root / f'match-{i}').touch()
        data, _ = self.listing(path)
        self.assertEqual((len(data['entries']), data['limited'], data['incomplete']), (1000, False, False))
        (root / 'match-extra').touch()
        for route, params in [('list', {}), ('search', {'q': 'match'}), ('search', {'q': 'mtch', 'fuzzy': 1})]:
            data = json.loads(self.call(route + '?' + urlencode({'path': path, **params}))[1])
            self.assertTrue(data['truncated'])  # backward-compatible aggregate
            self.assertTrue(data['limited'])
            self.assertFalse(data['incomplete'])
            self.assertFalse(data['pending'])
            self.assertEqual(len(data['entries']), 1000)
        self.assertEqual(set(self.entries(path, 'extra')), {path + '/match-extra'})

    def test_scale(self):
        path = 'HDD-Storage/scale'
        root = self.root / path
        huge = root / 'huge'
        huge.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, root)
        for i in range(51000):
            (huge / str(i)).touch()
        (huge / '.marked').write_bytes(b'1234')
        (root / 'peer').write_bytes(b'ab')
        partial, rows = self.result(path)
        self.assertTrue(partial)
        self.assertEqual(set(rows), {path + '/huge', path + '/peer'})
        self.assertEqual(rows[path + '/peer']['size'], 2)
        self.assertTrue(rows[path + '/huge']['partial'])
        self.assertEqual(harness.request(self.port, 'GET', '/healthz')[0], 200)
        (huge / '.marked').rename(huge / '.updated')
        for _ in range(20):
            partial, hits = self.result(path, 'updated')
            if not partial:
                break
        self.assertFalse(partial, 'repeated searches failed to advance')
        self.assertEqual(set(hits), {path + '/huge/.updated'})
        self.assertEqual(self.entries(path)[path + '/huge']['size'], 4)
        self.assertEqual(self.entries(path, 'marked'), {})
        self.assertEqual(self.entries(path, 'huge')[path + '/huge']['size'], 4)
        # A partially scanned excluded branch must not hold up a new search.
        excluded = self.root / 'HDD-Storage/Backup/Time Machine'
        excluded.mkdir(parents=True, exist_ok=True)
        huge.rename(excluded / 'bulk')
        self.addCleanup(shutil.rmtree, excluded / 'bulk')
        self.assertTrue(self.result('HDD-Storage')[0])
        self.assertEqual(self.entries('HDD-Storage', 'updated'), {})
        self.assertEqual(set(self.entries('HDD-Storage', 'peer')), {path + '/peer'})


if __name__ == '__main__':
    unittest.main()
