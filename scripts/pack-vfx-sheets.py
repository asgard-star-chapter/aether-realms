#!/usr/bin/env python3
"""Pack the v1.1 three-class VFX frame packs into per-skill WebP sheets.

Usage: pack-vfx-sheets.py <staging-dir> <repo-dir>
Staging layout: <pack>/assets/vfx/<class>/<skill>/<phase>_NN.png
Sheet layout: 8 columns x 4 rows (windup/release/impact/dissipate).
Ground skills cell=384 (source 1024, impact 512 kept at half scale);
screen skills cell=320 (source 512).
"""
import json, os, sys
from PIL import Image

PHASES = ["windup", "release", "impact", "dissipate"]
SKILLS = [("vanguard", "cleave"), ("vanguard", "whirl"), ("mage", "bolt"),
          ("mage", "frost"), ("ranger", "multi"), ("ranger", "trap")]
GROUND = {"cleave", "whirl", "frost", "trap"}

def find_skill_dir(staging, cls, skill):
    for pack in sorted(os.listdir(staging)):
        d = os.path.join(staging, pack, "assets", "vfx", cls, skill)
        if os.path.isdir(d):
            return d
    raise SystemExit(f"missing {cls}/{skill} under {staging}")

def main():
    staging, repo = sys.argv[1], sys.argv[2]
    for cls, skill in SKILLS:
        src = find_skill_dir(staging, cls, skill)
        man = json.load(open(os.path.join(src, "manifest.json")))
        cell = 384 if skill in GROUND else 320
        base = 1024 if skill in GROUND else 512
        sheet = Image.new("RGBA", (cell * 8, cell * 4), (0, 0, 0, 0))
        total = 0
        for row, phase in enumerate(PHASES):
            frames = man["phases"][phase]["frames"]
            assert len(frames) <= 8, (skill, phase, len(frames))
            for col, name in enumerate(frames):
                im = Image.open(os.path.join(src, name)).convert("RGBA")
                scale = cell / base
                w, h = max(1, round(im.width * scale)), max(1, round(im.height * scale))
                im = im.resize((w, h), Image.LANCZOS)
                sheet.alpha_composite(im, (col * cell + (cell - w) // 2,
                                           row * cell + (cell - h) // 2))
                total += 1
        out = os.path.join(repo, f"vfx-{cls}-{skill}.webp")
        sheet.save(out, "WEBP", quality=82, method=6)
        print(out, sheet.size, "frames", total, "bytes", os.path.getsize(out))

if __name__ == "__main__":
    main()
