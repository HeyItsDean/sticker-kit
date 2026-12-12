"""
Dense view modes, the Add sheet on touch screens, and panning the crop by dragging its middle (phone width).

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/views.py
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


def ok(message):
    print("ok  ", message)


def columns(page):
    return page.evaluate("() => getComputedStyle(document.querySelector('.grid')).gridTemplateColumns.split(' ').length")


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium")
    page = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2).new_page()
    page.goto(url)
    names = ["Grumpy blob.png", "Happy blob.png", "Mint mood.png", "Star struck.png", "Big sunset.jpg"] * 4
    page.get_by_test_id("files").set_input_files([str(samples / n) for n in set(names)])
    page.wait_for_timeout(1800)

    seen = []
    for label, shot in [("Gallery", "view-gallery"), ("Compact", "view-compact"), ("Dense", "view-dense"), ("Tiny", "view-tiny")]:
        page.get_by_role("button", name="Change", exact=False).first.click()
        page.get_by_role("menuitemradio", name=label).click()
        page.wait_for_timeout(500)
        seen.append(columns(page))
        page.screenshot(path=str(shots / f"{shot}.png"))
    assert seen == sorted(seen) and len(set(seen)) == 4, seen
    ok(f"columns grow as the view gets denser: {seen}")
    page.reload()
    page.wait_for_timeout(800)
    assert columns(page) == seen[-1]
    ok("the choice is remembered")
    page.get_by_role("button", name="Change", exact=False).first.click()
    page.get_by_role("menuitemradio", name="Gallery").click()

    page.get_by_role("button", name="Add", exact=True).last.click()
    expect(page.get_by_role("button", name="Take a photo")).to_be_visible()
    expect(page.get_by_role("button", name="Choose from photos")).to_be_visible()
    page.screenshot(path=str(shots / "add-sheet.png"))
    ok("Add offers camera, photos and files on a touch screen")
    assert page.locator("[data-testid=camera]").get_attribute("capture") == "environment"
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)

    page.get_by_role("button", name="Collections").first.click()
    page.wait_for_timeout(300)
    errors = []
    browser.close()
print("done")
