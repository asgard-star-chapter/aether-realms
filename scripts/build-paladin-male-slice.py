#!/usr/bin/env python3
# 《星界紀元》聖盾男角垂直切片迭代4 (v3714, 髮束曲線流向/臉部陰影)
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
FRAMES = os.path.join(OUT, "male-slice4-frames")
RES = (384, 512)
CAM_ELEV_DEG = 32.0
CAM_ORTHO_SCALE = 2.62
CAM_TARGET = (0, 0, 0.88)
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
    prev = Image.open(os.path.join(OUT, "male-slice3-frames", "S-idle.png")).convert("RGBA")
    prev = prev.resize((288, 384), Image.LANCZOS)
    prev_cell = Image.new("RGBA", (384, 384), (0, 0, 0, 0)); prev_cell.alpha_composite(prev, (48, 0))
    ab = [("168 女角 S待機 (在用基準)", atlas_cell("vanguard-atlas.webp")),
          ("v3713 男切片 S待機 (迭代3)", prev_cell),
          ("舊240 S待機 (已回復未用)", atlas_cell("vanguard-atlas-240.webp"))]
    cw, ch, bar, head = RES[0], RES[1], 40, 56
    cols, rows = 4, 2
    sheet = Image.new("RGBA", (cols * cw, head + rows * (ch + bar) + 384 + bar), BG)
    d = ImageDraw.Draw(sheet)
    d.text((16, 12), "聖盾男角切片迭代4 v3714 (髮束曲線流向/臉部陰影, 斜俯視真渲染, 未啟用)",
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
    d.text((3 * cw + 14, y0 + 40), "A/B 判讀見 docs/paladin-240-remake-audit.md",
           font=font(24), fill=(240, 220, 160, 255))
    d.text((3 * cw + 14, y0 + 90), "未達 168 門檻不啟用: 女角維持 168, 男角維持 rig",
           font=font(24), fill=(230, 236, 248, 255))
    out = os.path.join(OUT, "paladin-male-slice-v3714.png")
    sheet.save(out)
    with open(os.path.join(OUT, "male-slice4-report.json"), "w") as f:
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

HAIR = mat("male_hair", (0.16, 0.30, 0.72), 0.5)
HAIR_D = mat("male_hair_shadow", (0.07, 0.16, 0.48), 0.55)
HAIR_L = mat("male_hair_light", (0.23, 0.39, 0.79), 0.45)
HAIR_HL = mat("male_hair_highlight", (0.38, 0.55, 0.92), 0.38)  # 髮絲高光帶
ENAMEL = mat("male_enamel", (0.05, 0.20, 0.62), 0.25, 0.15)  # 甲紋藍琺瑯
SILVER_D = mat("male_silver_dark", (0.45, 0.50, 0.58), 0.35, 0.85)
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

def plate(name, loc, length, width, bone, material, rot=(0, 0, 0), bend=0.05, thick=0.008, soft=False, sweep=0.0):
    """雕刻髮片: 彎曲葉形薄片 (根窄/中寬/尖端收尖, 中央隆起), 取代 v3707 錐體髮束。
    局部座標: 長度沿 -Z 下垂, 寬沿 X, 前面朝 -Y, bend 使尖端向後 (+Y) 彎。"""
    rows, cols = 10, 7
    verts, faces = [], []
    for i in range(rows):
        t = i / (rows - 1)
        prof = (1 - t) ** 0.65 * (0.45 + 0.55 * math.sin(math.pi * min(1.0, t * 1.15)))
        if soft:  # 圓鈍髮尖: 尖端保留寬度, 後腦下緣不再齒狀
            prof = 0.46 + 0.54 * prof
        for j in range(cols):
            u = j / (cols - 1) * 2 - 1
            verts.append((u * width * prof + sweep * t * t, bend * t * t - 0.009 * (1 - u * u), -t * length))
    for i in range(rows - 1):
        for j in range(cols - 1):
            a = i * cols + j
            faces.append((a, a + 1, a + cols + 1, a + cols))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces); me.update()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    ob.location = loc; ob.rotation_euler = rot
    bpy.context.view_layer.objects.active = ob
    sol = ob.modifiers.new("sol", 'SOLIDIFY'); sol.thickness = thick
    bpy.ops.object.modifier_apply(modifier=sol.name)
    for pg in ob.data.polygons: pg.use_smooth = True
    return finish(ob, bone, material)

def face_texture():
    """程序化臉部貼圖 512x512 (透明底): 大眼琥珀瞳/睫毛/眉/腮紅/小嘴, 韓系 Q 版。"""
    W = H = 512
    px = [0.0] * (W * H * 4)
    def put(x, y, rgba):
        if 0 <= x < W and 0 <= y < H:
            i = (y * W + x) * 4
            a = rgba[3]
            for k in range(3):
                px[i + k] = rgba[k] * a + px[i + k] * (1 - a)
            px[i + 3] = max(px[i + 3], a)
    def ellipse(cx, cy, rx, ry, rgba):
        for y in range(int(cy - ry), int(cy + ry) + 1):
            for x in range(int(cx - rx), int(cx + rx) + 1):
                if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1:
                    put(x, y, rgba)
    def arc(cx, cy, rx, ry, a0, a1, thick, rgba):
        steps = 90
        for i in range(steps + 1):
            a = a0 + (a1 - a0) * i / steps
            ellipse(cx + rx * math.cos(a), cy + ry * math.sin(a), thick, thick, rgba)
    # 臉部陰影層 (迭代4): 瀏海下額影漸層 + 臉頰側影 + 下顎影, 柔邊多層疊 alpha
    for k in range(6):  # 額影: 頂部最深往下淡出
        ellipse(256, 470 - k * 14, 215 - k * 12, 46, (0.62, 0.42, 0.34, 0.16 - k * 0.022))
    for sx in (58, 454):  # 臉頰側影
        for k in range(4):
            ellipse(sx + (14 if sx < 256 else -14) * k, 250, 30 - k * 5, 150 - k * 18,
                    (0.66, 0.45, 0.36, 0.10 - k * 0.018))
    for k in range(4):  # 下顎/下巴影
        ellipse(256, 52 + k * 13, 150 - k * 26, 34, (0.66, 0.45, 0.36, 0.13 - k * 0.026))
    ellipse(256, 300, 26, 60, (1.0, 0.92, 0.84, 0.20))  # 鼻樑高光
    # 注意: Blender 影像原點在左下, v 向上; 眼睛中心 v=0.50
    for s in (-1, 1):
        cx, cy = 256 + s * 96, 252          # 眼中心
        ellipse(cx, cy, 52, 66, (1, 1, 1, 1))                    # 眼白
        for y in range(cy - 60, cy + 61):                        # 琥珀虹膜漸層
            for x in range(cx - 44, cx + 45):
                d = ((x - cx) / 44) ** 2 + ((y - cy) / 60) ** 2
                if d <= 1:
                    t = (y - (cy - 60)) / 120                    # 下亮上深
                    put(x, y, (0.55 + 0.45 * t, 0.28 + 0.38 * t, 0.05 + 0.10 * t, 1))
        ellipse(cx, cy - 4, 19, 30, (0.08, 0.04, 0.02, 1))       # 瞳孔
        ellipse(cx - 13, cy + 22, 11, 14, (1, 1, 1, 1))          # 大高光
        ellipse(cx + 14, cy - 20, 6, 8, (1, 0.95, 0.85, 0.9))    # 小高光
        arc(cx, cy + 6, 53, 65, math.radians(8), math.radians(172), 7, (0.16, 0.10, 0.08, 1))  # 上睫毛
        arc(cx, cy + 2, 51, 63, math.radians(205), math.radians(335), 3, (0.35, 0.20, 0.14, 0.8))  # 下眼線
        arc(cx, cy + 92, 44, 26, math.radians(15), math.radians(165), 6, (0.30, 0.42, 0.72, 1))  # 眉 (銀藍)
        arc(cx, cy + 30, 50, 52, math.radians(25), math.radians(155), 10, (0.62, 0.40, 0.30, 0.20))  # 眼窩影
        arc(cx, cy + 16, 54, 62, math.radians(30), math.radians(150), 3, (0.55, 0.34, 0.26, 0.55))   # 眼瞼褶
        ellipse(cx, cy - 72, 40, 12, (0.70, 0.46, 0.38, 0.16))  # 眼下柔影
        for k in range(3):  # 腮紅漸層 (外淡內濃)
            ellipse(cx + s * 34, cy - 78, 40 - k * 11, 19 - k * 5, (0.98, 0.55, 0.55, 0.16 + k * 0.10))
    arc(256, 128, 20, 13, math.radians(200), math.radians(340), 4, (0.72, 0.32, 0.30, 1))  # 小嘴
    ellipse(256, 168, 4, 6, (0.85, 0.60, 0.48, 0.7))             # 鼻尖
    arc(256, 176, 10, 22, math.radians(250), math.radians(320), 3, (0.72, 0.48, 0.38, 0.45))  # 鼻側影
    ellipse(256, 104, 18, 7, (0.78, 0.50, 0.42, 0.22))           # 唇下影
    img = bpy.data.images.get("male_face") or bpy.data.images.new("male_face", W, H, alpha=True)
    img.pixels = px
    img.pack()
    return img

def face_decal():
    """弧面臉部貼圖片: 貼合頭部正面 (±52°), UV 對應 face_texture。"""
    cols, rows = 21, 9
    z0, z1 = 1.285, 1.565
    verts, faces, uvs = [], [], []
    for i in range(rows):
        v = i / (rows - 1)
        z = z0 + (z1 - z0) * v
        shrink = 1 - 0.16 * (2 * v - 1) ** 2     # 上下收窄貼合頭形
        for j in range(cols):
            u = j / (cols - 1)
            a = math.radians(-52 + 104 * u)
            verts.append((0.282 * shrink * math.sin(a), -0.005 - 0.252 * shrink * math.cos(a), z))
            uvs.append((u, v))
    for i in range(rows - 1):
        for j in range(cols - 1):
            a = i * cols + j
            faces.append((a, a + 1, a + cols + 1, a + cols))
    me = bpy.data.meshes.new("male_face_decal")
    me.from_pydata(verts, [], faces); me.update()
    uv = me.uv_layers.new(name="UVMap")
    for loop in me.loops:
        uv.data[loop.index].uv = uvs[loop.vertex_index]
    ob = bpy.data.objects.new("male_face_decal", me); scene.collection.objects.link(ob)
    m = bpy.data.materials.new("male_face_mat"); m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    bsdf = nodes["Principled BSDF"]
    tex = nodes.new("ShaderNodeTexImage"); tex.image = face_texture()
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.6
    links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 0.22
    return finish(ob, "head", m)

R = math.radians

# ---------- 頭髮: 銀藍短髮 (迭代4 髮束曲線/流向: 側掃瀏海+高光帶+不規則長度) ----------
ellipsoid("male_hair_cap", (0, 0.035, 1.545), (0.27, 0.24, 0.25), "head", HAIR)
ellipsoid("male_hair_back", (0, 0.145, 1.40), (0.25, 0.145, 0.22), "head", HAIR_D)  # 背面有髮
# 前額瀏海後排: 深色長片, 髮尖一致往角色左側 (+X) 掃, 長度左長右短梯度
for i, x in enumerate((-0.21, -0.14, -0.07, 0.0, 0.07, 0.14, 0.21)):
    plate(f"male_fringe_back_{i}", (x, -0.185, 1.70), 0.22 - i * 0.012, 0.058, "head", HAIR_D,
          rot=(R(-14), 0, R(x * -55 - 6)), bend=0.03, sweep=0.045)
# 前排亮色短片: 側掃更明顯 + 長度不規則 (打破等距規律), 露眼
for i, (x, ln) in enumerate(zip((-0.185, -0.115, -0.045, 0.03, 0.10, 0.175),
                                (0.185, 0.165, 0.175, 0.145, 0.155, 0.125))):
    plate(f"male_fringe_front_{i}", (x, -0.218, 1.745), ln, 0.055, "head",
          HAIR_L if i % 2 else HAIR, rot=(R(-18), 0, R(x * -60 - 10)), bend=0.025, sweep=0.055)
# 瀏海高光帶: 細亮片貼前排上緣跟隨流向
for i, x in enumerate((-0.15, -0.05, 0.06)):
    plate(f"male_fringe_hl_{i}", (x, -0.232, 1.765), 0.10, 0.020, "head", HAIR_HL,
          rot=(R(-20), 0, R(x * -60 - 12)), bend=0.02, thick=0.005, sweep=0.04)
# 頭頂掃向髮片: 由髮旋往前左流, 高光片穿插
for i, x in enumerate((-0.175, -0.105, -0.035, 0.035, 0.105, 0.175)):
    plate(f"male_crown_{i}", (x, 0.12, 1.81), 0.25 - abs(i - 2) * 0.012, 0.070, "head",
          HAIR_L if i % 2 else HAIR, rot=(R(-72), 0, R(x * -40 - 8)), bend=0.10, sweep=0.035)
for i, x in enumerate((-0.10, 0.0, 0.10)):
    plate(f"male_crown_hl_{i}", (x, 0.10, 1.835), 0.16, 0.024, "head", HAIR_HL,
          rot=(R(-74), 0, R(x * -40 - 10)), bend=0.09, thick=0.005, sweep=0.03)
# 側面髮片: 鬢角雙層細片往前掃 + 耳後短片
for s, side in ((-1, 'R'), (1, 'L')):
    plate(f"male_sideburn_{side}", (s * 0.255, -0.10, 1.64), 0.30 if s > 0 else 0.27, 0.042,
          "head", HAIR, rot=(R(-8), R(s * 18), R(s * 12)), bend=0.04, sweep=s * 0.02)
    plate(f"male_sideburn2_{side}", (s * 0.265, -0.04, 1.66), 0.26, 0.040, "head", HAIR_L,
          rot=(R(-4), R(s * 24), R(s * 15)), bend=0.045, sweep=s * 0.025)
    plate(f"male_side_lock_{side}", (s * 0.275, 0.03, 1.68), 0.25, 0.048, "head", HAIR_D,
          rot=(R(4), R(s * 30), R(s * 18)), bend=0.05, soft=True, sweep=s * 0.03)
    plate(f"male_side_top_{side}", (s * 0.20, -0.02, 1.78), 0.21, 0.052, "head", HAIR_L,
          rot=(R(-30), R(s * 25), R(s * 38)), bend=0.06, sweep=s * 0.03)
# 後腦分層髮片: 髮尖往外側掃 + 長度/前後錯落不規則, soft 圓鈍尖
for i, x in enumerate((-0.20, -0.12, -0.04, 0.04, 0.12, 0.20)):
    plate(f"male_back_top_{i}", (x, 0.20, 1.70), (0.29, 0.25, 0.28, 0.26, 0.30, 0.24)[i],
          0.078, "head", HAIR if i % 2 else HAIR_L, rot=(R(20), 0, R(x * 45)),
          bend=0.06, soft=True, sweep=(0.04 if x > 0 else -0.04))
for i, x in enumerate((-0.18, -0.11, -0.04, 0.04, 0.11, 0.18)):
    plate(f"male_back_mid_{i}", (x, 0.228, 1.56), (0.24, 0.28, 0.25, 0.29, 0.24, 0.27)[i],
          0.075, "head", HAIR_L if i % 2 else HAIR, rot=(R(16), 0, R(x * 48)),
          bend=0.07, soft=True, sweep=(0.045 if x > 0 else -0.045))
for i, x in enumerate((-0.16, -0.10, -0.03, 0.03, 0.10, 0.16)):
    plate(f"male_back_low_{i}", (x, 0.238, 1.44), (0.26, 0.22, 0.25, 0.23, 0.27, 0.21)[i],
          0.072, "head", HAIR, rot=(R(8), 0, R(x * 50)),
          bend=0.09, soft=True, sweep=(0.035 if x > 0 else -0.035))
# 後腦高光帶: 中排上方細亮片
for i, x in enumerate((-0.12, 0.0, 0.12)):
    plate(f"male_back_hl_{i}", (x, 0.245, 1.62), 0.14, 0.026, "head", HAIR_HL,
          rot=(R(18), 0, R(x * 48)), bend=0.06, thick=0.005, soft=True,
          sweep=(0.03 if x >= 0 else -0.03))
# 頭頂翹束 (呆毛細片, 往左掃)
plate("male_ahoge", (0.03, -0.02, 1.82), 0.15, 0.030, "head", HAIR_L,
      rot=(R(-150), 0, R(-24)), bend=0.09, sweep=0.05)
plate("male_ahoge_2", (-0.05, 0.04, 1.81), 0.15, 0.028, "head", HAIR,
      rot=(R(-158), 0, R(20)), bend=0.07, sweep=-0.03)

# ---------- 臉: 程序化貼圖大眼 (迭代2 取代小瞳孔/眉物件) ----------
face_decal()

# ---------- 金翼冠飾: 金環 + 中央藍寶石菱形 + 兩側白翼 ----------
torus("male_circlet", (0, -0.01, 1.545), 0.272, 0.020, "head", GOLD,
      scale=(1, 0.92, 1), rot=(R(-8), 0, 0))
cone("male_circlet_gem_top", (0, -0.262, 1.60), 0.045, 0.09, "head", GEM, scale=(1, 0.45, 1))
cone("male_circlet_gem_bot", (0, -0.262, 1.515), 0.045, 0.09, "head", GEM,
     rot=(R(180), 0, 0), scale=(1, 0.45, 1))
for s, side in ((-1, 'R'), (1, 'L')):
    for j, (dz, elev, ln) in enumerate([(0.07, 38, 0.30), (0.01, 20, 0.26), (-0.05, 4, 0.21)]):
        plate(f"male_wing_{side}_{j}", (s * 0.25, 0.03, 1.56 + dz), ln, 0.055, "head", FUR,
              rot=(R(-10), R(s * -(90 + elev)), 0), bend=0.04, thick=0.012)
        plate(f"male_wing_gold_{side}_{j}", (s * 0.25, 0.045, 1.555 + dz), ln * 0.8, 0.042,
              "head", GOLD, rot=(R(-10), R(s * -(90 + elev - 8)), 0), bend=0.04, thick=0.010)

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
# ---------- 甲紋材質層 (迭代2): 金邊/藍琺瑯/寶石鑲嵌 ----------
torus("male_chest_filigree", (0, -0.205, 1.02), 0.112, 0.012, "chest", GOLD,
      scale=(1, 1, 1), rot=(R(90), 0, 0))
ellipsoid("male_chest_enamel", (0, -0.198, 1.02), (0.098, 0.020, 0.098), "chest", ENAMEL)
box("male_chest_cross_v", (0, -0.222, 1.02), (0.018, 0.012, 0.066), "chest", GOLD, bevel=0.004)
box("male_chest_cross_h", (0, -0.222, 1.045), (0.046, 0.012, 0.018), "chest", GOLD, bevel=0.004)
ellipsoid("male_chest_gem", (0, -0.232, 1.02), (0.026, 0.016, 0.034), "chest", GEM)
for s, side in ((-1, 'R'), (1, 'L')):
    ellipsoid(f"male_pauldron_enamel_{side}", (s * 0.415, 0.01, 1.17), (0.028, 0.095, 0.095),
              f"shoulder.{side}", ENAMEL)
    torus(f"male_pauldron_rim_{side}", (s * 0.425, 0.01, 1.17), 0.098, 0.013,
          f"shoulder.{side}", GOLD, rot=(0, R(90), 0))
    ellipsoid(f"male_pauldron_gem_{side}", (s * 0.45, 0.01, 1.17), (0.020, 0.034, 0.044),
              f"shoulder.{side}", GEM)
    ellipsoid(f"male_knee_gem_{side}", (s * 0.125, -0.125, 0.42), (0.034, 0.020, 0.044),
              f"shin.{side}", GEM)
    box(f"male_greave_stripe_{side}", (s * 0.13, -0.105, 0.26), (0.016, 0.012, 0.15),
        f"shin.{side}", GOLD, bevel=0.004)
    box(f"male_tasset_trim_{side}", (s * 0.13, -0.215, 0.58), (0.095, 0.012, 0.018),
        "hips", GOLD, bevel=0.004)
box("male_belt_buckle", (0, -0.20, 0.815), (0.055, 0.016, 0.038), "hips", GOLD, bevel=0.006)
cone("male_belt_gem", (0, -0.22, 0.815), 0.028, 0.06, "hips", GEM, scale=(1, 0.45, 1))
for i in range(8):  # 盾面金鉚釘環繞星紋
    a = math.pi * i / 4 + math.pi / 8
    rivet = ellipsoid(f"male_shield_rivet_{i}",
                      (0.60 + 0.235 * math.cos(a) * 0.82, -0.325, 0.80 + 0.235 * math.sin(a)),
                      (0.016, 0.012, 0.016), "hand.L", GOLD)
    rivet.matrix_world = tilt_m @ rivet.matrix_world
box("male_cape_trim", (0, 0.305, 0.36), (0.29, 0.016, 0.028), "chest", GOLD)
box("male_cape_star_v", (0, 0.315, 0.72), (0.022, 0.014, 0.11), "chest", GOLD)
box("male_cape_star_h", (0, 0.315, 0.72), (0.11, 0.014, 0.022), "chest", GOLD)

# ---------- 頭部比例 (迭代3): 繞頸根放大頭部往 168 Q 版靠 ----------
HEAD_PIVOT = Vector((0, 0, 1.30))
HEAD_SCALE = (1.16, 1.10, 1.10)
head_m = (Matrix.Translation(HEAD_PIVOT)
          @ Matrix.Diagonal((*HEAD_SCALE, 1.0)) @ Matrix.Translation(-HEAD_PIVOT))
for ob in list(male.objects):
    if ob.get("anchor_bone") == "head":
        ob.matrix_world = head_m @ ob.matrix_world
body = bpy.data.objects.get("paladin_base_body")
if body:
    head_gi = body.vertex_groups["head"].index
    for v in body.data.vertices:
        w = 0.0
        for g in v.groups:
            if g.group == head_gi:
                w = g.weight
        if w > 0:
            f = [1 + (HEAD_SCALE[k] - 1) * w for k in range(3)]
            v.co = HEAD_PIVOT + Vector(((v.co[k] - HEAD_PIVOT[k]) * f[k] for k in range(3)))
    body.data.update()
# 量測: 頭寬/總高 (QA 頭身比證據)
bpy.context.view_layer.update()
head_xs, top_z = [], 0.0
for ob in list(male.objects) + ([body] if body else []):
    if ob.get("anchor_bone") == "head" or ob is body:
        for c in ob.bound_box:
            wc = ob.matrix_world @ Vector(c)
            top_z = max(top_z, wc.z)
            if ob.name == "male_hair_cap":
                head_xs.append(wc.x)
print(f"HEAD_METRICS headW={max(head_xs)-min(head_xs):.3f} topZ={top_z:.3f} "
      f"headHeads={(top_z)/((max(head_xs)-min(head_xs))):.2f} scale={HEAD_SCALE}")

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
scene["male_slice"] = "paladin male v3714 iter4: side-swept hair strand curves/highlight bands/face shading detail, helm hidden, NOT enabled in game"
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "paladin-male-slice.blend"))
print(f"MALE_SLICE_DONE objects={len(male.objects)}")
