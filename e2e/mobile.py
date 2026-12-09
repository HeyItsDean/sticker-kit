"""
Phone-sized checks of the tab bar, the sheets and the editor, in a real browser.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/mobile.py
"""
import functools
import re
import http.server
import socketserver
import struct
import threading
import zlib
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


def png_size(data: bytes):
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    return struct.unpack(">II", data[16:24])


with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)
    page.get_by_test_id("files").set_input_files([str(samples / "Happy blob.png"), str(samples / "Spiky star.png")] if (samples / "Spiky star.png").exists() else [str(f) for f in sorted(samples.glob("*.png"))[:2]])
    expect(page.locator(".grid .tile")).to_have_count(2)
    page.wait_for_timeout(700)

    # --- tab bar
    tabs = page.locator(".tabbar")
    expect(tabs).to_be_visible()
    box = tabs.bounding_box()
    assert abs(box["y"] + box["height"] - 780) < 1, box
    assert box["height"] >= 56, box
    for name in ["Stickers", "GIFs", "Favourites", "Collections", "More"]:
        b = tabs.get_by_role("button", name=name).bounding_box()
        assert b["height"] >= 44 and b["width"] >= 44, (name, b)
    expect(tabs.get_by_role("button", name="Stickers")).to_have_attribute("aria-current", "true")
    print("ok   tab bar sits at the bottom with big targets")

    order = [b.inner_text().strip() for b in tabs.get_by_role("button").all()]
    assert order == ["Stickers", "GIFs", "Favourites", "Collections", "More"], order
    tabs.get_by_role("button", name="GIFs").click()
    expect(page.get_by_role("heading", name="GIFs")).to_be_visible()
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    tabs.get_by_role("button", name="Stickers").click()
    expect(page.locator(".grid .tile")).to_have_count(2)
    print("ok   tabs switch views")

    # --- collections as folders
    tabs.get_by_role("button", name="Collections").click()
    expect(page.get_by_role("heading", name="Collections")).to_be_visible()
    expect(page.get_by_text("No collections yet")).to_be_visible()
    page.get_by_role("button", name="New collection").click()
    page.locator("input[name=name]").fill("Reactions")
    page.keyboard.press("Enter")
    expect(page.get_by_role("heading", name="Reactions")).to_be_visible()
    expect(tabs.get_by_role("button", name="Collections")).to_have_attribute("aria-current", "true")
    print("ok   a collection is made from the Collections tab and opens")

    # put both stickers in it from the Stickers tab
    tabs.get_by_role("button", name="Stickers").click()
    page.get_by_role("button", name="Select").click()
    page.locator(".grid .tile").nth(0).click()
    page.locator(".grid .tile").nth(1).click()
    page.get_by_role("button", name="Add to collection").click()
    page.get_by_label("Reactions").check()
    page.get_by_role("button", name="Add", exact=True).click()
    page.wait_for_timeout(300)

    tabs.get_by_role("button", name="Collections").click()
    folder = page.locator(".folder").filter(has_text="Reactions")
    expect(folder).to_be_visible()
    expect(folder).to_contain_text("2 stickers")
    expect(folder.locator(".folder-mosaic img")).to_have_count(2)
    page.screenshot(path=shots / "mobile-folders.png")
    print("ok   each collection shows as a folder with its stickers in it")

    page.get_by_role("button", name="Show as a list").click()
    expect(page.locator(".folders.list")).to_be_visible()
    page.reload()
    page.wait_for_timeout(500)
    tabs.get_by_role("button", name="Collections").click()
    expect(page.locator(".folders.list")).to_be_visible()
    page.get_by_role("button", name="Show as a gallery").click()
    expect(page.locator(".folders.list")).to_have_count(0)
    print("ok   list and gallery layouts switch, and the choice is kept")

    page.locator(".folder").filter(has_text="Reactions").click()
    expect(page.get_by_role("heading", name="Reactions")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.get_by_role("heading", name="Collections")).to_be_visible()
    print("ok   Escape goes from a collection back to the folders")

    tabs.get_by_role("button", name="Stickers").click()
    tabs.get_by_role("button", name="More").click()
    more = page.get_by_role("dialog", name="More")
    expect(more.get_by_role("button", name="Back up library")).to_be_visible()
    page.screenshot(path=shots / "mobile-more.png")
    more.get_by_role("button", name="About and updates").click()
    expect(page.get_by_role("dialog", name="About Sticker Kit")).to_be_visible()
    page.keyboard.press("Escape")
    print("ok   More opens the menu and About")

    # --- inspector, then editor
    def open_editor(index=0):
        page.locator(".grid .tile").nth(index).click()
        page.get_by_role("button", name="Edit sticker").click()
        expect(page.locator(".editor")).to_be_visible()
        expect(page.locator(".stage-picture canvas")).to_be_visible()
        page.wait_for_timeout(450)

    open_editor(0)
    picture = page.locator(".stage-picture").bounding_box()
    assert picture["x"] >= 0 and picture["x"] + picture["width"] <= 390.5, picture
    assert picture["y"] + picture["height"] <= 780, picture
    save = page.get_by_role("button", name="Save", exact=True)
    expect(save).to_be_disabled()
    print("ok   editor opens full screen, picture fits, Save waits for a change")

    # crop: a square shape, then drag a corner in
    page.get_by_role("button", name="Square").click()
    crop = page.locator(".crop-box").bounding_box()
    assert abs(crop["width"] - crop["height"]) < 2, crop
    handle = page.locator(".crop-handle.se").bounding_box()
    hx, hy = handle["x"] + handle["width"] - 8, handle["y"] + handle["height"] - 8
    page.mouse.move(hx, hy)
    page.mouse.down()
    page.mouse.move(hx - 70, hy - 70, steps=6)
    page.mouse.up()
    smaller = page.locator(".crop-box").bounding_box()
    assert smaller["width"] < crop["width"] - 40, (crop, smaller)
    assert abs(smaller["width"] - smaller["height"]) < 2, smaller
    expect(save).to_be_enabled()
    print("ok   crop keeps its shape while a corner is dragged")

    page.screenshot(path=shots / "mobile-editor-crop.png")

    # turn, text, outline, size
    page.get_by_role("button", name="Turn", exact=True).click()
    page.get_by_role("button", name="Turn right").click()
    page.get_by_role("button", name="Text", exact=True).click()
    page.get_by_label("Words on the sticker").fill("Hi!")
    page.get_by_role("group", name="Text colour").get_by_role("button", name="Yellow").click()
    page.get_by_role("button", name="Outline", exact=True).click()
    page.get_by_role("button", name="Medium").click()
    page.get_by_role("button", name="Size", exact=True).click()
    page.get_by_role("button", name="256 px").click()
    page.wait_for_timeout(300)
    page.screenshot(path=shots / "mobile-editor-result.png")
    print("ok   turn, text, outline and size tools respond")

    # drag the text
    page.get_by_role("button", name="Text", exact=True).click()
    surface = page.locator(".text-drag").bounding_box()
    page.mouse.move(surface["x"] + surface["width"] / 2, surface["y"] + surface["height"] * 0.8)
    page.mouse.down()
    page.mouse.move(surface["x"] + surface["width"] / 2, surface["y"] + surface["height"] * 0.3, steps=5)
    page.mouse.up()

    save.click()
    expect(page.locator(".editor")).to_have_count(0)
    expect(page.locator(".toast").get_by_text("The original is kept")).to_be_visible()
    expect(page.locator(".grid .tile")).to_have_count(2)
    print("ok   saving edits the sticker in place and keeps the original")

    # the saved sticker is a PNG no bigger than 256 px on its longest side
    page.locator(".grid .tile").nth(0).click()
    meta = page.locator(".inspector .meta").inner_text()
    width, height = [int(x) for x in meta.split(" PNG")[0].replace("×", " ").split()]
    assert max(width, height) <= 256 and "PNG" in meta, meta
    expect(page.get_by_text("Edited. The original is kept")).to_be_visible()
    print("ok   the saved sticker is a PNG within the size limit:", meta.strip())
    page.get_by_role("button", name="Close details").click()
    page.wait_for_timeout(300)

    # leaving with changes asks first
    open_editor(1)
    page.get_by_role("button", name="Turn", exact=True).click()
    page.get_by_role("button", name="Turn left").click()
    page.get_by_role("button", name="Close editor").click()
    expect(page.get_by_text("Throw away your changes?")).to_be_visible()
    page.get_by_role("button", name="Keep editing").click()
    expect(page.locator(".editor")).to_be_visible()
    page.get_by_role("button", name="Close editor").click()
    page.get_by_role("button", name="Discard").click()
    expect(page.locator(".editor")).to_have_count(0)
    expect(page.locator(".grid .tile")).to_have_count(2)
    print("ok   closing with changes asks, and discarding leaves the library alone")

    # the edit can be changed again later: reopen it, it starts from the saved edit, and put the original back
    expect(page.locator(".inspector")).to_be_visible()
    page.get_by_role("button", name="Close details").click()
    expect(page.locator(".inspector")).to_have_count(0)
    page.locator(".grid .tile").nth(0).click()
    page.get_by_role("button", name="Edit sticker").click()
    page.wait_for_timeout(450)
    expect(page.get_by_role("button", name="Save", exact=True)).to_be_disabled()
    page.get_by_role("button", name="Outline", exact=True).click()
    page.get_by_role("button", name="None").click()
    expect(page.get_by_role("button", name="Save", exact=True)).to_be_enabled()
    page.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".toast").get_by_text("The original is kept")).to_be_visible()
    print("ok   a saved edit reopens and can be changed, for example removing its outline")

    page.locator(".grid .tile").nth(0).click()
    page.get_by_role("button", name="Put the original back").click()
    expect(page.get_by_text("is back to the original")).to_be_visible()
    expect(page.get_by_text("Edited. The original is kept")).to_have_count(0)
    page.get_by_role("button", name="Undo").click()
    page.wait_for_timeout(300)
    expect(page.get_by_text("Edited. The original is kept")).to_be_visible()
    page.get_by_role("button", name="Close details").click()
    print("ok   the original can be put back, and Undo restores the edit")

    # the editor is usable on the narrowest screens
    page.set_viewport_size({"width": 320, "height": 560})
    page.locator(".grid .tile").nth(0).click()
    page.get_by_role("button", name="Edit sticker").click()
    page.wait_for_timeout(450)
    for name in ["Cutout", "Crop", "Turn", "Text", "Outline", "Size"]:
        b = page.locator(".editor-tools").get_by_role("button", name=name).bounding_box()
        assert b["x"] >= 0 and b["x"] + b["width"] <= 320.5 and b["height"] >= 44, (name, b)
    picture = page.locator(".stage-picture").bounding_box()
    assert picture["height"] > 100 and picture["x"] + picture["width"] <= 320.5, picture
    page.screenshot(path=shots / "mobile-editor-320.png")
    print("ok   the editor fits at 320 px wide and 560 px tall")

    assert not errors, errors
    browser.close()
print("All checks passed.")
