"""
Checks the WhatsApp sticker pack screen in a real browser, with a stand-in for the phone's WhatsApp.

    pnpm build:web && python3 e2e/whatsapp.py
"""
import functools
import http.server
import json
import socketserver
import struct
import threading
from pathlib import Path
from PIL import Image, ImageDraw
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
out = root / "e2e" / "out"
shots = out / "shots"
shots.mkdir(parents=True, exist_ok=True)
samples = out / "samples" / "wa"
samples.mkdir(parents=True, exist_ok=True)

# Five different pictures, so none is skipped as a duplicate. One is a wide, detailed one to test the size limit.
files = []
for i, colour in enumerate([(236, 110, 30), (40, 140, 220), (60, 180, 90), (200, 60, 160), (240, 200, 40)]):
    image = Image.new("RGBA", (300 + i * 40, 240), (0, 0, 0, 0))
    ImageDraw.Draw(image).ellipse((10, 10, 290, 230), fill=colour + (255,))
    ImageDraw.Draw(image).text((40 + i * 10, 100), f"S{i}", fill=(255, 255, 255, 255))
    path = samples / f"Sticker {i + 1}.png"
    image.save(path)
    files.append(path)

FAKE = """
(() => {
  const store = (window.__wa = { files: {}, packs: {}, adds: [], answer: 'added' });
  window.__stickerKitWhatsApp = {
    installed: async () => true,
    list: async () => Object.values(store.packs),
    writeFile: async (id, name, bytes) => { store.files[id + '/' + name] = Array.from(bytes); },
    save: async (manifest, keep) => {
      store.packs[manifest.identifier] = manifest;
      for (const key of Object.keys(store.files)) {
        if (key.startsWith(manifest.identifier + '/') && !keep.includes(key.split('/')[1])) delete store.files[key];
      }
    },
    remove: async (id) => { delete store.packs[id]; },
    add: async (id, name) => { store.adds.push({ id, name }); return { status: store.answer }; },
  };
})();
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root / "apps/web/dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/"
errors = []


def webp_size(data):
    assert data[:4] == b"RIFF" and data[8:12] == b"WEBP", "not a WebP file"
    kind = data[12:16]
    if kind == b"VP8X":
        return 1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little")
    if kind == b"VP8 ":
        w, h = struct.unpack("<HH", data[26:30])
        return w & 0x3FFF, h & 0x3FFF
    if kind == b"VP8L":
        bits = int.from_bytes(data[21:25], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    raise AssertionError(kind)


with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 780}, has_touch=True, is_mobile=True)
    context.add_init_script(FAKE)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(url)

    # A collection to work in.
    page.get_by_role("button", name="Collections").click()
    page.get_by_role("button", name="New collection").first.click()
    page.locator("input[name=name]").fill("Cats")
    page.keyboard.press("Enter")
    expect(page.get_by_role("heading", name="Cats")).to_be_visible()

    # --- too few
    page.get_by_test_id("files").set_input_files([str(f) for f in files[:2]])
    expect(page.locator(".grid .tile")).to_have_count(2)
    page.get_by_role("button", name="WhatsApp", exact=True).click()
    sheet = page.get_by_role("dialog", name="WhatsApp stickers")
    expect(sheet).to_be_visible()
    expect(sheet.get_by_text("at least 3 still stickers")).to_be_visible()
    expect(sheet.get_by_role("button", name="Add")).to_have_count(0)
    print("ok   a collection with two stickers is told it needs three")
    page.keyboard.press("Escape")

    # --- first send
    page.get_by_test_id("files").set_input_files([str(f) for f in files[2:4]])
    expect(page.locator(".grid .tile")).to_have_count(4)
    page.wait_for_timeout(500)
    page.get_by_role("button", name="WhatsApp", exact=True).click()
    sheet = page.get_by_role("dialog", name="WhatsApp stickers")
    expect(sheet.get_by_text("4 stickers · Not in WhatsApp yet")).to_be_visible()
    sheet.get_by_role("button", name="Add", exact=True).click()
    expect(sheet.get_by_text("Up to date in WhatsApp")).to_be_visible(timeout=20000)
    wa = page.evaluate("window.__wa")
    assert len(wa["adds"]) == 1 and wa["adds"][0]["name"] == "Cats", wa["adds"]
    (pack,) = wa["packs"].values()
    assert len(pack["stickers"]) == 4 and pack["publisher"] == "Sticker Kit"
    for sticker in pack["stickers"]:
        data = bytes(wa["files"][f"{pack['identifier']}/{sticker['file']}"])
        assert webp_size(data) == (512, 512), webp_size(data)
        assert len(data) <= 100 * 1024, len(data)
        assert sticker["emojis"], "WhatsApp needs an emoji for each sticker"
    tray = wa["files"][f"{pack['identifier']}/{pack['tray']}"]
    assert Image.open(__import__("io").BytesIO(bytes(tray))).size == (96, 96)
    print("ok   a pack is made: 512 x 512 WebP under 100 KB, 96 x 96 icon, emoji on each")
    page.screenshot(path=shots / "whatsapp-sheet.png")
    page.keyboard.press("Escape")

    # --- nothing changes, nothing nags
    expect(page.get_by_label("WhatsApp pack out of date")).to_have_count(0)
    print("ok   no nudge while the pack is up to date")

    # --- a new sticker makes the pack out of date, and Update sends it again
    page.get_by_test_id("files").set_input_files(str(files[4]))
    expect(page.locator(".grid .tile")).to_have_count(5)
    nudge = page.get_by_label("WhatsApp pack out of date")
    expect(nudge).to_be_visible()
    page.screenshot(path=shots / "whatsapp-nudge.png")
    old_version = pack["version"]
    nudge.get_by_role("button", name="Update in WhatsApp").click()
    expect(nudge).to_have_count(0, timeout=20000)
    wa = page.evaluate("window.__wa")
    (pack,) = wa["packs"].values()
    assert len(pack["stickers"]) == 5 and len(wa["adds"]) == 2
    assert pack["version"] != old_version, "WhatsApp only refetches when the version changes"
    names = {k.split("/")[1] for k in wa["files"]}
    assert names == {s["file"] for s in pack["stickers"]} | {pack["tray"]}, "stale images should be cleared"
    print("ok   a new sticker shows an update; updating resends the pack with a new version")

    # --- putting the stickers in a new order is a change WhatsApp has to be told about
    import hashlib

    def digest(wa_state):
        (current,) = wa_state["packs"].values()
        return [hashlib.sha1(bytes(wa_state["files"][f"{current['identifier']}/{st['file']}"])).hexdigest() for st in current["stickers"]]

    before = digest(wa)
    page.get_by_role("button", name="Reorder").click()
    page.locator(".grid .tile").first.focus()
    page.keyboard.press("ArrowRight")
    page.get_by_role("button", name="Done").click()
    nudge = page.get_by_label("WhatsApp pack out of date")
    expect(nudge).to_be_visible()
    nudge.get_by_role("button", name="Update in WhatsApp").click()
    expect(nudge).to_have_count(0, timeout=20000)
    wa = page.evaluate("window.__wa")
    after = digest(wa)
    assert len(after) == 5 and after[0] == before[1] and after[1] == before[0] and after[2:] == before[2:], (before, after)
    print("ok   reordering a collection marks the pack out of date, and updating sends the new order")

    # --- so is changing how a sticker looks. The original stays, but WhatsApp gets the edited one
    page.locator(".grid .tile").nth(3).click()
    page.get_by_role("button", name="Edit sticker").click()
    page.wait_for_timeout(500)
    page.get_by_role("button", name="Outline", exact=True).click()
    page.get_by_role("button", name="Line", exact=True).click()
    page.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator(".editor")).to_have_count(0)
    nudge = page.get_by_label("WhatsApp pack out of date")
    expect(nudge).to_be_visible()
    nudge.get_by_role("button", name="Update in WhatsApp").click()
    expect(nudge).to_have_count(0, timeout=20000)
    changed = digest(page.evaluate("window.__wa"))
    assert changed[3] != after[3] and changed[:3] == after[:3] and changed[4] == after[4], (after, changed)
    print("ok   editing a sticker marks the pack out of date, and updating sends the edited picture")

    # --- a moving sticker is left out, and can be made still so it joins the pack
    page.get_by_test_id("files").set_input_files(str(out / "samples" / "Bouncing buddy.gif"))
    expect(page.locator(".grid .tile")).to_have_count(6)
    page.wait_for_timeout(500)
    page.get_by_role("button", name="WhatsApp", exact=True).click()
    sheet = page.get_by_role("dialog", name="WhatsApp stickers")
    expect(sheet.get_by_text("1 moving sticker is left out")).to_be_visible()
    expect(sheet.get_by_text("5 stickers ·")).to_be_visible()
    sheet.get_by_role("button", name="Make it still and add it to the pack").click()
    expect(sheet.get_by_text("6 stickers · Has changes WhatsApp doesn’t have")).to_be_visible(timeout=15000)
    expect(sheet.get_by_text("moving sticker is left out")).to_have_count(0)
    sheet.get_by_role("button", name="Update", exact=True).click()
    expect(sheet.get_by_text("Up to date in WhatsApp")).to_be_visible(timeout=20000)
    (pack,) = page.evaluate("window.__wa")["packs"].values()
    assert len(pack["stickers"]) == 6, len(pack["stickers"])
    print("ok   a moving sticker is made still from the WhatsApp sheet and joins the pack")
    page.keyboard.press("Escape")

    # --- cancelled stays out of date
    page.get_by_role("button", name="WhatsApp", exact=True).click()
    sheet = page.get_by_role("dialog", name="WhatsApp stickers")
    page.evaluate("window.__wa.answer = 'cancelled'")
    sheet.get_by_role("button", name="Add again").click()
    page.wait_for_timeout(800)
    expect(sheet.get_by_role("alert")).to_have_count(0)
    page.evaluate("window.__wa.answer = 'error'")
    sheet.get_by_role("button", name="Add again").click()
    expect(sheet.get_by_role("alert")).to_be_visible()
    print("ok   a cancelled add is quiet, and an error is shown")

    browser.close()

assert not errors, errors
print("all ok")
