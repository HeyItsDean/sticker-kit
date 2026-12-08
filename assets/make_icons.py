"""Renders assets/icon.svg to the PNG sizes the apps need. Run after changing the icon."""
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
svg = (root / "assets/icon.svg").read_text()
square = svg.replace('rx="112"', 'rx="0"')
# Android draws the shape on its own layer and crops it, so it needs room around it.
foreground = svg.replace('viewBox="0 0 512 512"', 'viewBox="-59 -59 630 630"')
foreground = "\n".join(line for line in foreground.splitlines() if "<rect" not in line)
circle = svg.replace('rx="112"', 'rx="256"')
res = "apps/android/android/app/src/main/res"
targets = {
    "assets/icon-1024.png": (svg, 1024),
    "apps/web/public/icon-192.png": (svg, 192),
    "apps/web/public/icon-512.png": (svg, 512),
    "apps/web/public/icon-maskable-512.png": (square, 512),
}
for density, scale in {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}.items():
    folder = f"{res}/mipmap-{density}"
    targets[f"{folder}/ic_launcher.png"] = (svg, int(48 * scale))
    targets[f"{folder}/ic_launcher_round.png"] = (circle, int(48 * scale))
    targets[f"{folder}/ic_launcher_foreground.png"] = (foreground, int(108 * scale))

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page()
    for path, (source, size) in targets.items():
        page.set_viewport_size({"width": size, "height": size})
        page.set_content(f"<style>body{{margin:0}}svg{{display:block;width:{size}px;height:{size}px}}</style>{source}")
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=root / path, omit_background=True)
    browser.close()
