"""
Drives the real desktop app on Linux through tauri-driver and checks the clipboard.

    cargo install tauri-driver; apt-get install webkit2gtk-driver xvfb xclip
    pnpm --filter @stickerkit/desktop exec tauri build --debug --no-bundle
    python3 e2e/make_samples.py && xvfb-run -a python3 e2e/desktop.py
"""
import base64
import json
import os
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import unquote, urlparse

root = Path(__file__).resolve().parent.parent
samples = root / "e2e/out/samples"
shots = root / "e2e/out/shots"
shots.mkdir(parents=True, exist_ok=True)
app = root / "apps/desktop/src-tauri/target/debug/sticker-kit"
server = "http://127.0.0.1:4444"


def call(method, path, body=None):
    request = urllib.request.Request(
        server + path,
        data=None if body is None else json.dumps(body).encode(),
        method=method,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)["value"]
    except urllib.error.HTTPError as error:
        raise RuntimeError(error.read().decode()) from None


# A throwaway home folder, so the check never touches a real library.
home = tempfile.mkdtemp()
env = {**os.environ, "HOME": home, "XDG_DATA_HOME": f"{home}/data", "XDG_CACHE_HOME": f"{home}/cache"}
driver = subprocess.Popen([str(Path(os.environ["HOME"]) / ".cargo/bin/tauri-driver")], env=env)
session = None
try:
    time.sleep(1)
    created = call("POST", "/session", {"capabilities": {"alwaysMatch": {"tauri:options": {"application": str(app)}}}})
    session = f"/session/{created['sessionId']}"

    def run(script, *args):
        return call("POST", session + "/execute/sync", {"script": script, "args": list(args)})

    def until(script, *args, seconds=20):
        end = time.time() + seconds
        while time.time() < end:
            value = run(script, *args)
            if value:
                return value
            time.sleep(0.2)
        raise AssertionError(f"timed out: {script} {args}\n{run('return document.body.innerText')}")

    def click(label):
        until(
            "const b = [...document.querySelectorAll('button')]"
            ".find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === arguments[0] && !b.disabled);"
            "if (b) b.click(); return !!b;",
            label,
        )

    def says(text):
        until("return document.body.innerText.includes(arguments[0])", text)

    says("Start your collection")
    print("ok   window opens with the library")

    add = """
        const data = new DataTransfer();
        const bytes = Uint8Array.from(atob(arguments[0]), c => c.charCodeAt(0));
        data.items.add(new File([bytes], arguments[1]));
        window.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}));
    """
    gif = samples / "Bouncing buddy.gif"
    for file in [gif, samples / "Happy blob.png"]:
        run(add, base64.b64encode(file.read_bytes()).decode(), file.name)
        says("Added 1 sticker")
        until("return [...document.querySelectorAll('.tile')].some(t => t.title === arguments[0])", file.stem)
    print("ok   stickers are stored")

    def clipboard(target):
        return subprocess.run(["xclip", "-selection", "clipboard", "-t", target, "-o"], capture_output=True, timeout=10).stdout

    click("Bouncing buddy")
    click("Copy file")
    says("Copied the file")
    uri = clipboard("text/uri-list").decode().strip().splitlines()[0]
    path = Path(unquote(urlparse(uri).path))
    assert path.name == "Bouncing buddy.gif", uri
    assert path.read_bytes() == gif.read_bytes()
    print("ok   copy file puts the real animated GIF on the clipboard")

    png = base64.b64decode(call("GET", session + "/screenshot"))
    (shots / "desktop.png").write_bytes(png)

    click("Close details")
    click("Happy blob")
    click("Copy image")
    says("Copied. Paste it")
    png = clipboard("image/png")
    assert png.startswith(b"\x89PNG"), png[:20]
    print("ok   copy image puts a PNG on the clipboard")
    print("All checks passed.")
finally:
    if session:
        call("DELETE", session)
    driver.terminate()
