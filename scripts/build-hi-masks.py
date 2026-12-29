#!/usr/bin/env python3
"""Build 320x180 hi-res walkability masks (RLE) for yggdrasil / meadow.

v3700 map-template expansion: town got a hand-traced 320x180 mask in
v3654-v3657; this traces the same template for the World Tree platform
(railings / void / giant roots are solid, so the character can no longer
walk out past the railing into the sky) and the Emerald Meadow (tree
trunks, boulders, the well, fence and signposts are solid).

Coordinates are backdrop-image fractions (u, v), matching the mapping in
isWalkablePreBg(): u = (iso.x - bx) / bgW, v = (iso.y - by) / bgH with the
canonical bg rect (bgW = size * 84 * 1.12). RLE rows separated by '/',
counts alternate walkable/blocked starting with walkable (same format as
TOWN_HI_MASK_RLE).

Usage: python3 scripts/build-hi-masks.py  -> prints JS const lines.
"""
W, H = 320, 180

# Yggdrasil: walkable = stone platform inside the railings.
YGG_PLATFORM = [
    (0.295, 0.270), (0.350, 0.245), (0.650, 0.245), (0.705, 0.270),
    (0.750, 0.330), (0.800, 0.420), (0.835, 0.550), (0.830, 0.680),
    (0.780, 0.800), (0.700, 0.880), (0.300, 0.880), (0.220, 0.800),
    (0.165, 0.680), (0.160, 0.550), (0.195, 0.420), (0.245, 0.330),
]

# Meadow: walkable everywhere except traced solids (ellipses u, v, ru, rv).
MEADOW_SOLIDS = [
    # tree trunks
    (0.045, 0.300, 0.028, 0.110), (0.185, 0.225, 0.020, 0.070),
    (0.300, 0.200, 0.018, 0.060), (0.755, 0.200, 0.020, 0.070),
    (0.815, 0.185, 0.016, 0.050), (0.945, 0.320, 0.030, 0.120),
    (0.945, 0.780, 0.020, 0.070),
    # boulders
    (0.235, 0.270, 0.045, 0.055), (0.155, 0.275, 0.025, 0.030),
    (0.705, 0.270, 0.050, 0.055), (0.070, 0.905, 0.055, 0.060),
    (0.830, 0.960, 0.090, 0.070), (0.285, 0.300, 0.020, 0.025),
    # stone well + signposts
    (0.345, 0.240, 0.032, 0.032),
    (0.100, 0.360, 0.012, 0.045), (0.635, 0.275, 0.012, 0.040),
]
MEADOW_FENCE = [(0.030, 0.790), (0.170, 0.835), (0.170, 0.900), (0.030, 0.855)]
MEADOW_HORIZON_V = 0.145  # treeline / sky strip


def in_poly(u, v, poly):
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > v) != (y2 > v):
            if u < (x2 - x1) * (v - y1) / (y2 - y1) + x1:
                inside = not inside
    return inside


def build(walk_fn):
    rows = []
    for y in range(H):
        v = (y + 0.5) / H
        row = ''.join('1' if walk_fn((x + 0.5) / W, v) else '0' for x in range(W))
        counts, cur, run = [], '1', 0
        for c in row:
            if c == cur:
                run += 1
            else:
                counts.append(run)
                cur, run = c, 1
        counts.append(run)
        assert sum(counts) == W
        rows.append(','.join(str(c) for c in counts))
    return '/'.join(rows)


def ygg_walk(u, v):
    return in_poly(u, v, YGG_PLATFORM)


def meadow_walk(u, v):
    if v < MEADOW_HORIZON_V:
        return False
    if in_poly(u, v, MEADOW_FENCE):
        return False
    for cu, cv, ru, rv in MEADOW_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


if __name__ == '__main__':
    print('const YGGDRASIL_HI_MASK_RLE = "%s";' % build(ygg_walk))
    print('const MEADOW_HI_MASK_RLE = "%s";' % build(meadow_walk))
