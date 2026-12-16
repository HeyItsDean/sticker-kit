"""
Add asks what to add (sticker, animation, emoticon), then which folder, shown as the folder tiles (phone width).

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/add_flow.py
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


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium")
    page = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2).new_page()
    page.add_init_script("localStorage.setItem('sticker-kit.autotag-offer','seen')")
    page.goto(url)
    page.wait_for_timeout(4000)
    # The welcome pack opens on a first launch; skip it.
    pack = page.get_by_role("dialog", name="Opening a new pack")
    for _ in range(6):
        if pack.count() == 0:
            break
        page.keyboard.press("Escape")
        for name in ["Skip all", "Done"]:
            button = pack.get_by_role("button", name=name)
            if button.count():
                button.first.click(force=True)
        page.wait_for_timeout(800)

    # A drop already knows the kind, so it goes straight to the folders.
    page.get_by_test_id("files").set_input_files(str(samples / "Happy blob.png"))
    sheet = page.get_by_role("dialog", name="Which collection")
    expect(sheet).to_be_visible()
    assert sheet.locator("input[type=radio]").count() == 0
    sheet.locator("button.folder").first.click()
    page.wait_for_timeout(600)
    expect(sheet).to_have_count(0)
    ok("a drop goes straight to folder tiles; one tap files it")

    # Add on the home page asks what first.
    page.get_by_role("button", name="Add", exact=True).last.click()
    kinds = page.get_by_role("dialog", name="What do you want to add")
    expect(kinds).to_be_visible()
    for noun in ["Sticker", "Animation", "Emoticon", "Soundbite"]:
        expect(kinds.get_by_role("button", name=noun)).to_be_visible()
    page.wait_for_timeout(700)
    page.screenshot(path=str(shots / "add-kind.png"))
    kinds.get_by_role("button", name="Sticker").click()
    folders = page.get_by_role("dialog", name="Which collection")
    expect(folders).to_be_visible()
    expect(folders.locator("button.folder").first).to_be_visible()
    assert folders.locator("input[type=radio]").count() == 0
    page.wait_for_timeout(700)
    page.screenshot(path=str(shots / "add-folders.png"))
    ok("kind, then folder tiles with previews, no radio list")

    folders.get_by_role("button", name="Back").click()
    expect(kinds).to_be_visible()
    kinds.get_by_role("button", name="Animation").click()
    expect(folders.get_by_text("Starter animations")).to_be_visible()
    folders.get_by_role("button", name="New collection").click()
    folders.get_by_label("New collection name").fill("Reactions")
    folders.get_by_role("button", name="Create").click()
    page.wait_for_timeout(600)
    expect(page.get_by_role("button", name="Take a photo")).to_be_visible()
    ok("a new collection can be made from the picker and Add continues")
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)

    # Emoticons carry on to the emoticon dialog.
    page.get_by_role("button", name="Add", exact=True).last.click()
    kinds.get_by_role("button", name="Emoticon").click()
    folders.locator("button.folder").first.click()
    expect(page.get_by_role("dialog", name="New emoticon")).to_be_visible()
    ok("emoticon goes on to the emoticon dialog")

    # Inside an open collection there is no prompt.
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    browser.close()
print("done")
