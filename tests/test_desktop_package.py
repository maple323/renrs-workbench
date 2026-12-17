"""Exercise the artifact layout on Linux without claiming native platform builds."""

import os
import plistlib
import tarfile
import tempfile
import tomllib
import unittest
import zipfile
from pathlib import Path

from scripts.package_desktop import ROOT, package

CARGO = tomllib.loads((ROOT / "Cargo.toml").read_text("utf-8"))
BINARY = CARGO["bin"][0]["name"]
LICENSES = {"LICENSE", "LIBS_LICENSE.md"}


class DesktopPackage(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.target_dir = Path(tmp.name)

    def build_fixture(self, target, name):
        directory = self.target_dir / target / "release"
        directory.mkdir(parents=True)
        executable = directory / name
        executable.write_bytes(b"fixture")
        executable.chmod(0o755)
        (directory / "private.rrs").write_bytes(b"excluded")
        return executable

    def test_windows_zip(self):
        triple = "x86_64-pc-windows-msvc"
        self.build_fixture(triple, BINARY + ".exe")
        path = package(ROOT, self.target_dir, triple)
        self.assertEqual(path.name, CARGO["package"]["name"] + "-windows-x86_64.zip")
        with zipfile.ZipFile(path) as archive:
            self.assertEqual(set(archive.namelist()), LICENSES | {BINARY + ".exe"})
            self.assertEqual(archive.read(BINARY + ".exe"), b"fixture")

    @unittest.skipIf(os.name == "nt", "POSIX modes require a POSIX host")
    def test_linux_mode_and_contents(self):
        triple = "aarch64-unknown-linux-gnu"
        exe = self.build_fixture(triple, BINARY)
        with tarfile.open(package(ROOT, self.target_dir, triple)) as archive:
            self.assertEqual(set(archive.getnames()), LICENSES | {BINARY})
            self.assertTrue(archive.getmember(BINARY).mode & 0o111)
        exe.chmod(0o644)
        with self.assertRaisesRegex(ValueError, "execute permission"):
            package(ROOT, self.target_dir, triple)

    @unittest.skipIf(os.name == "nt", "POSIX modes require a POSIX host")
    def test_macos_bundle(self):
        triple = "aarch64-apple-darwin"
        self.build_fixture(triple, BINARY)
        with tarfile.open(package(ROOT, self.target_dir, triple)) as archive:
            contents = BINARY + ".app/Contents/"
            binary = contents + "MacOS/" + BINARY
            info = plistlib.loads(archive.extractfile(contents + "Info.plist").read())
            self.assertEqual(info["CFBundleExecutable"], BINARY)
            self.assertEqual(info["CFBundleVersion"], CARGO["package"]["version"])
            self.assertTrue(archive.getmember(binary).mode & 0o111)
            self.assertEqual(archive.extractfile(contents + "Resources/AppIcon.icns").read(4), b"icns")
            self.assertTrue(LICENSES.issubset(archive.getnames()))

    def test_missing_or_empty_build_is_not_published(self):
        triple = "x86_64-unknown-linux-gnu"
        with self.assertRaisesRegex(ValueError, "Missing or empty"):
            package(ROOT, self.target_dir, triple)
        self.build_fixture(triple, BINARY).write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "Missing or empty"):
            package(ROOT, self.target_dir, triple)
        self.assertFalse((self.target_dir / "packages").exists())
