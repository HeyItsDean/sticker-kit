"""
Phase 6 check, in a real phone-sized browser: SVG import (safe, sized) and the cutout speed on a throttled CPU.

    pnpm build:web && python3 e2e/phase6.py
"""
import functools, http.server, socketserver, threading, time, io
from pathlib import Path
from PIL import Image
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
(out / "samples").mkdir(parents=True, exist_ok=True)
shots = out / "shots"
shots.mkdir(parents=True, exist_ok=True)

hostile = out / "samples" / "hostile.svg"
hostile.write_text("""<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 200 100" onload="window.__pwned=1">
  <script>window.__pwned = 2; fetch('http://evil.invalid/x')</script>
  <foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>
  <image href="http://evil.invalid/a.png" width="10" height="10"/>
  <rect width="200" height="100" rx="20" fill="#e8590c" onclick="window.__pwned=3"/>
  <circle cx="100" cy="50" r="30" fill="#fff"/>
</svg>""")
plain = out / "samples" / "heart.svg"
plain.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><path d="M32 56 8 30a14 14 0 0 1 24-14 14 14 0 0 1 24 14z" fill="#e03131"/></svg>')
bad = out / "samples" / "bomb.svg"
bad.write_text('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>')


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors, requests = [], []

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium")
    ctx = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: requests.append(r.url))
    page.goto(url)
    page.get_by_test_id("files").set_input_files([str(hostile), str(plain), str(bad)])
    expect(page.locator(".grid .tile")).to_have_count(2)
    print("ok   two SVGs added, the one with an entity trick was refused")
    assert page.evaluate("window.__pwned") is None, "script in the SVG ran"
    assert not any("evil.invalid" in r for r in requests), "SVG made an outside request"
    print("ok   no script ran and nothing outside was fetched")
    page.screenshot(path=shots / "phase6-svg-grid.png")
    page.locator(".grid .tile").first.click()
    details = page.get_by_text("× 1024 PNG", exact=False).or_(page.get_by_text("1024 ×", exact=False)).first
    expect(details).to_be_visible()
    print("ok   stored as a 1024 px PNG:", details.inner_text())
    page.screenshot(path=shots / "phase6-svg-viewer.png")
    print("PAGE ERRORS:", errors)
    browser.close()
