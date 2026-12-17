import base64
import re
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from scripts.package_offline import ROOT, package


class OfflinePackageTests(unittest.TestCase):
    def test_single_file_and_zip_are_reproducible_and_contain_the_same_player(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            html, bundle = package(ROOT, root / "one")
            next_html, next_bundle = package(ROOT, root / "two")
            self.assertEqual(html.read_bytes(), next_html.read_bytes())
            self.assertEqual(bundle.read_bytes(), next_bundle.read_bytes())

            with ZipFile(bundle) as archive:
                self.assertEqual(
                    sorted(archive.namelist()),
                    ["LICENSE", "QUICK-START.txt", "STORY_MAP.md", "index.html", "rain-archive.json"],
                )
                self.assertIsNone(archive.testzip())
                self.assertEqual(archive.read("index.html"), html.read_bytes())
                embedded = re.search(r'id="featured-story-data"[^>]*>([^<]+)', html.read_text(encoding="utf-8"))
                self.assertIsNotNone(embedded)
                self.assertEqual(base64.b64decode(embedded.group(1), validate=True), archive.read("rain-archive.json"))
                self.assertNotIn(b'id="package-form"', html.read_bytes())
                self.assertNotIn(b"<script defer src=", html.read_bytes())
                self.assertIn(b"connect-src 'none'", html.read_bytes())


if __name__ == "__main__":
    unittest.main()
