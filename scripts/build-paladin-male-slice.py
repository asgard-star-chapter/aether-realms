#!/usr/bin/env python3
# 《星界紀元》聖盾男角垂直切片 (v3707, 共同美術憲章首階段續)
# 基準: 男角設計圖 (銀藍短髮/金翼冠飾/琥珀眼/毛領/銀甲藍披風/大星紋塔盾/星紋長劍)。
# 在 paladin-paperdoll.blend (含六 action) 上: 隱藏 PD_helm (無髮銀盔 = v3691 240 退步主因),
# 新增 PD_male 分層 (髮束/翼冠/毛領/腰布/盾星紋), 放大塔盾, 渲染正(S)/側(E)/背(N)
# 待機+行走 + SE 待機, 與 168 女角 / 舊 240 同格 A/B 對照後才決定是否擴全 240。
# 未達 168 身分與品質門檻前不得啟用於遊戲 (女角維持 168, 男角維持 rig)。
#
# 用法:
#   blender -b --python scripts/build-paladin-male-slice.py -- render
#   python3 scripts/build-paladin-male-slice.py compose
# 環境變數: PD_OUT (模型輸出目錄), PD_REPO (repo 根目錄, 取 168/240 圖集做 A/B)
import os, sys, math, json, hashlib

OUT = os.environ.get("PD_OUT", os.path.expanduser("~/workspace/aether-realms/assets/paladin-model"))
REPO = os.environ.get("PD_REPO", os.path.expanduser("~/workspace/aether-realms/repo"))
FRAMES = os.path.join(OUT, "male-slice-frames")
RES = (384, 512)
CAM_ELEV_DEG = 32.0
CAM_ORTHO_SCALE = 2.55
CAM_TARGET = (0, 0, 0.84)
# (label, azimuth, action, frame)
SHOTS = [("S-idle", (0, -1), "paladin_idle", 1), ("E-idle", (1, 0), "paladin_idle", 1),
         ("N-idle", (0, 1), "paladin_idle", 1), ("SE-idle", (0.7071, -0.7071), "paladin_idle", 1),
         ("S-walk", (0, -1), "paladin_walk", 3), ("E-walk", (1, 0), "paladin_walk", 3),
         ("N-walk", (0, 1), "paladin_walk", 3), ("SE-walk", (0.7071, -0.7071), "paladin_walk", 3)]


def compose():
    from PIL import Image, ImageDraw, ImageFont
    font_path = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"
    def font(size):
        try:
            return ImageFont.truetype(font_path, size, index=1)
        except Exception:
            return ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", size)
    BG = (26, 34, 51, 255)
    labels = {"S-idle": "男切片 正面待機", "E-idle": "男切片 側面待機", "N-idle": "男切片 背面待機(髮/披風)",
              "SE-idle": "男切片 斜前待機", "S-walk": "男切片 正面行走", "E-walk": "男切片 側面行走",
              "N-walk": "男切片 背面行走", "SE-walk": "男切片 斜前行走"}
    cells = []
    report = {}
    for label, _az, _act, _fr in SHOTS:
        path = os.path.join(FRAMES, f"{label}.png")
        img = Image.open(path).convert("RGBA")
        alpha = img.getchannel("A")
        bbox = alpha.getbbox()
        report[label] = {"sha256": hashlib.sha256(open(path, "rb").read()).hexdigest()[:16],
                         "alphaBBox": bbox, "bboxH": bbox[3] - bbox[1] if bbox else 0}
        cells.append((labels[label], img))
    # A/B: 168 女角 S 待機 (cell 160, row0) 與舊 240 S 待機, 放大到同高對照
    def atlas_cell(fname, col=0, row=0):
        at = Image.open(os.path.join(REPO, fname)).convert("RGBA")
        cell = at.crop((col * 160, row * 160, col * 160 + 160, row * 160 + 160))
        return cell.resize((384, 384), Image.LANCZOS)
    ab = [("168 女角 S待機 (在用基準)", atlas_cell("vanguard-atlas.webp")),
          ("舊240 S待機 (已回復未用)", atlas_cell("vanguard-atlas-240.webp"))]
    cw, ch, bar, head = RES[0], RES[1], 40, 56
    cols, rows = 4, 2
    sheet = Image.new("RGBA", (cols * cw, head + rows * (ch + bar) + 384 + bar), BG)
    d = ImageDraw.Draw(sheet)
    d.text((16, 12), "聖盾男角垂直切片 v3707 (銀藍短髮/翼冠/毛領/大星紋盾, 斜俯視真渲染, 未啟用)",
           font=font(26), fill=(240, 220, 160, 255))
    for i, (label, img) in enumerate(cells):
        x, y = (i % cols) * cw, head + (i // cols) * (ch + bar)
        sheet.alpha_composite(img, (x, y))
        d.rectangle([x, y + ch, x + cw, y + ch + bar], fill=(16, 21, 34, 255))
        d.text((x + 14, y + ch + 6), label, font=font(24), fill=(230, 236, 248, 255))
    y0 = head + rows * (ch + bar)
    for i, (label, img) in enumerate(ab):
        x = i * cw
        sheet.alpha_composite(img, (x, y0))
        d.rectangle([x, y0 + 384, x + cw, y0 + 384 + bar], fill=(16, 21, 34, 255))
        d.text((x + 14, y0 + 390), label, font=font(22), fill=(230, 236, 248, 255))
    d.text((2 * cw + 14, y0 + 40), "A/B 判讀見 docs/paladin-240-remake-audit.md",
           font=font(24), fill=(240, 220, 160, 255))
    d.text((2 * cw + 14, y0 + 90), "未達 168 門檻不啟用: 女角維持 168, 男角維持 rig",
           font=font(24), fill=(230, 236, 248, 255))
    out = os.path.join(OUT, "paladin-male-slice-v3707.png")
    sheet.save(out)
    with open(os.path.join(OUT, "male-slice-report.json"), "w") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print("SHEET", out, sheet.size)
    print(json.dumps(report, ensure_ascii=False))


try:
    import bpy
    from mathutils import Vector, Matrix
except ImportError:
    compose()
    sys.exit(0)

# ---------------- Blender 建模 ----------------
os.makedirs(FRAMES, exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=os.path.join(OUT, "paladin-paperdoll.blend"))
scene = bpy.context.scene
arm = bpy.data.objects["paladin_armature"]

for coll in list(bpy.data.collections):
    if coll.name == "PD_male":
        for ob in list(coll.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.collections.remove(coll)
male = bpy.data.collections.new("PD_male")
scene.collection.children.link(male)
helm_coll = bpy.data.collections.get("PD_helm")
if helm_coll:
    helm_coll.hide_render = True   # 男角不戴無髮銀盔 (240 退步主因)

def mat(name, color, rough=0.5, metal=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return m

HAIR = mat("male_hair", (0.60, 0.71, 0.90), 0.55)
HAIR_D = mat("male_hair_shadow", (0.40, 0.54, 0.80), 0.6)
HAIR_L = mat("male_hair_light", (0.78, 0.86, 0.98), 0.5)
GOLD = mat("pd_gold", (0.95, 0.70, 0.24), 0.3, 0.9)
GEM = mat("pd_gem", (0.15, 0.45, 1.0), 0.2, 0.1)
BLUE = mat("pd_blue", (0.10, 0.26, 0.68), 0.62, 0.05)
FUR = mat("male_fur", (0.94, 0.95, 0.97), 0.9)
DARK = mat("male_dark", (0.16, 0.10, 0.06), 0.4)
WHITE = mat("male_white", (1, 1, 1), 0.35)

def finish(ob, bone, material):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    male.objects.link(ob)
    if material:
        ob.data.materials.clear(); ob.data.materials.append(material)
    vg = ob.vertex_groups.new(name=bone)
    vg.add(list(range(len(ob.data.vertices))), 1.0, 'REPLACE')
    mod = ob.modifiers.new("Armature", 'ARMATURE'); mod.object = arm
    ob.parent = arm
    ob["paper_doll_layer"] = "male"
    ob["anchor_bone"] = bone
    return ob

def ellipsoid(name, loc, scale, bone, material, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, location=loc)
    ob = bpy.context.active_object; ob.name = name
    ob.scale = scale; ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in ob.data.polygons: p.use_smooth = True
    return finish(ob, bone, material)

def box(name, loc, scale, bone, material, rot=(0, 0, 0), bevel=0.01):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    ob = bpy.context.active_object; ob.name = name
    ob.scale = scale; ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        m = ob.modifiers.new("bev", 'BEVEL'); m.width = bevel; m.segments = 2
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier=m.name)
    return finish(ob, bone, material)

def cone(name, loc, r, h, bone, material, rot=(0, 0, 0), scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=0.0, depth=h, vertices=16, location=loc)
    ob = bpy.context.active_object; ob.name = name
    ob.scale = scale; ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in ob.data.polygons: p.use_smooth = True
    return finish(ob, bone, material)

def torus(name, loc, major, minor, bone, material, scale=(1, 1, 1), rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor,
                                     major_segments=36, minor_segments=10, location=loc)
    ob = bpy.context.active_object; ob.name = name
    ob.scale = scale; ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in ob.data.polygons: p.use_smooth = True
    return finish(ob, bone, material)

R = math.radians

# ---------- 頭髮: 銀藍短髮 (覆蓋素體髮團, 前額髮束/側鬢/後腦髮量/頭頂翹束) ----------
ellipsoid("male_hair_cap", (0, 0.035, 1.535), (0.295, 0.265, 0.27), "head", HAIR)
ellipsoid("male_hair_back", (0, 0.145, 1.40), (0.27, 0.16, 0.24), "head", HAIR_D)  # 背面有髮
# 前額髮束 (尖端朝下, 交錯長短)
for i, (x, z, tilt) in enumerate([(-0.19, 1.52, 18), (-0.10, 1.50, 8), (0.0, 1.53, -4),
                                  (0.10, 1.50, -10), (0.19, 1.52, -20)]):
    cone(f"male_fringe_{i}", (x, -0.215, z + 0.03), 0.082, 0.24, "head",
         HAIR_L if i % 2 else HAIR, rot=(R(168), 0, R(tilt)), scale=(1, 0.55, 1))
# 側鬢髮束
for s, side in ((-1, 'R'), (1, 'L')):
    cone(f"male_sideburn_{side}", (s * 0.255, -0.07, 1.40), 0.07, 0.30, "head", HAIR,
         rot=(R(175), 0, R(s * -10)), scale=(0.7, 1, 1))
    cone(f"male_side_spike_{side}", (s * 0.27, 0.05, 1.52), 0.065, 0.22, "head", HAIR_D,
         rot=(R(150), 0, R(s * -42)), scale=(0.7, 1, 1))
# 頭頂翹束 (呆毛/亂翹)
for i, (x, y, rz, rx) in enumerate([(0.02, -0.02, -18, -14), (-0.10, 0.05, 26, 10),
                                    (0.13, 0.06, -38, 16), (-0.02, 0.12, 8, 30)]):
    cone(f"male_tuft_{i}", (x, y, 1.79), 0.055, 0.20, "head", HAIR_L,
         rot=(R(rx), 0, R(rz)), scale=(1, 0.6, 1))
# 後腦下緣髮尖 (背面輪廓)
for i, x in enumerate((-0.16, -0.05, 0.06, 0.17)):
    cone(f"male_nape_{i}", (x, 0.235, 1.28), 0.06, 0.20, "head", HAIR_D,
         rot=(R(160), 0, R(x * 60)), scale=(1, 0.6, 1))

# ---------- 臉: 瞳孔/高光/眉 (琥珀眼素體已有) ----------
for s, side in ((-1, 'R'), (1, 'L')):
    ellipsoid(f"male_pupil_{side}", (s * 0.095, -0.222, 1.425), (0.020, 0.012, 0.034), "head", DARK)
    ellipsoid(f"male_glint_{side}", (s * 0.082, -0.232, 1.455), (0.010, 0.008, 0.014), "head", WHITE)
    box(f"male_brow_{side}", (s * 0.10, -0.215, 1.515), (0.055, 0.012, 0.012), "head", HAIR_D,
        rot=(0, 0, R(s * -8)), bevel=0.005)

# ---------- 金翼冠飾: 金環 + 中央藍寶石菱形 + 兩側白翼 ----------
torus("male_circlet", (0, -0.01, 1.545), 0.272, 0.020, "head", GOLD,
      scale=(1, 0.92, 1), rot=(R(-8), 0, 0))
cone("male_circlet_gem_top", (0, -0.262, 1.60), 0.045, 0.09, "head", GEM, scale=(1, 0.45, 1))
cone("male_circlet_gem_bot", (0, -0.262, 1.515), 0.045, 0.09, "head", GEM,
     rot=(R(180), 0, 0), scale=(1, 0.45, 1))
for s, side in ((-1, 'R'), (1, 'L')):
    for j, (dz, ang, ln) in enumerate([(0.10, 52, 0.30), (0.03, 34, 0.24), (-0.04, 16, 0.18)]):
        cone(f"male_wing_{side}_{j}", (s * (0.29 + ln * 0.28), 0.01, 1.58 + dz), 0.045, ln,
             "head", FUR, rot=(0, R(s * -ang), 0), scale=(1.15, 0.30, 1))

# ---------- 毛領 + 藍腰布 ----------
torus("male_fur_collar", (0, 0.02, 1.13), 0.20, 0.060, "chest", FUR, scale=(1.15, 0.85, 1))
for i in range(10):
    a = 2 * math.pi * i / 10
    if math.sin(a) < -0.55:
        continue  # 前方不堆毛球, 避免遮下巴/胸甲十字
    ellipsoid(f"male_fur_puff_{i}", (0.24 * math.cos(a), 0.17 * math.sin(a) + 0.02, 1.14),
              (0.070, 0.060, 0.062), "chest", FUR)
box("male_tabard", (0, -0.185, 0.60), (0.085, 0.018, 0.24), "hips", BLUE, rot=(R(6), 0, 0))
box("male_tabard_trim", (0, -0.20, 0.40), (0.085, 0.014, 0.022), "hips", GOLD, rot=(R(6), 0, 0))
cone("male_tabard_gem", (0, -0.215, 0.78), 0.04, 0.09, "hips", GEM, scale=(1, 0.45, 1))

# ---------- 塔盾放大 + 金色八芒星紋 (舊盾小而扁 = 退步項) ----------
SHIELD_C = Vector((0.60, -0.13, 0.74))
shield_coll = bpy.data.collections.get("PD_shield")
scale_m = (Matrix.Translation(SHIELD_C) @ Matrix.Diagonal((1.5, 1.0, 1.45, 1.0))
           @ Matrix.Translation(-SHIELD_C))
if shield_coll:
    for ob in shield_coll.objects:
        ob.matrix_world = scale_m @ ob.matrix_world
# 八芒星 (長短交錯) 貼盾面
star_c = Vector((0.60, -0.315, 0.80))
verts = []
for i in range(16):
    a = math.pi * i / 8 + math.pi / 2
    r = 0.21 if i % 2 == 0 else 0.075
    verts.append((star_c.x + r * math.cos(a) * 0.82, star_c.y, star_c.z + r * math.sin(a)))
me = bpy.data.meshes.new("male_shield_star")
me.from_pydata(verts, [], [tuple(range(16))]); me.update()
star = bpy.data.objects.new("male_shield_star", me); scene.collection.objects.link(star)
sol = star.modifiers.new("sol", 'SOLIDIFY'); sol.thickness = 0.025
bpy.context.view_layer.objects.active = star
bpy.ops.object.modifier_apply(modifier=sol.name)
finish(star, "hand.L", GOLD)
tilt_m = (Matrix.Translation(SHIELD_C) @ Matrix.Rotation(R(-14), 4, 'Z')
          @ Matrix.Rotation(R(10), 4, 'X') @ Matrix.Translation(-SHIELD_C))
star.matrix_world = tilt_m @ star.matrix_world
gem = ellipsoid("male_shield_gem", (0.60, -0.355, 0.80), (0.045, 0.03, 0.06), "hand.L", GEM)
gem.matrix_world = tilt_m @ gem.matrix_world

field = bpy.data.objects.get("shield_field")
if field:
    field.data.materials.clear()
    field.data.materials.append(mat("male_shield_blue", (0.04, 0.16, 0.55), 0.5, 0.05))
box("male_cape_trim", (0, 0.305, 0.36), (0.29, 0.016, 0.028), "chest", GOLD)
box("male_cape_star_v", (0, 0.315, 0.72), (0.022, 0.014, 0.11), "chest", GOLD)
box("male_cape_star_h", (0, 0.315, 0.72), (0.11, 0.014, 0.022), "chest", GOLD)

# ---------- 燈光/鏡頭/渲染 ----------
cam = bpy.data.objects.get("cam")
scene.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = CAM_ORTHO_SCALE
scene.render.engine = 'CYCLES'
scene.cycles.samples = 32; scene.cycles.device = 'CPU'
scene.render.film_transparent = True
scene.render.resolution_x, scene.render.resolution_y = RES
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'

for label, az, act_name, frame in SHOTS:
    arm.animation_data.action = bpy.data.actions[act_name]
    scene.frame_set(frame)
    el = R(CAM_ELEV_DEG)
    pos = Vector(CAM_TARGET) + 6 * Vector((math.cos(el) * az[0], math.cos(el) * az[1], math.sin(el)))
    cam.location = pos
    cam.rotation_euler = (Vector(CAM_TARGET) - pos).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = os.path.join(FRAMES, f"{label}.png")
    bpy.ops.render.render(write_still=True)
    print("RENDERED", label)

arm.animation_data.action = bpy.data.actions["paladin_idle"]
scene.frame_set(1)
scene["male_slice"] = "paladin male v3707: PD_male hair/circlet/fur/tabard/shield-star, helm hidden, NOT enabled in game"
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "paladin-male-slice.blend"))
print(f"MALE_SLICE_DONE objects={len(male.objects)}")
