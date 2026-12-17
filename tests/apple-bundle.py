"""Validate a built iOS app before it is copied into an IPA (no signing needed)."""

import argparse
import filecmp
import os
import plistlib
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[1] / 'gen' / 'apple' / 'assets'


def packages(directory):
    return {
        path.name for path in directory.glob('*')
        if path.is_file() and path.suffix.lower() == '.rrs' and not path.name.startswith('.')
    }


def check_bundle(app):
    with (app / 'Info.plist').open('rb') as source:
        info = plistlib.load(source)

    executable = app / info['CFBundleExecutable']
    if not executable.is_file() or not os.access(executable, os.X_OK) or not executable.stat().st_size:
        raise ValueError('App executable is missing, empty, or not executable')
    launch = info['UILaunchStoryboardName'] + '.storyboardc'
    if not any((directory / launch).is_dir() for directory in (app, app / 'Base.lproj')):
        raise ValueError(f'Missing compiled launch screen: {launch}')

    # get_enc_rrs_file on iOS looks for <executable directory>/<package>.
    expected = packages(ASSETS)
    actual = packages(app)
    if actual != expected:
        raise ValueError(f'Bundled .rrs files: missing {expected - actual}, extra {actual - expected}')
    for name in expected:
        if not filecmp.cmp(ASSETS / name, app / name, shallow=False):
            raise ValueError(f'Bundled package differs from its source: {name}')
    print(f'Checked {executable.name}, {launch}, and {len(expected)} bundled game package(s).')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path)
    check_bundle(parser.parse_args().app)
