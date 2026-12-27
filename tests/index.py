"""Run python3 -B tests/index.py after wiring the Session index hook."""
import json
import os
import shutil
import unittest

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
                self.assertIsNone(self.result(path)[1][path + '/a']['size'])
            finally:
                nested.chmod(0o700)
        (nested / 'renamed').unlink()
        self.assertEqual(self.entries(path)[path + '/a']['size'], 0)
        nested.rmdir()
        nested.symlink_to(self.base, target_is_directory=True)
        self.assertEqual(self.result(path, 'token'), (True, {}))
        truncated, rows = self.result(path)
        self.assertTrue(truncated)
        self.assertIsNone(rows[path + '/a']['size'])

    def test_row_cap(self):
        path = 'eMMC-Storage/cap'
        root = self.root / path
        root.mkdir()
        self.addCleanup(shutil.rmtree, root)
        for i in range(1000):
            (root / str(i)).touch()
        self.assertEqual(len(self.entries(path)), 1000)
        (root / 'extra').touch()
        partial, rows = self.result(path)
        self.assertTrue(partial)
        self.assertEqual(len(rows), 1000)
        self.assertEqual(set(self.entries(path, 'extra')), {path + '/extra'})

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
        self.assertIsNone(rows[path + '/huge']['size'])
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
