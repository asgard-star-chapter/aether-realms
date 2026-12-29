#!/usr/bin/env python3
"""Generate the golden hexagram ground-formation layers (v3676 formal spec).

Five transparent 1024x1024 top-down PNG layers sharing one centre, plus the
animation parameter JSON and an 8-second seamless-loop preview. All rune
glyphs are original geometric marks drawn here; no copied assets.
The game prerenders the same layer design at runtime (drawFormationLayers in
index.html) so aura colour variants and quality modes need no extra download;
these PNGs are the delivered source layers / inspection reference.
"""
import json, math, pathlib, random
from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "aura"
OUT.mkdir(parents=True, exist_ok=True)
S = 1024
SS = 2  # supersample
C = S * SS / 2
GOLD = (250, 204, 21, 255)
BRIGHT = (255, 243, 196, 255)
DARK = (74, 52, 6, 200)
TINT = (253, 224, 110, 255)

PARAMS = {
    "name": "golden-hexagram-formation",
    "version": 3676,
    "canvas": {"width": 1024, "height": 1024, "transparent": True, "view": "top-down", "sharedCenter": [512, 512]},
    "loopSeconds": 8,
    "squashY": 0.40,
    "blend": {"core": "normal", "runeRings": "normal", "glowBand": "lighter", "stardust": "lighter"},
    "layers": [
        {"file": "01-hexagram-core.png", "spinSecondsPerRev": -8, "alpha": 1.0},
        {"file": "02-inner-rune-ring.png", "spinSecondsPerRev": -4, "alpha": 0.95},
        {"file": "03-outer-rune-ring.png", "spinSecondsPerRev": 8, "alpha": 0.95},
        {"file": "04-outer-glow-band.png", "spinSecondsPerRev": -8, "alpha": 0.8, "breatheSeconds": 2},
        {"file": "05-gold-stardust.png", "spinSecondsPerRev": 4, "alpha": 0.9},
    ],
    "quality": {
        "high": {"prerenderPx": 512, "layers": [0, 1, 2, 3, 4]},
        "medium": {"prerenderPx": 384, "layers": [0, 1, 2]},
        "low": {"prerenderPx": 256, "layers": [0, 2]},
    },
    "binding": "aura (persistent, colour choice) + skill sigils by skillId profile colour and cast range scale; fades with skill life",
}

def layer():
    return Image.new("RGBA", (S * SS, S * SS), (0, 0, 0, 0))

def pt(r, a):
    return (C + math.cos(a) * r * SS, C + math.sin(a) * r * SS)

def stroke(d, pts, w, col=GOLD, close=False):
    # dark under-stroke keeps gold readable on bright ground, bright core on top
    d.line(pts + ([pts[0]] if close else []), fill=DARK, width=int((w + 5) * SS), joint="curve")
    d.line(pts + ([pts[0]] if close else []), fill=col, width=int(w * SS), joint="curve")
    d.line(pts + ([pts[0]] if close else []), fill=BRIGHT, width=max(1, int(w * 0.38 * SS)), joint="curve")

def ring(d, r, w, col=GOLD, alpha=None):
    c = col if alpha is None else col[:3] + (alpha,)
    d.ellipse([C - r * SS, C - r * SS, C + r * SS, C + r * SS], outline=DARK, width=int((w + 4) * SS))
    d.ellipse([C - r * SS, C - r * SS, C + r * SS, C + r * SS], outline=c, width=int(w * SS))

def glyph(d, cx, cy, a, size, kind):
    """Original geometric rune mark, oriented tangentially at angle a."""
    tx, ty = -math.sin(a), math.cos(a)   # tangent
    rx, ry = math.cos(a), math.sin(a)    # radial
    def p(u, v):
        return (cx + (tx * u + rx * v) * SS, cy + (ty * u + ry * v) * SS)
    s = size
    if kind == 0:    # diamond
        stroke(d, [p(0, -s), p(s * 0.62, 0), p(0, s), p(-s * 0.62, 0)], 4.5, TINT, close=True)
    elif kind == 1:  # stem + cross strokes
        stroke(d, [p(0, -s), p(0, s)], 4.5, TINT)
        stroke(d, [p(-s * 0.55, -s * 0.3), p(s * 0.55, -s * 0.3)], 4, TINT)
        stroke(d, [p(-s * 0.4, s * 0.45), p(s * 0.4, s * 0.45)], 4, TINT)
    elif kind == 2:  # chevron / mountain
        stroke(d, [p(-s * 0.7, s * 0.55), p(0, -s * 0.7), p(s * 0.7, s * 0.55)], 4.5, TINT)
        stroke(d, [p(-s * 0.45, s * 0.85), p(s * 0.45, s * 0.85)], 4, TINT)
    else:            # forked stem
        stroke(d, [p(0, s), p(0, -s * 0.2)], 4.5, TINT)
        stroke(d, [p(0, -s * 0.2), p(-s * 0.6, -s)], 4, TINT)
        stroke(d, [p(0, -s * 0.2), p(s * 0.6, -s)], 4, TINT)

def hexagram(d, r, rot, w):
    for k in range(2):
        pts = [pt(r, rot + k * math.pi + i * 2 * math.pi / 3 - math.pi / 2) for i in range(3)]
        stroke(d, pts, w, GOLD, close=True)

# 01 core: double-triangle hexagram + inner hexagram + vertex diamonds
im = layer(); d = ImageDraw.Draw(im)
hexagram(d, 298, 0, 11)
hexagram(d, 168, math.pi / 6, 7)
ring(d, 92, 6)
ring(d, 40, 5, TINT)
for i in range(6):
    a = -math.pi / 2 + i * math.pi / 3
    x, y = pt(298, a)
    glyph(d, x, y, a, 20, 0)
    x, y = pt(232, a + math.pi / 6)
    d.ellipse([x - 7 * SS, y - 7 * SS, x + 7 * SS, y + 7 * SS], fill=BRIGHT)
core = im.resize((S, S), Image.LANCZOS)

# 02 inner rune ring: 36 glyphs between two rings, counter-rotates 4s/rev
im = layer(); d = ImageDraw.Draw(im)
ring(d, 330, 6); ring(d, 388, 6); ring(d, 359, 2.5, TINT, alpha=170)
for i in range(36):
    a = i * 2 * math.pi / 36
    x, y = pt(359, a)
    glyph(d, x, y, a, 17, i % 4)
inner = im.resize((S, S), Image.LANCZOS)

# 03 outer rune ring: 48 ticks + 24 glyphs + hexagon accents, 8s/rev CW
im = layer(); d = ImageDraw.Draw(im)
ring(d, 418, 7); ring(d, 478, 8); ring(d, 448, 2.5, TINT, alpha=160)
for i in range(48):
    a = i * 2 * math.pi / 48
    big = i % 4 == 0
    stroke(d, [pt(418 if big else 428, a), pt(478 if big else 468, a)], 6 if big else 4, TINT)
for i in range(24):
    a = (i + 0.5) * 2 * math.pi / 24
    x, y = pt(448, a)
    glyph(d, x, y, a, 15, (i + 1) % 4)
for i in range(6):
    a = -math.pi / 2 + i * math.pi / 3
    x, y = pt(478, a)
    pts = [(x + math.cos(a + k * math.pi / 3) * 22 * SS, y + math.sin(a + k * math.pi / 3) * 22 * SS) for k in range(6)]
    stroke(d, pts, 5, GOLD, close=True)
outer = im.resize((S, S), Image.LANCZOS)

# 04 outer glow band: soft segmented arcs + radial rays (blurred, additive in game)
im = layer(); d = ImageDraw.Draw(im)
for i in range(24):
    a0 = i * 2 * math.pi / 24
    d.arc([C - 492 * SS, C - 492 * SS, C + 492 * SS, C + 492 * SS],
          math.degrees(a0), math.degrees(a0) + 9, fill=(250, 204, 21, 150), width=int(16 * SS))
    d.line([pt(430, a0 + 0.13), pt(498, a0 + 0.13)], fill=(255, 224, 130, 90), width=int(7 * SS))
glow = im.resize((S, S), Image.LANCZOS).filter(ImageFilter.GaussianBlur(7))

# 05 gold stardust: deterministic sparkles, denser in the outer annulus
im = layer(); d = ImageDraw.Draw(im)
rnd = random.Random(3676)
for i in range(170):
    a = rnd.uniform(0, 2 * math.pi)
    r = 120 + 380 * (rnd.random() ** 0.55)
    x, y = pt(r, a)
    rad = rnd.uniform(2.2, 6.5) * SS
    alpha = rnd.randint(90, 255)
    d.ellipse([x - rad, y - rad, x + rad, y + rad], fill=(255, 236, 170, alpha))
    if i % 7 == 0:  # four-point sparkle
        L = rad * 3.2
        d.line([(x - L, y), (x + L, y)], fill=(255, 243, 196, alpha), width=int(2.4 * SS))
        d.line([(x, y - L), (x, y + L)], fill=(255, 243, 196, alpha), width=int(2.4 * SS))
dust = im.resize((S, S), Image.LANCZOS)

layers = [core, inner, outer, glow, dust]
for meta, img in zip(PARAMS["layers"], layers):
    img.save(OUT / meta["file"], optimize=True)
(OUT / "aura-formation.json").write_text(json.dumps(PARAMS, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

def composite(t, size=640):
    """One preview frame: layers rotated per spec, squashed to ground plane."""
    frame = Image.new("RGBA", (size, int(size * 0.62)), (16, 22, 44, 255))
    for meta, img in zip(PARAMS["layers"], layers):
        ang = -360.0 * t / meta["spinSecondsPerRev"]  # PIL rotates CCW; spec CW = negative
        rot = img.rotate(ang, resample=Image.BICUBIC)
        if meta["file"].startswith("04"):
            a = rot.split()[3].point(lambda v: int(v * (0.75 + 0.25 * math.sin(2 * math.pi * t / 2))))
            rot.putalpha(a)
        sq = rot.resize((size, int(size * PARAMS["squashY"])), Image.LANCZOS)
        frame.alpha_composite(sq, (0, (frame.height - sq.height) // 2))
    return frame.convert("RGB")

composite(1.2).save(OUT / "preview-composite.png", optimize=True)
frames = [composite(8 * i / 64, 384) for i in range(64)]
frames[0].save(OUT / "preview-8s-loop.webp", save_all=True, append_images=frames[1:],
               duration=125, loop=0, quality=68)
print("wrote", [m["file"] for m in PARAMS["layers"]], "+ json + previews to", OUT)
