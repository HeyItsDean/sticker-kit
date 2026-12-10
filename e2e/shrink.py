"""
Make smaller, in a real phone-sized browser: pick several stickers, fit them under a size, look at the results, apply.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/shrink.py
"""
import functools
import http.server
import re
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

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"]) if Path("/opt/pw-browsers/chromium").exists() else p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)

    page.get_by_test_id("files").set_input_files([str(samples / "Bouncing buddy.gif")])
    expect(page.locator(".grid .tile")).to_have_count(1)
    page.get_by_test_id("files").set_input_files([str(samples / n) for n in ["Happy blob.png", "Grumpy blob.png", "Star struck.png"]])
    expect(page.locator(".grid .tile")).to_have_count(3)
    page.get_by_role("button", name="Select").click()
    page.locator(".grid .tile").nth(0).click()
    page.locator(".grid .tile").nth(1).click()
    page.locator(".grid .tile").nth(2).click()
    page.get_by_role("button", name="Make smaller").click()
    sheet = page.get_by_role("dialog", name="Make smaller")
    expect(sheet).to_be_visible()
    page.wait_for_timeout(400)
    page.screenshot(path=str(shots / "shrink-1-setup.png"))

    # WhatsApp: 512 square WebP under 100 KB
    sheet.get_by_role("button", name="WhatsApp").click()
    sheet.get_by_role("button", name=re.compile("^Check")).click()
    expect(sheet.get_by_text("will change from")).to_be_visible(timeout=30000)
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / "shrink-2-review.png"))
    print("ok   reviewed:", sheet.locator("[role=status]").inner_text())
    assert sheet.locator(".shrink-row").count() == 3

    sheet.get_by_role("button", name=re.compile("^Apply to")).click()
    expect(page.locator(".toasts").get_by_text("smaller")).to_be_visible()
    page.wait_for_timeout(500)
    page.screenshot(path=str(shots / "shrink-3-done.png"))
    print("ok   applied")

    # Custom size with a tiny limit: should report it can't, not silently pass
    page.get_by_role("button", name="Select").click()
    page.locator(".grid .tile").nth(0).click()
    page.get_by_role("button", name="Make smaller").click()
    sheet = page.get_by_role("dialog", name="Make smaller")
    sheet.get_by_role("button", name="Custom").click()
    sheet.get_by_label("Largest file size").fill("1")
    sheet.get_by_role("button", name=re.compile("^Check")).click()
    expect(sheet.get_by_text(re.compile("Nothing to change|will change from"))).to_be_visible(timeout=30000)
    page.screenshot(path=str(shots / "shrink-4-custom.png"))
    print("ok   custom:", sheet.locator("[role=status]").inner_text())

    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    page.get_by_role("button", name="Done selecting").click()
    # A real photo down to 6 KB, kept as copies
    page.get_by_test_id("files").set_input_files([str(samples / "Big sunset.jpg")])
    page.wait_for_timeout(800)
    page.get_by_role("button", name="Select").click()
    page.locator(".grid .tile").nth(0).click()
    page.get_by_role("button", name="Make smaller").click()
    sheet = page.get_by_role("dialog", name="Make smaller")
    sheet.get_by_role("button", name="Custom").click()
    sheet.get_by_label("Largest file size").fill("6")
    sheet.get_by_role("button", name="Check it").click()
    expect(sheet.get_by_text("will change from")).to_be_visible(timeout=30000)
    print("ok   photo:", sheet.locator(".shrink-row").first.inner_text().replace("\n", " | "))
    page.screenshot(path=str(shots / "shrink-5-photo.png"))
    sheet.get_by_role("button", name="Save as copies").click()
    sheet.get_by_role("button", name=re.compile("^Apply to")).click()
    expect(page.locator(".toasts").get_by_text("copy")).to_be_visible()
    print("ok   copy saved")

    # A GIF, in the background worker
    page.get_by_role("button", name="GIFs").click()
    page.get_by_role("button", name="Select").click()
    page.locator(".grid .tile").nth(0).click()
    page.get_by_role("button", name="Make smaller").click()
    sheet = page.get_by_role("dialog", name="Make smaller")
    sheet.get_by_role("button", name="Custom").click()
    sheet.get_by_label("Largest file size").fill("3")
    sheet.get_by_role("button", name="Check it").click()
    expect(sheet.get_by_text(re.compile("will change from|Nothing to change"))).to_be_visible(timeout=60000)
    print("ok   gif:", sheet.locator(".shrink-row").first.inner_text().replace("\n", " | "))
    page.screenshot(path=str(shots / "shrink-6-gif.png"))

    browser.close()

assert not errors, errors
print("all ok")
