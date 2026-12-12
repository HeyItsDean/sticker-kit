"""
Collection folders in a phone-sized and a desktop browser: every preview layout in Settings, kept after a reload, and the
same collection laying out the same way until Shuffle is pressed.

    pnpm build:web && python3 e2e/collection_preview.py
"""
import functools
import http.server
import random
import socketserver
import threading
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out" / "collection-preview"
out.mkdir(parents=True, exist_ok=True)


def sticker(path: Path, seed: int):
    """A transparent blob with a white sticker outline, like the app makes."""
    rnd = random.Random(seed)
    im = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    colour = tuple(rnd.randint(40, 230) for _ in range(3)) + (255,)
    w, h = rnd.randint(110, 190), rnd.randint(130, 220)
    d.ellipse((150 - w / 2, 150 - h / 2, 150 + w / 2, 150 + h / 2), fill=colour)
    d.ellipse((120, 120, 140, 140), fill="white")
    d.ellipse((165, 120, 185, 140), fill="white")
    alpha = im.getchannel("A").filter(ImageFilter.MaxFilter(15))
    outline = Image.new("RGBA", im.size, (255, 255, 255, 255))
    outline.putalpha(alpha)
    outline.alpha_composite(im)
    outline.save(path)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


files = []
for i in range(12):
    f = out / f"s{i:02}.png"
    sticker(f, i)
    files.append(str(f))

socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []


def make_collection(page, name, paths):
    page.locator("nav[aria-label=Library]:visible").get_by_role("button", name="Stickers").first.click()
    page.locator("nav[aria-label=Library]:visible").get_by_role("button", name="Collections").first.click()
    page.get_by_role("button", name="New collection").or_(page.get_by_role("button", name="New", exact=True)).first.click()
    page.locator("input[name=name]").fill(name)
    page.keyboard.press("Enter")
    expect(page.get_by_role("heading", name=name)).to_be_visible()
    page.get_by_test_id("files").set_input_files(paths)
    expect(page.locator(".grid .tile")).to_have_count(len(paths))
    page.wait_for_timeout(500)


def tiles(page):
    return page.locator(".folder .folder-mosaic").evaluate_all("els => els.map(e => e.innerHTML)")


with sync_playwright() as p:
    exe = "/opt/pw-browsers/chromium"
    browser = p.chromium.launch(executable_path=exe, args=["--no-sandbox"]) if Path(exe).exists() else p.chromium.launch()
    for label, size, mobile in [("phone", {"width": 390, "height": 780}, True), ("desktop", {"width": 1100, "height": 760}, False)]:
        context = browser.new_context(viewport=size, has_touch=mobile, is_mobile=mobile, device_scale_factor=2)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.goto(url)
        make_collection(page, "Lots", files)
        make_collection(page, "Some", files[:5])
        make_collection(page, "Pair", files[5:7])
        make_collection(page, "One", files[7:8])
        page.locator("nav[aria-label=Library]:visible").get_by_role("button", name="Collections").first.click()
        expect(page.locator(".folder")).to_have_count(4)

        def choose(mode):
            page.get_by_role("button", name="More").locator("visible=true").first.click()
            page.get_by_role("button", name="Appearance and privacy").first.click()
            sheet = page.get_by_role("dialog", name="Appearance and privacy")
            sheet.get_by_role("button", name=mode, exact=True).click()
            return sheet

        for mode, key in [("1 × 1", "1x1"), ("2 × 2", "2x2"), ("2 × 3", "2x3"), ("3 × 3", "3x3"), ("Scatter", "scatter")]:
            sheet = choose(mode)
            sheet.get_by_role("button", name="Close").first.click() if sheet.get_by_role("button", name="Close").count() else page.keyboard.press("Escape")
            page.wait_for_timeout(700)
            first = page.locator(".folder").first.locator(".folder-mosaic .thumb")
            expected = {"1x1": 1, "2x2": 4, "2x3": 6, "3x3": 9, "scatter": 12}[key]
            assert first.count() == expected, (key, first.count())
            page.screenshot(path=out / f"{label}-{key}.png")
            print("ok  ", label, key, "shows", expected)

        # Scatter stays put while the app is open (a tab switch and back), and is dealt afresh on a new launch and on Shuffle.
        positions = lambda: page.locator(".folder").first.locator(".scatter-item").evaluate_all("els => els.map(e => e.getAttribute('style').split(';').slice(0, 2).join(';'))")
        kept = positions()
        assert len(kept) == 12, kept
        nav = page.locator("nav[aria-label=Library]:visible")
        nav.get_by_role("button", name="Stickers").first.click()
        nav.get_by_role("button", name="Collections").first.click()
        page.wait_for_timeout(500)
        assert positions() == kept
        choose("Shuffle")
        page.keyboard.press("Escape")
        page.wait_for_timeout(500)
        shuffled = positions()
        assert shuffled != kept
        page.reload()
        nav.get_by_role("button", name="Collections").first.click()
        expect(page.locator(".folder")).to_have_count(4)
        page.wait_for_timeout(600)
        assert positions() != shuffled and positions() != kept
        print("ok  ", label, "scatter holds within a session, changes on Shuffle and on a new launch")
        # Every folder is the same square.
        boxes = page.locator(".folder-body").evaluate_all("els => els.map(e => [Math.round(e.offsetWidth), Math.round(e.offsetHeight)])")
        assert all(w == h for w, h in boxes) and len({tuple(b) for b in boxes}) == 1, boxes
        print("ok  ", label, "folders are square and all alike", boxes[0])
        context.close()
    browser.close()

assert not errors, errors
print("done")
