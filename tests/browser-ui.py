"""Playwright + Chromium reader smoke test.

Run with python3 tests/browser-ui.py after installing playwright and its chromium
browser. CHROMIUM_PATH selects an existing executable. Set RENRS_BASE_URL to the
running loopback server to verify the actual embedded assets instead of source.
"""

import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "src/frontend"
BASE = os.getenv("RENRS_BASE_URL", "").rstrip("/")
URL = BASE or "http://renrs.test"


def serve_source(route):
    """Offline asset fixture; do not replace any JS or fake package responses."""
    path = urlsplit(route.request.url).path
    if path == "/":
        return route.fulfill(path=FRONTEND / "index.html")
    if path == "/featured-story.json":
        return route.fulfill(path=ROOT / "examples" / "rain-archive.json")
    if path in ("/index.css", "/index.js"):
        return route.fulfill(path=FRONTEND / path[1:])
    if path == "/icon.png":
        return route.fulfill(path=ROOT / "app-icon.png")
    route.fulfill(status=404, path=FRONTEND / "404.html")


def check_layout(page):
    # Check clipped content as well as document overflow. The cover has overflow:hidden.
    issues = page.evaluate("""() => {
      const problems = [];
      const nodes = document.querySelectorAll('html,h1,.story,.pages,h2,p,.actions,button');
      for (const node of nodes) {
        if (node.scrollWidth > node.clientWidth + 1) problems.push(node.id || node.tagName);
      }
      for (const target of document.querySelectorAll('button,input,a[href]')) {
        const {width, height} = target.getBoundingClientRect();
        if ((width || height) && Math.min(width,height) < 44)
            problems.push(target.id || target.textContent);
      }
      return problems;
    }""")
    assert not issues, (page.viewport_size, issues)


def exercise(page):
    if not BASE:
        page.route("**/*", serve_source)
    page.set_default_timeout(5000)
    page.goto(URL + "/")
    title = page.locator("#story-title")
    featured = page.locator("#open-featured-story")
    start = page.get_by_role("button", name="开始短篇")
    picker = page.get_by_label("选择 JSON 剧本")
    filename = page.get_by_role("textbox", name="游戏包文件名")
    export = page.locator("#export-current-story")
    expect(export).to_be_hidden()
    expect(title).to_have_text("灯塔来信")
    expect(page.locator("#story-controls")).to_be_hidden()
    expect(featured).to_be_in_viewport(ratio=1)
    expect(start).to_be_in_viewport(ratio=1)
    expect(page.locator("#load-package")).to_be_visible()
    check_layout(page)

    page.keyboard.press("Tab")
    expect(featured).to_be_focused()
    page.keyboard.press("Tab")
    expect(start).to_be_focused()
    page.keyboard.press("Tab")
    expect(picker).to_be_focused()
    expect(page.locator(".file-picker")).to_have_css("outline-style", "solid")
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Enter")
    expect(title).to_have_text("潮水退去时")
    expect(title).to_be_focused()
    expect(title).to_have_attribute("aria-describedby", "story-text")
    page.keyboard.press("Tab")
    page.keyboard.press("Enter")
    expect(title).to_have_text("灯塔的守夜人")
    page.reload()
    page.get_by_role("button", name="继续阅读").click()
    expect(title).to_have_text("灯塔的守夜人")
    page.get_by_role("button", name="回到码头").click()
    page.get_by_role("button", name="留在码头等船靠岸").click()
    expect(title).to_have_text("最后一班船")
    page.get_by_role("button", name="返回首页").click()

    # No request is needed until the featured button is activated. A failed
    # first load must leave the cover usable and allow a normal retry.
    page.route("**/featured-story.json", lambda route: route.fulfill(status=503), times=1)
    featured.press("Enter")
    expect(page.locator("#featured-status")).to_contain_text("无法加载")
    expect(featured).to_be_enabled()
    expect(title).to_have_text("灯塔来信")
    featured.press("Enter")
    expect(page.locator("#story-source")).to_contain_text("雨声档案馆")
    expect(title).to_have_text("晴，降水量零")
    expect(title).to_be_focused()
    page.keyboard.press("Tab")
    page.keyboard.press("Enter")
    expect(title).to_have_text("第十九秒")
    with page.expect_download() as exported:
        export.click()
    assert exported.value.path().read_bytes() == (ROOT / "examples" / "rain-archive.json").read_bytes()
    page.reload()
    featured.click()
    expect(title).to_have_text("第十九秒")
    page.get_by_role("button", name="返回首页").click()

    expect(export).to_be_hidden()
    with page.expect_download() as result:
        page.locator("#download-story").click()
    sample = json.loads(result.value.path().read_bytes())
    assert sample["title"] == "灯塔来信"
    filename.scroll_into_view_if_needed()
    expect(page.locator("#load-package")).to_be_in_viewport(ratio=1)
    filename.fill("invalid.txt")
    page.locator("#load-package").click()
    expect(filename).to_have_attribute("aria-invalid", "true")
    expect(filename).to_be_focused()
    expect(page.locator("#package-status")).to_contain_text(".rrs")
    filename.fill("renrs-ui-test-missing.rrs")
    expect(page.locator("#package-status")).to_be_empty()
    if BASE:
        filename.press("Enter")
        expect(page.locator("#package-status")).to_contain_text("找不到")
        expect(filename).to_be_editable()

    # Pause a failing check to exercise both focus restoration and a deliberate
    # focus move while the native submit button is disabled.
    pending = []
    submit = page.locator("#load-package")
    download = page.locator("#download-story")
    pattern = "**/api/init_backend"
    page.route(pattern, lambda route: pending.append(route))
    for move_focus in (False, True):
        submit.press("Enter")
        expect(submit).to_be_disabled()
        expect(page.locator("#package-status")).to_have_text("正在检查…")
        if move_focus:
            download.focus()
        pending.pop().fulfill(status=400, json={"error": "找不到游戏包"})
        expect(page.locator("#package-status")).to_have_text("找不到游戏包")
        expect(download if move_focus else submit).to_be_focused()
    page.unroute(pattern)

    # Use a real file-input change, an unbroken title/choice, newlines and
    # literal markup. A failed second import must preserve the opened story.
    long_word = "x" * 120
    story = {
        "title": long_word,
        "start": "a",
        "pages": {
            "a": {
                "title": long_word,
                "text": "上行\n<b>下行</b>",
                "choices": [["y" * 160, "b"]],
            },
            "b": {"title": "终点", "text": "完", "choices": []},
        },
    }
    upload = {"name": "demo.json", "mimeType": "application/json"}
    original = b"\xef\xbb\xbf" + json.dumps(story, indent=2).encode() + b"\r\n"
    picker.set_input_files({**upload, "buffer": original})
    expect(title).to_have_text(long_word)
    expect(page.locator(".coast")).to_be_hidden()
    expect(page.locator("#story-text b")).to_have_count(0)
    expect(page.locator("#story-text")).to_have_css("white-space", "pre-line")
    picker.focus()
    picker.set_input_files({**upload, "buffer": b"{"})
    expect(picker).to_have_attribute("aria-invalid", "true")
    expect(picker).to_be_focused()
    expect(title).to_have_text(long_word)

    # Failed imports must not erase or silently reformat a validated draft.
    with page.expect_download() as exported:
        export.click()
    assert exported.value.path().read_bytes() == original

    # A successful read updates the story, but must not take focus back from
    # a different control the user reached while file reading was pending.
    pause_read = """() => {
        const read = File.prototype.arrayBuffer;
        File.prototype.arrayBuffer = function () {
            File.prototype.arrayBuffer = read;
            return new Promise(resolve => {
                window.completeRead = () => { resolve(read.call(this)); };
            });
        };
    }"""
    page.evaluate(pause_read)
    picker.set_input_files({**upload, "buffer": json.dumps(story).encode()})
    expect(picker).to_be_disabled()
    download.focus()
    page.evaluate("window.completeRead()")
    expect(page.locator("#story-file-status")).to_contain_text("已打开")
    expect(download).to_be_focused()
    for width, height in [(1280, 720), (768, 1024), (844, 390), (390, 844), (320, 568)]:
        page.set_viewport_size({"width": width, "height": height})
        check_layout(page)
    page.locator("#story-actions button").click()
    expect(title).to_have_text("终点")
    page.get_by_role("button", name="上一页").click()
    expect(title).to_have_text(long_word)
    page.get_by_role("button", name="返回首页").click()
    expect(page.locator(".coast")).to_be_visible()

    # A navigation while a file is pending supersedes that read. Neither its
    # success nor its error should replace the reader's newer selection.
    for action, expected, payload in (
        ("返回首页", "灯塔来信", json.dumps(story).encode()),
        ("沿堤岸去灯塔", "灯塔的守夜人", json.dumps(story).encode()),
        ("留在码头等船靠岸", "最后一班船", b"{"),
    ):
        start.click()
        page.evaluate(pause_read)
        picker.set_input_files({**upload, "buffer": payload})
        expect(picker).to_be_disabled()
        page.get_by_role("button", name=action).click()
        page.evaluate("window.completeRead()")
        expect(picker).to_be_enabled()
        expect(title).to_have_text(expected)
        expect(export).to_be_hidden()
        expect(title).to_be_focused()
        expect(picker).not_to_have_attribute("aria-invalid", "true")
        expect(page.locator("#story-file-status")).not_to_contain_text("正在读取")
        if action != "返回首页":
            page.get_by_role("button", name="返回首页").click()

    page.evaluate("document.documentElement.style.fontSize = '200%'")
    check_layout(page)
    page.emulate_media(forced_colors="active")
    expect(page.locator(".coast")).to_be_hidden()
    check_layout(page)
    response = page.goto(URL + "/missing/page")
    assert response.status == 404
    page.get_by_role("link", name="返回工作台").click()
    expect(title).to_have_text("灯塔来信")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        page = browser.new_page(viewport={"width": 1280, "height": 720}, locale="zh-CN")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        exercise(page)
        assert not errors, errors
        browser.close()
        print("Reader: keyboard, featured retry, resume, exact JSON export, navigation races, reflow, forced colors and 404 passed.")
