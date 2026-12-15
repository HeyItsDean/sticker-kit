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

    # Docked on the page by default, so Chrome's own click-to-open is off until "browser's side panel" is chosen.
    behaviour = worker.evaluate("() => chrome.sidePanel.getPanelBehavior()")
    assert behaviour["openPanelOnActionClick"] is False, behaviour
    print("ok   toolbar button leaves the click to the page panel")

    # Playwright cannot click a browser menu, so raise the same event the menu would.
    worker.evaluate(
        "(url) => chrome.contextMenus.onClicked.dispatch({menuItemId: 'save-to-stickerkit', srcUrl: url})", image_url
    )
    # A saved GIF is a moving sticker, so it belongs under GIFs, exactly as in the app.
    tabs.get_by_role("button", name="GIFs").click()
    expect(panel.get_by_role("button", name="Bouncing buddy", exact=True)).to_be_visible()
    badge = worker.evaluate("() => chrome.action.getBadgeText({})")
    assert badge == "✓", badge
    tabs.get_by_role("button", name="Stickers").click()
    expect(panel.locator(".grid .tile")).to_have_count(1)
    print("ok   save from a page appears in the open panel, a GIF under GIFs")

    # (Making a GIF still is covered by e2e/features.py, which drives the same screens.)

    # Holding a sticker copies it (the extension may write to the clipboard) without opening it.
    tabs.get_by_role("button", name="Stickers").click()
    box = panel.locator(".grid .tile").first.bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    cdp = context.new_cdp_session(panel)

    def touch(kind, x, y):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y}] if kind != "touchEnd" else []})

    touch("touchStart", cx, cy)
    panel.wait_for_timeout(800)
    touch("touchEnd", cx, cy)
    panel.get_by_role("menuitem", name="Copy", exact=True).click()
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

    # ---- The panel on a web page: docked, floating, minimized, remembered ----
    (samples / "host.html").write_text(
        "<!doctype html><title>Host</title><body style='font:16px sans-serif'><h1>A page</h1>"
        "<input id=q><script>window.keys=[];addEventListener('keydown',e=>keys.push(e.key))</script></body>"
    )
    page = context.new_page()
    page.set_viewport_size({"width": 1100, "height": 760})
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"http://127.0.0.1:{server.server_address[1]}/host.html")

    def click_toolbar():
        worker.evaluate(
            "async (url) => { const t = (await chrome.tabs.query({})).find((x) => x.url === url); chrome.action.onClicked.dispatch(t); }",
            page.url,
        )

    def layout():
        return worker.evaluate("async () => (await chrome.storage.local.get('panelLayout')).panelLayout")

    click_toolbar()
    shell = page.locator("sticker-kit-panel")
    expect(shell).to_have_count(1)
    win = page.locator("sticker-kit-panel >> .win")
    expect(win).to_be_visible()
    app = page.frame_locator("sticker-kit-panel >> iframe")
    expect(app.get_by_text("Start your collection").or_(app.locator(".grid .tile").first)).to_be_visible()
    box = win.bounding_box()
    assert box["x"] + box["width"] >= 1099 and box["height"] >= 758, box
    print("ok   toolbar button docks the panel on the right of a page")

    # Typing in the panel must not reach the page's own key handlers.
    app.locator("input").first.click()
    page.keyboard.type("hello")
    assert page.evaluate("() => window.keys.length") == 0
    print("ok   the page never sees keys typed in the panel")

    page.locator("sticker-kit-panel >> button[title='Dock left']").click()
    page.wait_for_function("() => true")
    assert layout()["mode"] == "left"
    expect(win).to_have_css("left", "0px")
    print("ok   dock to the left")

    page.locator("sticker-kit-panel >> button[title='Float']").click()
    assert layout()["mode"] == "float"
    bar = page.locator("sticker-kit-panel >> .bar").bounding_box()
    page.mouse.move(bar["x"] + 40, bar["y"] + 15)
    page.mouse.down()
    page.mouse.move(bar["x"] + 240, bar["y"] + 115, steps=8)
    page.mouse.up()
    moved = win.bounding_box()
    assert moved["x"] > 150, moved
    print("ok   float and drag")

    page.screenshot(path=shots / "extension-floating.png")
    page.locator("sticker-kit-panel >> button[title='Minimize']").click()
    bubble = page.locator("sticker-kit-panel >> .bubble")
    expect(bubble).to_be_visible()
    expect(win).to_be_hidden()
    assert layout()["minimized"] is True
    print("ok   minimize to a bubble")

    bubble.click()
    expect(win).to_be_visible()

    # The choice is shared: another page picks it up straight away.
    page2 = context.new_page()
    page2.goto(f"http://127.0.0.1:{server.server_address[1]}/host.html?second")
    worker.evaluate(
        "async (url) => { const t = (await chrome.tabs.query({})).find((x) => x.url === url); chrome.action.onClicked.dispatch(t); }",
        page2.url,
    )
    expect(page2.locator("sticker-kit-panel >> .win")).to_have_css("position", "fixed")
    page2.wait_for_timeout(400)
    got = page2.locator("sticker-kit-panel >> .win").bounding_box()
    assert abs(got["x"] - moved["x"]) < 2 and abs(got["y"] - moved["y"]) < 2, (got, moved, layout())
    print("ok   the layout is remembered across pages")
    page2.close()

    # Choosing the browser's own panel from the toolbar menu takes the panel off the page.
    worker.evaluate(
        "() => chrome.contextMenus.onClicked.dispatch({menuItemId: 'layout:browser'}, undefined)"
    )
    expect(shell).to_have_count(0)
    behaviour = worker.evaluate("() => chrome.sidePanel.getPanelBehavior()")
    assert behaviour["openPanelOnActionClick"] is True, behaviour
    print("ok   the browser's side panel can still be chosen")
    context.close()

server.shutdown()
assert not errors, errors
print("All checks passed.")
