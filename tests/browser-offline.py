"""Release gate: python3 tests/browser-offline.py dist/offline [--story FILE].

Run after scripts/package_offline.py. Uses the same Chromium as browser-ui.py.
"""

import argparse
import json
import os
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
# Deliberate reader journeys, not paths generated from the graph under test.
WALKS = (
    ("studio tape whisper logbook crew umbrella credits silence", "留白三秒"),
    ("studio tape whisper crew credits rehearsal early thunder", "迟到九年的雷"),
    ("studio tape pan logbook credits city", "阵雨，范围扩大"),
    ("studio pan crew umbrella rehearsal thunder", "迟到九年的雷"),
    ("studio pan crew umbrella city", "阵雨，范围扩大"),
    ("studio pan crew credits rehearsal early city", "阵雨，范围扩大"),
)


def play(browser, entry, raw, mobile):
    context = browser.new_context(
        offline=True, is_mobile=mobile, has_touch=mobile, locale="zh-CN",
        viewport={"width": 390, "height": 844} if mobile else {"width": 1280, "height": 720},
    )
    page = context.new_page()
    page.set_default_timeout(5000)
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: requests.append(req.url))
    page.goto(entry.as_uri())
    expect(page.locator("#package-form")).to_have_count(0)
    page.locator("#open-featured-story").click()
    story = json.loads(raw)
    pages = story["pages"]
    title = page.locator("#story-title")
    actions = page.locator("#story-actions")
    visited = set()
    for walk, ending in WALKS:
        ids = walk.split()
        assert ids[0] == story["start"]
        for current, target in zip(ids, ids[1:]):
            expect(title).to_have_text(pages[current]["title"])
            expect(title).to_be_focused()
            label, = [label for label, dest in pages[current]["choices"] if dest == target]
            actions.get_by_role("button", name=label, exact=True).click()
            visited.add((current, target))
        expect(title).to_have_text(ending)
        expect(page.locator("#story-source")).to_contain_text("结局")
        actions.get_by_role("button", name="重新开始").click()
    assert visited == {(src, dst) for src, node in pages.items() for _, dst in node["choices"]}
    with page.expect_download() as exported:
        page.locator("#export-current-story").click()
    assert exported.value.path().read_bytes() == raw
    assert not errors, errors
    assert all(url == entry.as_uri() or url.startswith(("data:", "blob:")) for url in requests), requests
    context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Directory produced by package_offline.py")
    parser.add_argument("--story", type=Path, default=ROOT / "examples" / "rain-archive.json")
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("Run without -O so release checks execute")
    raw = args.story.read_bytes()
    with TemporaryDirectory() as temp, sync_playwright() as pw:
        # Test the single file in isolation so an unshipped asset cannot mask an error.
        root = Path(temp).resolve()
        single = root / "standalone.html"
        shutil.copyfile(args.output / "renrs-rain-archive.html", single)
        extracted = root / "unpacked"
        with ZipFile(args.output / "renrs-rain-archive-offline.zip") as archive:
            assert sorted(archive.namelist()) == [
                "LICENSE", "QUICK-START.txt", "STORY_MAP.md", "index.html", "rain-archive.json",
            ]
            archive.extractall(extracted)
        entry = extracted / "index.html"
        assert entry.read_bytes() == single.read_bytes()
        assert (extracted / "rain-archive.json").read_bytes() == raw
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        play(browser, single, raw, mobile=False)
        play(browser, entry, raw, mobile=True)
        browser.close()
    print(f"Offline HTML and ZIP: {len(WALKS)} walks each, all choices, endings and byte-exact export passed.")


if __name__ == "__main__":
    main()
