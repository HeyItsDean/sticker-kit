"""
Checks of the 0.4 features in a real phone-sized browser: reordering a collection by dragging and with the keyboard,
holding a sticker to copy it, an outline for a whole collection, the list layout, and GIF settings.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/features.py
"""
import functools
import re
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
errors = []

STILLS = ["Happy blob.png", "Grumpy blob.png", "Mint mood.png", "Star struck.png"]


def names(page):
    return [t.get_attribute("title") for t in page.locator(".grid .tile").all()]


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"])
    context = browser.new_context(
        viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, permissions=["clipboard-read", "clipboard-write"]
    )
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)
    tabs = page.locator(".tabbar")

    # --- a GIF lands in the GIFs tab, stills in Stickers
    page.get_by_test_id("files").set_input_files([str(samples / "Bouncing buddy.gif")])
    expect(page.get_by_role("heading", name="GIFs")).to_be_visible()
    expect(page.locator(".grid .tile")).to_have_count(1)
    page.get_by_test_id("files").set_input_files([str(samples / n) for n in STILLS])
    expect(page.get_by_role("heading", name="Stickers")).to_be_visible()
    expect(page.locator(".grid .tile")).to_have_count(4)
    print("ok   a GIF opens the GIFs tab and stills open the Stickers tab")
    page.wait_for_timeout(500)

    # --- a collection with the four stickers, in a known order
    tabs.get_by_role("button", name="Collections").click()
    page.get_by_role("button", name="New collection").first.click()
    page.locator("input[name=name]").fill("Moods")
    page.keyboard.press("Enter")
    expect(page.get_by_role("heading", name="Moods")).to_be_visible()
    page.get_by_test_id("files").set_input_files([str(samples / n) for n in STILLS])
    expect(page.locator(".grid .tile")).to_have_count(4)
    page.wait_for_timeout(600)
    start = names(page)
    assert len(set(start)) == 4, start
    print("ok   files added inside a collection go into it, in the order added:", start)

    # --- reorder with the keyboard
    page.get_by_role("button", name="Reorder").click()
    expect(page.get_by_text("Drag a sticker where you want it")).to_be_visible()
    page.locator(".grid .tile").nth(0).focus()
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    expect(page.locator(".grid .tile").nth(2)).to_be_focused()
    moved = names(page)
    assert moved == [start[1], start[2], start[0], start[3]], moved
    print("ok   arrow keys move a sticker along the collection")

    # --- reorder by dragging the last one to the front
    last = page.locator(".grid .tile").nth(3).bounding_box()
    first = page.locator(".grid .tile").nth(0).bounding_box()
    page.mouse.move(last["x"] + last["width"] / 2, last["y"] + last["height"] / 2)
    page.mouse.down()
    page.mouse.move(first["x"] + 10, first["y"] + 10, steps=12)
    page.screenshot(path=shots / "reorder-dragging.png")
    expect(page.locator(".tile.dragging")).to_have_count(1)
    page.mouse.up()
    expect(page.locator(".tile.dragging")).to_have_count(0)
    dragged = names(page)
    assert dragged == [moved[3], moved[0], moved[1], moved[2]], dragged
    print("ok   dragging a sticker to the front puts it first")

    page.get_by_role("button", name="Done").click()
    page.reload()
    page.wait_for_timeout(500)
    tabs.get_by_role("button", name="Collections").click()
    page.locator(".folder").filter(has_text="Moods").click()
    page.wait_for_timeout(500)
    assert names(page) == dragged, (names(page), dragged)
    print("ok   the order is kept after a reload")

    # --- a collection shows its stickers in that order on the folder
    page.keyboard.press("Escape")
    cover = page.locator(".folder").filter(has_text="Moods").locator(".folder-mosaic img")
    expect(cover).to_have_count(4)
    print("ok   the folder shows four of its stickers")

    # --- long press copies, a plain tap still opens the details
    page.locator(".folder").filter(has_text="Moods").click()
    page.wait_for_timeout(300)
    tile = page.locator(".grid .tile").nth(1)
    box = tile.bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    cdp = context.new_cdp_session(page)

    def touch(kind, x, y):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y}] if kind != "touchEnd" else []})

    touch("touchStart", cx, cy)
    page.wait_for_timeout(800)
    touch("touchEnd", cx, cy)
    expect(page.get_by_role("menu")).to_be_visible()
    page.get_by_role("menuitem", name="Copy", exact=True).click()
    expect(page.locator(".toast").get_by_text("Copied")).to_be_visible()
    kinds = page.evaluate("async () => (await navigator.clipboard.read()).flatMap(i => [...i.types])")
    assert "image/png" in kinds, kinds
    expect(page.locator(".inspector")).to_have_count(0)
    print("ok   holding a sticker opens its menu, Copy copies it, and it is not opened")

    page.wait_for_timeout(500)
    touch("touchStart", cx, cy)
    page.wait_for_timeout(80)
    touch("touchEnd", cx, cy)
    expect(page.locator(".inspector")).to_be_visible()
    page.get_by_role("button", name="Close details").click()
    page.wait_for_timeout(400)
    print("ok   a quick tap still opens the details")

    # --- list layout
    page.get_by_role("button", name="Show as a list").click()
    expect(page.locator(".grid.list")).to_be_visible()
    row = page.locator(".tile.row-tile").first
    expect(row.locator(".tile-name")).to_be_visible()
    expect(row.locator(".tile-meta")).to_contain_text("KB")
    page.screenshot(path=shots / "collection-list.png")
    page.get_by_role("button", name="Show as a gallery").click()
    expect(page.locator(".grid.list")).to_have_count(0)
    print("ok   a collection can be viewed as a list or a gallery")

    # --- one outline for the whole collection
    page.get_by_role("button", name="Collection options").click()
    page.get_by_role("button", name="Outline for all stickers").click()
    sheet = page.get_by_role("dialog", name="Outline for the collection")
    expect(sheet).to_be_visible()
    page.wait_for_timeout(800)
    expect(sheet.locator(".style-samples canvas").first).to_be_visible()
    sheet.get_by_role("button", name="Double", exact=True).click()
    page.screenshot(path=shots / "collection-outline.png")
    sheet.get_by_role("button", name="Apply to 4 stickers").click()
    expect(page.locator(".toast").get_by_text("4")).to_be_visible(timeout=60_000)
    page.wait_for_timeout(500)
    page.locator(".grid .tile").first.click()
    expect(page.get_by_text("Edited. The original is kept")).to_have_count(1)
    page.get_by_role("button", name="Edit sticker").click()
    page.wait_for_timeout(600)
    page.get_by_role("button", name="Outline", exact=True).click()
    expect(page.get_by_role("button", name="Double", exact=True)).to_have_attribute("aria-pressed", "true")
    page.get_by_role("button", name="Close editor").click()
    page.wait_for_timeout(300)
    page.get_by_role("button", name="Close details").click()
    print("ok   an outline can be applied to a whole collection, and each sticker can still be changed")

    # undo for the whole batch
    page.wait_for_timeout(300)
    page.get_by_role("button", name="Collection options").click()
    page.get_by_role("button", name="Outline for all stickers").click()
    page.wait_for_timeout(500)
    page.keyboard.press("Escape")

    # --- the GIF editor: its own screen, with trim, speed, repeats and a Still tab
    tabs.get_by_role("button", name="GIFs").click()
    page.locator(".grid .tile").first.click()
    panel = page.get_by_role("complementary", name="Details for Bouncing buddy")
    expect(panel.get_by_text("GIF settings")).to_have_count(0)
    def open_details():
        panel.locator("details").evaluate("d => { d.open = true; }")

    open_details()
    assert "frames" in panel.inner_text() and "repeats forever" in panel.inner_text(), panel.inner_text()
    panel.get_by_role("button", name="Edit GIF").click()
    editor = page.get_by_role("dialog", name=re.compile("Edit GIF"))
    expect(editor.get_by_role("button", name="Save", exact=True)).to_be_disabled()
    expect(editor.get_by_role("group", name="Speed")).to_have_count(0)
    editor.get_by_role("button", name="Speed").click()
    editor.get_by_role("group", name="Speed").get_by_role("button", name="2×").click()
    editor.get_by_role("group", name="Repeats").get_by_role("button", name="Once").click()
    editor.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".toast").get_by_text("Saved")).to_be_visible()
    page.locator(".grid .tile").first.click()
    open_details()
    expect(panel.get_by_text("plays once")).to_be_visible()
    print("ok   a GIF opens in its own editor, and speed and repeats are saved")

    # trimming needs frames: start at the second frame, save, and the GIF has fewer
    open_details()
    frames_before = int(re.search(r"(\d+) frames", panel.inner_text()).group(1))
    panel.get_by_role("button", name="Edit GIF").click()
    editor.get_by_role("button", name="Trim").click()
    expect(editor.get_by_role("slider", name="Frame")).to_be_visible(timeout=10_000)
    editor.get_by_role("button", name="Pause").click()
    editor.get_by_role("slider", name="Frame").fill("1")
    expect(editor.locator(".timeline-count")).to_have_text("2 / 8")
    editor.get_by_role("button", name="Start here").click()
    editor.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".toast").get_by_text("Saved")).to_be_visible()
    page.locator(".grid .tile").first.click()
    open_details()
    frames_after = int(re.search(r"(\d+) frames", panel.inner_text()).group(1))
    assert frames_after == frames_before - 1, (frames_before, frames_after)
    print("ok   trimming the start of a GIF removes frames:", frames_before, "->", frames_after)

    # Still tab: a frame becomes a new sticker and the GIF stays
    panel.get_by_role("button", name="Edit GIF").click()
    editor.get_by_role("button", name="Still").click()
    expect(editor.get_by_role("slider", name="Frame")).to_be_visible(timeout=10_000)
    editor.get_by_role("button", name="Add frame as sticker").click()
    expect(editor.get_by_text("as a new sticker")).to_be_visible(timeout=10_000)
    editor.get_by_role("button", name="Close editor").click()
    page.get_by_role("button", name="Discard").click() if page.get_by_role("button", name="Discard").count() else None
    page.get_by_role("button", name="Close details").click()
    tabs.get_by_role("button", name="Stickers").click()
    expect(page.get_by_role("button", name=re.compile("Bouncing buddy frame"))).to_be_visible()
    print("ok   a chosen frame is added as a still sticker and the GIF stays")

    # Reset: the original comes back
    tabs.get_by_role("button", name="GIFs").click()
    page.locator(".grid .tile").first.click()
    panel.get_by_role("button", name="Edit GIF").click()
    editor.get_by_role("button", name="Reset to original").click()
    editor.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".toast").get_by_text("back to the original")).to_be_visible()
    page.locator(".grid .tile").first.click()
    open_details()
    expect(panel.get_by_text("repeats forever")).to_be_visible()
    print("ok   Reset puts the GIF back")

    # --- turning the moving sticker itself into a still one, and back
    page.get_by_role("button", name="Close details").click()
    tabs.get_by_role("button", name="GIFs").click()
    page.locator(".grid .tile").first.click()
    panel = page.get_by_role("complementary", name="Details for Bouncing buddy")
    panel.get_by_role("button", name="Edit GIF").click()
    editor.get_by_role("button", name="Still").click()
    expect(editor.get_by_role("slider", name="Frame")).to_be_visible(timeout=10_000)
    editor.get_by_role("button", name="Make this GIF still").click()
    expect(page.locator(".toast").get_by_text("still")).to_be_visible()
    expect(page.locator(".editor")).to_have_count(0)
    tabs.get_by_role("button", name="Stickers").click()
    page.get_by_role("button", name="Bouncing buddy", exact=True).click()
    open_details()
    expect(panel.get_by_text("Made still from a moving picture")).to_be_visible()
    expect(panel.get_by_role("button", name="Edit GIF")).to_have_count(0)
    expect(panel.locator(".meta")).to_contain_text("PNG")

    # the still frame can be edited like any sticker, and clearing the edit leaves it still, never moving again
    page.get_by_role("button", name="Close details").click()
    tabs.get_by_role("button", name="Stickers").click()
    page.get_by_role("button", name="Bouncing buddy", exact=True).click()
    page.get_by_role("button", name="Edit sticker").click()
    page.wait_for_timeout(600)
    page.get_by_role("button", name="Turn right").click()
    page.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".editor")).to_have_count(0)
    page.get_by_role("button", name="Bouncing buddy", exact=True).click()
    page.get_by_role("button", name="Edit sticker").click()
    page.wait_for_timeout(600)
    page.get_by_role("button", name="Reset to original").click()
    page.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".editor")).to_have_count(0)
    page.get_by_role("button", name="Bouncing buddy", exact=True).click()
    panel = page.get_by_role("complementary", name="Details for Bouncing buddy")
    open_details()
    expect(panel.locator(".meta")).to_contain_text("PNG")
    expect(panel.get_by_text("Made still from a moving picture")).to_be_visible()
    page.get_by_role("button", name="Close details").click()
    tabs.get_by_role("button", name="GIFs").click()
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    tabs.get_by_role("button", name="Stickers").click()
    page.get_by_role("button", name="Bouncing buddy", exact=True).click()
    open_details()
    page.get_by_role("button", name="Bring the animation back").click()
    expect(page.locator(".toast").get_by_text("back to the original")).to_be_visible()
    page.get_by_role("button", name="Close details").click()
    tabs.get_by_role("button", name="GIFs").click()
    expect(page.locator(".grid .tile")).to_have_count(1)
    print("ok   a moving sticker can be made still in place, and its animation brought back")

    # --- moving stickers in a collection: tag, search, select, and the collection menu
    tabs.get_by_role("button", name="Collections").click()
    page.get_by_role("button", name="New").click()
    page.locator("input[name=name]").fill("Mixed")
    page.keyboard.press("Enter")
    expect(page.get_by_role("heading", name="Mixed")).to_be_visible()
    page.get_by_test_id("files").set_input_files(
        [str(samples / "Bouncing buddy.gif"), str(samples / "Mint mood.png"), str(samples / "Star struck.png")]
    )
    expect(page.locator(".grid .tile")).to_have_count(3)
    page.wait_for_timeout(500)
    expect(page.locator(".grid .badge")).to_have_count(0)
    search = page.get_by_role("searchbox", name="Search stickers")

    def moving():
        """How many tiles the search 'moving' finds: the label is gone from the screen, the search is not."""
        search.fill("moving")
        page.wait_for_timeout(300)
        found = page.locator(".grid .tile").count()
        search.fill("")
        page.wait_for_timeout(200)
        return found
    search.fill("moving")
    expect(page.locator(".grid .tile")).to_have_count(1)
    search.fill("")
    expect(page.locator(".grid .tile")).to_have_count(3)
    print("ok   no sticker carries a Moving label, but searching for moving still finds the GIF")

    page.get_by_role("button", name="Select").click()
    page.get_by_role("button", name="Mint mood", exact=True).click()
    expect(page.get_by_role("button", name="Make still")).to_have_count(0)
    page.get_by_role("button", name="Bouncing buddy", exact=True).click()
    page.get_by_role("button", name="Make still").click()
    expect(page.locator(".toast").get_by_text("Made 1 sticker still")).to_be_visible()
    assert moving() == 0
    page.get_by_role("button", name="Undo").click()
    page.wait_for_timeout(300)
    assert moving() == 1
    print("ok   selected moving stickers are made still, and Undo brings the animation back")

    page.get_by_role("button", name="Collection options").click()
    page.get_by_role("button", name="Make 1 moving sticker still").click()
    page.wait_for_timeout(3000)
    assert moving() == 0
    page.get_by_role("button", name="Collection options").click()
    expect(page.get_by_role("button", name=re.compile("Make .* still"))).to_have_count(0)
    page.keyboard.press("Escape")
    print("ok   a whole collection can be made still from its menu")

    # undo it so the GIF checks below still have a GIF to work on
    page.get_by_role("button", name="Undo").click()
    page.wait_for_timeout(300)

    # --- GIFs cannot be copied by a browser, and say so
    tabs.get_by_role("button", name="GIFs").click()
    expect(page.locator(".grid .tile")).to_have_count(1)
    page.wait_for_timeout(500)
    box = page.locator(".grid .tile").first.bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    touch("touchStart", cx, cy)
    page.wait_for_timeout(800)
    touch("touchEnd", cx, cy)
    expect(page.locator(".toast").get_by_text("can’t copy a moving picture")).to_be_visible()
    print("ok   holding a GIF in a browser explains why it cannot be copied")

    assert not errors, errors
    browser.close()
server.shutdown()
print("All checks passed.")
