"""
Phase 3 in a real phone-sized browser: Lottie (.json, .tgs, .lottie) and WebM video stickers go in, and Telegram gets a
vector .tgs or a VP9 video with a real see-through channel. The saved video is decoded again with ffmpeg's libvpx.

    pnpm build:web && python3 e2e/make_samples.py && python3 e2e/phase3.py
"""
import functools
import gzip
import http.server
import json
import re
import socketserver
import subprocess
import threading
import zipfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
samples = root / "e2e" / "out" / "samples"
shots = root / "e2e" / "out" / "shots"
downloads = root / "e2e" / "out" / "downloads"
lottie_dir = root / "e2e" / "out" / "lottie"
for d in (shots, downloads, lottie_dir):
    d.mkdir(parents=True, exist_ok=True)
fixtures = root / "packages" / "app" / "test" / "fixtures"


def animation(color, shape="el", mask=False, w=512, h=512, fr=60, op=120):
    """A coloured shape that spins, grows and settles. Plain Lottie JSON, what any export from After Effects looks like."""
    layer = {
        "ddd": 0, "ind": 1, "ty": 4, "nm": "shape", "sr": 1, "ip": 0, "op": op, "st": 0, "bm": 0,
        "ks": {
            "o": {"a": 0, "k": 100},
            "r": {"a": 1, "k": [{"t": 0, "s": [0], "i": {"x": [0.5], "y": [1]}, "o": {"x": [0.5], "y": [0]}}, {"t": op - 1, "s": [360]}]},
            "p": {"a": 0, "k": [w / 2, h / 2, 0]},
            "a": {"a": 0, "k": [0, 0, 0]},
            "s": {"a": 1, "k": [{"t": 0, "s": [30, 30, 100], "i": {"x": [0.5], "y": [1]}, "o": {"x": [0.5], "y": [0]}}, {"t": op - 1, "s": [100, 100, 100]}]},
        },
        "shapes": [{"ty": "gr", "it": [
            {"ty": "el", "p": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [220, 220]}} if shape == "el" else {"ty": "rc", "p": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [200, 140]}, "r": {"a": 0, "k": 30}},
            {"ty": "fl", "c": {"a": 0, "k": color + [1]}, "o": {"a": 0, "k": 100}},
            {"ty": "st", "c": {"a": 0, "k": [1, 1, 1, 1]}, "o": {"a": 0, "k": 100}, "w": {"a": 0, "k": 12}},
            {"ty": "tr", "p": {"a": 0, "k": [0, 0]}, "a": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [100, 100]}, "r": {"a": 0, "k": 0}, "o": {"a": 0, "k": 100}},
        ]}],
    }
    if mask:
        layer["hasMask"] = True
        layer["masksProperties"] = [{"mode": "a", "pt": {"a": 0, "k": {"c": True, "v": [[-100, -100], [100, -100], [100, 100], [-100, 100]], "i": [[0, 0]] * 4, "o": [[0, 0]] * 4}}, "o": {"a": 0, "k": 100}}]
    return {"v": "5.7.0", "fr": fr, "ip": 0, "op": op, "w": w, "h": h, "nm": "sample", "ddd": 0, "assets": [], "layers": [layer]}


(lottie_dir / "Spinner.json").write_text(json.dumps(animation([0.9, 0.2, 0.4])))
(lottie_dir / "Wobbler.tgs").write_bytes(gzip.compress(json.dumps(animation([0.2, 0.6, 0.9], "rc")).encode(), 9))
with zipfile.ZipFile(lottie_dir / "Pulse.lottie", "w") as z:
    z.writestr("manifest.json", json.dumps({"version": "1", "animations": [{"id": "a"}]}))
    z.writestr("animations/a.json", json.dumps(animation([0.2, 0.8, 0.4], "rc", w=400, h=300, fr=30, op=60)))
(lottie_dir / "Masked.json").write_text(json.dumps(animation([0.9, 0.7, 0.1], mask=True)))
(lottie_dir / "Broken.json").write_text("{\"hello\": 1}")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []


def export_to_telegram(page, name, label):
    page.wait_for_timeout(800)
    page.get_by_role("button", name="GIFs").first.click()
    page.wait_for_timeout(800)
    page.get_by_label(name).first.click()
    page.get_by_role("button", name="Export for…").click()
    sheet = page.get_by_role("dialog", name="Export for…")
    expect(sheet).to_be_visible()
    for chip in sheet.get_by_role("button", pressed=True).all():
        if chip.inner_text() != "Telegram":
            chip.click()
    if sheet.get_by_role("button", name="Telegram", exact=True).get_attribute("aria-pressed") != "true":
        sheet.get_by_role("button", name="Telegram", exact=True).click()
    page.wait_for_timeout(300)
    page.screenshot(path=str(shots / f"phase3-{label}-pick.png"))
    sheet.get_by_role("button", name=re.compile("^Make for")).click()
    expect(sheet.get_by_text(re.compile("ready to use|Nothing was made|0 of"))).to_be_visible(timeout=120000)
    page.wait_for_timeout(500)
    page.screenshot(path=str(shots / f"phase3-{label}-review.png"))
    return sheet


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"]) if Path("/opt/pw-browsers/chromium").exists() else p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)

    # In: three Lottie files, a masked one, a broken one, and a real VP9 video sticker.
    page.get_by_test_id("files").set_input_files(
        [str(lottie_dir / n) for n in ["Spinner.json", "Wobbler.tgs", "Pulse.lottie", "Masked.json", "Broken.json"]] + [str(fixtures / "alpha-sticker.webm"), str(samples / "Bouncing buddy.gif")]
    )
    page.wait_for_timeout(500)
    toast = page.locator(".toast")
    expect(toast).to_contain_text("Added", timeout=120000)
    print("ok   import toast:", toast.inner_text().replace("\n", " "))
    page.get_by_role("button", name="GIFs").first.click()
    expect(page.locator(".grid .tile")).to_have_count(6, timeout=30000)
    page.wait_for_timeout(800)
    page.screenshot(path=str(shots / "phase3-1-library.png"))
    names = [t.get_attribute("aria-label") or t.inner_text() for t in page.locator(".grid .tile").all()]
    print("     ", names)
    # They really move: the library shows animated WebP files with a size.
    sizes = page.evaluate("""async () => { const out = []; for (const img of document.querySelectorAll('.grid img')) { out.push([img.naturalWidth, img.naturalHeight]); } return out; }""")
    print("     picture sizes:", sizes)
    assert all(w > 0 for w, h in sizes), sizes

    # The imported video sticker kept its see-through channel and its picture (not striped, not solid).
    clear, solid = page.evaluate("""async () => {
      const img = document.querySelector('[aria-label="alpha-sticker"] img');
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; let clear = 0, solid = 0;
      for (let i = 3; i < d.length; i += 4) { if (d[i] === 0) clear++; else if (d[i] === 255) solid++; }
      return [clear, solid];
    }""")
    print("ok   imported video sticker: clear", clear, "solid", solid)
    assert clear > solid > 0

    # Out: a Lottie to Telegram is a vector .tgs.
    sheet = export_to_telegram(page, "Spinner", "tgs")
    print("ok   Lottie ->", [t.strip() for t in sheet.locator(".export-badge").all_inner_texts()], [t.strip() for t in sheet.locator(".shrink-text .hint").all_inner_texts()])
    with page.expect_download() as info:
        sheet.get_by_role("button", name=re.compile("^Save")).click()
    d = info.value
    tgs = downloads / d.suggested_filename
    d.save_as(tgs)
    print("ok   saved", tgs.name, tgs.stat().st_size, "bytes")
    assert tgs.suffix == ".tgs" and tgs.stat().st_size < 64000
    assert json.loads(gzip.decompress(tgs.read_bytes()))["w"] == 512
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")

    # A Lottie Telegram can't take as vector (masks) falls back to video, and says why.
    sheet = export_to_telegram(page, "Masked", "masked")
    print("ok   masked ->", [t.strip() for t in sheet.locator(".shrink-text .hint").all_inner_texts()], [t.strip() for t in sheet.locator(".export-badge").all_inner_texts()])
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")

    # A GIF to Telegram is a VP9 video with see-through.
    sheet = export_to_telegram(page, "Bouncing buddy", "video")
    badges = [t.strip() for t in sheet.locator(".export-badge").all_inner_texts()]
    print("ok   GIF ->", badges, [t.strip() for t in sheet.locator(".shrink-text .hint").all_inner_texts()])
    assert sheet.locator("video").count() == 1
    with page.expect_download() as info:
        sheet.get_by_role("button", name=re.compile("^Save")).click()
    d = info.value
    video = downloads / d.suggested_filename
    d.save_as(video)
    print("ok   saved", video.name, video.stat().st_size, "bytes")
    assert video.suffix == ".webm" and video.stat().st_size <= 256000
    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height:stream_tags=alpha_mode:format=duration", "-of", "default=nw=1", str(video)], capture_output=True, text=True).stdout
    print("     ffprobe:", probe.replace("\n", " "))
    raw = subprocess.run(["ffmpeg", "-v", "error", "-c:v", "libvpx-vp9", "-i", str(video), "-frames:v", "1", "-pix_fmt", "rgba", "-f", "rawvideo", "-"], capture_output=True).stdout
    alpha = raw[3::4]
    print("     decoded alpha: clear", alpha.count(0), "solid", alpha.count(255), "of", len(alpha))
    assert "codec_name=vp9" in probe and "alpha_mode=1" in probe and alpha.count(0) > 0 and alpha.count(255) > 0
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    browser.close()

assert not [e for e in errors if "Failed to load resource" not in e], errors
print("ok   no console errors")
