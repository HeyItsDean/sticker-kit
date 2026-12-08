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
    expect(panel.get_by_role("button", name="Bouncing buddy", exact=True)).to_be_visible()
    expect(panel.locator(".grid .tile")).to_have_count(2)
    badge = worker.evaluate("() => chrome.action.getBadgeText({})")
    assert badge == "✓", badge
    print("ok   save from a page appears in the open panel")

    panel.screenshot(path=shots / "extension-panel.png")
    context.close()

server.shutdown()
assert not errors, errors
print("All checks passed.")
