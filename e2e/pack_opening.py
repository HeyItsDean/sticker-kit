"""
Opening a received pack in a real phone-sized browser: import a ZIP of stickers, tear the pack open, turn the cards,
see the summary, and check the pack-opened event, the Skip button, the off setting and reduced motion.

    pnpm build:web && python3 e2e/pack_opening.py
"""
import functools
import http.server
import socketserver
import threading
import zipfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
shots = root / "e2e" / "out" / "shots"
shots.mkdir(parents=True, exist_ok=True)
fixtures = root / "packages" / "core" / "test" / "fixtures"
bundle = root / "e2e" / "out" / "gift.zip"
with zipfile.ZipFile(bundle, "w") as z:
    for n in ["still.png", "anim.gif", "still.webp", "photo.jpg"]:
        z.write(fixtures / n, n)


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

    def phone(**kw):
        context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2, **kw)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.goto(url)
        page.evaluate("window.__packs = []; addEventListener('stickerkit:pack-opened', e => window.__packs.push(e.detail))")
        return page

    # 1. The full show.
    page = phone()
    page.get_by_test_id("files").set_input_files(str(bundle))
    pack = page.locator("dialog.pk")
    expect(pack).to_be_visible(timeout=30000)
    expect(pack.get_by_role("button", name="Open the pack of 4 stickers")).to_be_visible()
    page.wait_for_timeout(400)
    page.screenshot(path=str(shots / "pack-1-sealed.png"))
    # Swipe the pack open diagonally: any direction works.
    box = pack.locator(".pk-pack").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.mouse.move(cx - 80, cy + 90, steps=8)
    page.mouse.up()
    cards = pack.locator(".pk-card")
    expect(cards).to_have_count(3, timeout=5000)
    expect(pack.locator(".pk-count")).to_contain_text("1–3 of 4")
    page.wait_for_timeout(1400)
    expect(pack.locator(".pk-card.flipped")).to_have_count(3)
    page.screenshot(path=str(shots / "pack-2-batch.png"))
    # Swipe the batch away (down and left): the last card of four comes next.
    box = pack.locator(".pk-batch").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.mouse.move(cx - 120, cy + 120, steps=8)
    page.mouse.up()
    expect(cards).to_have_count(1, timeout=5000)
    expect(pack.locator(".pk-count")).to_contain_text("4 of 4")
    page.wait_for_timeout(900)
    page.screenshot(path=str(shots / "pack-3-last.png"))
    pack.get_by_role("button", name="Finish").click()
    expect(pack.locator(".pk-summary")).to_be_visible()
    expect(pack.locator(".pk-mini")).to_have_count(4)
    page.wait_for_timeout(700)
    page.screenshot(path=str(shots / "pack-4-summary.png"))
    assert page.evaluate("window.__packs.length") == 1, "announced once at the end"
    pack.get_by_role("button", name="Done").click()
    expect(pack).to_have_count(0)
    heard = page.evaluate("window.__packs")
    assert len(heard) == 1 and heard[0]["stickers"] == 4 and heard[0]["source"] == "bundle" and heard[0]["shown"], heard

    # 2. Skip still counts, and the same pack again merges into what is there: a summary, no copies, no ceremony.
    page = phone()
    page.get_by_test_id("files").set_input_files(str(bundle))
    expect(page.locator("dialog.pk")).to_be_visible(timeout=30000)
    page.locator(".pk-skip").click()
    expect(page.locator(".pk-summary")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("dialog.pk")).to_have_count(0)
    assert page.evaluate("window.__packs.length") == 1
    page.get_by_test_id("files").set_input_files(str(bundle))
    expect(page.locator("dialog.pk .pk-summary")).to_be_visible(timeout=15000)
    expect(page.locator("dialog.pk .pk-owned .pk-mini")).to_have_count(4)
    assert "already" in page.locator("dialog.pk .pk-sub").first.inner_text()
    page.keyboard.press("Escape")
    expect(page.locator(".grid .tile")).to_have_count(3)

    # 3. Turned off: the stickers are added and the event still fires, unshown.
    page = phone()
    page.evaluate("localStorage.setItem('sticker-kit.pack-opening', 'off')")
    page.reload()
    page.evaluate("window.__packs = []; addEventListener('stickerkit:pack-opened', e => window.__packs.push(e.detail))")
    page.get_by_test_id("files").set_input_files(str(bundle))
    expect(page.locator(".grid .tile")).to_have_count(3, timeout=30000)
    expect(page.locator("dialog.pk")).to_have_count(0)
    heard = page.evaluate("window.__packs")
    assert len(heard) == 1 and heard[0]["shown"] is False, heard

    # 4. Reduced motion: no tearing, the pack opens at once and the cards still turn.
    page = phone(reduced_motion="reduce")
    page.get_by_test_id("files").set_input_files(str(bundle))
    expect(page.locator("dialog.pk")).to_be_visible(timeout=30000)
    page.locator(".pk-pack").click(force=True)
    expect(page.locator(".pk-card").first).to_be_visible(timeout=1000)
    page.screenshot(path=str(shots / "pack-8-reduced.png"))

browser.close() if False else None
assert not errors, errors
print("ok")
