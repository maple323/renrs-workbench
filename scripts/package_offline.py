"""Package the playable story as one HTML and an optional, reproducible ZIP."""

import argparse
import base64
import hashlib
import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent.parent
SLUG = "renrs-rain-archive"
TITLE = "雨声档案馆"
# Tiny version of the workbench header mark; desktop bundles retain app-icon.png.
MARK = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="8" fill="#143142"/><path d="M5 12q9-4 15 2 6-6 15-2v20q-9-4-15 2-6-6-15-2zM20 14v20" fill="none" stroke="#ffd08a" stroke-width="2.5" stroke-linejoin="round"/></svg>'
HELP = """Ren’Rs 工作台｜雨声档案馆

双击 index.html，点「开始《雨声档案馆》」即可试玩，不需要安装或联网。
单文件版与 ZIP 中的网页功能一致。续读是否可用取决于浏览器的本地存储设置。
rain-archive.json 可直接导入、修改后重读；STORY_MAP.md 有剧透。
离线版不检查 .rrs 游戏包，需用仓库里的 Rust 工作台。

项目：https://github.com/maple323/renrs-workbench
开源协议：Apache-2.0；保留上游许可，见 LICENSE。
"""


def replace_one(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"Expected one template marker: {old}")
    return source.replace(old, new, 1)


def build_html(root, story_bytes):
    frontend = root / "src" / "frontend"
    source = (frontend / "index.html").read_text(encoding="utf-8")
    css = (frontend / "index.css").read_text(encoding="utf-8")
    javascript = (frontend / "index.js").read_text(encoding="utf-8")
    license_text = (root / "LICENSE").read_text(encoding="utf-8")
    story = json.loads(story_bytes)
    if story.get("title") != TITLE:
        raise ValueError("Featured story title does not match the release")
    if "</script" in javascript.lower() or "</style" in css.lower() or "-->" in license_text:
        raise ValueError("Inline source contains an HTML closing delimiter")

    icon = base64.b64encode(MARK).decode("ascii")
    data = base64.b64encode(story_bytes).decode("ascii")
    source = replace_one(source, '<link rel="icon" href="./icon.png">', f'<link rel="icon" href="data:image/svg+xml;base64,{icon}">')
    source = replace_one(source, '<link rel="stylesheet" href="./index.css">', f"<style>\n{css}</style>")
    source = replace_one(source, "<!-- OFFLINE_STORY_DATA -->", f'<script id="featured-story-data" type="application/octet-stream">{data}</script>')
    source = replace_one(source, '<script defer src="./index.js"></script>', "")
    source = replace_one(source, "</body>", f"<script>\n{javascript}</script>\n</body>")
    source, count = re.subn(r"<!-- ENGINE_ONLY_START -->.*?<!-- ENGINE_ONLY_END -->", "", source, flags=re.DOTALL)
    if count != 1:
        raise ValueError("Expected one engine-only section")
    # Defense in depth: offline edition needs no network at all.
    csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"
    source = replace_one(source, '<meta charset="utf-8">', f'<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="{csp}">')
    source = replace_one(source, "<title>Ren’Rs · 视觉小说工作台</title>", f"<title>{TITLE} · Ren’Rs 离线试玩</title>")
    source = replace_one(source, "</html>", f"<!--\n{license_text}\n-->\n</html>")
    return source.encode("utf-8")


def package(root, out):
    story_bytes = (root / "examples" / "rain-archive.json").read_bytes()
    html = build_html(root, story_bytes)
    story_map = (root / "docs" / "RAIN_ARCHIVE_MAP.md").read_text(encoding="utf-8")
    for old, new in {
        "(../examples/rain-archive.json)": "(rain-archive.json)",
        "(STORY_FORMAT.md)": "(QUICK-START.txt)",
        "(../README.md)": "(index.html)",
    }.items():
        story_map = story_map.replace(old, new)
    members = {
        "index.html": html,
        "rain-archive.json": story_bytes,
        "QUICK-START.txt": HELP.encode(),
        "LICENSE": (root / "LICENSE").read_bytes(),
        "STORY_MAP.md": story_map.encode("utf-8"),
    }
    out.mkdir(parents=True, exist_ok=True)
    html_path = out / f"{SLUG}.html"
    zip_path = out / f"{SLUG}-offline.zip"
    html_path.write_bytes(html)
    with ZipFile(zip_path, "w") as archive:
        for name, payload in members.items():
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, payload, compress_type=ZIP_DEFLATED, compresslevel=9)
    return html_path, zip_path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    for result in package(ROOT, args.output):
        print(f"{hashlib.sha256(result.read_bytes()).hexdigest()}  {result}")
