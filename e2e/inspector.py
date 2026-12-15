"""
Opens the details sheet for a still, a GIF and a video sticker on a phone-size screen (v0.38.0 crashed here).

    pnpm build:web && /tmp/venv/bin/python e2e/inspector.py
"""
import functools, http.server, socketserver, subprocess, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
out.mkdir(parents=True, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=200x120:rate=10:duration=2", str(out / "spin.gif")], check=True)
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x192:rate=15:duration=2", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libvpx-vp9", "-b:v", "300k", "-c:a", "libopus", "-shortest", str(out / "clip.webm")], check=True)
socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"])
    page = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True).new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.get_by_role("button", name="Skip all").click(timeout=30000)
    page.get_by_role("button", name="Done", exact=True).click(timeout=30000)
    page.wait_for_timeout(800)
    page.get_by_test_id("files").set_input_files([str(out / "spin.gif"), str(out / "clip.webm")])
    page.get_by_text("Add to which collection?").wait_for(timeout=60000)
    page.locator(".sheet button", has_text="Starter stickers").first.click()
    page.wait_for_timeout(3000)
    page.locator("button:visible", has_text="Starter stickers").first.click()
    page.wait_for_timeout(1000)
    tiles = page.locator(".grid .tile")
    for label in [None, "spin", "clip"]:
        tile = tiles.first if label is None else page.locator(f'.grid .tile[aria-label^="{label}"]')
        tile.click()
        sheet = page.locator(".inspector")
        expect(sheet).to_be_visible(timeout=10000)
        expect(page.get_by_role("button", name="Edit").first).to_be_visible()
        assert not page.get_by_text("Something went wrong").count(), f"crashed on {label or 'a still'}"
        print("ok  ", f"details open for {label or 'a still'}")
        page.keyboard.press("Escape")
        page.wait_for_timeout(600)
    assert not errors, errors
    browser.close()
print("inspector e2e passed")
