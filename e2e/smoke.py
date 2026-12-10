"""
End-to-end check of the built web app in a real browser.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/smoke.py
"""
import functools
import http.server
import socketserver
import sys
import threading
import zipfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
samples = out / "samples"
shots = out / "shots"
shots.mkdir(parents=True, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []


def new_page(browser, **options):
    context = browser.new_context(accept_downloads=True, **options)
    context.grant_permissions(["clipboard-read", "clipboard-write"])
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(URL)
    return page


def tiles(page):
    return page.locator(".grid .tile")


def step(name):
    print("ok  ", name, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch()
    page = new_page(browser, viewport={"width": 1280, "height": 800})
    page.set_default_timeout(8000)
    expect(page.get_by_text("Start your collection")).to_be_visible()
    page.screenshot(path=shots / "empty-1280.png")
    step("empty library")

    picker = page.get_by_test_id("files")
    files = sorted(str(f) for f in samples.iterdir() if f.is_file())
    picker.set_input_files(files)
    expect(tiles(page)).to_have_count(8)
    expect(page.get_by_role("status")).to_contain_text("Added 8 stickers and 1 GIF")
    expect(page.get_by_role("status")).to_contain_text("broken.png")
    expect(page.get_by_role("button", name="Breakfast 1")).to_be_visible()
    page.wait_for_function("document.querySelectorAll('.tile img').length === 8")
    step("import files, a bad file and a ZIP")

    picker.set_input_files(files)
    expect(page.get_by_role("status")).to_contain_text("already in your library")
    expect(tiles(page)).to_have_count(8)
    step("re-import adds no duplicates")

    search = page.get_by_role("searchbox", name="Search stickers")
    search.fill("blob")
    expect(tiles(page)).to_have_count(2)
    search.fill("zzz")
    expect(page.get_by_text("Nothing matches")).to_be_visible()
    search.fill("")
    page.locator("body").click(position={"x": 600, "y": 700})
    page.keyboard.press("/")
    expect(search).to_be_focused()
    step("search and the / shortcut")

    page.get_by_role("button", name="Happy blob", exact=True).click()
    panel = page.get_by_role("complementary", name="Details for Happy blob")
    panel.get_by_text("Details", exact=True).click()
    panel.get_by_role("textbox", name="Add a tag").fill("Party, yay")
    panel.get_by_role("textbox", name="Add a tag").press("Enter")
    expect(panel.get_by_role("button", name="Remove tag party")).to_be_visible()
    panel.get_by_role("button", name="Favourite").click()
    expect(panel.get_by_role("button", name="Favourite")).to_have_attribute("aria-pressed", "true")
    search.fill("party")
    expect(tiles(page)).to_have_count(1)
    search.fill("")
    page.screenshot(path=shots / "details-1280.png")
    step("tag, favourite and find by tag")

    panel.get_by_role("button", name="Copy image").click()
    expect(page.get_by_role("status")).to_contain_text("Copied")
    kinds = page.evaluate("async () => (await navigator.clipboard.read()).flatMap(i => [...i.types])")
    assert "image/png" in kinds, kinds
    step("copy puts a PNG on the clipboard")

    page.get_by_role("button", name="GIFs", exact=True).click()
    expect(tiles(page)).to_have_count(1)
    page.get_by_role("button", name="Bouncing buddy", exact=True).click()
    panel = page.get_by_role("complementary", name="Details for Bouncing buddy")
    expect(panel.get_by_role("button", name="Copy image")).to_have_count(0)
    with page.expect_download() as download:
        panel.get_by_role("button", name="Save file").click()
    saved = download.value
    assert saved.suggested_filename == "Bouncing buddy.gif", saved.suggested_filename
    assert Path(saved.path()).read_bytes() == (samples / "Bouncing buddy.gif").read_bytes()
    step("animated sticker saves byte-for-byte and is not offered as a still copy")

    panel.get_by_role("button", name="Close details").click()
    page.get_by_role("button", name="Favourites", exact=True).click()
    expect(tiles(page)).to_have_count(1)
    page.get_by_role("button", name="Stickers", exact=True).click()
    expect(tiles(page)).to_have_count(8)
    step("GIFs and favourites have their own tabs")

    page.get_by_role("button", name="Select", exact=True).click()
    for name in ["Happy blob", "Grumpy blob", "Mint mood"]:
        page.get_by_role("button", name=name, exact=True).click()
    page.screenshot(path=shots / "selecting-1280.png")
    page.get_by_role("button", name="Add to collection").click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_role("textbox", name="New collection name").fill("Moods")
    dialog.get_by_role("button", name="Add", exact=True).click()
    expect(page.get_by_role("button", name="Moods 3")).to_be_visible()
    step("select several and make a collection")

    page.get_by_role("button", name="Moods 3").click()
    page.get_by_role("button", name="Collection options").click()
    page.get_by_role("button", name="Merge other collections in").click()
    dialog = page.get_by_role("dialog", name="Merge into “Moods”")
    dialog.get_by_role("checkbox", name="Breakfast").check()
    dialog.get_by_role("button", name="Merge").click()
    expect(tiles(page)).to_have_count(4)
    expect(page.get_by_role("button", name="Breakfast 1")).to_have_count(0)
    page.get_by_role("button", name="Undo").click()
    expect(tiles(page)).to_have_count(3)
    expect(page.get_by_role("button", name="Breakfast 1")).to_be_visible()
    step("merge collections, then undo")

    page.get_by_role("button", name="Collection options").click()
    page.get_by_role("button", name="Rename", exact=True).click()
    rename = page.get_by_role("dialog", name="Rename collection")
    rename.get_by_role("textbox").fill("breakfast")
    rename.get_by_role("button", name="Rename").click()
    expect(page.get_by_role("alert")).to_contain_text("already exists")
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    step("duplicate collection name is explained")

    page.get_by_role("button", name="Stickers", exact=True).click()
    page.get_by_role("button", name="Star struck", exact=True).click()
    details = page.get_by_role("complementary", name="Details for Star struck").get_by_text("Details", exact=True)
    if not page.get_by_role("button", name="Delete sticker").is_visible():
        details.click()
    page.get_by_role("button", name="Delete sticker").click()
    expect(tiles(page)).to_have_count(7)
    page.get_by_role("button", name="Undo").click()
    expect(tiles(page)).to_have_count(8)
    step("delete, then undo")

    page.get_by_role("button", name="More").click()
    with page.expect_download() as download:
        page.get_by_role("button", name="Back up library").click()
    backup = out / "backup.zip"
    download.value.save_as(backup)
    with zipfile.ZipFile(backup) as archive:
        assert "stickerkit.json" in archive.namelist()
        assert len([n for n in archive.namelist() if n.startswith("files/")]) == 9
    other = new_page(browser, viewport={"width": 1280, "height": 800})
    expect(other.get_by_text("Start your collection")).to_be_visible()
    other.get_by_test_id("files").set_input_files(str(backup))
    expect(tiles(other)).to_have_count(8)
    expect(other.get_by_role("button", name="Moods 3")).to_be_visible()
    other.get_by_role("button", name="GIFs", exact=True).click()
    expect(tiles(other)).to_have_count(1)
    other.context.close()
    step("back up and restore into a fresh browser")

    page.reload()
    expect(tiles(page)).to_have_count(8)
    step("library survives a reload")

    fresh = new_page(browser, viewport={"width": 1280, "height": 800})
    expect(fresh.get_by_text("Start your collection")).to_be_visible()
    transfer = """([kind, bytes]) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(bytes)], 'image.png', {type: 'image/png'}));
        const event = kind === 'paste'
          ? new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true})
          : new DragEvent('drop', {dataTransfer: data, bubbles: true, cancelable: true});
        window.dispatchEvent(event);
    }"""
    fresh.evaluate(transfer, ["paste", list((samples / "Happy blob.png").read_bytes())])
    expect(tiles(fresh)).to_have_count(1)
    expect(fresh.get_by_role("button", name="Pasted sticker")).to_be_visible()
    fresh.evaluate(transfer, ["drop", list((samples / "Mint mood.png").read_bytes())])
    expect(tiles(fresh)).to_have_count(2)
    fresh.context.close()
    step("paste and drop to add")

    search.fill("grumpy")
    expect(tiles(page)).to_have_count(1)
    search.press("Enter")
    expect(page.get_by_role("status")).to_contain_text("Copied")
    search.fill("")
    step("search then Enter sends the first match")

    # Enter can arrive before the grid has caught up with the typing.
    expect(tiles(page).first).not_to_have_attribute("title", "Happy blob")
    search.evaluate("""input => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'happy');
        input.dispatchEvent(new Event('input', {bubbles: true}));
        input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    }""")
    search.fill("")
    page.wait_for_timeout(400)
    used = page.evaluate("""async () => {
        const [{ name }] = (await indexedDB.databases()).filter((d) => d.name);
        const db = await new Promise((ok, fail) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
        const all = await new Promise((ok) => { const r = db.transaction('stickers').objectStore('stickers').getAll(); r.onsuccess = () => ok(r.result); });
        db.close();
        return all.filter((s) => s.usedAt).sort((a, b) => b.usedAt - a.usedAt)[0]?.name;
    }""")
    assert used == "Happy blob", used
    step("Enter pressed right after typing sends what was typed, not the old first tile")

    page.mouse.move(0, 0)
    page.get_by_role("button", name="Star struck", exact=True).hover()
    page.wait_for_timeout(400)
    page.screenshot(path=shots / "library-1280.png")
    page.emulate_media(color_scheme="dark")
    page.screenshot(path=shots / "library-1280-dark.png")

    for width, height in [(390, 844), (320, 640)]:
        page.set_viewport_size({"width": width, "height": height})
        page.emulate_media(color_scheme="light")
        page.mouse.move(0, 0)
        page.wait_for_timeout(200)
        overflow = page.evaluate("document.documentElement.scrollWidth - innerWidth")
        assert overflow <= 0, f"page scrolls sideways at {width}px by {overflow}px"
        for name in ["Add", "More"]:
            box = page.get_by_role("button", name=name, exact=True).bounding_box()
            assert box and box["x"] + box["width"] <= width, f"{name} is off screen at {width}px: {box}"
        page.screenshot(path=shots / f"library-{width}.png")
        page.get_by_role("button", name="Happy blob", exact=True).click()
        sheet = page.get_by_role("complementary", name="Details for Happy blob")
        expect(sheet.get_by_role("button", name="Copy image")).to_be_enabled()
        # The sheet slides in; measure it once it has settled.
        page.wait_for_timeout(400)
        box = sheet.bounding_box()
        assert box["x"] >= 0 and box["x"] + box["width"] <= width and box["y"] + box["height"] <= height, box
        page.wait_for_timeout(200)
        page.screenshot(path=shots / f"details-{width}.png")
        page.get_by_role("button", name="Close details").click()
    step("narrow screens do not scroll sideways")

    page.set_viewport_size({"width": 1280, "height": 800})
    page.evaluate("navigator.serviceWorker.ready")
    page.wait_for_timeout(1000)
    page.context.set_offline(True)
    page.reload()
    expect(tiles(page)).to_have_count(8)
    step("works offline after the first visit")

    browser.close()

server.shutdown()
if errors:
    print("Browser errors:", *errors, sep="\n  ")
    sys.exit(1)
print("All checks passed.")
