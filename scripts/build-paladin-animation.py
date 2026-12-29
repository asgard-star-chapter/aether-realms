#!/usr/bin/env python3
# 《星界紀元》聖盾動畫 keyframe 管線 (v3686)
# 在紙娃娃分層模型 (paladin-paperdoll.blend, 20 骨 rig + PD_armor/helm/cape/weapon/shield)
# 上以程式化 keyframe 建立 idle 4 幀 + walk 8 幀兩個 action (240 幀分配
# idle4/walk8/attack6/hurt3/cast3/death6, 見 assets/character/atlas-240.json)。
# attack/hurt/cast/death 與 240 圖集打包仍 pending, 本管線不冒充完成。
#
# 姿勢規格以「世界軸角度」描述 (角色面向 -Y 為南/前):
#   pitch 前傾/前擺為正 (繞世界 X 軸負角), yaw 繞世界 Z 軸, roll 繞世界 Y 軸。
#   每骨的 basis 四元數由 rest matrix_local 換算: q = R^-1 * q_world * R,
#   父骨同軸旋轉不影響子骨相對角 (pitch 軸不變), 故相對角可直接疊加。
# 每幀以鞋甲 (armor_sabaton_R/L) 評估後頂點最低 z 做腳底接地校正:
#   hips 垂直位移 -= min_foot_z, 使最低腳底恰在 z=0 (不穿地、不漂移;
#   walk 的身體起伏由此自然產生: 接觸幀雙腿張開 hips 低、通過幀支撐腿直立 hips 高)。
#
# 用法:
#   blender-softwaregl -b --python scripts/build-paladin-animation.py -- render
#   python3 scripts/build-paladin-animation.py compose
# 環境變數: PD_OUT (模型/輸出目錄), PD_BLEND (紙娃娃 .blend 路徑)
# 預設輸出: ~/workspace/aether-realms/assets/paladin-model/
#   anim-frames/idle-1..4.png, walk-1..8.png (南向), walk-mid-<DIR>.png (八方向)
#   paladin-anim-idle-walk.png / paladin-anim-walk-8dir.png (compose 合成)
#   animation-proof.json (逐幀雜湊/腳底 z/hips 位移, compose 寫入)
import os, sys, math, json, hashlib

OUT = os.environ.get("PD_OUT", os.path.expanduser("~/workspace/aether-realms/assets/paladin-model"))
BLEND = os.environ.get("PD_BLEND", os.path.join(OUT, "paladin-paperdoll.blend"))
FRAMES = os.path.join(OUT, "anim-frames")
DIRECTIONS = [("S", (0, -1)), ("SW", (-0.7071, -0.7071)), ("W", (-1, 0)), ("NW", (-0.7071, 0.7071)),
              ("N", (0, 1)), ("NE", (0.7071, 0.7071)), ("E", (1, 0)), ("SE", (0.7071, -0.7071))]
CAM_ELEV_DEG = 32.0          # 與 v3685 相同固定斜俯視正交鏡頭
CAM_ORTHO_SCALE = 2.3
CAM_TARGET = (0, 0, 0.84)
RES = (384, 512)
IDLE_FRAMES, WALK_FRAMES = 4, 8
WALK_MID = 2                 # 八方向 proof 用通過幀 (index 2, 第 3 幀)


def compose():
    """合成 contact sheet + 驗證 12 幀逐格雜湊唯一/無空幀 (一般 python3)。"""
    from PIL import Image, ImageDraw, ImageFont
    font_path = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"
    def font(size):
        try:
            return ImageFont.truetype(font_path, size, index=1)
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
    sheet([(f"待機 idle {i + 1}/4", f"idle-{i + 1}.png") for i in range(IDLE_FRAMES)] +
          [(f"移動 walk {i + 1}/8", f"walk-{i + 1}.png") for i in range(WALK_FRAMES)], 4,
          "聖盾動畫 keyframe 南向 proof (idle 4 幀 + walk 8 幀, 全裝備分層跟隨)",
          "paladin-anim-idle-walk.png")
    sheet([(f"{n} 方向 walk {WALK_MID + 1}/8", f"walk-mid-{n}.png") for n, _ in DIRECTIONS], 4,
          "聖盾移動 walk 通過幀 八方向 (斜俯視正交鏡頭旋轉實拍, 非翻轉圖片)",
          "paladin-anim-walk-8dir.png")
    # 逐幀驗證: 雜湊唯一 + 非空 (alpha bbox 與不透明像素數)
    proof = {"frames": {}, "uniqueHashes": 0, "totalFrames": 0, "allNonEmpty": True}
    pose_report = {}
    pr_path = os.path.join(FRAMES, "pose-report.json")
    if os.path.exists(pr_path):
        pose_report = json.load(open(pr_path, encoding="utf-8"))
    hashes = set()
    for name in [f"idle-{i + 1}" for i in range(IDLE_FRAMES)] + \
                [f"walk-{i + 1}" for i in range(WALK_FRAMES)]:
        p = os.path.join(FRAMES, name + ".png")
        raw = open(p, "rb").read()
        h = hashlib.sha256(raw).hexdigest()
        hashes.add(h)
        im = Image.open(p).convert("RGBA")
        alpha = im.getchannel("A")
        bbox = alpha.getbbox()
        opaque = sum(1 for v in alpha.getdata() if v > 16)
        entry = {"sha256": h[:16], "size": list(im.size), "alphaBBox": list(bbox) if bbox else None,
                 "opaquePx": opaque}
        entry.update(pose_report.get(name, {}))
        proof["frames"][name] = entry
        if not bbox or opaque < 5000:
            proof["allNonEmpty"] = False
    proof["uniqueHashes"] = len(hashes)
    proof["totalFrames"] = IDLE_FRAMES + WALK_FRAMES
    proof["walkMidDirectionFrames"] = [f"walk-mid-{n}.png" for n, _ in DIRECTIONS]
    out = os.path.join(OUT, "animation-proof.json")
    json.dump(proof, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("PROOF", out, "unique", proof["uniqueHashes"], "/", proof["totalFrames"],
          "nonEmpty", proof["allNonEmpty"])
    assert proof["uniqueHashes"] == proof["totalFrames"], "duplicate frames!"
    assert proof["allNonEmpty"], "empty frame!"


try:
    import bpy
    from mathutils import Vector, Matrix, Quaternion
except ImportError:
    compose()
    sys.exit(0)

# ---------------- 姿勢規格 (世界軸角度, 度) ----------------
# 回傳 (rot, hips_dx): rot = {bone: [(axis, deg), ...]} 依序合成;
# axis 'P'=pitch 前正, 'Y'=yaw (Z 軸), 'R'=roll (Y 軸, 正角抬右側/-X 側)

def idle_pose(i):
    ph = 2 * math.pi * i / IDLE_FRAMES
    s, c = math.sin(ph), math.cos(ph)          # 呼吸相位
    rot = {
        "hips":       [("Y", 2.0 * s)],
        "spine":      [("P", 1.5 + 1.2 * s)],
        "chest":      [("P", 2.5 + 2.0 * s), ("Y", -2.5 * s)],   # 呼吸起伏 + 微晃
        "neck":       [("P", -1.5 - 1.0 * s)],
        "head":       [("P", -2.0 - 1.5 * s), ("Y", 1.5 * c)],   # 頭部穩定/微掃視
        "shoulder.R": [("R", 3.0 * (0.5 + 0.5 * s))],            # 呼吸聳肩
        "shoulder.L": [("R", -3.0 * (0.5 + 0.5 * s))],
        "upper_arm.R": [("P", 2.0 + 4.0 * s)],                   # 劍臂微擺
        "forearm.R":  [("P", 10.0 + 3.0 * c)],
        "hand.R":     [("P", -5.0)],
        "upper_arm.L": [("P", 3.0 * s)],                         # 盾臂微擺
        "forearm.L":  [("P", 14.0 + 2.0 * s)],
        "hand.L":     [("P", -5.0)],
        "thigh.R":    [("P", 1.5 * s)],
        "shin.R":     [("P", -(3.0 + 1.0 * c))],                 # 膝微彎 (負=向後彎)
        "thigh.L":    [("P", -1.5 * s)],
        "shin.L":     [("P", -(3.0 - 1.0 * c))],
    }
    # 腳掌補償保持平貼: foot pitch = -(thigh+shin) * 0.8
    for side in ("R", "L"):
        net = rot[f"thigh.{side}"][0][1] + rot[f"shin.{side}"][0][1]
        rot[f"foot.{side}"] = [("P", -net * 0.8)]
    return rot, 0.008 * s                        # 重心左右微移

def walk_pose(i):
    ph = 2 * math.pi * i / WALK_FRAMES
    s, c = math.sin(ph), math.cos(ph)
    # i=0 右腳前接觸/左腳後蹬, i=2 右腳支撐通過/左腳擺動通過, i=4 鏡像, i=6 左支撐
    thigh_r, thigh_l = 26.0 * c, -26.0 * c       # 左右腿交替前後擺
    bend_r = 8.0 + 34.0 * max(0.0, -s) ** 1.5    # 膝彎: 擺動期最大 (右腿 i=6)
    bend_l = 8.0 + 34.0 * max(0.0, s) ** 1.5     # 左腿 i=2
    rot = {
        "hips":       [("Y", 7.0 * c), ("R", 4.0 * s)],          # 骨盆旋轉 + 擺動側下沉
        "spine":      [("P", 3.0), ("Y", -3.0 * c)],
        "chest":      [("P", 4.0 + 1.5 * math.sin(2 * ph)), ("Y", -6.0 * c), ("R", -3.0 * s)],
        "neck":       [("P", -3.0)],
        "head":       [("P", -3.0), ("Y", 4.0 * c)],             # 頭部反向穩定
        "shoulder.R": [("R", 2.0)],
        "shoulder.L": [("R", -2.0)],
        "upper_arm.R": [("P", -17.0 * c)],                       # 劍臂與右腿反相擺臂
        "forearm.R":  [("P", 16.0 + 7.0 * c)],                   # 臂後擺時肘更彎, 劍尖不穿地
        "hand.R":     [("P", -8.0)],
        "upper_arm.L": [("P", 11.0 * c)],                        # 盾臂擺幅較小 (持盾)
        "forearm.L":  [("P", 18.0 + 4.0 * c)],
        "hand.L":     [("P", -8.0)],
        "thigh.R":    [("P", thigh_r)],
        "shin.R":     [("P", -bend_r)],
        "thigh.L":    [("P", thigh_l)],
        "shin.L":     [("P", -bend_l)],
    }
    # 腳掌: 平貼補償 + 後蹬期腳尖下壓 (toe-off)
    rot["foot.R"] = [("P", -(thigh_r - bend_r) * 0.85 - 18.0 * max(0.0, -c))]
    rot["foot.L"] = [("P", -(thigh_l - bend_l) * 0.85 - 18.0 * max(0.0, c))]
    return rot, -0.025 * s                       # 重心移向支撐側

# ---------------- Blender 建 action + 渲染 ----------------
os.makedirs(FRAMES, exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=BLEND)
scene = bpy.context.scene
arm = bpy.data.objects["paladin_armature"]
assert len(arm.data.bones) == 20, len(arm.data.bones)
for coll in bpy.data.collections:
    if coll.name.startswith("PD_"):
        coll.hide_render = False                 # 全裝備分層跟隨

def reset_pose():
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
        pb.scale = (1, 1, 1)

def apply_pose(rot, hips_dx):
    reset_pose()
    for bone, parts in rot.items():
        q_world = Quaternion((1, 0, 0, 0))
        for axis, deg in parts:
            if axis == "P":
                q = Matrix.Rotation(math.radians(-deg), 3, 'X').to_quaternion()
            elif axis == "Y":
                q = Matrix.Rotation(math.radians(deg), 3, 'Z').to_quaternion()
            else:  # R roll 繞世界 Y
                q = Matrix.Rotation(math.radians(deg), 3, 'Y').to_quaternion()
            q_world = q @ q_world
        rest = arm.data.bones[bone].matrix_local.to_3x3()
        arm.pose.bones[bone].rotation_quaternion = \
            (rest.inverted() @ q_world.to_matrix() @ rest).to_quaternion()
    # hips location 本地軸: x=世界 X, y=世界 Z(上), z=世界 -Y
    arm.pose.bones["hips"].location = (hips_dx, 0, 0)
    bpy.context.view_layer.update()
    # 腳底接地校正: 鞋甲評估頂點最低 z -> hips 垂直位移使其恰為 0
    dg = bpy.context.evaluated_depsgraph_get()
    min_z = min((ob.matrix_world @ v.co).z
                for name in ("armor_sabaton_R", "armor_sabaton_L")
                for ob in [bpy.data.objects[name].evaluated_get(dg)]
                for v in ob.to_mesh().vertices)
    arm.pose.bones["hips"].location.y -= min_z
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    foot_z = {}
    for side in ("R", "L"):
        ob = bpy.data.objects[f"armor_sabaton_{side}"].evaluated_get(dg)
        foot_z[side] = round(min((ob.matrix_world @ v.co).z for v in ob.to_mesh().vertices), 4)
    tip = bpy.data.objects["weapon_tip"].evaluated_get(dg)
    tip_z = round(min((tip.matrix_world @ v.co).z for v in tip.to_mesh().vertices), 4)
    return {"hipsDz": round(arm.pose.bones["hips"].location.y, 4),
            "footMinZ_R": foot_z["R"], "footMinZ_L": foot_z["L"], "swordTipMinZ": tip_z}

def build_action(name, pose_fn, n_frames):
    old = bpy.data.actions.get(name)
    if old:
        bpy.data.actions.remove(old)
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    if not arm.animation_data:
        arm.animation_data_create()
    arm.animation_data.action = act
    report = {}
    for i in range(n_frames):
        rot, dx = pose_fn(i)
        report[i] = apply_pose(rot, dx)
        for pb in arm.pose.bones:
            pb.keyframe_insert("rotation_quaternion", frame=i + 1)
        arm.pose.bones["hips"].keyframe_insert("location", frame=i + 1)
        print("KEY", name, i + 1, report[i])
    for fc in act.fcurves:                       # 線性插值, 圖集幀即 key 幀
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'
    return act, report

idle_act, idle_rep = build_action("paladin_idle", idle_pose, IDLE_FRAMES)
walk_act, walk_rep = build_action("paladin_walk", walk_pose, WALK_FRAMES)
pose_report = {**{f"idle-{i + 1}": idle_rep[i] for i in range(IDLE_FRAMES)},
               **{f"walk-{i + 1}": walk_rep[i] for i in range(WALK_FRAMES)}}
json.dump(pose_report, open(os.path.join(FRAMES, "pose-report.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
for name, r in pose_report.items():
    assert min(r["footMinZ_R"], r["footMinZ_L"]) >= -0.001, (name, r)   # 不穿地
    assert abs(min(r["footMinZ_R"], r["footMinZ_L"])) <= 0.001, (name, r)  # 腳底錨點接地

# 鏡頭/渲染設定與 v3685 相同
cam = bpy.data.objects["cam"]
scene.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = CAM_ORTHO_SCALE
scene.render.engine = 'CYCLES'
scene.cycles.samples = 32; scene.cycles.device = 'CPU'
scene.render.film_transparent = True
scene.render.resolution_x, scene.render.resolution_y = RES
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'

def render_at(name, azimuth):
    el = math.radians(CAM_ELEV_DEG)
    pos = Vector(CAM_TARGET) + 6 * Vector((math.cos(el) * azimuth[0],
                                            math.cos(el) * azimuth[1], math.sin(el)))
    cam.location = pos
    cam.rotation_euler = (Vector(CAM_TARGET) - pos).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = os.path.join(FRAMES, name)
    bpy.ops.render.render(write_still=True)
    print("RENDERED", scene.render.filepath)

for act, label, n in ((idle_act, "idle", IDLE_FRAMES), (walk_act, "walk", WALK_FRAMES)):
    arm.animation_data.action = act
    for i in range(n):
        scene.frame_set(i + 1)
        render_at(f"{label}-{i + 1}.png", (0, -1))       # 南向
arm.animation_data.action = walk_act
scene.frame_set(WALK_MID + 1)
for dir_name, az in DIRECTIONS:
    render_at(f"walk-mid-{dir_name}.png", az)

# 存檔: 停在 idle 第 1 幀, 兩個 action 以 fake user 保留
arm.animation_data.action = idle_act
scene.frame_set(1)
scene["animation"] = ("paladin v3686: paladin_idle 4f + paladin_walk 8f keyframed on 20-bone rig, "
                      "full PD layers follow, foot-ground snap z=0; attack/hurt/cast/death + "
                      "240 atlas pack still pending")
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
try:
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "paladin-paperdoll.glb"),
                              export_format='GLB')
    print("GLB_OK")
except Exception as e:
    print("GLB_FAIL", e)
print("ANIMATION_DONE actions=", [a.name for a in bpy.data.actions])
