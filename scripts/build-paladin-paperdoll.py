#!/usr/bin/env python3
# 《星界紀元》聖盾紙娃娃分層管線 (v3685)
# 在既有素體 (paladin-base.blend, 20 骨骼, 面向 -Y, 腳底原點 z=0) 上新增可個別開關的
# 裝備分層集合: PD_armor / PD_helm / PD_shield / PD_weapon / PD_cape。
# 每件裝備以剛性權重 (100% 單骨) 綁定對應骨骼, 之後動畫 keyframe 即可帶動。
# 不修改素體 mesh / 骨架。
#
# 用法:
#   blender -b --python scripts/build-paladin-paperdoll.py -- render
#   python3 scripts/build-paladin-paperdoll.py compose
# 環境變數: PD_OUT (輸出目錄), PD_BASE (素體 .blend 路徑)
# 預設輸出: ~/workspace/aether-realms/assets/paladin-model/
import os, sys, math

OUT = os.environ.get("PD_OUT", os.path.expanduser("~/workspace/aether-realms/assets/paladin-model"))
BASE = os.environ.get("PD_BASE", os.path.join(OUT, "paladin-base.blend"))
FRAMES = os.path.join(OUT, "paperdoll-frames")

# 八方向 = 鏡頭方位 (角色面向 -Y 為南; 相對角度與圖集 row 等價, 非翻轉圖片)
DIRECTIONS = [("S", (0, -1)), ("SW", (-0.7071, -0.7071)), ("W", (-1, 0)), ("NW", (-0.7071, 0.7071)),
              ("N", (0, 1)), ("NE", (0.7071, 0.7071)), ("E", (1, 0)), ("SE", (0.7071, -0.7071))]
CAM_ELEV_DEG = 32.0          # 斜俯視
CAM_ORTHO_SCALE = 2.3
CAM_TARGET = (0, 0, 0.84)
RES = (384, 512)


def compose():
    """把 Blender 渲染的單幀合成 contact sheet (在一般 python3 下執行)。"""
    from PIL import Image, ImageDraw, ImageFont
    font_path = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"
    def font(size):
        try:
            return ImageFont.truetype(font_path, size, index=1)  # TC
        except Exception:
            return ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", size)
    BG = (26, 34, 51, 255)
    def sheet(cells, cols, title, out_name):
        cw, ch, bar, head = RES[0], RES[1], 40, 56
        rows = math.ceil(len(cells) / cols)
        img = Image.new("RGBA", (cols * cw, head + rows * (ch + bar)), BG)
        d = ImageDraw.Draw(img)
        d.text((16, 12), title, font=font(28), fill=(240, 220, 160, 255))
        for i, (label, fname) in enumerate(cells):
            x, y = (i % cols) * cw, head + (i // cols) * (ch + bar)
            frame = Image.open(os.path.join(FRAMES, fname)).convert("RGBA")
            img.alpha_composite(frame, (x, y))
            d.rectangle([x, y + ch, x + cw, y + ch + bar], fill=(16, 21, 34, 255))
            d.text((x + 14, y + ch + 6), label, font=font(24), fill=(230, 236, 248, 255))
        path = os.path.join(OUT, out_name)
        img.save(path)
        print("SHEET", path, img.size)
    sheet([(f"{n} 方向", f"dir-{n}.png") for n, _ in DIRECTIONS], 4,
          "聖盾紙娃娃 全裝備 八方向 (斜俯視正交鏡頭, 同一姿勢旋轉鏡頭)", "paladin-paperdoll-8dir.png")
    sheet([("1 素體", "layer-1-base.png"), ("2 +護甲/披風", "layer-2-armor.png"),
           ("3 +頭盔", "layer-3-helm.png"), ("4 +劍盾 (全裝)", "layer-4-full.png")], 4,
          "聖盾紙娃娃 分層對照 (S 方向)", "paladin-paperdoll-layers.png")


try:
    import bpy
    from mathutils import Vector, Matrix
except ImportError:
    compose()
    sys.exit(0)

# ---------------- Blender 建模 ----------------
os.makedirs(FRAMES, exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=BASE)
scene = bpy.context.scene
arm = bpy.data.objects["paladin_armature"]
body = bpy.data.objects["paladin_base_body"]

# 冪等: 清掉上一輪的 PD 分層
for coll in list(bpy.data.collections):
    if coll.name.startswith("PD_"):
        for ob in list(coll.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.collections.remove(coll)

def mat(name, color, rough=0.5, metal=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return m

SILVER = mat("pd_silver", (0.82, 0.86, 0.92), 0.32, 0.85)
SILVER_D = mat("pd_silver_dark", (0.45, 0.50, 0.60), 0.42, 0.8)
GOLD = mat("pd_gold", (0.95, 0.70, 0.24), 0.3, 0.9)
BLUE = mat("pd_blue", (0.10, 0.26, 0.68), 0.62, 0.05)
BLUE_L = mat("pd_blue_light", (0.30, 0.52, 0.95), 0.55, 0.05)
BLADE = mat("pd_blade", (0.92, 0.95, 1.0), 0.18, 0.9)
GEM = mat("pd_gem", (0.15, 0.45, 1.0), 0.2, 0.1)

LAYERS = {}
for name in ("armor", "helm", "shield", "weapon", "cape"):
    c = bpy.data.collections.new(f"PD_{name}")
    scene.collection.children.link(c)
    LAYERS[name] = c

def finish(ob, layer, bone, material):
    """移入分層集合 + 材質 + 剛性權重綁骨 (armature modifier)。"""
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    LAYERS[layer].objects.link(ob)
    if material:
        ob.data.materials.clear(); ob.data.materials.append(material)
    vg = ob.vertex_groups.new(name=bone)
    vg.add(list(range(len(ob.data.vertices))), 1.0, 'REPLACE')
    mod = ob.modifiers.new("Armature", 'ARMATURE'); mod.object = arm
    ob.parent = arm
    ob["paper_doll_layer"] = layer
    ob["anchor_bone"] = bone
    return ob

def ellipsoid(name, loc, scale, layer, bone, material, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, location=loc)
    ob = bpy.context.active_object; ob.name = name
    ob.scale = scale; ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in ob.data.polygons: p.use_smooth = True
    return finish(ob, layer, bone, material)

def box(name, loc, scale, layer, bone, material, rot=(0, 0, 0), bevel=0.02):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    ob = bpy.context.active_object; ob.name = name
    ob.scale = scale; ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        m = ob.modifiers.new("bev", 'BEVEL'); m.width = bevel; m.segments = 2
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier=m.name)
    return finish(ob, layer, bone, material)

def tube(name, p0, p1, r0, r1, layer, bone, material, sides=14):
    p0, p1 = Vector(p0), Vector(p1); d = (p1 - p0).normalized()
    ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(ref).normalized(); v = d.cross(u).normalized()
    verts, faces = [], []
    for p, r in ((p0, r0), (p1, r1)):
        for j in range(sides):
            a = 2 * math.pi * j / sides
            verts.append(tuple(p + (u * math.cos(a) + v * math.sin(a)) * r))
    for j in range(sides):
        faces.append((j, (j + 1) % sides, (j + 1) % sides + sides, j + sides))
    c0, c1 = len(verts), len(verts) + 1
    verts += [tuple(p0), tuple(p1)]
    for j in range(sides):
        faces.append((c0, (j + 1) % sides, j))
        faces.append((c1, sides + j, sides + (j + 1) % sides))
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.update()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    for p in me.polygons: p.use_smooth = True
    return finish(ob, layer, bone, material)

def torus(name, loc, major, minor, layer, bone, material, scale=(1, 1, 1), rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor,
                                     major_segments=36, minor_segments=10, location=loc)
    ob = bpy.context.active_object; ob.name = name
    ob.scale = scale; ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in ob.data.polygons: p.use_smooth = True
    return finish(ob, layer, bone, material)

def cone(name, loc, r, h, layer, bone, material, rot=(0, 0, 0), scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=0.0, depth=h, vertices=20, location=loc)
    ob = bpy.context.active_object; ob.name = name
    ob.scale = scale; ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in ob.data.polygons: p.use_smooth = True
    return finish(ob, layer, bone, material)

R = math.radians

# ---------- armor: 胸甲/肩甲/裙甲/臂甲/腿甲 ----------
ellipsoid("armor_cuirass", (0, 0, 1.00), (0.265, 0.195, 0.235), "armor", "chest", SILVER)
ellipsoid("armor_chestplate", (0, -0.145, 1.04), (0.20, 0.065, 0.185), "armor", "chest", SILVER)
box("armor_cross_v", (0, -0.205, 1.05), (0.026, 0.016, 0.095), "armor", "chest", GOLD, bevel=0.006)
box("armor_cross_h", (0, -0.205, 1.085), (0.075, 0.016, 0.026), "armor", "chest", GOLD, bevel=0.006)
ellipsoid("armor_gem", (0, -0.20, 1.20), (0.035, 0.02, 0.045), "armor", "chest", GEM)
torus("armor_gorget", (0, 0, 1.205), 0.135, 0.035, "armor", "chest", SILVER, scale=(1, 0.8, 1))
torus("armor_belt", (0, 0, 0.805), 0.215, 0.03, "armor", "hips", GOLD, scale=(1, 0.78, 1))
# 裙甲 (藍布 + 銀甲片)
bpy.ops.mesh.primitive_cylinder_add(radius=0.25, depth=0.19, vertices=24, location=(0, 0, 0.715))
skirt = bpy.context.active_object; skirt.name = "armor_fauld"; skirt.scale = (1, 0.76, 1)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
finish(skirt, "armor", "hips", BLUE)
for s, side in ((-1, 'R'), (1, 'L')):
    box(f"armor_tasset_{side}", (s * 0.13, -0.155, 0.68), (0.10, 0.035, 0.13),
        "armor", "hips", SILVER, rot=(R(10), 0, 0))
    # 肩甲兩層
    ellipsoid(f"armor_pauldron_{side}", (s * 0.29, 0, 1.15), (0.15, 0.14, 0.12),
              "armor", f"shoulder.{side}", SILVER)
    ellipsoid(f"armor_pauldron_lame_{side}", (s * 0.335, 0, 1.045), (0.13, 0.12, 0.09),
              "armor", f"upper_arm.{side}", SILVER_D)
    torus(f"armor_pauldron_trim_{side}", (s * 0.29, 0, 1.10), 0.135, 0.016,
          "armor", f"shoulder.{side}", GOLD, scale=(1, 0.95, 1), rot=(0, R(s * 18), 0))
    # 臂甲
    tube(f"armor_rerebrace_{side}", (s * 0.30, 0, 1.08), (s * 0.42, 0, 0.90), 0.105, 0.09,
         "armor", f"upper_arm.{side}", SILVER)
    tube(f"armor_vambrace_{side}", (s * 0.45, 0, 0.86), (s * 0.52, 0, 0.66), 0.082, 0.07,
         "armor", f"forearm.{side}", SILVER)
    ellipsoid(f"armor_gauntlet_{side}", (s * 0.53, 0, 0.58), (0.072, 0.062, 0.10),
              "armor", f"hand.{side}", SILVER_D)
    # 腿甲
    ellipsoid(f"armor_poleyn_{side}", (s * 0.125, -0.055, 0.42), (0.082, 0.062, 0.082),
              "armor", f"shin.{side}", GOLD)
    ellipsoid(f"armor_greave_{side}", (s * 0.13, -0.015, 0.27), (0.09, 0.09, 0.17),
              "armor", f"shin.{side}", SILVER)
    box(f"armor_sabaton_{side}", (s * 0.13, -0.06, 0.065), (0.087, 0.145, 0.065),
        "armor", f"foot.{side}", SILVER_D, bevel=0.03)

# ---------- helm: 銀盔 (露臉) + 金環 + 藍羽飾 + 側翼 ----------
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20, location=(0, 0.015, 1.475))
helm = bpy.context.active_object; helm.name = "helm_dome"; helm.scale = (0.305, 0.28, 0.305)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
import bmesh
bm = bmesh.new(); bm.from_mesh(helm.data)
cut = [f for f in bm.faces
       if (helm.location + f.calc_center_median()).y < -0.07
       and (helm.location + f.calc_center_median()).z < 1.55]
bmesh.ops.delete(bm, geom=cut, context='FACES')
bm.to_mesh(helm.data); bm.free()
sol = helm.modifiers.new("sol", 'SOLIDIFY'); sol.thickness = 0.018
bpy.context.view_layer.objects.active = helm
bpy.ops.object.modifier_apply(modifier=sol.name)
for p in helm.data.polygons: p.use_smooth = True
finish(helm, "helm", "head", SILVER)
torus("helm_circlet", (0, 0.01, 1.50), 0.278, 0.03, "helm", "head", GOLD,
      scale=(1, 0.92, 1), rot=(R(-6), 0, 0))
ellipsoid("helm_gem", (0, -0.255, 1.52), (0.04, 0.022, 0.05), "helm", "head", GEM)
box("helm_nasal", (0, -0.255, 1.38), (0.032, 0.018, 0.10), "helm", "head", SILVER, bevel=0.008)
box("helm_crest_base", (0, 0.03, 1.725), (0.035, 0.22, 0.035), "helm", "head", GOLD, bevel=0.01)
box("helm_plume", (0, 0.03, 1.815), (0.028, 0.21, 0.095), "helm", "head", BLUE, bevel=0.025)
box("helm_plume_top", (0, 0.03, 1.885), (0.024, 0.155, 0.055), "helm", "head", BLUE_L, bevel=0.02)
for s, side in ((-1, 'R'), (1, 'L')):
    ellipsoid(f"helm_cheek_{side}", (s * 0.245, -0.06, 1.34), (0.05, 0.10, 0.13),
              "helm", "head", SILVER)
    cone(f"helm_wing_{side}", (s * 0.30, 0.01, 1.63), 0.05, 0.19,
         "helm", "head", GOLD, rot=(0, R(s * -38), 0), scale=(1, 0.45, 1))

# ---------- cape: 藍披風 (波浪網格) + 金扣 ----------
rows, cols = 8, 9
verts, faces = [], []
for i in range(rows):
    t = i / (rows - 1)
    for j in range(cols):
        u = j / (cols - 1) * 2 - 1
        x = u * 0.235 * (1 + 0.28 * t)
        y = 0.185 + 0.11 * t + 0.028 * math.sin(u * 3.1) * t
        z = 1.17 - 0.83 * t + 0.02 * math.cos(u * 3.1) * t
        verts.append((x, y, z))
for i in range(rows - 1):
    for j in range(cols - 1):
        a = i * cols + j
        faces.append((a, a + 1, a + 1 + cols, a + cols))
me = bpy.data.meshes.new("cape_cloth"); me.from_pydata(verts, [], faces); me.update()
cape = bpy.data.objects.new("cape_cloth", me); scene.collection.objects.link(cape)
sol = cape.modifiers.new("sol", 'SOLIDIFY'); sol.thickness = 0.014
bpy.context.view_layer.objects.active = cape
bpy.ops.object.modifier_apply(modifier=sol.name)
for p in cape.data.polygons: p.use_smooth = True
finish(cape, "cape", "chest", BLUE)
for s, side in ((-1, 'R'), (1, 'L')):
    ellipsoid(f"cape_clasp_{side}", (s * 0.155, -0.165, 1.13), (0.045, 0.03, 0.045),
              "cape", "chest", GOLD)

# ---------- shield: 左手 (+X) 塔盾, 藍面銀邊金十字 ----------
SHIELD_C = Vector((0.60, -0.13, 0.74))
def shield_plate(name, k, y_off, material):
    outline = [(-0.17, 0.24), (0.17, 0.24), (0.17, 0.02), (0.12, -0.16),
               (0, -0.27), (-0.12, -0.16), (-0.17, 0.02)]
    vs = [(SHIELD_C.x + x * k, SHIELD_C.y + y_off, SHIELD_C.z + z * k) for x, z in outline]
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], [tuple(range(len(vs)))]); me.update()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    sol = ob.modifiers.new("sol", 'SOLIDIFY'); sol.thickness = 0.03
    bev = ob.modifiers.new("bev", 'BEVEL'); bev.width = 0.012; bev.segments = 2
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=sol.name)
    bpy.ops.object.modifier_apply(modifier=bev.name)
    return finish(ob, "shield", "hand.L", material)

shield_parts = [shield_plate("shield_rim", 1.13, 0.014, SILVER),
                shield_plate("shield_field", 1.0, -0.006, BLUE),
                box("shield_cross_v", (SHIELD_C.x, SHIELD_C.y - 0.038, SHIELD_C.z + 0.02),
                    (0.038, 0.014, 0.17), "shield", "hand.L", GOLD, bevel=0.006),
                box("shield_cross_h", (SHIELD_C.x, SHIELD_C.y - 0.038, SHIELD_C.z + 0.10),
                    (0.115, 0.014, 0.038), "shield", "hand.L", GOLD, bevel=0.006),
                ellipsoid("shield_boss", (SHIELD_C.x, SHIELD_C.y - 0.045, SHIELD_C.z + 0.10),
                          (0.05, 0.032, 0.05), "shield", "hand.L", GEM)]
# 整面盾繞中心微傾 (上緣靠身、朝外轉) — 旋轉物件本身, 非翻轉圖片
rot_m = (Matrix.Translation(SHIELD_C) @ Matrix.Rotation(R(-14), 4, 'Z')
         @ Matrix.Rotation(R(10), 4, 'X') @ Matrix.Translation(-SHIELD_C))
for ob in shield_parts:
    ob.matrix_world = rot_m @ ob.matrix_world

# ---------- weapon: 右手 (-X) 長劍, 劍尖朝下外 ----------
HAND_R = Vector((-0.53, 0, 0.58))
d = Vector((-0.45, -0.30, -0.85)).normalized()       # 劍軸方向
y_ax = d.cross(Vector((1, 0, 0))).normalized()        # 劍面法線 (朝前)
x_ax = y_ax.cross(d).normalized()
basis = Matrix((x_ax, y_ax, d)).transposed().to_4x4()
def sword_part(ob, along):
    ob.matrix_world = Matrix.Translation(HAND_R + d * along) @ basis
    return ob
sword_part(box("weapon_blade", (0, 0, 0), (0.038, 0.011, 0.23), "weapon", "hand.R", BLADE, bevel=0.005), 0.30)
sword_part(cone("weapon_tip", (0, 0, 0), 0.038, 0.11, "weapon", "hand.R", BLADE, scale=(1, 0.3, 1)), 0.585)
sword_part(box("weapon_guard", (0, 0, 0), (0.115, 0.028, 0.028), "weapon", "hand.R", GOLD, bevel=0.01), 0.065)
sword_part(tube("weapon_grip", (0, 0, -0.065), (0, 0, 0.065), 0.026, 0.026, "weapon", "hand.R", BLUE), -0.005)
sword_part(ellipsoid("weapon_pommel", (0, 0, 0), (0.042, 0.042, 0.042), "weapon", "hand.R", GOLD), -0.09)
sword_part(ellipsoid("weapon_gem", (0, -0.032, 0), (0.03, 0.018, 0.03), "weapon", "hand.R", GEM), 0.065)

# ---------- 燈光 / 鏡頭 / 渲染 ----------
world = scene.world
if world and world.use_nodes:
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.45
if "rim" not in bpy.data.objects:
    ld = bpy.data.lights.new("rim", 'AREA'); ld.energy = 110; ld.shape = 'DISK'; ld.size = 2.0
    lo = bpy.data.objects.new("rim", ld); lo.location = (2.5, 3, 2.6)
    scene.collection.objects.link(lo)
    lo.rotation_euler = (Vector((0, 0, 0.85)) - lo.location).to_track_quat('-Z', 'Y').to_euler()

cam = bpy.data.objects.get("cam")
if cam is None:
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
scene.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = CAM_ORTHO_SCALE
scene.render.engine = 'CYCLES'
scene.cycles.samples = 32; scene.cycles.device = 'CPU'
scene.render.film_transparent = True
scene.render.resolution_x, scene.render.resolution_y = RES
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'

def set_layers(visible):
    for name, coll in LAYERS.items():
        coll.hide_render = name not in visible

def render_at(name, azimuth):
    el = R(CAM_ELEV_DEG)
    pos = Vector(CAM_TARGET) + 6 * Vector((math.cos(el) * azimuth[0],
                                            math.cos(el) * azimuth[1], math.sin(el)))
    cam.location = pos
    cam.rotation_euler = (Vector(CAM_TARGET) - pos).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = os.path.join(FRAMES, name)
    bpy.ops.render.render(write_still=True)
    print("RENDERED", scene.render.filepath)

ALL = set(LAYERS)
set_layers(ALL)
for dir_name, az in DIRECTIONS:
    render_at(f"dir-{dir_name}.png", az)
# 分層對照 (S 方向)
for fname, vis in [("layer-1-base.png", set()),
                   ("layer-2-armor.png", {"armor", "cape"}),
                   ("layer-3-helm.png", {"armor", "cape", "helm"}),
                   ("layer-4-full.png", ALL)]:
    set_layers(vis)
    render_at(fname, (0, -1))
set_layers(ALL)

scene["paper_doll"] = "paladin v3685: PD_armor/helm/shield/weapon/cape rigid-bone layers; 240-frame animation NOT done"
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "paladin-paperdoll.blend"))
try:
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "paladin-paperdoll.glb"), export_format='GLB')
    print("GLB_OK")
except Exception as e:
    print("GLB_FAIL", e)
for name, coll in LAYERS.items():
    print(f"LAYER {name} objects={len(coll.objects)} bones={sorted({o['anchor_bone'] for o in coll.objects})}")
print("PAPERDOLL_DONE")
