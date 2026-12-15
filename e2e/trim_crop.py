"""
Two-handle trim, live crop and Before/After size, in a real phone-size browser (GIF editor and video editor).

    pnpm build:web && /tmp/venv/bin/python e2e/trim_crop.py
"""
import functools, http.server, socketserver, subprocess, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
out.mkdir(parents=True, exist_ok=True)
fixtures = root / "packages" / "core" / "test" / "fixtures"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=200x120:rate=10:duration=3", str(out / "spin.gif")], check=True)
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x192:rate=15:duration=4", "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:v", "libvpx-vp9", "-b:v", "300k", "-c:a", "libopus", "-shortest", str(out / "clip.webm")], check=True)
socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []
ok = lambda m: print("ok  ", m)


def drag(page, handle, to_share):
    """Slides a trim handle to a share (0..1) of its track."""
    box = handle.bounding_box()
    track = page.locator(".range-scrubber").bounding_box()
    x0, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(x0, y)
    page.mouse.down()
    page.mouse.move(track["x"] + track["width"] * to_share, y, steps=6)
    page.mouse.up()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox", "--autoplay-policy=no-user-gesture-required"])
    page = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, device_scale_factor=2).new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)
    page.get_by_role("button", name="Skip all").click(timeout=30000)
    page.get_by_role("button", name="Done", exact=True).click(timeout=30000)
    page.wait_for_timeout(800)
    page.get_by_test_id("files").set_input_files([str(out / "spin.gif"), str(out / "clip.webm")])
    page.get_by_text("Add to which collection?").wait_for(timeout=60000)
    page.locator(".sheet button", has_text="Starter stickers").first.click()
    page.wait_for_timeout(2500)
    page.screenshot(path=str(out / "tc-0b.png"))
    page.wait_for_timeout(3000)
    page.screenshot(path=str(out / "tc-0b.png"))
    page.locator("button:visible", has_text="Starter stickers").first.click()
    page.wait_for_timeout(1500)
    page.screenshot(path=str(out / "tc-0c.png"))

    # ---------- GIF
    page.locator('.grid .tile[aria-label^="spin"]').click()
    page.get_by_role("button", name=__import__("re").compile("Edit")).first.click()
    dialog = page.get_by_role("dialog", name=__import__("re").compile("Edit (GIF|WebP)"))
    expect(dialog).to_be_visible(timeout=20000)
    page.wait_for_timeout(800)
    page.screenshot(path=str(out / "tc-1-gif-trim.png"))
    end = page.get_by_role("slider", name="End of the part to keep")
    start = page.get_by_role("slider", name="Start of the part to keep")
    n = int(end.get_attribute("aria-valuemax")) + 1
    drag(page, end, 0.5)
    drag(page, start, 0.2)
    a, b = int(start.get_attribute("aria-valuenow")), int(end.get_attribute("aria-valuenow"))
    assert 0 < a < b < n - 1, (a, b, n)
    ok(f"two handles slid: frames {a + 1} to {b + 1} of {n}")
    page.get_by_role("button", name="Apply trim").click()
    expect(page.get_by_text("The other tools use only this part")).to_be_visible()
    page.get_by_role("button", name="Still").click()
    frame = page.locator('.timeline input[aria-label="Frame"]')
    assert int(frame.get_attribute("max")) - int(frame.get_attribute("min")) == b - a, "still slider should cover only the kept part"
    ok("after Apply the other tools only see the trimmed part")
    # live crop
    page.get_by_role("button", name="Reshape").click()
    c1 = page.locator(".stage canvas").evaluate("c => c.toDataURL().length")
    box = page.locator(".crop-box").bounding_box()
    page.mouse.move(box["x"] + 4, box["y"] + 4)
    page.mouse.down()
    heads = set()
    for i in range(8):
        page.mouse.move(box["x"] + 20 + i * 6, box["y"] + 20 + i * 6)
        heads.add(page.locator(".stage canvas").evaluate("c => c.toDataURL()"))
        page.wait_for_timeout(150)
    page.mouse.up()
    assert len(heads) > 2, "the picture should keep moving while the crop is dragged"
    ok(f"GIF kept playing while cropping ({len(heads)} different frames seen)")
    page.screenshot(path=str(out / "tc-2-gif-crop.png"))
    page.get_by_role("button", name="Size").click()
    page.get_by_role("button", name="256 px").click()
    expect(page.get_by_role("button", name="After")).to_be_enabled(timeout=60000)
    page.screenshot(path=str(out / "tc-3-gif-size.png"))
    ok("Size shows before and after with sizes")
    page.keyboard.press("Escape")
    page.get_by_role("button", name="Discard").click()

    page.wait_for_timeout(1200)
    page.locator("button[aria-label^=Close]:visible").first.click()
    page.wait_for_timeout(800)
    # ---------- Video
    page.locator('.grid .tile[aria-label^="clip"]').click()
    page.get_by_role("button", name=__import__("re").compile("Edit")).first.click()
    expect(page.get_by_role("dialog", name="Edit video clip")).to_be_visible(timeout=20000)
    page.get_by_role("button", name="Trim").click()
    page.wait_for_timeout(500)
    page.screenshot(path=str(out / "tc-4-video-trim.png"))
    end = page.get_by_role("slider", name="End of the part to keep")
    drag(page, end, 0.5)
    start = page.get_by_role("slider", name="Start of the part to keep")
    drag(page, start, 0.25)
    page.get_by_role("button", name="Apply trim").click()
    ok("video trim applied: " + page.locator(".timeline-count").inner_text())
    page.get_by_role("button", name="Crop").click()
    page.get_by_role("button", name="Pause").or_(page.get_by_role("button", name="Play")).first.click()
    page.wait_for_timeout(300)
    v = page.locator(".editor video")
    t0 = v.evaluate("e => e.currentTime")
    box = page.locator(".crop-box").bounding_box()
    page.mouse.move(box["x"] + box["width"] - 3, box["y"] + box["height"] - 3)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=8)
    page.wait_for_timeout(700)
    paused = v.evaluate("e => e.paused")
    t1 = v.evaluate("e => e.currentTime")
    page.mouse.up()
    assert not paused and t1 != t0, (paused, t0, t1)
    ok(f"video kept playing while cropping ({t0:.2f} -> {t1:.2f} s)")
    page.screenshot(path=str(out / "tc-5-video-crop.png"))
    page.get_by_role("button", name="Size").click()
    page.get_by_role("button", name="Small", exact=True).click()
    expect(page.get_by_role("button", name="After")).to_be_enabled(timeout=120000)
    page.get_by_role("button", name="After").click()
    page.wait_for_timeout(800)
    page.screenshot(path=str(out / "tc-6-video-size-after.png"))
    ok("video Size: " + page.locator(".compress-numbers").inner_text().replace("\n", " "))
    page.get_by_role("button", name="Save", exact=True).click()
    expect(page.get_by_role("dialog", name="Edit video clip")).to_have_count(0, timeout=120000)
    ok("saved")
    browser.close()

for e in errors:
    print("console error:", e)
assert not errors
