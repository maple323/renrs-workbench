"""Package one locked desktop build. Usage: python scripts/package_desktop.py TARGET."""

import argparse
import hashlib
import os
from pathlib import Path
import plistlib
import shutil
import tarfile
import tempfile
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parent.parent


def mac_bundle(root, stage, executable, version):
    from PIL import Image

    app = tomllib.loads((root / "mobile.toml").read_text("utf-8"))["app"]
    contents = stage / (executable.name + ".app") / "Contents"
    (contents / "MacOS").mkdir(parents=True)
    (contents / "Resources").mkdir()
    shutil.copy2(executable, contents / "MacOS" / executable.name)
    with Image.open(root / "app-icon.png") as image:
        image.save(contents / "Resources" / "AppIcon.icns")
    (contents / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleExecutable": executable.name,
        "CFBundleIdentifier": app["identifier"],
        "CFBundleName": app["stylized-name"],
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": version,
        "CFBundleVersion": version,
        "CFBundleIconFile": "AppIcon",
        "CFBundleInfoDictionaryVersion": "6.0",
        "NSHighResolutionCapable": True,
    }))


def package(root, target_dir, target):
    arch, _, system, *_ = target.split("-")
    platform = {"darwin": "macos", "linux": "linux", "windows": "windows"}[system]
    cargo = tomllib.loads((root / "Cargo.toml").read_text("utf-8"))
    app_name = cargo["package"]["name"]
    binary = cargo["bin"][0]["name"] + (".exe" if platform == "windows" else "")
    executable = target_dir / target / "release" / binary
    if not executable.is_file() or not executable.stat().st_size:
        raise ValueError(f"Missing or empty executable: {executable}")
    if platform != "windows" and not os.access(executable, os.X_OK):
        raise ValueError(f"Missing execute permission: {executable}")

    packages = target_dir / "packages"
    packages.mkdir(exist_ok=True)
    suffix = ".zip" if platform == "windows" else ".tar.gz"
    output = packages / f"{app_name}-{platform}-{arch}{suffix}"
    # Stage a strict allowlist. Don't ship other binaries, game data or local secrets.
    with tempfile.TemporaryDirectory() as scratch:
        stage = Path(scratch)
        for filename in ("LICENSE", "LIBS_LICENSE.md"):
            shutil.copy2(root / filename, stage)
        if platform == "macos":
            mac_bundle(root, stage, executable, cargo["package"]["version"])
        else:
            shutil.copy2(executable, stage)
        if platform == "windows":
            with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                for item in sorted(stage.iterdir()):
                    archive.write(item, item.name)
        else:
            # Uploading executable files directly as Actions ZIPs strips their mode.
            with tarfile.open(output, "w:gz") as archive:
                for item in sorted(stage.iterdir()):
                    archive.add(item, arcname=item.name)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", help="Rust target triple used with cargo build --release --target")
    target_dir = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target")).resolve()
    output = package(ROOT, target_dir, parser.parse_args().target)
    with output.open("rb") as source:
        print(hashlib.file_digest(source, "sha256").hexdigest(), output.name)
