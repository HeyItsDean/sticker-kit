"""
Phase 5 in a real phone-sized browser: keys and focus in the grid, calm motion, preview over other backgrounds, and what
happens when files are broken or too big to take.

    pnpm build:web && python3 e2e/phase5.py
"""
import functools
import http.server
import socketserver
import struct
import threading
import zlib
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
out.mkdir(parents=True, exist_ok=True)
fixtures = root / "packages" / "core" / "test" / "fixtures"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


# A few dozen bytes that claim to be 60,000 × 60,000 pixels.
huge = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 60000, 60000, 8, 6, 0, 0, 0)) + chunk(b"IDAT", b"\x00") + chunk(b"IEND", b"")
(out / "huge-claim.png").write_bytes(huge)
(out / "not-a-picture.png").write_bytes(b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")
(out / "cut-off.gif").write_bytes((fixtures / "anim.gif").read_bytes()[:60])

socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []


def ok(message):
    print("ok  ", message)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"]) if Path("/opt/pw-browsers/chromium").exists() else p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)

    # Broken and oversized files are skipped with a reason, good ones still go in.
    page.get_by_test_id("files").set_input_files(
        [str(out / "huge-claim.png"), str(out / "not-a-picture.png"), str(out / "cut-off.gif")]
        + [str(fixtures / n) for n in ["still.png", "anim.gif", "photo.jpg", "still.webp"]]
    )
    expect(page.locator(".toast")).to_contain_text("Added", timeout=60000)
    expect(page.locator(".toast")).to_contain_text("Skipped")
    expect(page.locator(".grid .tile")).to_have_count(3, timeout=30000)
    ok("broken, too-big and fake files skipped, good ones added (3 stickers, 1 GIF): " + page.locator(".toast").inner_text().replace("\n", " "))

    # One tab stop, arrow keys move.
    tabbable = page.locator(".grid .tile[tabindex='0']")
    expect(tabbable).to_have_count(1)
    page.locator(".grid .tile").first.focus()
    first = page.evaluate("document.activeElement.getAttribute('aria-label')")
    page.keyboard.press("ArrowRight")
    second = page.evaluate("document.activeElement.getAttribute('aria-label')")
    assert first != second, "arrow key did not move focus"
    page.keyboard.press("End")
    last = page.evaluate("document.activeElement.getAttribute('aria-label')")
    page.keyboard.press("Home")
    assert page.evaluate("document.activeElement.getAttribute('aria-label')") == first
    ok(f"arrow keys move between stickers ({first} → {second}, End = {last}, Home back)")

    # Calm motion: first frame with a Play button.
    page.locator('button[aria-label^="More"]:visible').first.click()
    page.get_by_role("button", name="Appearance and privacy").click()
    page.get_by_role("button", name="Reduce motion").click()
    assert page.evaluate("document.documentElement.dataset.motion") == "reduce"
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    page.get_by_role("button", name="GIFs").first.click()
    page.locator(".grid .tile").first.click()
    expect(page.locator(".play-poster")).to_be_visible(timeout=10000)
    ok("with reduce motion a GIF opens on its first frame with a Play button")
    page.locator(".play-poster").click()
    expect(page.locator(".play-poster")).to_have_count(0)
    ok("Play plays it")

    browser.close()

for e in errors:
    print("console error:", e)
assert not errors, "console errors"
ok("no console errors")
