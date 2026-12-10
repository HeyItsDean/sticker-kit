"""
Export for…, in a real phone-sized browser: one sticker to several platforms, then several to one.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/export.py
"""
import functools
import http.server
import re
import socketserver
import threading
import zipfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
samples = root / "e2e" / "out" / "samples"
shots = root / "e2e" / "out" / "shots"
shots.mkdir(parents=True, exist_ok=True)
downloads = root / "e2e" / "out" / "downloads"
downloads.mkdir(parents=True, exist_ok=True)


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
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)

    page.get_by_test_id("files").set_input_files([str(samples / n) for n in ["Happy blob.png", "Grumpy blob.png", "Star struck.png"]])
    expect(page.locator(".grid .tile")).to_have_count(3)
    page.get_by_test_id("files").set_input_files([str(samples / "Bouncing buddy.gif")])
    page.wait_for_timeout(800)

    # One moving sticker from the viewer to Signal, WhatsApp and LINE
    page.get_by_role("button", name="GIFs").first.click()
    page.get_by_label("Bouncing buddy").first.click()
    page.get_by_role("button", name="Export for…").click()
    sheet = page.get_by_role("dialog", name="Export for…")
    expect(sheet).to_be_visible()
    page.wait_for_timeout(400)
    page.screenshot(path=str(shots / "export-1-pick.png"))
    for name in ["WhatsApp", "Signal", "LINE"]:
        chip = sheet.get_by_role("button", name=name, exact=True)
        if chip.get_attribute("aria-pressed") != "true":
            chip.click()
    sheet.get_by_text("Details").click()
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / "export-2-details.png"))
    sheet.get_by_role("button", name=re.compile("^Make for 3")).click()
    expect(sheet.get_by_text(re.compile("ready to use"))).to_be_visible(timeout=90000)
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / "export-3-review.png"))
    print("ok   moving:", sheet.locator("[role=status]").inner_text())
    print("     ", [t.strip() for t in sheet.locator(".export-badge").all_inner_texts()])
    with page.expect_download() as info:
        sheet.get_by_role("button", name=re.compile("^Save .* in a zip|^Save file")).click()
    download = info.value
    target = downloads / download.suggested_filename
    download.save_as(target)
    print("ok   saved", target.name, target.stat().st_size, "bytes")
    if target.suffix == ".zip":
        print("     ", zipfile.ZipFile(target).namelist())
    page.wait_for_timeout(400)
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")

    # Several stickers to Telegram and Discord, in bulk
    page.get_by_role("button", name="Stickers").first.click()
    page.get_by_role("button", name="Select").click()
    for name in ["Star struck", "Grumpy blob"]:
        page.get_by_label(name).first.click()
    page.get_by_role("button", name="Export for platforms").click()
    sheet = page.get_by_role("dialog", name="Export for…")
    for name in ["WhatsApp", "Signal", "LINE"]:
        chip = sheet.get_by_role("button", name=name, exact=True)
        if chip.get_attribute("aria-pressed") == "true":
            chip.click()
    sheet.get_by_role("button", name="Telegram", exact=True).click()
    sheet.get_by_role("button", name="Discord sticker", exact=True).click()
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / "export-4-bulk-pick.png"))
    sheet.get_by_role("button", name=re.compile("^Make for 2")).click()
    expect(sheet.get_by_text(re.compile("ready to use"))).to_be_visible(timeout=90000)
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / "export-5-bulk-review.png"))
    print("ok   bulk:", sheet.locator("[role=status]").inner_text())
    print("     ", [t.strip() for t in sheet.locator(".export-badge").all_inner_texts()])
    browser.close()

assert not errors, errors
print("ok   no console errors")
