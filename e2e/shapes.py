"""
The Shape tool in a real phone-sized browser: pick shapes from each category, adjust, border, save, and the same in the GIF editor.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/shapes.py
"""
import functools
import http.server
import re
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
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)
    page.get_by_test_id("files").set_input_files([str(samples / "Big sunset.jpg"), str(samples / "Bouncing buddy.gif")])
    expect(page.locator(".grid .tile")).to_have_count(1)

    # --- a still picture
    page.locator(".grid .tile").first.click()
    page.get_by_role("button", name="Edit sticker").click()
    page.wait_for_timeout(700)
    tools = page.get_by_role("navigation", name="Editing tools")
    tools.get_by_role("button", name="Reshape").click()
    page.get_by_role("group", name="Reshape options").get_by_role("button", name="Shape", exact=True).click()
    page.screenshot(path=shots / "shape-1-picker.png")
    shapes = page.get_by_role("group", name="Shapes")
    page.get_by_role("group", name="Kind of shape").get_by_role("button", name="Fun").click()
    shapes.get_by_role("button", name="Heart").click()
    page.wait_for_timeout(300)
    page.screenshot(path=shots / "shape-2-heart.png")
    page.get_by_role("group", name="Kind of shape").get_by_role("button", name="Stamps").click()
    shapes.get_by_role("button", name="Postage").click()
    page.wait_for_timeout(300)
    page.screenshot(path=shots / "shape-3-postage.png")
    page.get_by_role("group", name="Reshape options").get_by_role("button", name="Adjust").click()
    page.get_by_label("Teeth").fill("20")
    page.get_by_label("Turn").fill("8")
    page.wait_for_timeout(300)
    page.screenshot(path=shots / "shape-4-adjust.png")
    page.get_by_role("group", name="Reshape options").get_by_role("button", name="Border").click()
    page.screenshot(path=shots / "shape-5-border.png")
    page.get_by_role("group", name="Reshape options").get_by_role("button", name="Shape", exact=True).click()
    page.get_by_role("group", name="Kind of shape").get_by_role("button", name="Frames").click()
    shapes.get_by_role("button", name="Gallery").click()
    page.wait_for_timeout(300)
    page.screenshot(path=shots / "shape-6-gallery.png")
    tools.get_by_role("button", name="Outline").click()
    page.get_by_role("group", name="Thickness").get_by_role("button", name="Medium").click()
    page.wait_for_timeout(300)
    page.screenshot(path=shots / "shape-7-with-outline.png")
    page.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".toast").get_by_text("Saved")).to_be_visible(timeout=20_000)
    print("ok   a shape, border and outline saved on a still picture")
    page.wait_for_timeout(600)
    page.locator(".grid .tile").first.click()
    page.get_by_role("button", name="Edit sticker").click()
    page.wait_for_timeout(700)
    tools.get_by_role("button", name="Reshape").click()
    page.get_by_role("group", name="Reshape options").get_by_role("button", name="Shape", exact=True).click()
    expect(page.get_by_role("group", name="Shapes").get_by_role("button", name="Gallery")).to_have_attribute("aria-pressed", "true")
    print("ok   the shape is still there when the sticker is edited again")
    page.get_by_role("button", name="Close editor").click()
    page.wait_for_timeout(300)

    # --- a GIF
    page.get_by_role("button", name="Close details").click()
    page.get_by_role("button", name="GIFs").first.click()
    page.locator(".grid .tile").first.click()
    page.get_by_role("button", name="Edit GIF").click()
    page.wait_for_timeout(700)
    editor = page.get_by_role("dialog", name=re.compile("Edit GIF"))
    editor.get_by_role("button", name="Reshape").click()
    editor.get_by_role("group", name="Reshape options").get_by_role("button", name="Shape", exact=True).click()
    editor.get_by_role("group", name="Kind of shape").get_by_role("button", name="Fun").click()
    editor.get_by_role("group", name="Shapes").get_by_role("button", name="Star").click()
    page.wait_for_timeout(400)
    page.screenshot(path=shots / "shape-8-gif.png")
    editor.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".toast").get_by_text("Saved")).to_be_visible(timeout=30_000)
    print("ok   a shape saved on a GIF")
    print("PAGE ERRORS:", errors)
    browser.close()
