"""
Phase 2 in a real phone-sized browser: the Compress tab's estimate, quality line, near-lossless and AVIF, and that the screen
stays responsive while a moving picture is squeezed.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/phase2.py
"""
import functools
import http.server
import re
import shutil
import socketserver
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
samples = root / "e2e" / "out" / "samples"
fixtures = root / "packages" / "app" / "test" / "fixtures"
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
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"]) if Path("/opt/pw-browsers/chromium").exists() else p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)

    def tile(name):
        return page.locator(f'.grid .tile[aria-label="{name}"], .grid [aria-label="{name}"]').first

    # ---- a still: quality line, near-lossless, AVIF
    page.get_by_test_id("files").set_input_files([str(samples / "Happy blob.png")])
    page.wait_for_timeout(800)
    tile("Happy blob").click()
    page.get_by_role("complementary").get_by_role("button", name="Edit sticker").click()
    editor = page.get_by_role("dialog", name=re.compile("Edit"))
    editor.get_by_role("button", name="Compress").click()
    readout = editor.locator(".compress-readout")
    expect(readout.locator("strong.busy")).to_have_count(0, timeout=60_000)
    expect(readout.locator(".compress-saved")).to_be_visible(timeout=30_000)
    text = " ".join(readout.inner_text().split())
    print("ok   still readout:", text)
    assert re.search(r"Identical|Looks the same|Very close|Good|similarity", text), text
    page.screenshot(path=str(shots / "phase2-1-still.png"))

    editor.locator("details.shrink-more summary").click()
    editor.get_by_role("group", name="WebP pictures").get_by_role("button", name="Near-lossless").click()
    expect(editor.get_by_text("Closeness to the original")).to_be_visible()
    expect(readout.locator("strong.busy")).to_have_count(0, timeout=60_000)
    print("ok   near-lossless:", " ".join(readout.inner_text().split()))
    page.screenshot(path=str(shots / "phase2-2-near.png"))

    editor.get_by_role("button", name="Make an AVIF copy").click()
    expect(editor.get_by_role("button", name="Download .avif")).to_be_visible(timeout=120_000)
    with page.expect_download() as d:
        editor.get_by_role("button", name="Download .avif").click()
    name = d.value.suggested_filename
    data = Path(d.value.path()).read_bytes()
    assert name.endswith(".avif") and data[4:12] == b"ftypavif", (name, data[:16])
    print(f"ok   AVIF downloaded: {name}, {len(data)} bytes")
    page.screenshot(path=str(shots / "phase2-3-avif.png"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    if page.get_by_role("button", name=re.compile("Discard|Leave")).count():
        page.get_by_role("button", name=re.compile("Discard|Leave")).first.click()

    # ---- a moving picture: estimate first, and the screen keeps up while it is squeezed
    work = Path(tempfile.mkdtemp())
    shutil.copy(fixtures / "photo.gif", work / "Photo gif.gif")
    page.get_by_role("button", name="Stickers").first.click() if page.get_by_role("button", name="Stickers").count() else None
    page.get_by_test_id("files").set_input_files([str(work / "Photo gif.gif")])
    page.wait_for_timeout(800)
    tile("Photo gif").click()
    page.get_by_role("complementary").get_by_role("button", name=re.compile("Edit (GIF|animation)")).click()
    editor = page.get_by_role("dialog", name=re.compile("Edit (WebP|GIF)"))
    expect(editor.get_by_role("heading", name=re.compile("Edit (WebP|GIF)"))).to_be_visible(timeout=15_000)
    page.evaluate(
        """() => { window.__gaps = []; let last = performance.now();
          const tick = () => { const now = performance.now(); window.__gaps.push(now - last); last = now; requestAnimationFrame(tick); };
          requestAnimationFrame(tick); }"""
    )
    editor.get_by_role("button", name="Compress").click()
    editor.get_by_role("group", name="Save as").get_by_role("button", name="WebP").click()
    seen_estimate = False
    for _ in range(300):
        t = " ".join(readout.inner_text().split()) if readout.count() else ""
        if "about" in t:
            seen_estimate = True
        if not editor.locator("strong.busy").count() and "smaller" in t:
            break
        page.wait_for_timeout(100)
    editor_readout = " ".join(editor.locator(".compress-readout").inner_text().split())
    print("ok   moving readout:", editor_readout, "| early estimate seen:", seen_estimate)
    page.screenshot(path=str(shots / "phase2-4-moving.png"))
    gaps = page.evaluate("() => window.__gaps")
    worst = max(gaps)
    print(f"ok   main thread: {len(gaps)} frames, worst gap {worst:.0f} ms, over 200 ms: {sum(1 for g in gaps if g > 200)}")
    assert worst < 400, worst
    browser.close()

real = [e for e in errors if "favicon" not in e]
print("page errors:", real or "none")
assert not real
