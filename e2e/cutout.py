"""
Checks the editor's cutout tool in a real browser, the AI subject finder included.

    pnpm build:web && python3 e2e/cutout.py
"""
import functools
import http.server
import socketserver
import threading
import time
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
shots = out / "shots"
shots.mkdir(parents=True, exist_ok=True)
(out / "samples").mkdir(parents=True, exist_ok=True)

# A soft-shaded orange ball on a blue-to-white backdrop: opaque, like a photo.
sample = out / "samples" / "Ball on backdrop.png"
image = Image.new("RGB", (480, 480))
draw = ImageDraw.Draw(image)
for y in range(480):
    draw.line((0, y, 480, y), fill=(150 + y // 8, 190 + y // 12, 235))
ball = Image.new("RGBA", (480, 480), (0, 0, 0, 0))
d = ImageDraw.Draw(ball)
d.ellipse((120, 110, 360, 350), fill=(236, 110, 30, 255))
d.ellipse((170, 150, 250, 220), fill=(255, 170, 90, 255))
image.paste(ball.filter(ImageFilter.GaussianBlur(1.2)), (0, 0), ball.filter(ImageFilter.GaussianBlur(1.2)))
image.save(sample)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []

ALPHA = """([fx, fy]) => {
  const c = document.querySelector('.stage-picture canvas');
  const x = Math.min(c.width - 1, Math.floor(fx * c.width)), y = Math.min(c.height - 1, Math.floor(fy * c.height));
  return c.getContext('2d').getImageData(x, y, 1, 1).data[3];
}"""

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True).new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)
    page.get_by_test_id("files").set_input_files(str(sample))
    expect(page.locator(".grid .tile")).to_have_count(1)
    page.wait_for_timeout(600)
    page.locator(".grid .tile").first.click()
    page.get_by_role("button", name="Edit sticker").click()
    expect(page.locator(".stage-picture canvas")).to_be_visible()
    page.wait_for_timeout(450)
    page.get_by_role("button", name="Cutout", exact=True).click()
    alpha = lambda fx, fy: page.evaluate(ALPHA, [fx, fy])
    start_over = page.get_by_role("button", name="Start over")

    assert alpha(0.03, 0.03) == 255 and alpha(0.5, 0.45) == 255
    print("ok   nothing is cut until asked")

    # --- edges
    page.get_by_role("button", name="Edges", exact=True).click()
    page.get_by_role("button", name="Clear the background").click()
    expect(start_over).to_be_visible()
    assert alpha(0.03, 0.03) == 0 and alpha(0.97, 0.97) == 0, "backdrop should be gone"
    assert alpha(0.5, 0.45) == 255, "ball should stay"
    print("ok   edges clears a plain backdrop and keeps the subject")
    page.screenshot(path=shots / "cutout-edges.png")

    page.get_by_role("button", name="Undo", exact=True).click()
    assert alpha(0.03, 0.03) == 255
    print("ok   undo puts it back")

    # --- colour tap
    page.get_by_role("button", name="Colour", exact=True).click()
    box = page.locator(".stage-picture").bounding_box()
    page.mouse.click(box["x"] + box["width"] * 0.04, box["y"] + box["height"] * 0.04)
    expect(start_over).to_be_visible()
    assert alpha(0.04, 0.04) == 0 and alpha(0.5, 0.45) == 255
    print("ok   tapping a colour removes it")

    # --- brush: erase across the ball, then bring part back
    page.get_by_role("button", name="Brush", exact=True).click()
    page.get_by_role("button", name="Erase", exact=True).click()
    page.wait_for_timeout(300)
    box = page.locator(".stage-picture").bounding_box()
    cx, cy = box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.47
    page.mouse.move(cx - 20, cy)
    page.mouse.down()
    page.mouse.move(cx + 20, cy, steps=8)
    page.mouse.up()
    assert alpha(0.5, 0.47) < 100, "brush should erase (the brush view keeps a faint ghost of what was removed)"
    page.get_by_role("button", name="Bring back").click()
    page.mouse.move(cx - 5, cy)
    page.mouse.down()
    page.mouse.move(cx + 5, cy, steps=4)
    page.mouse.up()
    assert alpha(0.5, 0.47) == 255, "brush should bring pixels back"
    print("ok   the brush erases and brings back")
    page.screenshot(path=shots / "cutout-brush.png")

    start_over.click()
    assert alpha(0.03, 0.03) == 255 and alpha(0.5, 0.47) == 255
    print("ok   start over restores the whole picture")

    # --- the AI subject finder, from a cold start
    page.get_by_role("button", name="Subject", exact=True).click()
    began = time.time()
    page.get_by_role("button", name="Find the subject").click()
    expect(start_over).to_be_visible(timeout=90_000)
    print(f"ok   subject finder ran in {time.time() - began:.1f}s")
    assert alpha(0.03, 0.03) == 0 and alpha(0.97, 0.97) == 0, "backdrop should be gone"
    assert alpha(0.5, 0.45) > 200, "ball should stay"
    page.screenshot(path=shots / "cutout-subject.png")
    print("ok   AI cutout removes the backdrop and keeps the ball")

    # --- the edge sliders, then the cutout reaches the other tools and the saved file
    page.get_by_label("Soften").fill("0.5")
    page.get_by_role("button", name="Outline", exact=True).click()
    page.get_by_role("button", name="Medium").click()
    assert alpha(0.01, 0.01) in (0, 255)
    page.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".grid .tile")).to_have_count(2, timeout=10_000)
    print("ok   the cutout carries through to a saved sticker")

    assert not errors, errors
    browser.close()
print("All checks passed.")
