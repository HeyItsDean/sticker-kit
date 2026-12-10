"""
Phase 4 in a real phone-sized browser: fill in a sticker's pack info, export several as a pack bundle for WhatsApp, Signal
and Telegram, check what is in the ZIP, then import that ZIP into a fresh library and see everything come back.

    pnpm build:web && python3 e2e/phase4.py
"""
import functools
import http.server
import json
import re
import socketserver
import threading
import zipfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
shots = root / "e2e" / "out" / "shots"
downloads = root / "e2e" / "out" / "downloads"
for d in (shots, downloads):
    d.mkdir(parents=True, exist_ok=True)
fixtures = root / "packages" / "core" / "test" / "fixtures"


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

    def phone():
        context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2, accept_downloads=True)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.goto(url)
        return page

    page = phone()
    page.get_by_test_id("files").set_input_files([str(fixtures / n) for n in ["still.png", "still.webp", "photo.jpg", "lossy.webp"]])
    expect(page.locator(".toast")).to_contain_text("Added", timeout=60000)
    expect(page.locator(".grid .tile")).to_have_count(4, timeout=30000)
    page.wait_for_timeout(600)

    # Pack info on one sticker.
    page.locator(".grid .tile").first.click()
    insp = page.locator(".inspector")
    expect(insp).to_be_visible()
    insp.locator("summary").click()
    insp.get_by_label("Emoji").fill("😂 🎉")
    insp.get_by_label("Emoji").blur()
    insp.get_by_label("Description").fill("A tiny test picture")
    insp.get_by_label("Description").blur()
    insp.get_by_label("Author").fill("Dee")
    insp.get_by_label("Author").blur()
    insp.get_by_label("Licence").select_option("cc-by")
    insp.get_by_label("Source").fill("https://example.test/pic")
    insp.get_by_label("Source").blur()
    page.wait_for_timeout(400)
    insp.get_by_label("Emoji").scroll_into_view_if_needed()
    page.screenshot(path=str(shots / "phase4-1-info.png"))
    print("ok   pack info filled in")
    page.get_by_role("button", name="Close details").click()
    page.wait_for_timeout(500)

    # Bulk export as a pack.
    page.get_by_role("button", name="Select").click()
    for tile in page.locator(".grid .tile").all():
        tile.click()
    page.get_by_role("button", name="Export for platforms").click()
    sheet = page.get_by_role("dialog", name="Export for…")
    expect(sheet).to_be_visible()
    for chip in sheet.get_by_role("button", pressed=True).all():
        chip.click()
    for name in ["WhatsApp", "Signal", "Telegram"]:
        sheet.get_by_role("button", name=name, exact=True).click()
    sheet.get_by_label("Pack title").fill("Test pack")
    sheet.get_by_label("Author").fill("Dee")
    page.wait_for_timeout(300)
    check = sheet.get_by_role("list", name="Pack check").inner_text()
    print("ok   checklist before:", check.replace("\n", " | "))
    page.screenshot(path=str(shots / "phase4-2-pick.png"))
    sheet.get_by_role("button", name=re.compile("^Make for 3")).click()
    expect(sheet.get_by_text(re.compile("ready to use"))).to_be_visible(timeout=120000)
    page.wait_for_timeout(500)
    page.screenshot(path=str(shots / "phase4-3-review.png"))
    with page.expect_download() as info:
        sheet.get_by_role("button", name="Save pack").click()
    d = info.value
    target = downloads / "phase4-pack.zip"
    d.save_as(target)
    names = zipfile.ZipFile(target).namelist()
    print("ok   saved", d.suggested_filename, target.stat().st_size, "bytes,", len(names), "files")
    z = zipfile.ZipFile(target)
    manifest = json.loads(z.read("manifest.json"))
    assert manifest["title"] == "Test pack" and manifest["author"] == "Dee" and len(manifest["stickers"]) == 4, manifest
    emoji_one = [s for s in manifest["stickers"] if s["emoji"]][0]
    assert emoji_one["emoji"] == ["😂", "🎉"] and emoji_one["description"] == "A tiny test picture" and emoji_one["license"] == "CC-BY-4.0", emoji_one
    for need in ["license.txt", "README.txt", "whatsapp/contents.json", "whatsapp/tray.png", "signal/pack.json", "telegram/stickers.json"]:
        assert need in names, (need, names)
    tray = z.read("whatsapp/tray.png")
    assert tray[:4] == b"\x89PNG" and len(tray) <= 50000
    for s in manifest["stickers"]:
        assert s["poster"] in names and s["file"] in names, s
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")

    # Round trip into a fresh library.
    fresh = phone()
    fresh.get_by_test_id("files").set_input_files([str(target)])
    expect(fresh.locator(".toast")).to_contain_text("Added", timeout=60000)
    print("ok   import toast:", fresh.locator(".toast").inner_text().replace("\n", " "))
    expect(fresh.locator(".grid .tile")).to_have_count(4, timeout=30000)
    fresh.wait_for_timeout(500)
    fresh.get_by_role("button", name="Collections").first.click()
    fresh.wait_for_timeout(600)
    fresh.screenshot(path=str(shots / "phase4-4-imported-collections.png"))
    expect(fresh.get_by_label(re.compile("^Test pack, 4"))).to_be_visible()
    fresh.get_by_label(re.compile("^Test pack, 4")).click()
    fresh.wait_for_timeout(500)
    fresh.locator(".grid .tile").first.click()
    insp = fresh.locator(".inspector")
    insp.locator("summary").click()
    emoji_field = insp.get_by_label("Emoji")
    found = False
    for tile in range(4):
        fresh.get_by_role("button", name="Close details").click()
        fresh.wait_for_timeout(400)
        fresh.locator(".grid .tile").nth(tile).click()
        insp = fresh.locator(".inspector")
        if not insp.get_by_label("Emoji").is_visible():
            insp.locator("summary").click()
        if insp.get_by_label("Emoji").input_value().strip() == "😂 🎉":
            assert insp.get_by_label("Author").input_value() == "Dee"
            assert insp.get_by_label("Licence").input_value() == "cc-by"
            assert insp.get_by_label("Description").input_value() == "A tiny test picture"
            found = True
            break
    assert found, "metadata did not come back"
    print("ok   metadata came back after import")
    fresh.screenshot(path=str(shots / "phase4-5-imported-info.png"))
    fresh.get_by_role("button", name="Close details").click()
    fresh.wait_for_timeout(400)
    # Export for apps straight from the collection menu.
    fresh.get_by_role("button", name=re.compile("Collection options|More")).first.click()
    fresh.get_by_role("button", name="Export for apps…").click()
    sheet = fresh.get_by_role("dialog", name="Export for…")
    expect(sheet).to_be_visible()
    expect(sheet.get_by_label("Pack title")).to_have_value("Test pack")
    fresh.screenshot(path=str(shots / "phase4-6-collection-export.png"))
    print("ok   collection menu opens the pack export, titled after the collection")
    browser.close()

assert not [e for e in errors if "Failed to load resource" not in e], errors
print("ok   no console errors")
