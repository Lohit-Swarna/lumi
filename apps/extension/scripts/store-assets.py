#!/usr/bin/env python3
"""Chrome Web Store images for Lumi, made from the extension's own screenshots (apps/extension/screenshots).

    python3 apps/extension/scripts/store-assets.py

writes apps/extension/store/:
  screenshot-1..5.png   1280x800 (the store's preferred screenshot size)
  promo-small.png       440x280 small promo tile
  promo-marquee.png     1400x560 marquee promo tile
  icon-128.png          the 128x128 store icon (a copy of public/icons/icon-128.png)

Needs Python 3 with Pillow and the Inter font (any sans-serif works; the script falls back to DejaVu Sans).
After changing the extension's look, run `npm run build` and the screenshot script first, then this.
"""
from __future__ import annotations

import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
OUT = ROOT / "store"

BG = (11, 11, 14)
INK = (244, 241, 234)
MUTED = (168, 162, 178)
LILAC = (214, 204, 255)
SUN = (255, 197, 107)

FONT_DIRS = ["/usr/share/fonts/opentype/inter", "/Library/Fonts", "C:/Windows/Fonts", "/usr/share/fonts/truetype/dejavu"]


def font(size: int, weight: str = "Regular") -> ImageFont.FreeTypeFont:
    names = [f"Inter-{weight}.otf", f"InterDisplay-{weight}.otf", f"Inter-{weight}.ttf", "DejaVuSans-Bold.ttf" if weight != "Regular" else "DejaVuSans.ttf"]
    for d in FONT_DIRS:
        for n in names:
            p = Path(d) / n
            if p.exists():
                return ImageFont.truetype(str(p), size)
    return ImageFont.load_default(size)


def backdrop(w: int, h: int) -> Image.Image:
    """Dark canvas with the site's soft lilac spotlight."""
    im = Image.new("RGB", (w, h), BG)
    glow = Image.new("RGB", (w, h), BG)
    d = ImageDraw.Draw(glow)
    d.ellipse((int(w * 0.35), -int(h * 0.55), int(w * 1.15), int(h * 0.75)), fill=(70, 58, 120))
    d.ellipse((-int(w * 0.25), int(h * 0.55), int(w * 0.35), int(h * 1.4)), fill=(60, 45, 30))
    glow = glow.filter(ImageFilter.GaussianBlur(min(w, h) // 4))
    return Image.blend(im, glow, 0.85)


def framed(shot: Image.Image, max_w: int, max_h: int, radius: int = 22) -> Image.Image:
    """The screenshot scaled to fit, with rounded corners, a thin border and a shadow."""
    s = min(max_w / shot.width, max_h / shot.height)
    shot = shot.convert("RGB").resize((round(shot.width * s), round(shot.height * s)), Image.LANCZOS)
    pad = 40
    card = Image.new("RGBA", (shot.width + pad * 2, shot.height + pad * 2), (0, 0, 0, 0))
    shadow = Image.new("L", card.size, 0)
    ImageDraw.Draw(shadow).rounded_rectangle((pad, pad + 14, pad + shot.width, pad + shot.height + 14), radius, fill=150)
    shadow = shadow.filter(ImageFilter.GaussianBlur(22))
    card.paste((0, 0, 0, 255), (0, 0), shadow)
    mask = Image.new("L", shot.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, shot.width - 1, shot.height - 1), radius, fill=255)
    card.paste(shot, (pad, pad), mask)
    ImageDraw.Draw(card).rounded_rectangle((pad, pad, pad + shot.width - 1, pad + shot.height - 1), radius, outline=(255, 255, 255, 40), width=2)
    return card


def wrap(draw: ImageDraw.ImageDraw, text: str, f: ImageFont.FreeTypeFont, width: int) -> list[str]:
    lines: list[str] = []
    for para in text.split("\n"):
        line = ""
        for word in para.split():
            t = f"{line} {word}".strip()
            if draw.textlength(t, font=f) <= width:
                line = t
            else:
                lines.append(line)
                line = word
        lines.append(line)
    return lines


def mascot(size: int) -> Image.Image:
    """Lumi's round glowing face (drawn, so no SVG renderer is needed)."""
    s = size * 4
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse((s * 0.08, s * 0.08, s * 0.92, s * 0.92), fill=(214, 204, 255, 150))
    im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(s // 12)))
    d = ImageDraw.Draw(im)
    d.ellipse((s * 0.18, s * 0.18, s * 0.82, s * 0.82), fill=(236, 231, 255, 255))
    for x in (0.40, 0.60):
        d.rounded_rectangle((s * (x - 0.035), s * 0.40, s * (x + 0.035), s * 0.54), s * 0.035, fill=(19, 17, 24, 255))
    return im.resize((size, size), Image.LANCZOS)


def slide(n: int, shot_name: str, kicker: str, title: str, body: str, shot_box=(560, 730)) -> None:
    w, h = 1280, 800
    im = backdrop(w, h).convert("RGBA")
    d = ImageDraw.Draw(im)
    x = 84
    im.alpha_composite(mascot(64), (x - 6, 92))
    d.text((x, 190), kicker.upper(), font=font(18, "Medium"), fill=SUN)
    y = 228
    for line in wrap(d, title, font(50, "SemiBold"), 520):
        d.text((x, y), line, font=font(50, "SemiBold"), fill=INK)
        y += 62
    y += 18
    for line in wrap(d, body, font(23), 500):
        d.text((x, y), line, font=font(23), fill=MUTED)
        y += 34
    card = framed(Image.open(SHOTS / shot_name), *shot_box)
    im.alpha_composite(card, (w - card.width - 40, (h - card.height) // 2))
    im.convert("RGB").save(OUT / f"screenshot-{n}.png", optimize=True)


def promo(w: int, h: int, name: str, with_shot: bool) -> None:
    im = backdrop(w, h).convert("RGBA")
    d = ImageDraw.Draw(im)
    m = mascot(round(h * 0.34))
    if with_shot:
        x = 90
        im.alpha_composite(m, (x - 10, round(h * 0.16)))
        d.text((x, round(h * 0.52)), "Lumi", font=font(round(h * 0.15), "SemiBold"), fill=INK)
        d.text((x, round(h * 0.72)), "Your meeting companion. It asks before it joins.", font=font(round(h * 0.055)), fill=MUTED)
        card = framed(Image.open(SHOTS / "sidepanel-live-dark.png"), 360, h - 40)
        im.alpha_composite(card, (w - card.width - 60, (h - card.height) // 2 + 6))
    else:
        im.alpha_composite(m, ((w - m.width) // 2, round(h * 0.12)))
        f = font(round(h * 0.2), "SemiBold")
        d.text(((w - d.textlength("Lumi", font=f)) / 2, round(h * 0.5)), "Lumi", font=f, fill=INK)
        t = "Meetings, remembered."
        f2 = font(round(h * 0.085))
        d.text(((w - d.textlength(t, font=f2)) / 2, round(h * 0.76)), t, font=f2, fill=LILAC)
    im.convert("RGB").save(OUT / name, optimize=True)


def main() -> None:
    OUT.mkdir(exist_ok=True)
    slide(1, "popup-join-prompt-dark.png", "Asks first", "Hey, can I join in?",
          "When a Google Meet call starts, Lumi asks before it listens. Nothing happens until you say yes and tell the others.")
    slide(2, "sidepanel-live-dark.png", "Answers with sources", "Questions answered, every fact cited",
          "Ask Lumi anything, or let it spot a question in the call. You approve an answer before it goes into the chat.")
    slide(3, "sidepanel-summary-dark.png", "Notes that write themselves", "The summary is ready when the call ends",
          "Decisions, action items and the full transcript, kept on your own computer.")
    slide(4, "popup-live-light.png", "Always in your hands", "Stop any time, in one click",
          "The toolbar shows when Lumi is transcribing, and a small sign on the Meet page has a Stop button too.")
    slide(5, "options-dark.png", "Private by design", "You decide how it works",
          "Lumi runs on your computer, not in the cloud. Pick when it may reply, turn voice on or off, and choose light or dark.")
    promo(440, 280, "promo-small.png", with_shot=False)
    promo(1400, 560, "promo-marquee.png", with_shot=True)
    shutil.copyfile(ROOT / "public" / "icons" / "icon-128.png", OUT / "icon-128.png")
    for p in sorted(OUT.glob("*.png")):
        print(p.name, Image.open(p).size)


if __name__ == "__main__":
    main()
