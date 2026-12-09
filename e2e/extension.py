"""
Loads the built Chrome extension and checks the panel and the "save image" path.

    pnpm build:extension && python3 e2e/make_samples.py && python3 e2e/extension.py
"""
import functools
import http.server
import socketserver
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
samples = root / "e2e/out/samples"
shots = root / "e2e/out/shots"
shots.mkdir(parents=True, exist_ok=True)
extension = root / "apps/extension/.output/chrome-mv3"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=samples))
threading.Thread(target=server.serve_forever, daemon=True).start()
image_url = f"http://127.0.0.1:{server.server_address[1]}/Bouncing%20buddy.gif"
errors = []

with sync_playwright() as p:
    context = p.chromium.launch_persistent_context(
        tempfile.mkdtemp(),
        channel="chromium",
        viewport={"width": 360, "height": 720},
        args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}"],
    )
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
    extension_id = worker.url.split("/")[2]

    panel = context.new_page()
    panel.on("pageerror", lambda e: errors.append(str(e)))
    panel.on("console", lambda m: m.type == "error" and errors.append(m.text))
    panel.goto(f"chrome-extension://{extension_id}/sidepanel.html")
    expect(panel.get_by_text("Start your collection")).to_be_visible()
    font = panel.evaluate("() => { const s = getComputedStyle(document.body); return [s.fontFamily, s.fontSize] }")
    assert font[0].startswith('"Bricolage') and font[1] == "15px", font
    print("ok   panel opens with the app's own type")

    tabs = panel.locator(".tabbar")
    panel.get_by_test_id("files").set_input_files(str(samples / "Happy blob.png"))
    expect(panel.locator(".grid .tile")).to_have_count(1)
    print("ok   add from the panel")

    behaviour = worker.evaluate("() => chrome.sidePanel.getPanelBehavior()")
    assert behaviour["openPanelOnActionClick"] is True, behaviour
    print("ok   toolbar button is set to open the panel")

    # Playwright cannot click a browser menu, so raise the same event the menu would.
    worker.evaluate(
        "(url) => chrome.contextMenus.onClicked.dispatch({menuItemId: 'save-to-stickerkit', srcUrl: url})", image_url
    )
    # A saved GIF is a moving sticker, so it belongs under GIFs, exactly as in the app.
    tabs.get_by_role("button", name="GIFs").click()
    expect(panel.get_by_role("button", name="Bouncing buddy", exact=True)).to_be_visible()
    expect(panel.get_by_text("Moving").first).to_be_visible()
    badge = worker.evaluate("() => chrome.action.getBadgeText({})")
    assert badge == "✓", badge
    tabs.get_by_role("button", name="Stickers").click()
    expect(panel.locator(".grid .tile")).to_have_count(1)
    print("ok   save from a page appears in the open panel, a GIF under GIFs and tagged Moving")

    # Same screens as the app: make the moving sticker still, then it joins Stickers.
    tabs.get_by_role("button", name="GIFs").click()
    panel.locator(".grid .tile").first.click()
    inspector = panel.get_by_role("complementary", name="Details for Bouncing buddy")
    inspector.get_by_role("button", name="Make it a still sticker").click()
    expect(panel.locator(".toast").get_by_text("Made 1 sticker still")).to_be_visible()
    panel.get_by_role("button", name="Close details").click()
    tabs.get_by_role("button", name="Stickers").click()
    expect(panel.locator(".grid .tile")).to_have_count(2)
    print("ok   a moving sticker can be made still in the panel")

    # Holding a sticker copies it (the extension may write to the clipboard) without opening it.
    box = panel.locator(".grid .tile").first.bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    cdp = context.new_cdp_session(panel)

    def touch(kind, x, y):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y}] if kind != "touchEnd" else []})

    touch("touchStart", cx, cy)
    panel.wait_for_timeout(800)
    touch("touchEnd", cx, cy)
    expect(panel.locator(".toast").get_by_text("Copied")).to_be_visible()
    expect(panel.locator(".inspector")).to_have_count(0)
    print("ok   holding a sticker copies it")

    # Collections tab and the update note: a copy loaded from a folder keeps the in-app check.
    tabs.get_by_role("button", name="Collections").click()
    expect(panel.get_by_role("button", name="New collection")).to_be_visible()
    tabs.get_by_role("button", name="More").click()
    panel.get_by_role("button", name="About and updates").click()
    install_type = worker.evaluate("async () => (await chrome.management.getSelf()).installType")
    assert install_type == "development", install_type
    expect(panel.get_by_role("button", name="Check now")).to_be_visible()
    print("ok   an unpacked copy shows the update check")
    panel.keyboard.press("Escape")

    panel.screenshot(path=shots / "extension-panel.png")
    context.close()

server.shutdown()
assert not errors, errors
print("All checks passed.")
