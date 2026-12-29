#!/usr/bin/env python3
# 《星界紀元》聖盾動畫 keyframe 管線 (v3686 idle/walk, v3687 attack/hurt/cast/death)
# 在紙娃娃分層模型 (paladin-paperdoll.blend, 20 骨 rig + PD_armor/helm/cape/weapon/shield)
# 上以程式化 keyframe 建立六個 action 共 30 幀/方向 (240 幀分配
# idle4/walk8/attack6/hurt3/cast3/death6, 見 assets/character/atlas-240.json)。
# 240 圖集渲染/打包仍 pending, 本管線不冒充完成; 遊戲仍用現行 168 幀圖集。
#
# 姿勢規格以「世界軸角度」描述 (角色面向 -Y 為南/前):
#   pitch 前傾/前擺為正 (繞世界 X 軸負角), yaw 繞世界 Z 軸, roll 繞世界 Y 軸。
#   每骨的 basis 四元數由 rest matrix_local 換算: q = R^-1 * q_world * R,
#   父骨同軸旋轉不影響子骨相對角 (pitch 軸不變), 故相對角可直接疊加。
# 每幀接地校正: hips 垂直位移 -= 接地最低 z, 使其恰在 z=0 (不穿地、不漂移)。
#   站立幀 (idle/walk/attack/hurt/cast 與 death 前兩幀) 以鞋甲 (armor_sabaton_R/L)
#   最低頂點接地 (walk 身體起伏由此自然產生); death 跪倒/倒地後腳底不再是最低點,
#   改以全身 (含裝備/武器/披風) 所有 mesh 評估頂點最低 z 接地。
#   pose-report 逐幀記錄 groundMode / bodyMinZ / footMinZ / swordTipMinZ。
#
# 用法:
#   blender-softwaregl -b --python scripts/build-paladin-animation.py -- render
#   python3 scripts/build-paladin-animation.py compose
# 環境變數: PD_OUT (模型/輸出目錄), PD_BLEND (紙娃娃 .blend 路徑)
# 預設輸出: ~/workspace/aether-realms/assets/paladin-model/
#   anim-frames/idle-1..4/walk-1..8/attack-1..6/hurt-1..3/cast-1..3/death-1..6.png
#     (南向共 30 幀), walk-mid-<DIR>.png (八方向)
#   paladin-anim-idle-walk.png / paladin-anim-walk-8dir.png / paladin-anim-combat.png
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
ATTACK_FRAMES, HURT_FRAMES, CAST_FRAMES, DEATH_FRAMES = 6, 3, 3, 6
SOUTH_FRAMES = ([f"idle-{i + 1}" for i in range(IDLE_FRAMES)] +
                [f"walk-{i + 1}" for i in range(WALK_FRAMES)] +
                [f"attack-{i + 1}" for i in range(ATTACK_FRAMES)] +
                [f"hurt-{i + 1}" for i in range(HURT_FRAMES)] +
                [f"cast-{i + 1}" for i in range(CAST_FRAMES)] +
                [f"death-{i + 1}" for i in range(DEATH_FRAMES)])  # 30 幀/方向
WALK_MID = 2                 # 八方向 proof 用通過幀 (index 2, 第 3 幀)


def compose():
    """合成 contact sheet + 驗證 30 幀逐格雜湊唯一/無空幀/接地 (一般 python3)。"""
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
    sheet([(f"攻擊 attack {i + 1}/6", f"attack-{i + 1}.png") for i in range(ATTACK_FRAMES)] +
          [(f"受傷 hurt {i + 1}/3", f"hurt-{i + 1}.png") for i in range(HURT_FRAMES)] +
          [(f"施法 cast {i + 1}/3", f"cast-{i + 1}.png") for i in range(CAST_FRAMES)] +
          [(f"死亡 death {i + 1}/6", f"death-{i + 1}.png") for i in range(DEATH_FRAMES)], 6,
          "聖盾戰鬥動畫 keyframe 南向 proof (attack 6 + hurt 3 + cast 3 + death 6, 全裝備跟隨)",
          "paladin-anim-combat.png")
    # 逐幀驗證: 雜湊唯一 + 非空 (alpha bbox 與不透明像素數)
    proof = {"frames": {}, "uniqueHashes": 0, "totalFrames": 0, "allNonEmpty": True}
    pose_report = {}
    pr_path = os.path.join(FRAMES, "pose-report.json")
    if os.path.exists(pr_path):
        pose_report = json.load(open(pr_path, encoding="utf-8"))
    hashes = set()
    for name in SOUTH_FRAMES:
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
    proof["totalFrames"] = len(SOUTH_FRAMES)
    proof["walkMidDirectionFrames"] = [f"walk-mid-{n}.png" for n, _ in DIRECTIONS]
    out = os.path.join(OUT, "animation-proof.json")
    json.dump(proof, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("PROOF", out, "unique", proof["uniqueHashes"], "/", proof["totalFrames"],
          "nonEmpty", proof["allNonEmpty"])
    assert proof["uniqueHashes"] == proof["totalFrames"] == 30, "duplicate frames!"
    assert proof["allNonEmpty"], "empty frame!"
    # 接地斷言 (pose-report): 全身不穿地; 接地錨點 (腳底或全身最低點) 恰在 z=0
    for name in SOUTH_FRAMES:
        r = pose_report[name]
        assert r["bodyMinZ"] >= -0.001, (name, r)                 # 任何部位不穿地
        assert abs(r["groundAnchorZ"]) <= 0.001, (name, r)        # 接地錨點 z=0
    for i in range(ATTACK_FRAMES):                                # 攻擊劍尖不砍入地
        assert pose_report[f"attack-{i + 1}"]["swordTipMinZ"] > 0, pose_report[f"attack-{i + 1}"]
    for name in SOUTH_FRAMES:
        bb = proof["frames"][name]["alphaBBox"]
        if bb[0] <= 0 or bb[2] >= RES[0]:
            print("CLIP_WARN side", name, bb)
        if name.split("-")[0] in ("attack", "hurt", "cast", "death"):
            assert bb[1] > 0 and bb[3] < RES[1], (name, bb)       # 戰鬥幀不出上下框
    print("GROUNDING_OK attack swordTipMinZ range",
          min(pose_report[f"attack-{i + 1}"]["swordTipMinZ"] for i in range(ATTACK_FRAMES)),
          max(pose_report[f"attack-{i + 1}"]["swordTipMinZ"] for i in range(ATTACK_FRAMES)))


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


def _legs(thigh_r, shin_r, thigh_l, shin_l, foot_factor=0.85):
    """雙腿 pitch + 腳掌平貼補償 (death 躺地時 foot_factor 調小使腳掌自然垂放)。"""
    return {
        "thigh.R": [("P", thigh_r)], "shin.R": [("P", shin_r)],
        "foot.R": [("P", -(thigh_r + shin_r) * foot_factor)],
        "thigh.L": [("P", thigh_l)], "shin.L": [("P", shin_l)],
        "foot.L": [("P", -(thigh_l + shin_l) * foot_factor)],
    }

# 戰鬥姿勢回傳 (rot, hips_dx, hips_dy, ground): hips_dy 為世界 Y 位移 (正=後退 +Y),
# ground='foot' 鞋甲接地 / 'body' 全身最低點接地 (death 跪倒後)。
# 注意 pitch 符號: 下垂肢體 P 正=前擺/上舉; 軀幹 P 正=後仰、P 負=前傾。

def attack_pose(i):
    # 蓄力舉劍 -> 頭頂蓄勢 -> 下劈啟動 -> 命中 (第 4 幀, 劍前下斜劈+弓步) -> 跟隨 -> 回復
    frames = [
        ({"hips": [("Y", -8)], "spine": [("P", -2), ("Y", -6)],
          "chest": [("P", 4), ("Y", -16)], "neck": [("P", -2)], "head": [("P", -4), ("Y", 10)],
          "shoulder.R": [("R", 6)], "upper_arm.R": [("P", 108), ("R", 26)],
          "forearm.R": [("P", 32)], "hand.R": [("P", -10)],
          "shoulder.L": [("R", -2)], "upper_arm.L": [("P", 38)], "forearm.L": [("P", 34)],
          "hand.L": [("P", -8)], **_legs(-16, -22, 20, -26)}, 0.02, 0.03),
        ({"hips": [("Y", -10)], "spine": [("P", 6), ("Y", -8)],
          "chest": [("P", 10), ("Y", -20)], "neck": [("P", 2)], "head": [("P", 4), ("Y", 14)],
          "shoulder.R": [("R", 8)], "upper_arm.R": [("P", 116), ("R", 44)],
          "forearm.R": [("P", 34)], "hand.R": [("P", -6)],
          "shoulder.L": [("R", -2)], "upper_arm.L": [("P", 30)], "forearm.L": [("P", 40)],
          "hand.L": [("P", -8)], **_legs(-20, -14, 24, -18)}, 0.02, 0.02),
        ({"hips": [("Y", -2)], "spine": [("P", -4), ("Y", -2)],
          "chest": [("P", -6), ("Y", -6)], "neck": [("P", -2)], "head": [("P", -6), ("Y", 6)],
          "shoulder.R": [("R", 4)], "upper_arm.R": [("P", 118), ("R", 14), ("Y", 14)],
          "forearm.R": [("P", 14)], "hand.R": [("P", -4)],
          "shoulder.L": [("R", -2)], "upper_arm.L": [("P", 34)], "forearm.L": [("P", 36)],
          "hand.L": [("P", -8)], **_legs(-18, -20, 28, -24)}, 0.0, -0.02),
        ({"hips": [("Y", 10)], "spine": [("P", -8), ("Y", 6)],
          "chest": [("P", -12), ("Y", 16)], "neck": [("P", -4)], "head": [("P", -10), ("Y", -8)],
          "shoulder.R": [("R", 2)], "upper_arm.R": [("P", 90), ("R", -4), ("Y", 18)],
          "forearm.R": [("P", 8)], "hand.R": [("P", 0)],
          "shoulder.L": [("R", -4)], "upper_arm.L": [("P", 16), ("R", -6)],
          "forearm.L": [("P", 26)], "hand.L": [("P", -6)], **_legs(-26, -12, 40, -34)},
         -0.01, -0.09),
        ({"hips": [("Y", 14)], "spine": [("P", -10), ("Y", 8)],
          "chest": [("P", -16), ("Y", 22)], "neck": [("P", -4)], "head": [("P", -12), ("Y", -10)],
          "shoulder.R": [("R", 0)], "upper_arm.R": [("P", 58), ("R", -6), ("Y", 10)],
          "forearm.R": [("P", 14)], "hand.R": [("P", 4)],
          "shoulder.L": [("R", -4)], "upper_arm.L": [("P", 6), ("R", -8)],
          "forearm.L": [("P", 20)], "hand.L": [("P", -6)], **_legs(-30, -16, 44, -38)},
         -0.01, -0.11),
        ({"hips": [("Y", 4)], "spine": [("P", -2), ("Y", 2)],
          "chest": [("P", -6), ("Y", 6)], "neck": [("P", -2)], "head": [("P", -4), ("Y", -2)],
          "shoulder.R": [("R", 2)], "upper_arm.R": [("P", 30)], "forearm.R": [("P", 16)],
          "hand.R": [("P", -4)],
          "shoulder.L": [("R", -2)], "upper_arm.L": [("P", 24)], "forearm.L": [("P", 28)],
          "hand.L": [("P", -6)], **_legs(-10, -16, 14, -20)}, 0.0, -0.04),
    ]
    rot, dx, dy = frames[i]
    return rot, dx, dy, "foot"

def hurt_pose(i):
    # 後仰受擊 (雙臂外張) -> 舉盾護身蹲低 -> 回復站姿
    frames = [
        ({"hips": [("Y", -6)], "spine": [("P", 10), ("Y", -4)],
          "chest": [("P", 16), ("Y", -10), ("R", 4)], "neck": [("P", 6)],
          "head": [("P", 14), ("Y", 8)],
          "shoulder.R": [("R", 8)], "upper_arm.R": [("P", 34), ("R", 4), ("Y", 30)],
          "forearm.R": [("P", 12)], "hand.R": [("P", -8)],
          "shoulder.L": [("R", -8)], "upper_arm.L": [("P", 20), ("R", -24)],
          "forearm.L": [("P", 18)], "hand.L": [("P", -6)], **_legs(-22, -18, 8, -24)},
         0.02, 0.06),
        ({"hips": [("Y", 6)], "spine": [("P", -6), ("Y", 4)],
          "chest": [("P", -10), ("Y", 12)], "neck": [("P", -4)], "head": [("P", -6), ("Y", -6)],
          "shoulder.R": [("R", 2)], "upper_arm.R": [("P", -8), ("R", 4)],
          "forearm.R": [("P", 22)], "hand.R": [("P", -6)],
          "shoulder.L": [("R", -4)], "upper_arm.L": [("P", 20), ("R", -6), ("Y", -92)],
          "forearm.L": [("P", 88)], "hand.L": [("P", -18)], **_legs(-18, -28, 26, -36)},
         0.0, 0.02),
        ({"hips": [("Y", 2)], "spine": [("P", 2)], "chest": [("P", 4), ("Y", -4)],
          "neck": [("P", 0)], "head": [("P", 2), ("Y", 2)],
          "shoulder.R": [("R", 3)], "upper_arm.R": [("P", 18), ("R", -6)], "forearm.R": [("P", 18)],
          "hand.R": [("P", -5)],
          "shoulder.L": [("R", -3)], "upper_arm.L": [("P", 30)], "forearm.L": [("P", 30)],
          "hand.L": [("P", -6)], **_legs(-8, -18, 12, -22)}, 0.0, 0.01),
    ]
    rot, dx, dy = frames[i]
    return rot, dx, dy, "foot"

def cast_pose(i):
    # 舉劍引光 -> 蓄力 (深蹲站姿/仰頭/盾臂外張) -> 前刺釋放 (弓步)
    frames = [
        ({"hips": [("Y", -6)], "spine": [("P", 4), ("Y", -4)],
          "chest": [("P", 8), ("Y", -8)], "neck": [("P", 4)], "head": [("P", 12), ("Y", 6)],
          "shoulder.R": [("R", 6)], "upper_arm.R": [("P", 122), ("R", 42)],
          "forearm.R": [("P", 30)], "hand.R": [("P", -4)],
          "shoulder.L": [("R", -6)], "upper_arm.L": [("P", 10), ("R", -30)],
          "forearm.L": [("P", 10)], "hand.L": [("P", -4)], **_legs(-12, -16, 16, -20)},
         0.01, 0.0),
        ({"hips": [("Y", -8)], "spine": [("P", 4), ("Y", -6)],
          "chest": [("P", 8), ("Y", -12), ("R", -4)], "neck": [("P", 6)],
          "head": [("P", 18), ("Y", 8)],
          "shoulder.R": [("R", 8)], "upper_arm.R": [("P", 120), ("R", 48)],
          "forearm.R": [("P", 34)], "hand.R": [("P", -2)],
          "shoulder.L": [("R", -8)], "upper_arm.L": [("P", 26), ("R", -38)],
          "forearm.L": [("P", 24)], "hand.L": [("P", -4)], **_legs(-16, -22, 22, -28)},
         0.01, 0.02),
        ({"hips": [("Y", 12)], "spine": [("P", -8), ("Y", 6)],
          "chest": [("P", -10), ("Y", 14)], "neck": [("P", -4)], "head": [("P", -8), ("Y", -6)],
          "shoulder.R": [("R", 2)], "upper_arm.R": [("P", 98), ("R", -2), ("Y", 16)],
          "forearm.R": [("P", 4)], "hand.R": [("P", 0)],
          "shoulder.L": [("R", -4)], "upper_arm.L": [("P", -18), ("R", -14)],
          "forearm.L": [("P", 14)], "hand.L": [("P", -4)], **_legs(-28, -14, 42, -36)},
         -0.01, -0.10),
    ]
    rot, dx, dy = frames[i]
    return rot, dx, dy, "foot"

def death_pose(i):
    # 受擊踉蹌 -> 膝軟 -> 右膝跪倒垂首 -> 向後崩倒 -> 近躺 -> 躺地靜止 (仰躺, 頭朝 +Y)
    # 第 1-2 幀鞋甲接地; 跪倒後改全身最低點接地 (膝/軀幹/裝備不穿地)。
    frames = [
        ({"hips": [("Y", -6)], "spine": [("P", 12), ("Y", -6)],
          "chest": [("P", 18), ("Y", -12), ("R", 6)], "neck": [("P", 6)],
          "head": [("P", 16), ("Y", 8)],
          "shoulder.R": [("R", 8)], "upper_arm.R": [("P", 64), ("R", 30)],
          "forearm.R": [("P", 26)], "hand.R": [("P", -8)],
          "shoulder.L": [("R", -8)], "upper_arm.L": [("P", 34), ("R", -28)],
          "forearm.L": [("P", 20)], "hand.L": [("P", -6)], **_legs(-24, -20, 6, -30)},
         0.02, 0.05, "foot"),
        ({"hips": [("Y", -4)], "spine": [("P", 16), ("Y", -4)],
          "chest": [("P", 24), ("Y", -8), ("R", 8)], "neck": [("P", 8)],
          "head": [("P", 22), ("Y", 6)],
          "shoulder.R": [("R", 8)], "upper_arm.R": [("P", 38), ("R", 8), ("Y", 28)],
          "forearm.R": [("P", 12)], "hand.R": [("P", -6)],
          "shoulder.L": [("R", -8)], "upper_arm.L": [("P", 18), ("R", -24)],
          "forearm.L": [("P", 12)], "hand.L": [("P", -4)], **_legs(-14, -44, 18, -52)},
         0.02, 0.07, "foot"),
        ({"hips": [("Y", 8)], "spine": [("P", -6), ("Y", 4)],
          "chest": [("P", -18), ("Y", 8), ("R", -4)], "neck": [("P", -8)],
          "head": [("P", -28), ("Y", -4)],
          "shoulder.R": [("R", 4)], "upper_arm.R": [("P", 42), ("R", 16)],
          "forearm.R": [("P", 20)], "hand.R": [("P", -4)],
          "shoulder.L": [("R", -4)], "upper_arm.L": [("P", 26), ("R", 8)],
          "forearm.L": [("P", 16)], "hand.L": [("P", -4)], **_legs(-25, -65, 80, -88)},
         0.0, 0.04, "body"),
        ({"hips": [("P", 42), ("Y", 6), ("R", 4)], "spine": [("P", 10)],
          "chest": [("P", 16), ("R", 6)], "neck": [("P", 6)], "head": [("P", 20), ("Y", 6)],
          "shoulder.R": [("R", 8)], "upper_arm.R": [("P", 30), ("R", 20)],
          "forearm.R": [("P", 40)], "hand.R": [("P", -6)],
          "shoulder.L": [("R", -8)], "upper_arm.L": [("P", 24), ("R", -20)],
          "forearm.L": [("P", 36)], "hand.L": [("P", -4)],
          **_legs(-20, -60, 34, -40, foot_factor=0.5)}, -0.02, 0.10, "body"),
        ({"hips": [("P", 68), ("Y", 4), ("R", 3)], "spine": [("P", 8)],
          "chest": [("P", 12), ("R", 4)], "neck": [("P", 4)], "head": [("P", 16), ("Y", 8)],
          "shoulder.R": [("R", 8)], "upper_arm.R": [("P", 20), ("R", 22), ("Y", 24)],
          "forearm.R": [("P", 38)], "hand.R": [("P", -4)],
          "shoulder.L": [("R", -8)], "upper_arm.L": [("P", 16), ("R", -22)],
          "forearm.L": [("P", 34)], "hand.L": [("P", -4)],
          **_legs(-8, -34, 12, -26, foot_factor=0.4)}, -0.02, 0.12, "body"),
        ({"hips": [("P", 82), ("Y", 2), ("R", 2)], "spine": [("P", 2)],
          "chest": [("P", 2), ("R", 3)], "neck": [("P", -2), ("Y", 6)],
          "head": [("P", -6), ("Y", 24)],
          "shoulder.R": [("R", 8)], "upper_arm.R": [("P", 12), ("R", 22), ("Y", 24)],
          "forearm.R": [("P", 36)], "hand.R": [("P", -2)],
          "shoulder.L": [("R", -8)], "upper_arm.L": [("P", 8), ("R", -20)],
          "forearm.L": [("P", 32)], "hand.L": [("P", -2)],
          **_legs(0, -6, -2, -10, foot_factor=0.3)}, -0.01, 0.12, "body"),
    ]
    return frames[i]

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

def _min_z(objects, dg):
    best, who = None, None
    for ob in objects:
        ev = ob.evaluated_get(dg)
        for v in ev.to_mesh().vertices:
            z = (ev.matrix_world @ v.co).z
            if best is None or z < best:
                best, who = z, ob.name
    return best, who

def apply_pose(rot, hips_dx, hips_dy=0.0, ground="foot"):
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
    arm.pose.bones["hips"].location = (hips_dx, 0, -hips_dy)
    bpy.context.view_layer.update()
    # 接地校正: 'foot' 鞋甲最低頂點 / 'body' 全身 (含裝備) 最低頂點 -> hips 垂直位移使其恰為 0
    dg = bpy.context.evaluated_depsgraph_get()
    if ground == "body":
        snap_objs = [ob for ob in bpy.data.objects if ob.type == 'MESH' and not ob.hide_render]
    else:  # 鞋甲 + 素體腳掌 (素體腳掌在傾斜姿勢可比鞋甲低 <=2.5mm, 一併納入避免穿地)
        snap_objs = [bpy.data.objects[n] for n in
                     ("armor_sabaton_R", "armor_sabaton_L", "paladin_base_body")]
    min_z, _ = _min_z(snap_objs, dg)
    arm.pose.bones["hips"].location.y -= min_z
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    foot_z = {}
    for side in ("R", "L"):
        foot_z[side] = round(_min_z([bpy.data.objects[f"armor_sabaton_{side}"]], dg)[0], 4)
    tip_z = round(_min_z([bpy.data.objects["weapon_tip"]], dg)[0], 4)
    meshes = [ob for ob in bpy.data.objects if ob.type == 'MESH' and not ob.hide_render]
    body_z, body_who = _min_z(meshes, dg)
    anchor_z = round(_min_z(snap_objs, dg)[0], 4)
    def _centroid(name):
        ev = bpy.data.objects[name].evaluated_get(dg)
        vs = [ev.matrix_world @ v.co for v in ev.to_mesh().vertices]
        return sum(vs, Vector((0, 0, 0))) / len(vs)
    tip_pos, shield_pos = _centroid("weapon_tip"), _centroid("shield_boss")
    return {"swordTipPos": [round(v, 3) for v in tip_pos],
            "shieldPos": [round(v, 3) for v in shield_pos],
            "hipsDz": round(arm.pose.bones["hips"].location.y, 4),
            "hipsDx": round(hips_dx, 4), "hipsDy": round(hips_dy, 4),
            "groundMode": ground, "groundAnchorZ": anchor_z,
            "bodyMinZ": round(body_z, 4), "bodyMinObject": body_who,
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
        pose = pose_fn(i)
        rot, dx = pose[0], pose[1]
        dy = pose[2] if len(pose) > 2 else 0.0
        ground = pose[3] if len(pose) > 3 else "foot"
        report[i] = apply_pose(rot, dx, dy, ground)
        for pb in arm.pose.bones:
            pb.keyframe_insert("rotation_quaternion", frame=i + 1)
        arm.pose.bones["hips"].keyframe_insert("location", frame=i + 1)
        print("KEY", name, i + 1, report[i])
    for fc in act.fcurves:                       # 線性插值, 圖集幀即 key 幀
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'
    return act, report

ACTIONS = [("paladin_idle", idle_pose, IDLE_FRAMES, "idle"),
           ("paladin_walk", walk_pose, WALK_FRAMES, "walk"),
           ("paladin_attack", attack_pose, ATTACK_FRAMES, "attack"),
           ("paladin_hurt", hurt_pose, HURT_FRAMES, "hurt"),
           ("paladin_cast", cast_pose, CAST_FRAMES, "cast"),
           ("paladin_death", death_pose, DEATH_FRAMES, "death")]
built, pose_report = {}, {}
for act_name, pose_fn, n_frames, label in ACTIONS:
    built[label], rep_i = build_action(act_name, pose_fn, n_frames)
    pose_report.update({f"{label}-{i + 1}": rep_i[i] for i in range(n_frames)})
idle_act, walk_act = built["idle"], built["walk"]
json.dump(pose_report, open(os.path.join(FRAMES, "pose-report.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
for name, r in pose_report.items():
    assert r["bodyMinZ"] >= -0.001, (name, r)                    # 全身任何部位不穿地
    assert abs(r["groundAnchorZ"]) <= 0.001, (name, r)           # 接地錨點恰在 z=0
for i in range(ATTACK_FRAMES):
    assert pose_report[f"attack-{i + 1}"]["swordTipMinZ"] > 0, pose_report[f"attack-{i + 1}"]

if os.environ.get("PD_POSE_ONLY"):   # 只建 action + 姿勢報告, 不渲染 (快速調姿)
    print("POSE_ONLY_DONE")
    sys.exit(0)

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

for _act_name, _pose_fn, n, label in ACTIONS:
    act = built[label]
    arm.animation_data.action = act
    for i in range(n):
        scene.frame_set(i + 1)
        render_at(f"{label}-{i + 1}.png", (0, -1))       # 南向
arm.animation_data.action = walk_act
scene.frame_set(WALK_MID + 1)
for dir_name, az in DIRECTIONS:
    render_at(f"walk-mid-{dir_name}.png", az)

# 存檔: 停在 idle 第 1 幀, 六個 action 以 fake user 保留
arm.animation_data.action = idle_act
scene.frame_set(1)
scene["animation"] = ("paladin v3687: paladin_idle 4f + paladin_walk 8f + paladin_attack 6f + "
                      "paladin_hurt 3f + paladin_cast 3f + paladin_death 6f keyframed on 20-bone "
                      "rig, full PD layers follow, ground snap z=0 (foot; death kneel/fall = "
                      "whole-body min); 240 atlas render/pack still pending")
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
try:
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "paladin-paperdoll.glb"),
                              export_format='GLB')
    print("GLB_OK")
except Exception as e:
    print("GLB_FAIL", e)
print("ANIMATION_DONE actions=", [a.name for a in bpy.data.actions])
