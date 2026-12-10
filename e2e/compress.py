"""
Compression and WebP editing, in a real phone-sized browser: edit an animated WebP like a GIF, see the live size,
convert between GIF and WebP in one tap and in bulk, and compress a still.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/compress.py
"""
import functools
import http.server
import re
import socketserver
import threading
import time
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
samples = root / "e2e" / "out" / "samples"
fixtures = root / "packages" / "app" / "test" / "fixtures"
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

    def tile(name):
        return page.locator(f'.grid .tile[aria-label="{name}"], .grid [aria-label="{name}"]').first

    import shutil, tempfile
    work = Path(tempfile.mkdtemp())
    for src, dst in [("photo.webp", "Photo webp.webp"), ("sprite.webp", "Sprite.webp"), ("photo.gif", "Photo gif.gif")]:
        shutil.copy(fixtures / src, work / dst)
    page.get_by_test_id("files").set_input_files([str(work / n) for n in ["Photo webp.webp", "Sprite.webp", "Photo gif.gif"]])
    expect(page.locator(".grid .tile")).to_have_count(3)
    page.get_by_role("button", name="GIFs").first.click() if page.get_by_role("button", name="GIFs").count() else None
    page.wait_for_timeout(500)

    # ---- an animated WebP opens in the editor, like a GIF
    tile("Photo webp").click()
    panel = page.get_by_role("complementary")
    panel.get_by_role("button", name=re.compile("Edit (GIF|animation)")).click()
    editor = page.get_by_role("dialog", name=re.compile("Edit (WebP|GIF)"))
    expect(editor.get_by_role("heading", name="Edit WebP")).to_be_visible(timeout=15_000)
    editor.get_by_role("button", name="Trim").click()
    expect(editor.get_by_role("slider", name="Frame")).to_be_visible(timeout=15_000)
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / "compress-1-webp-editor.png"))
    print("ok   an animated WebP opens in the editor with frames and the trim tools")

    editor.get_by_role("button", name="Pause").click()
    editor.get_by_role("slider", name="Frame").fill("3")
    editor.get_by_role("button", name="Start here").click()
    editor.get_by_role("button", name="Speed").click()
    editor.get_by_role("group", name="Speed").get_by_role("button", name="2×").click()

    # ---- compress tab: live size, presets, format
    editor.get_by_role("button", name="Compress").click()
    readout = editor.locator(".compress-readout")
    t0 = time.time()
    expect(readout.locator(".compress-saved, .hint").first).to_be_visible(timeout=30_000)
    expect(readout.locator("strong.busy")).to_have_count(0, timeout=30_000)
    print(f"ok   live size appeared in {time.time() - t0:.1f}s:", " ".join(readout.inner_text().split()))
    page.screenshot(path=str(shots / "compress-2-panel.png"))
    editor.get_by_role("group", name="Preset").get_by_role("button", name="Small").click()
    editor.get_by_role("group", name="Save as").get_by_role("button", name="GIF").click()
    expect(readout.locator("strong.busy")).to_have_count(0, timeout=30_000)
    page.wait_for_timeout(400)
    print("ok   small GIF:", " ".join(readout.inner_text().split()))
    editor.get_by_role("button", name="After").click()
    expect(editor.locator(".stage-after")).to_be_visible()
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / "compress-3-after.png"))
    editor.locator("details.shrink-more summary").click()
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / "compress-4-more.png"))
    editor.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".toast").get_by_text("Saved")).to_be_visible(timeout=30_000)
    print("ok   an edited WebP saved as a smaller GIF")
    tile("Photo webp").click()
    expect(page.get_by_role("complementary").get_by_text(re.compile(r"GIF", re.I)).first).to_be_visible()
    page.keyboard.press("Escape")

    # ---- one-tap convert
    before = page.locator(".grid .tile").count()
    page.wait_for_timeout(600)
    tile("Sprite").click()
    page.wait_for_timeout(800)
    page.screenshot(path=str(shots / "compress-5a-sprite.png"))
    panel = page.get_by_role("complementary")
    panel.get_by_role("button", name=re.compile("^Convert to")).click()
    expect(page.locator(".toast").get_by_text("Added")).to_be_visible(timeout=30_000)
    print("ok   one-tap convert:", page.locator(".toast").first.inner_text())
    expect(page.locator(".grid .tile")).to_have_count(before + 1)
    page.screenshot(path=str(shots / "compress-5-convert-one.png"))
    page.keyboard.press("Escape")

    # ---- bulk convert and bulk shrink
    page.get_by_role("button", name="Select").click()
    for i in range(page.locator(".grid .tile").count()):
        page.locator(".grid .tile").nth(i).click()
    page.get_by_role("button", name="Convert format").click()
    sheet = page.get_by_role("dialog", name="Convert")
    expect(sheet).to_be_visible()
    sheet.get_by_role("button", name="GIF", exact=True).click()
    page.screenshot(path=str(shots / "compress-6-bulk-convert.png"))
    sheet.get_by_role("button", name=re.compile("^Convert")).last.click()
    expect(sheet.get_by_text(re.compile("will change from"))).to_be_visible(timeout=90_000)
    page.screenshot(path=str(shots / "compress-7-bulk-review.png"))
    print("ok   bulk convert reviewed:", " ".join(sheet.locator("[role=status]").inner_text().split()))
    sheet.get_by_role("button", name=re.compile("^Apply to")).click()
    expect(page.locator(".toast").get_by_text(re.compile("converted"))).to_be_visible(timeout=30_000)

    page.get_by_role("button", name="Select").click()
    for i in range(page.locator(".grid .tile").count()):
        page.locator(".grid .tile").nth(i).click()
    page.get_by_role("button", name="Make smaller").click()
    sheet = page.get_by_role("dialog", name="Make smaller")
    sheet.get_by_role("button", name="WhatsApp").click()
    page.screenshot(path=str(shots / "compress-8-bulk-shrink-setup.png"))
    sheet.get_by_role("button", name=re.compile("^Check")).click()
    expect(sheet.get_by_text(re.compile("will change from"))).to_be_visible(timeout=120_000)
    page.screenshot(path=str(shots / "compress-9-bulk-shrink-review.png"))
    print("ok   bulk WhatsApp shrink:", " ".join(sheet.locator("[role=status]").inner_text().split()))
    for row in sheet.locator(".shrink-row").all():
        print("      ", " | ".join(" ".join(row.inner_text().split()).split(" | ")))
    page.keyboard.press("Escape")

    # ---- a still picture has the same Compress tab
    page.get_by_role("button", name="Stickers").first.click()
    page.get_by_test_id("files").set_input_files([str(samples / "Happy blob.png")])
    page.wait_for_timeout(800)
    tile("Happy blob").click()
    page.get_by_role("complementary").get_by_role("button", name="Edit sticker").click()
    editor = page.get_by_role("dialog", name=re.compile("Edit"))
    editor.get_by_role("button", name="Compress").click()
    readout = editor.locator(".compress-readout")
    expect(readout.locator("strong.busy")).to_have_count(0, timeout=30_000)
    expect(readout.locator(".compress-saved")).to_be_visible(timeout=30_000)
    editor.get_by_role("group", name="Preset").get_by_role("button", name="Small").click()
    page.wait_for_timeout(300)
    expect(readout.locator("strong.busy")).to_have_count(0, timeout=30_000)
    page.screenshot(path=str(shots / "compress-10-still.png"))
    print("ok   still compress:", " ".join(readout.inner_text().split()))
    editor.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".toast").get_by_text("Saved")).to_be_visible(timeout=30_000)
    print("ok   a still saved with the chosen compression")

    browser.close()

real = [e for e in errors if "favicon" not in e]
print("page errors:", real or "none")
assert not real
