"""
The quick action menu, in a real browser: holding or right-clicking a sticker or a collection opens it, the actions work,
a scroll does not open it, and the keyboard can drive it.

    pnpm build:web && python3 e2e/quick_menu.py
"""
import functools
import http.server
import socketserver
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
out.mkdir(parents=True, exist_ok=True)
fixtures = root / "packages" / "core" / "test" / "fixtures"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []


def skip_pack(page):
    page.get_by_role("button", name="Skip all").click(timeout=30000)
    page.get_by_role("button", name="Done", exact=True).click(timeout=30000)
    page.wait_for_timeout(800)


def ok(message):
    print("ok  ", message)


with sync_playwright() as p:
    launch = dict(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"]) if Path("/opt/pw-browsers/chromium").exists() else {}
    browser = p.chromium.launch(**launch)
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    skip_pack(page)
    expect(page.locator(".folder").first).to_be_visible(timeout=30000)
    cdp = context.new_cdp_session(page)

    def touch(kind, x, y):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y}] if kind != "touchEnd" else []})

    def centre(locator):
        box = locator.bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    # Hold a folder.
    folder = page.locator(".folder").first
    x, y = centre(folder)
    touch("touchStart", x, y)
    page.wait_for_timeout(520)
    # Android sends its own context-menu event (and selects text) while the finger is still down.
    page.evaluate("""([x, y]) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }))""", [x, y])
    page.wait_for_timeout(400)
    assert page.evaluate("document.documentElement.classList.contains('holding')"), "selection is switched off while holding"
    touch("touchEnd", x, y)
    # ...and the browser then clicks wherever the finger lifted: that must reach neither the menu's items nor what is underneath.
    page.evaluate("""([x, y]) => { const e = document.elementFromPoint(x, y); for (const t of ['mousedown', 'mouseup', 'click']) e.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y })); }""", [x, y])
    menu = page.locator(".context-menu")
    expect(menu).to_be_visible()
    page.wait_for_timeout(600)
    expect(menu).to_be_visible()
    expect(page.locator(".grid")).to_have_count(0)
    expect(page.locator("dialog[open]")).to_have_count(0)
    for sel in [".context-title", ".folder-name"]:
        us = page.evaluate("s => getComputedStyle(document.querySelector(s)).userSelect", sel)
        assert us == "none", (sel, us)
    assert page.evaluate("getSelection().toString()") == ""
    names = [i.inner_text().strip() for i in menu.get_by_role("menuitem").all()]
    assert "Open" in names and "Rename" in names and "Delete collection" in names, names
    box = menu.bounding_box()
    assert box["x"] >= 0 and box["x"] + box["width"] <= 390 and box["y"] + box["height"] <= 780, box
    expect(page.locator(".grid")).to_have_count(0)  # not opened by the press
    page.screenshot(path=str(out / "quick-1-collection.png"))
    ok(f"holding a folder opens its menu on screen: {names}")
    page.keyboard.press("Escape")
    expect(menu).to_have_count(0)

    # Scrolling does not open it.
    touch("touchStart", x, y)
    page.wait_for_timeout(100)
    touch("touchMove", x, y + 40)
    page.wait_for_timeout(700)
    touch("touchEnd", x, y + 40)
    expect(page.locator(".context-menu")).to_have_count(0)
    ok("a moving finger does not open the menu")

    # Open it, then a sticker.
    folder.click()
    tile = page.locator(".grid .tile").first
    expect(tile).to_be_visible()
    x, y = centre(tile)
    touch("touchStart", x, y)
    page.wait_for_timeout(800)
    touch("touchEnd", x, y)
    menu = page.locator(".context-menu")
    expect(menu).to_be_visible()
    expect(page.locator(".inspector")).to_have_count(0)
    page.screenshot(path=str(out / "quick-2-sticker.png"))
    focused = page.evaluate("document.activeElement.getAttribute('role')")
    assert focused == "menuitem", (focused, page.evaluate("document.activeElement.outerHTML.slice(0,200)"), page.evaluate("document.querySelector(\".context-menu\").getAttribute(\"style\")"))
    page.keyboard.press("ArrowDown")
    page.keyboard.press("ArrowUp")
    page.wait_for_timeout(700)
    menu.get_by_role("menuitem", name="Favourite").click()
    expect(page.locator(".toast")).to_contain_text("favourites")
    ok("hold a sticker: menu, focus on first item, Favourite works")

    # Right click on desktop.
    desktop = browser.new_context(viewport={"width": 1100, "height": 760})
    d = desktop.new_page()
    d.on("pageerror", lambda e: errors.append(str(e)))
    d.goto(url)
    skip_pack(d)
    d.locator(".folder").first.click()
    d.locator(".grid .tile").first.click(button="right")
    expect(d.locator(".context-menu")).to_be_visible()
    d.wait_for_timeout(500)
    d.get_by_role("menuitem", name="Delete").click()
    confirm = d.get_by_role("dialog", name="Delete this sticker?")
    expect(confirm).to_be_visible()
    expect(d.locator(".toast")).to_have_count(0)  # nothing is deleted before the answer
    confirm.get_by_role("button", name="Cancel").click()
    d.locator(".grid .tile").first.click(button="right")
    d.wait_for_timeout(500)
    d.get_by_role("menuitem", name="Delete").click()
    d.get_by_role("dialog", name="Delete this sticker?").get_by_role("button", name="Delete").click()
    expect(d.locator(".toast")).to_contain_text("Deleted")
    ok("Delete asks first: Cancel keeps it, Delete removes it (with undo toast)")
    browser.close()

assert not errors, errors
print("done")
