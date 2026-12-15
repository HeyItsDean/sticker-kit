"""
Smart tags screens on a phone-size screen: the one-time offer, then More > Smart tags with nothing downloaded.
Real models are exercised in CI (scripts/autotag-smoke.mjs); this checks the screens and that nothing crashes.

    pnpm build:web && /tmp/venv/bin/python e2e/smart_tags.py
"""
import functools, http.server, socketserver, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
out.mkdir(parents=True, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"])
    page = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, device_scale_factor=2).new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.get_by_role("button", name="Skip all").click(timeout=30000)
    page.get_by_role("button", name="Done", exact=True).click(timeout=30000)
    offer = page.get_by_role("dialog", name="Find stickers by what is in them?")
    offer.wait_for(timeout=20000)
    page.screenshot(path=str(out / "smart-offer.png"))
    offer.get_by_role("button", name="Cancel").click()
    page.get_by_role("button", name="More").click()
    page.get_by_role("button", name="Smart tags").click()
    sheet = page.get_by_role("dialog", name="Smart tags")
    expect(sheet.get_by_text("Picture reader", exact=True)).to_be_visible()
    expect(sheet.get_by_text("Emoji finder", exact=True)).to_be_visible()
    expect(sheet.get_by_role("button", name="Download")).to_have_count(2)
    page.wait_for_timeout(400)
    page.screenshot(path=str(out / "smart-sheet.png"))
    browser.close()

assert not errors, errors
print("ok")
