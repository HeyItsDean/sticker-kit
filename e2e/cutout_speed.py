"""
How long the Subject finder takes per model, on this machine and with the CPU slowed 4x (a rough mid-range phone).
Models are fetched first (not timed), so this is the run time people feel after the one-off download.

    pnpm build:web && python3 e2e/cutout_speed.py
"""
import functools, http.server, socketserver, threading, time, re
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
(out / "samples").mkdir(parents=True, exist_ok=True)
sample = out / "samples" / "Speed ball.png"
img = Image.new("RGB", (1600, 1200))
d = ImageDraw.Draw(img)
for y in range(1200):
    d.line((0, y, 1600, y), fill=(150 + y // 14, 190 + y // 20, 235))
d.ellipse((400, 300, 1200, 1000), fill=(236, 110, 30))
img = img.filter(ImageFilter.GaussianBlur(1.5))
img.save(sample)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium")
    for slow in (1, 4):
        ctx = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True)
        page = ctx.new_page(); page.set_default_timeout(600_000)
        cdp = ctx.new_cdp_session(page)
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": slow})
        page.goto(url)
        page.get_by_test_id("files").set_input_files(str(sample))
        expect(page.locator(".grid .tile")).to_have_count(1)
        page.get_by_role("status").get_by_role("button", name="Cut out").click()
        expect(page.locator(".stage-picture canvas")).to_be_visible()
        page.get_by_role("button", name="Subject", exact=True).click()
        start_over = page.get_by_role("button", name="Start over")
        for model in ("Fast", "Balanced", "Detailed"):
            page.get_by_role("button", name=model, exact=True).click()
            page.get_by_role("button", name=re.compile("Download|Find the subject")).click()
            expect(start_over).to_be_visible(timeout=600_000)  # first run: download + load + run
            start_over.click()
            began = time.time()
            page.get_by_role("button", name=re.compile("Find the subject")).click()
            expect(start_over).to_be_visible(timeout=600_000)
            print(f"cpu x{slow}  {model:9s} warm run {time.time() - began:5.1f}s", flush=True)
        ctx.close()
    browser.close()
