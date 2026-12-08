"""Draws a handful of original test stickers into e2e/out/samples."""
import math
import zipfile
from pathlib import Path
from PIL import Image, ImageDraw

out = Path(__file__).resolve().parent / "out" / "samples"
out.mkdir(parents=True, exist_ok=True)


def canvas(size=320):
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    return image, ImageDraw.Draw(image)


def face(draw, cx, cy, smile=True):
    for dx in (-38, 38):
        draw.ellipse((cx + dx - 12, cy - 30, cx + dx + 12, cy - 2), fill=(23, 26, 38, 255))
    start, end = (20, 160) if smile else (200, 340)
    draw.arc((cx - 50, cy - 20 if smile else cy + 30, cx + 50, cy + 70), start, end, fill=(23, 26, 38, 255), width=12)


def blob(name, colour, smile=True, spikes=0):
    image, draw = canvas()
    if spikes:
        points = []
        for i in range(spikes * 2):
            radius = 148 if i % 2 == 0 else 104
            angle = math.pi * i / spikes
            points.append((160 + radius * math.cos(angle), 160 + radius * math.sin(angle)))
        draw.polygon(points, fill=colour)
    else:
        draw.ellipse((30, 46, 290, 280), fill=colour)
    face(draw, 160, 160, smile)
    image.save(out / f"{name}.png")


blob("Happy blob", (255, 193, 59, 255))
blob("Grumpy blob", (112, 142, 255, 255), smile=False)
blob("Star struck", (255, 112, 150, 255), spikes=9)
blob("Mint mood", (80, 210, 170, 255))

frames = []
for i in range(8):
    image, draw = canvas(240)
    lift = int(45 * abs(math.sin(math.pi * i / 8)))
    draw.ellipse((40, 70 - lift, 200, 220 - lift), fill=(190, 120, 255, 255))
    face(draw, 120, 135 - lift)
    frames.append(image)
frames[0].save(out / "Bouncing buddy.gif", save_all=True, append_images=frames[1:], duration=80, loop=0, disposal=2)

photo = Image.new("RGB", (900, 600))
for x in range(900):
    for y in range(600):
        photo.putpixel((x, y), (x * 255 // 900, y * 255 // 600, 160))
photo.save(out / "Big sunset.jpg", quality=90)

(out / "broken.png").write_text("this is not an image")

pack, draw = canvas()
draw.rounded_rectangle((30, 80, 290, 240), radius=60, fill=(255, 140, 60, 255))
face(draw, 160, 160)
pack.save(out / "toast.png")
with zipfile.ZipFile(out / "pack.zip", "w") as archive:
    archive.write(out / "toast.png", "Breakfast/Toasty.png")
(out / "toast.png").unlink()
