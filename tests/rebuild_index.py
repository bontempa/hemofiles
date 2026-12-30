"""Verify a disposable derived-index upgrade: rebuild_index.py OLD NEW.

OLD must be the pre-upgrade release (Blood 0.0.25), NEW the candidate.
With --compatible, OLD must be the compatible release (Blood 0.0.27)
and the test reopens its existing compacted index instead of replacing it.
Both binaries are run directly, with generated inputs and no existing state.
"""
import argparse
from pathlib import Path
import shutil
import unittest

import persistent_index as p
import test_acceptance as h


class Rebuild(unittest.TestCase):
    setUp = p.Persistent.setUp
    launch = p.Persistent.launch
    call = p.Persistent.call
    login = p.Persistent.login
    entries = p.Persistent.entries
    fuzzy = p.Persistent.fuzzy
    size = p.Persistent.size

    def test_rebuild(self):
        (self.folder / '.nsk').write_bytes(b'ordinary dotfile')
        for i in range(4000):
            (self.folder / f'document-{i:04}.txt').touch()
        self.launch(binary=self.old)
        for i in range(1, 65):
            self.file.write_bytes(b'x' * i)
            self.assertEqual(self.size(), i + len(b'ordinary dotfile'))
            if any(self.cache.rglob('sst-*.sst')):
                break
        # An old WAL-only cache is not a compatibility test. A flushed
        # table also proves this fixture reached the old SST reader path.
        self.assertTrue(any(self.cache.rglob('sst-*.sst')), 'no old SST produced')

        def search():
            rows = self.entries(h.HDD, 'night sky')
            ranked = self.fuzzy('nsk')['entries']
            hit = f'{h.HDD}/Summer/Night Sky.txt'
            self.assertIn(hit, rows)
            self.assertEqual([row['name'] for row in ranked], ['.nsk', self.file.name])
            return rows, ranked

        before = search()
        h.stop(self.proc)
        old = self.base / 'old-index'
        self.cache.rename(old)

        def contents(root):
            return {path.relative_to(root): path.read_bytes()
                    for path in root.rglob('*') if path.is_file()}

        saved = contents(old)
        files = contents(self.disk)
        # Always probe a disposable copy; the retained original never gets opened.
        shutil.copytree(old, self.cache)
        if not self.compatible:
            # The new reader must not silently serve with the incompatible store.
            self.launch(binary=self.new, reject=True)
            shutil.rmtree(self.cache)
            self.cache.mkdir(mode=0o700)
        else:
            tables = {path: data for path, data in saved.items() if path.name.endswith('.sst')}
            self.assertTrue(tables)
        self.launch(binary=self.new)
        self.assertEqual(search(), before)
        h.stop(self.proc)
        if self.compatible:
            for path, data in tables.items():
                self.assertEqual((self.cache / path).read_bytes(), data, 'existing SST was replaced')
        self.assertTrue(any(self.cache.rglob('wal-*.log')))
        self.launch(binary=self.new)
        self.assertEqual(search(), before)
        h.stop(self.proc)
        self.assertEqual(contents(old), saved, 'old index changed')
        self.assertEqual(contents(self.disk), files, 'user files changed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('old', type=Path)
    parser.add_argument('new', type=Path)
    parser.add_argument('--compatible', action='store_true')
    args = parser.parse_args()
    Rebuild.old, Rebuild.new = args.old.resolve(strict=True), args.new.resolve(strict=True)
    Rebuild.compatible = args.compatible
    if Rebuild.old == Rebuild.new:
        parser.error('use different old and new release binaries')
    unittest.main(argv=[__file__])
