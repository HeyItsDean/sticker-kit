"""
Video stickers with sound, in a real browser: import, sound badge, playing, and the editor's volume, remove sound,
add sound and re-encode. Results are written out and checked with ffprobe and ffmpeg.

    pnpm build:web && python3 e2e/video.py
"""
import base64
import functools
import http.server
import re
import socketserver
import subprocess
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


def sh(*args):
    return subprocess.run(args, capture_output=True, text=True).stderr


def mean_volume(path):
    match = re.search(r"mean_volume: (-?[\d.]+) dB", sh("ffmpeg", "-hide_banner", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"))
    return float(match.group(1)) if match else None


def streams(path):
    return subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "csv=p=0", str(path)], capture_output=True, text=True).stdout.split()


# A longer clip with a loud tone, so volume changes are easy to measure.
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=160x96:rate=15:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
                "-c:v", "libvpx-vp9", "-b:v", "150k", "-c:a", "libopus", "-shortest", str(out / "tone.webm")], check=True)
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=880:duration=2", str(out / "beep.wav")], check=True)

socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []


def ok(message):
    print("ok  ", message)


def current_file(page, name):
    """The bytes the library holds for a sticker now (read straight from IndexedDB), written to e2e/out."""
    data = page.evaluate(
        """async () => {
          const db = await new Promise((ok, fail) => { const r = indexedDB.open('sticker-kit'); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
          const all = (store) => new Promise((ok) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result); });
          const stickers = (await all('stickers')).filter((s) => !s.deletedAt && s.mime.startsWith('video/'));
          const blobs = await all('blobs');
          return await Promise.all(stickers.map(async (s) => {
            const blob = blobs.find((b) => b.hash === s.hash);
            let bin = ''; blob.bytes.forEach((b) => (bin += String.fromCharCode(b)));
            return { name: s.name, mime: s.mime, hasAudio: s.hasAudio, size: s.size, recipe: s.recipe?.kind, b64: btoa(bin) };
          }));
        }"""
    )
    return data


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox", "--autoplay-policy=no-user-gesture-required"]) if Path("/opt/pw-browsers/chromium").exists() else p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: (m.type == "error" and errors.append(m.text)) or (m.type in ("warning","log") and print("   console:", m.text[:300])))
    page.goto(url)

    page.get_by_test_id("files").set_input_files([str(out / "tone.webm"), str(fixtures / "sound.mp4"), str(fixtures / "silent.webm")])
    expect(page.locator(".toast")).to_contain_text("Added", timeout=60000)
    expect(page.locator(".grid .tile")).to_have_count(3, timeout=30000)
    ok("WebM with sound, MP4 with sound and a silent WebM imported: " + page.locator(".toast").inner_text().replace("\n", " "))
    page.wait_for_timeout(1500)
    badges = page.locator(".tile-sound")
    assert badges.count() == 2, f"expected 2 sound marks, saw {badges.count()}"
    ok("only the two with sound carry the sound mark")
    page.screenshot(path=str(out / "video-1-grid.png"))

    rows = current_file(page, "")
    kinds = sorted((r["mime"], r["hasAudio"]) for r in rows)
    assert kinds == [("video/mp4", True), ("video/webm", True)], kinds
    ok("kept as video files with their sound flag; the silent WebM became an ordinary animated WebP")

    # Open the one with the tone and edit it.
    page.locator('.grid .tile[aria-label^="tone"]').click()
    expect(page.locator(".inspector video")).to_be_visible(timeout=10000)
    page.wait_for_function("document.querySelector('.inspector video').readyState >= 2", timeout=10000)
    ok("the viewer plays it as a video")
    page.screenshot(path=str(out / "video-2-viewer.png"))
    page.get_by_role("button", name="Edit video").click()
    expect(page.get_by_role("dialog", name="Edit video tone")).to_be_visible()
    expect(page.get_by_text("Original sound")).to_be_visible(timeout=15000)
    page.screenshot(path=str(out / "video-3-editor-sound.png"))

    def save_and_read(expect_audio=None):
        before = [r for r in current_file(page, "") if r["name"] == "tone"][0]["size"]
        page.get_by_role("button", name="Save", exact=True).click()
        expect(page.get_by_role("dialog", name=re.compile("Edit video"))).to_have_count(0, timeout=120000)
        # The editor closes once the result is stored; read it back, waiting for it to differ from before.
        for _ in range(60):
            rows = [r for r in current_file(page, "") if r["name"] == "tone"]
            if rows and rows[0]["recipe"] == "video" and (rows[0]["size"] != before or expect_audio is not None and rows[0]["hasAudio"] == expect_audio):
                break
            page.wait_for_timeout(250)
        path = out / "tone-edited.webm"
        path.write_bytes(base64.b64decode(rows[0]["b64"]))
        return rows[0], path

    original_db = mean_volume(out / "tone.webm")
    # Volume 50 %.
    slider = page.locator("label.compress-slider input").first
    slider.evaluate("(el) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '0.5'); el.dispatchEvent(new Event('input', { bubbles: true })); }")
    page.screenshot(path=str(out / "video-4-volume.png"))
    row, path = save_and_read()
    quiet = mean_volume(path)
    assert streams(path) == ["opus,audio", "vp9,video"] or set(streams(path)) >= {"opus,audio"}, streams(path)
    assert 4 < original_db - quiet < 8, f"volume 50% should be about 6 dB lower, was {original_db} -> {quiet}"
    ok(f"volume 50 %: {original_db} dB -> {quiet} dB, still has sound ({row['size']} bytes)")

    # Remove the sound.
    page.locator('.grid .tile[aria-label^="tone"]').click()
    page.get_by_role("button", name="Edit video").click()
    page.get_by_role("button", name="Remove", exact=True).click()
    row, path = save_and_read(expect_audio=False)
    assert not any("audio" in s for s in streams(path)), streams(path)
    assert row["hasAudio"] is False
    ok("remove sound: no audio stream, sticker marked silent")

    # Add a sound (replace), at 200 %.
    page.locator('.grid .tile[aria-label^="tone"]').click()
    page.get_by_role("button", name="Edit video").click()
    page.locator('input[type=file][accept^="audio"]').set_input_files(str(out / "beep.wav"))
    expect(page.get_by_text("New sound")).to_be_visible(timeout=15000)
    page.screenshot(path=str(out / "video-5-add-sound.png"))
    row, path = save_and_read(expect_audio=True)
    assert any("audio" in s for s in streams(path)), streams(path)
    assert row["hasAudio"] is True
    ok(f"added a sound to a silent video: {streams(path)}")

    # Trim + re-encode small.
    page.locator('.grid .tile[aria-label^="tone"]').click()
    page.get_by_role("button", name="Edit video").click()
    page.get_by_role("button", name="Trim").click()
    page.locator(".timeline-track input").evaluate("(el) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '1'); el.dispatchEvent(new Event('input', { bubbles: true })); }")
    page.get_by_role("button", name="End here").click()
    page.get_by_role("button", name="Size").click()
    page.get_by_role("button", name="Small", exact=True).click()
    page.get_by_role("button", name="Check size").click()
    expect(page.get_by_text("Checked")).to_be_visible(timeout=120000)
    page.screenshot(path=str(out / "video-6-size.png"))
    row, path = save_and_read()
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)], capture_output=True, text=True).stdout)
    assert 0.8 < dur < 1.3, dur
    ok(f"trimmed to 1 s ({dur:.2f} s) and re-encoded small ({row['size']} bytes)")

    browser.close()

for e in errors:
    print("console error:", e)
assert not errors, "console errors"
ok("no console errors")
