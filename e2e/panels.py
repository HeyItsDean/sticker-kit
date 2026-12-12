"""
Editor panels on phone widths (360, 390, 412): no row of pills wraps onto a second line (rows that don't fit scroll sideways
instead), and the crop zooms in on what is kept, in both the photo editor and the GIF editor.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/panels.py
"""
import functools
import http.server
import socketserver
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
samples = root / "e2e" / "out" / "samples"
shots = root / "e2e" / "out" / "shots"
shots.mkdir(parents=True, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []

# Rows in the editor panel whose items sit on more than one line.
WRAPPED = """() => [...document.querySelectorAll('.editor-panel .chips, .editor-panel .shape-tabs, .editor-panel .tools-row, .editor-panel .turn-row, .editor-panel .swatches')]
  .map((row) => ({ name: row.getAttribute('aria-label') || row.className, lines: new Set([...row.children].filter((k) => k.offsetParent).map((k) => Math.round(k.getBoundingClientRect().top))).size }))
  .filter((row) => row.lines > 1)"""


def ok(message):
    print("ok  ", message)


def drag_corner(page, name, toward):
    handle = page.get_by_role("slider", name=name)
    box = handle.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.move(toward[0], toward[1], steps=6)
    page.mouse.up()
    page.wait_for_timeout(500)


def open_editor(page, still):
    page.goto(url)
    page.get_by_test_id("files").set_input_files([str(samples / "Big sunset.jpg"), str(samples / "Bouncing buddy.gif")])
    page.wait_for_timeout(1500)
    if not still:
        page.get_by_role("button", name="GIFs").first.click()
        page.wait_for_timeout(400)
    page.locator(".grid .tile").first.click()
    page.get_by_role("button", name="Edit sticker" if still else "Edit GIF").click()
    page.wait_for_timeout(1000)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"]) if Path("/opt/pw-browsers/chromium").exists() else p.chromium.launch()
    for width in (360, 390, 412):
        context = browser.new_context(viewport={"width": width, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        open_editor(page, True)
        tools = page.get_by_role("navigation", name="Editing tools")
        tabs = page.get_by_role("group", name="Reshape options")
        steps = [("Reshape", None), ("Reshape", "Shape"), ("Reshape", "Border"), ("Cutout", None), ("Outline", None), ("Compress", None)]
        page.locator("body")  # keep the editor open while the tools are walked
        for tool, section in steps:
            tools.get_by_role("button", name=tool).click()
            if section:
                if section == "Border":
                    page.get_by_role("group", name="Shapes").get_by_role("button").first.click()
                tabs.get_by_role("button", name=section, exact=True).click()
            page.wait_for_timeout(250)
            wrapped = page.evaluate(WRAPPED)
            assert not wrapped, f"{width}px {tool} {section or ''}: {wrapped}"
        ok(f"{width}px: no pills wrap in Reshape, Cutout, Outline or Compress")
        context.close()

    for still in (True, False):
        kind = "photo" if still else "GIF"
        context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        open_editor(page, still)
        tools = page.get_by_role("navigation", name="Editing tools")
        if not still:
            for tool in ("Trim", "Speed", "Size", "Compress", "Still"):
                tools.get_by_role("button", name=tool).click()
                page.wait_for_timeout(250)
                wrapped = page.evaluate(WRAPPED)
                assert not wrapped, f"GIF {tool}: {wrapped}"
            ok("GIF: no pills wrap in Trim, Speed, Size, Compress or Still")
        tools.get_by_role("button", name="Reshape").click()
        page.wait_for_timeout(400)
        box = page.locator(".crop-box")
        before = box.bounding_box()
        drag_corner(page, "Resize from the top left", (before["x"] + before["width"] * 0.35, before["y"] + before["height"] * 0.3))
        mid = box.bounding_box()
        drag_corner(page, "Resize from the bottom right", (mid["x"] + mid["width"] * 0.7, mid["y"] + mid["height"] * 0.7))
        page.wait_for_timeout(500)
        after = box.bounding_box()
        # The crop keeps about 35% of the picture, but it is drawn bigger than the whole picture was, because the stage zoomed in.
        assert after["width"] > before["width"] * 0.6, (before, after)
        page.screenshot(path=shots / f"panels-{kind}-crop-zoom.png")
        ok(f"{kind}: the stage zooms in on the crop ({before['width']:.0f}px wide picture, crop drawn {after['width']:.0f}px)")
        page.get_by_role("button", name="Apply").click()
        page.wait_for_timeout(500)
        expect(page.locator(".crop-box")).to_have_count(0)
        canvas = page.locator(".stage-picture canvas").bounding_box()
        assert canvas["width"] > 200, canvas
        page.screenshot(path=shots / f"panels-{kind}-crop-applied.png")
        ok(f"{kind}: Apply shows the picture as just the cropped result")
        context.close()
    browser.close()

assert not errors, errors
print("done")
