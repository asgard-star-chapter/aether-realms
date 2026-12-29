#!/usr/bin/env python3
# 《星界紀元》聖盾 240 幀圖集渲染/打包 (v3688)
# 八方向 x 30 幀 (idle4/walk8/attack6/hurt3/cast3/death6, 見
# assets/character/atlas-240.json) 以固定斜俯視 32° 正交鏡頭逐方向真渲染
# (非翻轉/旋轉冒充), 打包 4800x1280 透明 WebP (30 欄 x 8 列, 160px 格)。
#
# 用法:
#   blender-softwaregl -b --python scripts/build-paladin-atlas240.py -- render 0 1
#     (參數為要渲染的方向索引 0-7, 可多程序平行分工; 方向順序 s,sw,w,nw,n,ne,e,se)
#   python3 scripts/build-paladin-atlas240.py pack
#     (驗證 240 幀齊全/逐格雜湊唯一/無空幀, 打包 vanguard-atlas-240.webp
#      與 proof contact sheet)
# 環境變數: PD_OUT (模型/輸出目錄), PD_BLEND, PD_ATLAS_OUT (webp 輸出路徑)
import os, sys, math, json, hashlib

OUT = os.environ.get("PD_OUT", os.path.expanduser("~/workspace/aether-realms/assets/paladin-model"))
BLEND = os.environ.get("PD_BLEND", os.path.join(OUT, "paladin-paperdoll.blend"))
FRAMES = os.path.join(OUT, "atlas240-frames")
DIRECTIONS = [("s", (0, -1)), ("sw", (-0.7071, -0.7071)), ("w", (-1, 0)), ("nw", (-0.7071, 0.7071)),
              ("n", (0, 1)), ("ne", (0.7071, 0.7071)), ("e", (1, 0)), ("se", (0.7071, -0.7071))]
ACTIONS = [("idle", 4), ("walk", 8), ("attack", 6), ("hurt", 3), ("cast", 3), ("death", 6)]
CAM_ELEV_DEG = 32.0
CAM_TARGET = (0, 0, 0.84)
# 渲染 288x288, ortho_scale 4.8 => 60 px/世界單位; 格內原點 (腳底) 錨 (80,138),
# 原點在渲染幀投影位置 (144, 187) (target z=0.84, cos32° 投影), pack 時裁格。
RES = 288
ORTHO_SCALE = 4.8
CELL = 160
ORIGIN_IN_FRAME = (144, 187)
ORIGIN_IN_CELL = (80, 138)


def pack():
    from PIL import Image, ImageDraw, ImageFont
    atlas = Image.new("RGBA", (CELL * 30, CELL * 8), (0, 0, 0, 0))
    hashes, cells = {}, []
    col_of = {}
    col = 0
    for action, n in ACTIONS:
        col_of[action] = col
        col += n
    for row, (dir_name, _az) in enumerate(DIRECTIONS):
        for action, n in ACTIONS:
            for i in range(n):
                path = os.path.join(FRAMES, f"{dir_name}-{action}-{i + 1}.png")
                assert os.path.exists(path), f"missing frame {path}"
                im = Image.open(path).convert("RGBA")
                assert im.size == (RES, RES), (path, im.size)
                left = ORIGIN_IN_FRAME[0] - ORIGIN_IN_CELL[0]
                top = ORIGIN_IN_FRAME[1] - ORIGIN_IN_CELL[1]
                cell = im.crop((left, top, left + CELL, top + CELL))
                bbox = cell.getchannel("A").getbbox()
                assert bbox, f"empty cell {path}"
                h = hashlib.sha256(cell.tobytes()).hexdigest()
                assert h not in hashes, f"duplicate cell {path} == {hashes.get(h)}"
                hashes[h] = path
                atlas.paste(cell, ((col_of[action] + i) * CELL, row * CELL))
                cells.append({"dir": dir_name, "action": action, "frame": i + 1,
                              "col": col_of[action] + i, "row": row, "bbox": bbox, "sha256": h})
    assert len(cells) == 240, len(cells)
    out_webp = os.environ.get("PD_ATLAS_OUT",
                              os.path.join(os.path.dirname(os.path.abspath(__file__)), "..",
                                           "vanguard-atlas-240.webp"))
    atlas.save(out_webp, "WEBP", quality=90, method=6)
    # proof contact sheet: 每方向 idle1/walk3/attack4/death6 縮圖 + 標籤
    font_path = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"
    try:
        font = ImageFont.truetype(font_path, 22, index=1)
    except Exception:
        font = ImageFont.load_default()
    picks = [("idle", 0), ("walk", 2), ("attack", 3), ("cast", 2), ("death", 5)]
    sheet = Image.new("RGBA", (CELL * len(picks) + 90, CELL * 8 + 50), (26, 34, 51, 255))
    d = ImageDraw.Draw(sheet)
    d.text((16, 12), "聖盾 240 幀圖集 proof (八方向 x idle/walk/attack/cast/death 代表幀)", fill=(240, 220, 160, 255), font=font)
    for row, (dir_name, _az) in enumerate(DIRECTIONS):
        d.text((16, 50 + row * CELL + 64), dir_name.upper(), fill=(255, 255, 255, 255), font=font)
        for j, (action, i) in enumerate(picks):
            cell = atlas.crop(((col_of[action] + i) * CELL, row * CELL,
                               (col_of[action] + i + 1) * CELL, (row + 1) * CELL))
            sheet.alpha_composite(cell, (90 + j * CELL, 50 + row * CELL))
    proof = os.path.join(OUT, "paladin-atlas240-proof.png")
    sheet.save(proof)
    report = {"frames": 240, "uniqueCells": len(hashes), "atlas": os.path.abspath(out_webp),
              "atlasBytes": os.path.getsize(out_webp), "proof": proof, "cells": cells}
    with open(os.path.join(OUT, "atlas240-report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print("PACK_OK", report["atlas"], report["atlasBytes"], "unique", len(hashes))


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
if args and args[0] == "pack":
    pack()
    sys.exit(0)
assert args and args[0] == "render", "usage: render <dirIdx...> | pack"
dir_indices = [int(a) for a in args[1:]] or list(range(8))

# ---------------- Blender 渲染 ----------------
import bpy
from mathutils import Vector

os.makedirs(FRAMES, exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=BLEND)
scene = bpy.context.scene
for coll in bpy.data.collections:
    if coll.name.startswith("PD_"):
        coll.hide_render = False
arm = bpy.data.objects["paladin_armature"]
cam = bpy.data.objects["cam"]
scene.camera = cam
cam.data.type = 'ORTHO'
cam.data.ortho_scale = ORTHO_SCALE
scene.render.engine = 'CYCLES'
scene.cycles.samples = 6
scene.cycles.device = 'CPU'
scene.cycles.use_denoising = True
# 簡化光線路徑 (圖集小尺寸顯示, 實測與全路徑目視無差, 約快 40%)
lp = scene.cycles
lp.max_bounces = 2; lp.diffuse_bounces = 1; lp.glossy_bounces = 1
lp.transmission_bounces = 0; lp.volume_bounces = 0; lp.transparent_max_bounces = 2
lp.caustics_reflective = False; lp.caustics_refractive = False
lp.use_fast_gi = True
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = RES
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'

for row in dir_indices:
    dir_name, azimuth = DIRECTIONS[row]
    el = math.radians(CAM_ELEV_DEG)
    pos = Vector(CAM_TARGET) + 6 * Vector((math.cos(el) * azimuth[0],
                                            math.cos(el) * azimuth[1], math.sin(el)))
    cam.location = pos
    cam.rotation_euler = (Vector(CAM_TARGET) - pos).to_track_quat('-Z', 'Y').to_euler()
    for action, n in ACTIONS:
        arm.animation_data.action = bpy.data.actions[f"paladin_{action}"]
        for i in range(n):
            scene.frame_set(i + 1)
            scene.render.filepath = os.path.join(FRAMES, f"{dir_name}-{action}-{i + 1}.png")
            bpy.ops.render.render(write_still=True)
            print("RENDERED", scene.render.filepath, flush=True)
print("ATLAS240_RENDER_DONE", dir_indices)
