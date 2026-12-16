"""
Soundbites: the fourth category. Add (2 x 2 sheet), pick a sound file, take the sound from a video, play a pad,
open the editor, trim, change volume and speed, save, and check the result file with ffprobe.

    pnpm build:web && python3 e2e/soundbites.py      (needs playwright and ffmpeg; samples are made here)
"""
import functools
import http.server
import socketserver
import subprocess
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


def ok(message):
    print("ok  ", message)


def skip_welcome(page):
    pack = page.get_by_role("dialog", name="Opening a new pack")
    for _ in range(6):
        if pack.count() == 0:
            break
        page.keyboard.press("Escape")
        for name in ["Skip all", "Done"]:
            button = pack.get_by_role("button", name=name)
            if button.count():
                button.first.click(force=True)
        page.wait_for_timeout(800)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True, device_scale_factor=2, permissions=["microphone"])
    context.add_init_script("localStorage.setItem('sticker-kit.autotag-offer', 'seen')")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    # A pack of new starter stickers can open at any moment; whenever it gets in the way it is skipped.
    def dismiss_pack():
        pack = page.get_by_role("dialog", name="Opening a new pack")
        page.keyboard.press("Escape")
        for name in ["Skip all", "Done"]:
            button = pack.get_by_role("button", name=name)
            if button.count():
                button.first.click(force=True)
        page.wait_for_timeout(500)

    page.add_locator_handler(page.get_by_role("dialog", name="Opening a new pack"), dismiss_pack)
    page.goto(url)
    page.wait_for_timeout(4000)
    skip_welcome(page)

    # The category switcher has four categories.
    page.get_by_label("Stickers, animations, emoticons and soundbites").click()
    page.wait_for_timeout(700)
    switcher = page.get_by_role("group", name="Choose a category")
    expect(switcher.get_by_role("button")).to_have_count(4)
    page.screenshot(path=str(shots / "sound-1-switcher.png"))
    switcher.get_by_role("button", name="Soundbites").click()
    page.wait_for_timeout(600)
    expect(page.get_by_role("heading", name="Soundbites")).to_be_visible()
    ok("Soundbites is the fourth category")

    # Add asks what to add: four kinds in a grid.
    page.get_by_role("button", name="Add", exact=True).click()
    sheet = page.get_by_role("dialog", name="What do you want to add")
    expect(sheet).to_be_visible()
    expect(sheet.locator("button.add-kind")).to_have_count(4)
    page.wait_for_timeout(600)
    page.screenshot(path=str(shots / "sound-2-add-sheet.png"))
    sheet.get_by_role("button", name="Soundbite").click()
    page.wait_for_timeout(400)
    page.get_by_role("dialog", name="Which collection").locator("button.folder, input[name=name]").first.wait_for()
    form = page.get_by_role("dialog", name="Which collection")
    form.get_by_label("New collection name").fill("Airhorns")
    form.get_by_role("button", name="Create").click()
    page.wait_for_timeout(600)
    add = page.get_by_role("dialog", name="Add a soundbite")
    expect(add).to_be_visible()
    page.screenshot(path=str(shots / "sound-3-add-soundbite.png"))
    ok("Soundbite goes to its collection step, then Add a soundbite")

    # Pick a WAV file.
    add.locator("input[data-testid=sound-files]").set_input_files([str(samples / "Beep.wav"), str(samples / "Chime.mp3")])
    page.wait_for_timeout(2500)
    # The smart tags offer may appear after a first add; it is not what is being tested.
    offer = page.get_by_role("dialog", name="Find stickers by what is in them?")
    if offer.count():
        offer.get_by_role("button", name="Cancel").click()
        page.wait_for_timeout(500)
    page.get_by_role("button", name="Airhorns, 2 soundbites").click()
    page.wait_for_timeout(600)
    expect(page.get_by_role("button", name="Play Beep")).to_be_visible()
    expect(page.get_by_role("button", name="Play Chime")).to_be_visible()
    page.screenshot(path=str(shots / "sound-4-pads.png"))
    ok("sound files become pads")

    # Take the sound from a video, which opens the editor.
    page.get_by_role("button", name="Add", exact=True).click()
    page.wait_for_timeout(500)
    # Inside a collection Add goes straight to its own sheet.
    add = page.get_by_role("dialog", name="Add a soundbite")
    expect(add).to_be_visible()
    add.locator("input[data-testid=sound-video]").set_input_files(str(samples / "Clip with sound.webm"))
    editor = page.get_by_role("dialog", name="Edit soundbite Clip with sound")
    expect(editor).to_be_visible(timeout=20000)
    page.wait_for_timeout(1200)
    page.screenshot(path=str(shots / "sound-5-editor-trim.png"))
    ok("a video's sound opens in the editor")

    # Trim: move the end handle to the left with the keyboard, apply.
    end = editor.get_by_role("slider", name="End of the part to keep")
    end.focus()
    for _ in range(8):
        page.keyboard.press("Shift+ArrowLeft")
    editor.get_by_role("button", name="Apply trim").click()
    page.wait_for_timeout(300)
    editor.get_by_role("button", name="Volume").click()
    editor.get_by_role("button", name="Make as loud as possible").click()
    page.wait_for_timeout(500)
    page.screenshot(path=str(shots / "sound-6-editor-volume.png"))
    editor.get_by_role("button", name="Effects").click()
    editor.get_by_role("button", name="1.5×").click()
    page.wait_for_timeout(500)
    page.screenshot(path=str(shots / "sound-7-editor-effects.png"))
    editor.get_by_role("button", name="Size").click()
    page.wait_for_timeout(2500)
    page.screenshot(path=str(shots / "sound-8-editor-size.png"))
    expect(editor.get_by_text("smaller").or_(editor.get_by_text("bigger"))).to_be_visible(timeout=10000)
    ok("trim, volume, speed and the size preview work")

    # Play from the editor.
    editor.get_by_role("button", name="Play").click()
    page.wait_for_timeout(600)
    expect(editor.get_by_role("button", name="Pause")).to_be_visible()
    editor.get_by_role("button", name="Pause").click()

    editor.get_by_role("button", name="Save", exact=True).click()
    expect(editor).to_have_count(0, timeout=20000)
    ok("saved")

    # The saved file is a real sound of the expected length: 3 s video, trimmed, 1.5x faster.
    data = page.evaluate(
        """async () => {
          const open = indexedDB.open('sticker-kit');
          const db = await new Promise((ok) => (open.onsuccess = () => ok(open.result)));
          const all = await new Promise((ok) => { const r = db.transaction('stickers').objectStore('stickers').getAll(); r.onsuccess = () => ok(r.result); });
          const s = all.find((x) => x.name === 'Clip with sound' && x.deletedAt === null);
          const blob = await new Promise((ok) => { const r = db.transaction('blobs').objectStore('blobs').get(s.hash); r.onsuccess = () => ok(r.result); });
          return { mime: s.mime, ext: s.ext, kind: s.recipe && s.recipe.kind, ms: s.durationMs, bytes: Array.from(blob.bytes), source: !!s.source };
        }"""
    )
    out = Path("/tmp") / f"saved.{data['ext']}"
    out.write_bytes(bytes(data["bytes"]))
    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_name,codec_type", "-of", "default=nw=1", str(out)], capture_output=True, text=True).stdout
    print(probe.strip().replace("\n", " | "))
    assert data["kind"] == "sound" and data["source"], data
    assert data["mime"].startswith("audio/"), data
    seconds = float([l for l in probe.splitlines() if l.startswith("duration=")][0].split("=")[1])
    assert 0.3 < seconds < 3.0, seconds
    ok(f"the saved file is {data['ext']} sound, {seconds:.2f} s, with its original kept")

    # Record from the (fake) microphone: opens in the editor.
    page.get_by_role("button", name="Add", exact=True).click()
    add = page.get_by_role("dialog", name="Add a soundbite")
    add.get_by_role("button", name="Record").click()
    page.wait_for_timeout(2200)
    expect(add.get_by_role("timer")).not_to_have_text("0:00")
    page.screenshot(path=str(shots / "sound-10-recording.png"))
    add.get_by_role("button", name="Stop recording").click()
    recorded = page.get_by_role("dialog", name="Edit soundbite Recording")
    expect(recorded).to_be_visible(timeout=20000)
    ok("a recording opens in the editor")
    recorded.get_by_role("button", name="Close editor").click()
    page.wait_for_timeout(500)

    # Tapping a pad plays it; tapping again stops it.
    pad = page.get_by_role("button", name="Play Beep")
    pad.click()
    page.wait_for_timeout(500)
    expect(pad).to_have_attribute("aria-pressed", "true")
    pad.click()
    page.wait_for_timeout(300)
    expect(pad).to_have_attribute("aria-pressed", "false")
    ok("tap plays a pad, tap again stops it")

    # Details open from the pad's own button.
    page.get_by_role("button", name="Details for Beep").click()
    expect(page.get_by_role("complementary", name="Details for Beep")).to_be_visible()
    page.wait_for_timeout(600)
    page.screenshot(path=str(shots / "sound-9-details.png"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)

    # Soundbites stay out of the other categories.
    page.get_by_label("Stickers, animations, emoticons and soundbites").click()
    page.wait_for_timeout(500)
    page.get_by_role("group", name="Choose a category").get_by_role("button", name="Stickers").click()
    page.wait_for_timeout(500)
    expect(page.get_by_role("button", name="Play Beep")).to_have_count(0)
    ok("soundbites stay out of Stickers")

    assert not errors, errors
    browser.close()
print("all good")
