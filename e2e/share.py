"""
Platform share buttons, in a real browser: the row in a sticker's details, tapping a button (the file handed to the share
sheet fits that platform), and the settings list (turn off, reorder, kept after a reload).

    pnpm build:web && python3 e2e/share.py
"""
import functools
import http.server
import socketserver
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
out.mkdir(parents=True, exist_ok=True)
fixtures = root / "packages" / "core" / "test" / "fixtures"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []

# A phone's share sheet that records what it was given.
SHARE = """
window.__shared = [];
Navigator.prototype.canShare = () => true;
Navigator.prototype.share = async (data) => { window.__shared.push(...data.files.map((f) => ({ name: f.name, type: f.type, size: f.size }))); };
"""


def ok(message):
    print("ok  ", message)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"]) if Path("/opt/pw-browsers/chromium").exists() else p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
    context.add_init_script(SHARE)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.get_by_test_id("files").set_input_files([str(fixtures / "anim.webp"), str(fixtures / "still.png")])
    expect(page.locator(".grid .tile")).to_have_count(1, timeout=30000)  # the GIF lives in its own tab
    page.wait_for_timeout(1000)

    page.locator(".grid .tile").first.click()
    row = page.locator(".share-row")
    expect(row).to_be_visible()
    chips = row.locator(".share-chip")
    names = [c.get_attribute("aria-label") for c in chips.all()]
    assert names == ["WhatsApp", "Telegram", "Signal", "Discord"], names
    assert all(t.strip() == "" for t in chips.all_inner_texts()), "buttons are icon-only"
    assert all(c.locator("svg path").count() == 1 for c in chips.all()), "each shows a logo"
    ok(f"the viewer shows the default icon buttons: {names}")
    page.screenshot(path=str(out / "share-1-viewer.png"))

    row.get_by_role("button", name="Signal").click()
    expect(page.locator(".toast")).to_contain_text("Made for Signal", timeout=60000)
    sent = page.evaluate("window.__shared")
    assert len(sent) == 1 and sent[0]["size"] <= 300_000, sent
    ok(f"Signal button: {sent[0]} handed to the share sheet; toast: " + page.locator(".toast").inner_text().replace("\n", " "))

    # Settings: turn Discord off, turn LINE on, move LINE to the top with the keyboard.
    page.keyboard.press("Escape")
    page.get_by_role("button", name="More").click()
    page.get_by_text("Appearance and privacy").click()
    section = page.locator(".share-settings")
    section.scroll_into_view_if_needed()
    section.get_by_role("checkbox", name="Discord").uncheck()
    section.get_by_role("checkbox", name="LINE").check()
    grip = section.get_by_role("button", name="Move LINE")
    grip.focus()
    for _ in range(5):
        page.keyboard.press("ArrowUp")
    page.screenshot(path=str(out / "share-2-settings.png"))
    page.reload()
    page.locator(".grid .tile").first.click()
    expect(page.locator(".share-row .share-chip").first).to_be_visible()
    shown = [c.get_attribute("aria-label") for c in page.locator(".share-row .share-chip").all()]
    assert shown == ["LINE", "WhatsApp", "Telegram", "Signal"], shown
    ok(f"settings kept after a reload: {shown}")
    page.screenshot(path=str(out / "share-3-viewer-reordered.png"))
    browser.close()

assert not errors, errors
print("done")
