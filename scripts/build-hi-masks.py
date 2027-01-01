#!/usr/bin/env python3
"""Build 320x180 hi-res walkability masks (RLE) for yggdrasil / meadow / ruins / frost / volcano / skyforest / stormpeak / sandtomb / voidrift / starfall / eternal / dawncrest / abysssea / mirrorvale / solarforge / chaosrift / genesis / sanctum / r_midgard / r_vanaheim / r_alfheim / r_svartalfheim / r_jotunheim / r_muspelheim / r_niflheim / r_helheim / r_asgard.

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

# Ruins (v3771): circular stone platform; arches/railings/void outside the
# platform ellipse are solid (legacy 80x45 mask left the whole south half
# walkable, incl. void past the railing). Ellipse in backdrop fractions.
RUINS_PLATFORM = (0.500, 0.515, 0.390, 0.335)  # cu, cv, ru, rv

# Frost (v3772): open tundra; mountain/sky horizon + ice crystals, snow
# pines, rocks and lamp bases solid (ellipses from map prop grid coords
# via iso->backdrop mapping, size 36). Legacy 80x45 mask + offset air-wall
# circles replaced.
FROST_HORIZON_V = 0.16
FROST_SOLIDS = [
    (0.500, 0.427, 0.016, 0.028),  # ice_crystal 14.2,14.2
    (0.594, 0.510, 0.016, 0.028),  # ice_crystal 21.8,14.2
    (0.406, 0.510, 0.016, 0.028),  # ice_crystal 14.2,21.8
    (0.500, 0.594, 0.016, 0.028),  # ice_crystal 21.8,21.8
    (0.470, 0.334, 0.016, 0.028),  # ice_crystal 8.8,11.2
    (0.695, 0.540, 0.016, 0.028),  # ice_crystal 27.2,11.5
    (0.307, 0.488, 0.016, 0.028),  # ice_crystal 9.2,24.8
    (0.529, 0.679, 0.016, 0.028),  # ice_crystal 26.8,24.5
    (0.630, 0.395, 0.016, 0.028),  # ice_crystal 18.0,7.5
    (0.370, 0.626, 0.016, 0.028),  # ice_crystal 18.0,28.5
    (0.498, 0.464, 0.006, 0.018),  # lamp 15.8,16.0
    (0.552, 0.513, 0.006, 0.018),  # lamp 20.2,16.0
    (0.386, 0.365, 0.006, 0.018),  # lamp 6.8,16.0
    (0.664, 0.612, 0.006, 0.018),  # lamp 29.2,16.0
    (0.450, 0.510, 0.006, 0.018),  # lamp 16.0,20.0
    (0.500, 0.555, 0.006, 0.018),  # lamp 20.0,20.0
    (0.485, 0.237, 0.014, 0.04),  # pine_snow 5.0,6.2
    (0.558, 0.271, 0.014, 0.04),  # pine_snow 9.5,4.8
    (0.624, 0.316, 0.014, 0.04),  # pine_snow 14.2,4.2
    (0.718, 0.400, 0.014, 0.04),  # pine_snow 21.8,4.2
    (0.767, 0.461, 0.014, 0.04),  # pine_snow 26.5,5.0
    (0.793, 0.533, 0.014, 0.04),  # pine_snow 30.8,7.2
    (0.413, 0.297, 0.014, 0.04),  # pine_snow 4.8,11.8
    (0.738, 0.590, 0.014, 0.04),  # pine_snow 31.2,12.0
    (0.262, 0.436, 0.014, 0.04),  # pine_snow 5.0,24.2
    (0.587, 0.720, 0.014, 0.04),  # pine_snow 31.0,24.0
    (0.211, 0.507, 0.014, 0.04),  # pine_snow 6.2,29.5
    (0.258, 0.582, 0.014, 0.04),  # pine_snow 11.5,31.0
    (0.419, 0.725, 0.014, 0.04),  # pine_snow 24.5,31.0
    (0.510, 0.762, 0.014, 0.04),  # pine_snow 29.8,29.0
    (0.460, 0.409, 0.014, 0.04),  # pine_snow 11.8,15.0
    (0.612, 0.548, 0.014, 0.04),  # pine_snow 24.2,15.2
    (0.383, 0.477, 0.014, 0.04),  # pine_snow 11.8,21.2
    (0.540, 0.612, 0.014, 0.04),  # pine_snow 24.2,21.0
    (0.343, 0.419, 0.018, 0.025),  # rock 7.5,20.2
    (0.603, 0.650, 0.018, 0.025),  # rock 28.5,20.2
    (0.556, 0.373, 0.018, 0.025),  # rock 14.0,9.5
    (0.440, 0.652, 0.018, 0.025),  # rock 22.0,26.8
]

# Volcano (v3773): crater arena; rim/sky horizon + braziers, magma vents
# and ruin pillars solid (ellipses from map prop grid coords via
# iso->backdrop mapping, size 36). Boss arena centre, portals and spawns
# kept walkable. Legacy 80x45 mask + offset air-wall circles replaced.
VOLCANO_HORIZON_V = 0.16
VOLCANO_SOLIDS = [
    (0.500, 0.422, 0.006, 0.018),  # fire_brazier 14,14
    (0.599, 0.510, 0.006, 0.018),  # fire_brazier 22,14
    (0.401, 0.510, 0.006, 0.018),  # fire_brazier 14,22
    (0.500, 0.599, 0.006, 0.018),  # fire_brazier 22,22
    (0.407, 0.384, 0.006, 0.018),  # fire_brazier 8.5,16
    (0.643, 0.593, 0.006, 0.018),  # fire_brazier 27.5,16
    (0.351, 0.599, 0.006, 0.018),  # fire_brazier 16,28
    (0.401, 0.643, 0.006, 0.018),  # fire_brazier 20,28
    (0.463, 0.283, 0.018, 0.028),  # volcano_vent 6.2,9.2
    (0.752, 0.547, 0.018, 0.028),  # volcano_vent 29.8,9.5
    (0.248, 0.481, 0.018, 0.028),  # volcano_vent 6.5,26.8
    (0.537, 0.731, 0.018, 0.028),  # volcano_vent 29.5,26.5
    (0.558, 0.331, 0.018, 0.028),  # volcano_vent 12.2,7.5
    (0.701, 0.464, 0.018, 0.028),  # volcano_vent 24,7.8
    (0.655, 0.373, 0.018, 0.028),  # volcano_vent 18,5.5
    (0.372, 0.459, 0.018, 0.028),  # volcano_vent 10.5,20.8
    (0.558, 0.624, 0.018, 0.028),  # volcano_vent 25.5,20.8
    (0.289, 0.570, 0.018, 0.028),  # volcano_vent 12.2,29.2
    (0.483, 0.376, 0.014, 0.04),  # ruin_pillar 11.2,12.6
    (0.651, 0.526, 0.014, 0.04),  # ruin_pillar 24.8,12.6
    (0.349, 0.495, 0.014, 0.04),  # ruin_pillar 11.2,23.4
    (0.517, 0.645, 0.014, 0.04),  # ruin_pillar 24.8,23.4
]

# Skyforest (v3774): emerald sky forest; canopy/sky horizon + trees,
# world-tree, sacred arches and rock solid. Authored size 15 is upgraded
# to 36 by upgradeAllMapsToTiledIso36 (k=2.4): props below are the scaled
# grid coords (4 authored trees + 8 biome ring props), ellipses via
# iso->backdrop mapping, size 36. Portals (3.4,19.2 / 32.4,19.2 /
# 18,32.4) and centre kept walkable.
SKYFOREST_HORIZON_V = 0.16
SKYFOREST_SOLIDS = [
    (0.500, 0.272, 0.016, 0.045),  # tree 7.2,7.2
    (0.768, 0.510, 0.016, 0.045),  # tree 28.8,7.2
    (0.232, 0.510, 0.016, 0.045),  # tree 7.2,28.8
    (0.500, 0.749, 0.016, 0.045),  # tree 28.8,28.8
    (0.587, 0.301, 0.03, 0.04),  # sacred_arch 12,5
    (0.736, 0.433, 0.016, 0.045),  # tree 24,5
    (0.413, 0.301, 0.022, 0.055),  # ygg_tree 5,12
    (0.736, 0.588, 0.03, 0.04),  # sacred_arch 31,12
    (0.264, 0.433, 0.016, 0.045),  # tree 5,24
    (0.587, 0.720, 0.018, 0.025),  # rock 31,24
    (0.264, 0.588, 0.03, 0.04),  # sacred_arch 12,31
    (0.413, 0.720, 0.016, 0.045),  # tree 24,31
]


# Stormpeak (v3775): thunder cliff; cliff/sky horizon + pillars, lamps,
# ruin pillars, ice crystals and rocks solid. Authored size 15 upgraded
# to 36 (k=2.4): props below are scaled grid coords (4 authored + 10 biome
# ring props, 2 ring spots skipped near authored pillars), ellipses via
# iso->backdrop mapping, size 36. Portals (3.4,19.2 / 32.4,19.2 /
# 18,32.4) and centre kept walkable; stormKill quest untouched.
STORMPEAK_HORIZON_V = 0.16
STORMPEAK_SOLIDS = [
    (0.500, 0.272, 0.014, 0.04),  # pillar 7.2,7.2
    (0.768, 0.510, 0.014, 0.04),  # pillar 28.8,7.2
    (0.619, 0.377, 0.006, 0.018),  # lamp 16.8,7.2
    (0.381, 0.589, 0.006, 0.018),  # lamp 16.8,26.4
    (0.587, 0.300, 0.014, 0.04),  # ruin_pillar 12,5
    (0.736, 0.433, 0.018, 0.025),  # rock 24,5
    (0.413, 0.300, 0.014, 0.04),  # ruin_pillar 5,12
    (0.736, 0.587, 0.018, 0.025),  # rock 31,12
    (0.264, 0.433, 0.016, 0.028),  # ice_crystal 5,24
    (0.587, 0.719, 0.014, 0.04),  # ruin_pillar 31,24
    (0.190, 0.510, 0.018, 0.025),  # rock 5.5,30.5
    (0.264, 0.587, 0.016, 0.028),  # ice_crystal 12,31
    (0.413, 0.719, 0.014, 0.04),  # ruin_pillar 24,31
    (0.500, 0.785, 0.018, 0.025),  # rock 30.5,30.5
]

# Sandtomb (v3776): golden tomb; dune/sky horizon + pillars, ruin pillars,
# ruin arches, braziers and rocks solid. Authored size 15 upgraded to 36
# (k=2.4): props below are scaled grid coords (4 authored pillars + 10 biome
# ring props, 2 ring spots skipped near authored pillars), ellipses via
# iso->backdrop mapping, size 36. Portals (3.4,19.2 / 32.4,19.2 /
# 18,32.4), centre and pharaoh boss arena kept walkable; quests untouched.
SANDTOMB_HORIZON_V = 0.16
SANDTOMB_SOLIDS = [
    (0.530, 0.299, 0.014, 0.04),  # pillar 9.6,7.2
    (0.738, 0.484, 0.014, 0.04),  # pillar 26.4,7.2
    (0.292, 0.510, 0.014, 0.04),  # pillar 9.6,26.4
    (0.500, 0.696, 0.014, 0.04),  # pillar 26.4,26.4
    (0.500, 0.235, 0.014, 0.04),  # ruin_pillar 5.5,5.5
    (0.810, 0.510, 0.018, 0.025),  # rock 30.5,5.5
    (0.413, 0.301, 0.014, 0.04),  # ruin_pillar 5,12
    (0.736, 0.588, 0.03, 0.04),  # ruin_arch 31,12
    (0.264, 0.433, 0.006, 0.018),  # fire_brazier 5,24
    (0.587, 0.720, 0.018, 0.025),  # rock 31,24
    (0.190, 0.510, 0.014, 0.04),  # ruin_pillar 5.5,30.5
    (0.264, 0.588, 0.03, 0.04),  # ruin_arch 12,31
    (0.413, 0.720, 0.006, 0.018),  # fire_brazier 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# Voidrift (v3777): void rift; starfield/sky horizon + lamps, ruin arches,
# ruin pillars and ice crystals solid. Authored size 15 upgraded to 36
# (k=2.4): props below are scaled grid coords (4 authored lamps + 8 biome
# ring props, 4 ring spots skipped near authored lamps), ellipses via
# iso->backdrop mapping, size 36. Portals (3.4,19.2 / 32.4,19.2 /
# 18,32.4), centre and voidlord boss arena kept walkable; voidKill
# quest untouched.
VOIDRIFT_HORIZON_V = 0.16
VOIDRIFT_SOLIDS = [
    (0.500, 0.272, 0.006, 0.018),  # lamp 7.2,7.2
    (0.768, 0.510, 0.006, 0.018),  # lamp 28.8,7.2
    (0.232, 0.510, 0.006, 0.018),  # lamp 7.2,28.8
    (0.500, 0.749, 0.006, 0.018),  # lamp 28.8,28.8
    (0.587, 0.301, 0.03, 0.04),  # ruin_arch 12,5
    (0.736, 0.433, 0.014, 0.04),  # ruin_pillar 24,5
    (0.413, 0.301, 0.03, 0.04),  # ruin_arch 5,12
    (0.736, 0.588, 0.014, 0.04),  # ruin_pillar 31,12
    (0.264, 0.433, 0.016, 0.028),  # ice_crystal 5,24
    (0.587, 0.720, 0.03, 0.04),  # ruin_arch 31,24
    (0.264, 0.588, 0.016, 0.028),  # ice_crystal 12,31
    (0.413, 0.720, 0.03, 0.04),  # ruin_arch 24,31
]

# Starfall (v3778): starfall sanctuary; starry-sky horizon + pillars,
# lamps, sacred arches, ice crystals and ruin pillars solid. Authored
# size 15 upgraded to 36 (k=2.4): props below are scaled grid coords
# (2 authored pillars + 1 authored lamp + 10 biome ring props, 2 ring
# spots skipped near authored pillars), ellipses via iso->backdrop
# mapping, size 36. Portals (3.4,19.2 / 32.4,19.2 / 18,32.4), centre
# and starempress boss arena kept walkable; starBoss quest untouched.
STARFALL_HORIZON_V = 0.16
STARFALL_SOLIDS = [
    (0.470, 0.299, 0.014, 0.04),  # pillar 7.2,9.6
    (0.738, 0.537, 0.014, 0.04),  # pillar 28.8,9.6
    (0.634, 0.391, 0.006, 0.018),  # lamp 18,7.2
    (0.500, 0.235, 0.03, 0.04),  # sacred_arch 5.5,5.5
    (0.587, 0.301, 0.016, 0.028),  # ice_crystal 12,5
    (0.736, 0.433, 0.014, 0.04),  # ruin_pillar 24,5
    (0.810, 0.510, 0.006, 0.018),  # lamp 30.5,5.5
    (0.264, 0.433, 0.014, 0.04),  # ruin_pillar 5,24
    (0.587, 0.720, 0.006, 0.018),  # lamp 31,24
    (0.190, 0.510, 0.03, 0.04),  # sacred_arch 5.5,30.5
    (0.264, 0.588, 0.016, 0.028),  # ice_crystal 12,31
    (0.413, 0.720, 0.014, 0.04),  # ruin_pillar 24,31
    (0.500, 0.786, 0.006, 0.018),  # lamp 30.5,30.5
]

# Eternal (v3779): eternal dragon abyss; dusk horizon + pillars, lamps,
# ruin pillars, fire braziers, ice crystal and sacred arch solid.
# Authored size 15 upgraded to 36 (k=2.4): props below are scaled grid
# coords (4 authored pillars + 2 authored lamps + 6 biome ring props,
# 6 ring spots skipped near authored props), ellipses via iso->backdrop
# mapping, size 36. Portals (3.4,19.2 / 32.4,19.2 / 18,32.4), centre
# and eternaldragon boss arena kept walkable; eternalBoss quest untouched.
ETERNAL_HORIZON_V = 0.16
ETERNAL_SOLIDS = [
    (0.500, 0.272, 0.014, 0.04),  # pillar 7.2,7.2
    (0.768, 0.510, 0.014, 0.04),  # pillar 28.8,7.2
    (0.262, 0.484, 0.014, 0.04),  # pillar 7.2,26.4
    (0.530, 0.722, 0.014, 0.04),  # pillar 28.8,26.4
    (0.589, 0.352, 0.006, 0.018),  # lamp 14.4,7.2
    (0.679, 0.431, 0.006, 0.018),  # lamp 21.6,7.2
    (0.413, 0.301, 0.014, 0.04),  # ruin_pillar 5,12
    (0.736, 0.588, 0.006, 0.018),  # fire_brazier 31,12
    (0.190, 0.510, 0.014, 0.04),  # ruin_pillar 5.5,30.5
    (0.264, 0.588, 0.006, 0.018),  # fire_brazier 12,31
    (0.413, 0.720, 0.016, 0.028),  # ice_crystal 24,31
    (0.500, 0.786, 0.03, 0.04),  # sacred_arch 30.5,30.5
]

# Dawncrest (v3780): dawn peak; golden horizon + pillars, lamps, sacred
# arches, world trees and houses solid.
# Authored size 15 upgraded to 36 (k=2.4): props below are scaled grid
# coords (2 authored pillars + 2 authored lamps + 10 biome ring props,
# 2 ring spots skipped near authored pillars), ellipses via iso->backdrop
# mapping, size 36. Portals (3.4,19.2 / 32.4,19.2 / 18,32.4), centre
# and auroralord boss arena kept walkable; dawnKill quest untouched.
DAWNCREST_HORIZON_V = 0.16
DAWNCREST_SOLIDS = [
    (0.500, 0.272, 0.014, 0.04),  # pillar 7.2,7.2
    (0.768, 0.510, 0.014, 0.04),  # pillar 28.8,7.2
    (0.351, 0.563, 0.006, 0.018),  # lamp 14.4,26.4
    (0.440, 0.643, 0.006, 0.018),  # lamp 21.6,26.4
    (0.587, 0.301, 0.022, 0.055),  # ygg_tree 12,5
    (0.736, 0.433, 0.006, 0.018),  # lamp 24,5
    (0.413, 0.301, 0.03, 0.04),  # sacred_arch 5,12
    (0.736, 0.588, 0.022, 0.055),  # ygg_tree 31,12
    (0.264, 0.433, 0.006, 0.018),  # lamp 5,24
    (0.587, 0.720, 0.03, 0.045),  # house_a 31,24
    (0.190, 0.510, 0.03, 0.04),  # sacred_arch 5.5,30.5
    (0.264, 0.588, 0.022, 0.055),  # ygg_tree 12,31
    (0.413, 0.720, 0.006, 0.018),  # lamp 24,31
    (0.500, 0.786, 0.03, 0.045),  # house_a 30.5,30.5
]

# Abysssea (v3781): deep-sea abyss; sea horizon + lamps, pillars, ice
# crystals, ruin pillars and rocks solid.
# Authored size 15 upgraded to 36 (k=2.4): props below are scaled grid
# coords (2 authored lamps + 2 authored pillars + 12 biome ring props,
# none skipped), ellipses via iso->backdrop mapping, size 36. Portals
# (3.4,19.2 / 32.4,19.2 / 18,32.4), centre and leviathan boss arena
# kept walkable; abyssKill quest untouched.
ABYSSSEA_HORIZON_V = 0.16
ABYSSSEA_SOLIDS = [
    (0.500, 0.325, 0.006, 0.018),  # lamp 9.6,9.6
    (0.708, 0.510, 0.006, 0.018),  # lamp 26.4,9.6
    (0.292, 0.510, 0.014, 0.04),  # pillar 9.6,26.4
    (0.500, 0.696, 0.014, 0.04),  # pillar 26.4,26.4
    (0.500, 0.235, 0.016, 0.028),  # ice_crystal 5.5,5.5
    (0.587, 0.301, 0.014, 0.04),  # ruin_pillar 12,5
    (0.736, 0.433, 0.018, 0.025),  # rock 24,5
    (0.810, 0.510, 0.016, 0.028),  # ice_crystal 30.5,5.5
    (0.413, 0.301, 0.014, 0.04),  # ruin_pillar 5,12
    (0.736, 0.588, 0.018, 0.025),  # rock 31,12
    (0.264, 0.433, 0.016, 0.028),  # ice_crystal 5,24
    (0.587, 0.720, 0.014, 0.04),  # ruin_pillar 31,24
    (0.190, 0.510, 0.018, 0.025),  # rock 5.5,30.5
    (0.264, 0.588, 0.016, 0.028),  # ice_crystal 12,31
    (0.413, 0.720, 0.014, 0.04),  # ruin_pillar 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# Mirrorvale (v3782): mirror vale; vale horizon + pillars, lamps, world
# trees, sacred arches, ice crystals and rocks solid.
# Authored size 15 upgraded to 36 (k=2.4): props below are scaled grid
# coords (2 authored pillars + 2 authored lamps + 10 biome ring props;
# ring spots 5,12 and 31,12 skipped, within 3.5 of authored pillars),
# ellipses via iso->backdrop mapping, size 36. Portals
# (3.4,19.2 / 32.4,19.2 / 18,32.4), centre and mirror-queen boss arena
# kept walkable; mirrorKill quest untouched.
MIRRORVALE_HORIZON_V = 0.16
MIRRORVALE_SOLIDS = [
    (0.470, 0.299, 0.014, 0.04),  # pillar 7.2,9.6
    (0.738, 0.537, 0.014, 0.04),  # pillar 28.8,9.6
    (0.634, 0.391, 0.006, 0.018),  # lamp 18,7.2
    (0.396, 0.603, 0.006, 0.018),  # lamp 18,26.4
    (0.500, 0.235, 0.022, 0.055),  # ygg_tree 5.5,5.5
    (0.587, 0.301, 0.03, 0.04),  # sacred_arch 12,5
    (0.736, 0.433, 0.016, 0.028),  # ice_crystal 24,5
    (0.810, 0.510, 0.018, 0.025),  # rock 30.5,5.5
    (0.264, 0.433, 0.016, 0.028),  # ice_crystal 5,24
    (0.587, 0.720, 0.018, 0.025),  # rock 31,24
    (0.190, 0.510, 0.022, 0.055),  # ygg_tree 5.5,30.5
    (0.264, 0.588, 0.03, 0.04),  # sacred_arch 12,31
    (0.413, 0.720, 0.016, 0.028),  # ice_crystal 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# Solarforge (v3783): solar forge; forge horizon + pillars, lamp, fire
# braziers, volcano vents, ruin pillars and rock solid.
# Authored size 15 upgraded to 36 (k=2.4): props below are scaled grid
# coords (4 authored pillars + 1 authored lamp + 8 biome ring props;
# ring spots 5.5,5.5 / 30.5,5.5 / 5,24 / 31,24 skipped, within 3.5 of
# authored pillars), ellipses via iso->backdrop mapping, size 36. Portals
# (3.4,19.2 / 32.4,19.2 / 18,32.4), centre and solar-titan boss arena
# kept walkable; solarKill quest untouched.
SOLARFORGE_HORIZON_V = 0.16
SOLARFORGE_SOLIDS = [
    (0.500, 0.272, 0.014, 0.04),  # pillar 7.2,7.2
    (0.768, 0.510, 0.014, 0.04),  # pillar 28.8,7.2
    (0.262, 0.484, 0.014, 0.04),  # pillar 7.2,26.4
    (0.530, 0.722, 0.014, 0.04),  # pillar 28.8,26.4
    (0.634, 0.391, 0.006, 0.018),  # lamp 18,7.2
    (0.587, 0.301, 0.006, 0.018),  # fire_brazier 12,5
    (0.736, 0.433, 0.014, 0.04),  # ruin_pillar 24,5
    (0.413, 0.301, 0.018, 0.028),  # volcano_vent 5,12
    (0.736, 0.588, 0.006, 0.018),  # fire_brazier 31,12
    (0.190, 0.510, 0.018, 0.028),  # volcano_vent 5.5,30.5
    (0.264, 0.588, 0.006, 0.018),  # fire_brazier 12,31
    (0.413, 0.720, 0.014, 0.04),  # ruin_pillar 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# Chaosrift (v3785): chaos rift; rift horizon + lamps, ice crystals,
# ruin pillars and volcano vent solid.
# Authored size 15 upgraded to 36 (k=2.4): props below are scaled grid
# coords (4 authored lamps + 8 biome ring props;
# ring spots 5.5,5.5 / 30.5,5.5 / 5,24 / 31,24 skipped, within 3.5 of
# authored lamps), ellipses via iso->backdrop mapping, size 36. Portals
# (3.4,19.2 / 32.4,19.2 / 18,32.4), centre and chaos-lord boss arena
# kept walkable; chaosKill quest untouched.
CHAOSRIFT_HORIZON_V = 0.16
CHAOSRIFT_SOLIDS = [
    (0.500, 0.272, 0.006, 0.018),  # lamp 7.2,7.2
    (0.768, 0.510, 0.006, 0.018),  # lamp 28.8,7.2
    (0.262, 0.484, 0.006, 0.018),  # lamp 7.2,26.4
    (0.530, 0.722, 0.006, 0.018),  # lamp 28.8,26.4
    (0.587, 0.301, 0.016, 0.028),  # ice_crystal 12,5
    (0.736, 0.433, 0.014, 0.04),  # ruin_pillar 24,5
    (0.413, 0.301, 0.016, 0.028),  # ice_crystal 5,12
    (0.736, 0.588, 0.014, 0.04),  # ruin_pillar 31,12
    (0.190, 0.510, 0.014, 0.04),  # ruin_pillar 5.5,30.5
    (0.264, 0.588, 0.018, 0.028),  # volcano_vent 12,31
    (0.413, 0.720, 0.016, 0.028),  # ice_crystal 24,31
    (0.500, 0.786, 0.014, 0.04),  # ruin_pillar 30.5,30.5
]

# Genesis (v3786): genesis dome; dome horizon + pillars, lamps,
# sacred arches, world trees and ice crystal solid.
# Authored size 15 upgraded to 36 (k=2.4): props below are scaled grid
# coords (4 authored pillars + 2 authored lamps + 6 biome ring props;
# ring spots 5.5,5.5 / 12,5 / 24,5 / 30.5,5.5 / 5,24 / 31,24 skipped,
# within 3.5 of authored pillars), ellipses via iso->backdrop mapping,
# size 36. Portals (3.4,19.2 / 18,32.4), centre and genesis-dragon
# boss arena kept walkable; genesisKill quest untouched.
GENESIS_HORIZON_V = 0.16
GENESIS_SOLIDS = [
    (0.500, 0.272, 0.014, 0.04),  # pillar 7.2,7.2
    (0.768, 0.510, 0.014, 0.04),  # pillar 28.8,7.2
    (0.262, 0.484, 0.014, 0.04),  # pillar 7.2,26.4
    (0.530, 0.722, 0.014, 0.04),  # pillar 28.8,26.4
    (0.589, 0.352, 0.006, 0.018),  # lamp 14.4,7.2
    (0.679, 0.431, 0.006, 0.018),  # lamp 21.6,7.2
    (0.413, 0.301, 0.03, 0.04),  # sacred_arch 5,12
    (0.736, 0.588, 0.022, 0.055),  # ygg_tree 31,12
    (0.190, 0.510, 0.03, 0.04),  # sacred_arch 5.5,30.5
    (0.264, 0.588, 0.022, 0.055),  # ygg_tree 12,31
    (0.413, 0.720, 0.006, 0.018),  # lamp 24,31
    (0.500, 0.786, 0.016, 0.028),  # ice_crystal 30.5,30.5
]

# Sanctum (v3787): sky sanctum; sanctum horizon + pillars, lamps,
# sacred arches, ruin pillars and ice crystal solid.
# Authored size 14 upgraded to 36 (k=36/14): props below are scaled grid
# coords (4 authored pillars + 4 authored lamps + 6 biome ring props;
# ring spots 5.5,5.5 / 12,5 / 24,5 / 30.5,5.5 / 5,24 / 31,24 skipped,
# within 3.5 of authored pillars/lamps), ellipses via iso->backdrop
# mapping, size 36. Portal (18,32.9), entry (18,26.7), centre and
# fallen-star-dragon boss arena kept walkable.
SANCTUM_HORIZON_V = 0.16
SANCTUM_SOLIDS = [
    (0.500, 0.283, 0.014, 0.04),  # pillar 7.7,7.7
    (0.755, 0.510, 0.014, 0.04),  # pillar 28.3,7.7
    (0.277, 0.482, 0.014, 0.04),  # pillar 7.7,25.7
    (0.532, 0.709, 0.014, 0.04),  # pillar 28.3,25.7
    (0.564, 0.341, 0.006, 0.018),  # lamp 12.9,7.7
    (0.691, 0.453, 0.006, 0.018),  # lamp 23.1,7.7
    (0.341, 0.539, 0.006, 0.018),  # lamp 12.9,25.7
    (0.468, 0.652, 0.006, 0.018),  # lamp 23.1,25.7
    (0.413, 0.301, 0.03, 0.04),  # sacred_arch 5,12
    (0.736, 0.588, 0.014, 0.04),  # ruin_pillar 31,12
    (0.190, 0.510, 0.03, 0.04),  # sacred_arch 5.5,30.5
    (0.264, 0.588, 0.014, 0.04),  # ruin_pillar 12,31
    (0.413, 0.720, 0.006, 0.018),  # lamp 24,31
    (0.500, 0.786, 0.016, 0.028),  # ice_crystal 30.5,30.5
]

# r_midgard (v3788): human realm; horizon + cottage, houses, trees,
# lamps and signposts solid. Authored size 15 upgraded to 36 (k=2.4):
# props below are scaled grid coords (3 authored solids + 11 biome ring
# props; ring spot 12,5 skipped, within 3.5 of authored cottage; flower
# decorative walkable), ellipses via iso->backdrop mapping, size 36.
# NPC Sigurd (10.8,13.2), portal (3.4,19.2), entry (7.4,19.2), centre
# and Fenrir boss arena kept walkable.
R_MIDGARD_HORIZON_V = 0.16
R_MIDGARD_SOLIDS = [
    (0.530, 0.299, 0.03, 0.045),  # cottage 9.6,7.2
    (0.738, 0.510, 0.016, 0.045),  # tree 27.6,8.4
    (0.500, 0.431, 0.006, 0.018),  # lamp 14.4,14.4
    (0.500, 0.235, 0.03, 0.045),  # house_a 5.5,5.5
    (0.736, 0.433, 0.006, 0.018),  # lamp 24,5
    (0.810, 0.510, 0.016, 0.045),  # tree 30.5,5.5
    (0.413, 0.301, 0.012, 0.04),  # signpost 5,12
    (0.736, 0.588, 0.03, 0.045),  # house_a 31,12
    (0.264, 0.433, 0.03, 0.045),  # house_b 5,24
    (0.587, 0.720, 0.006, 0.018),  # lamp 31,24
    (0.190, 0.510, 0.016, 0.045),  # tree 5.5,30.5
    (0.264, 0.588, 0.012, 0.04),  # signpost 12,31
    (0.413, 0.720, 0.03, 0.045),  # house_a 24,31
    (0.500, 0.786, 0.03, 0.045),  # house_b 30.5,30.5
]

# r_vanaheim (v3789): fertility realm; horizon + world-trees, trees,
# signposts, rocks and lamp solid. Authored size 15 upgraded to 36
# (k=2.4): props below are scaled grid coords (3 authored solids + 10
# biome ring props; ring spots 5.5,5.5 and 30.5,5.5 skipped, within
# 3.5 of authored trees; flowers decorative walkable), ellipses via
# iso->backdrop mapping, size 36. NPC Freya (10.8,13.2), portal
# (3.4,19.2), entry (7.4,19.2), centre and Njord boss arena walkable.
R_VANAHEIM_HORIZON_V = 0.16
R_VANAHEIM_SOLIDS = [
    (0.515, 0.286, 0.016, 0.045),  # tree 8.4,7.2
    (0.768, 0.510, 0.016, 0.045),  # tree 28.8,7.2
    (0.649, 0.563, 0.006, 0.018),  # lamp 26.4,14.4
    (0.587, 0.301, 0.016, 0.045),  # tree 12,5
    (0.736, 0.433, 0.012, 0.04),  # signpost 24,5
    (0.413, 0.301, 0.022, 0.055),  # ygg_tree 5,12
    (0.736, 0.588, 0.016, 0.045),  # tree 31,12
    (0.264, 0.433, 0.012, 0.04),  # signpost 5,24
    (0.587, 0.720, 0.018, 0.025),  # rock 31,24
    (0.190, 0.510, 0.022, 0.055),  # ygg_tree 5.5,30.5
    (0.264, 0.588, 0.016, 0.045),  # tree 12,31
    (0.413, 0.720, 0.012, 0.04),  # signpost 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# r_alfheim (v3790): light-elf realm; horizon + world-trees, sacred
# arches, pillars, lamps and rocks solid. Authored size 15 upgraded
# to 36 (k=2.4): props below are scaled grid coords (3 authored
# solids + 10 biome ring props; ring spots 12,5 and 24,5 skipped,
# within 3.5 of authored pillars; flower decorative walkable),
# ellipses via iso->backdrop mapping, size 36. NPC Freyr (10.8,13.2),
# portal (3.4,19.2), entry (7.4,19.2), centre and Alf-king boss
# arena walkable.
R_ALFHEIM_HORIZON_V = 0.16
R_ALFHEIM_SOLIDS = [
    (0.530, 0.299, 0.014, 0.04),  # pillar 9.6,7.2
    (0.738, 0.484, 0.014, 0.04),  # pillar 26.4,7.2
    (0.545, 0.418, 0.006, 0.018),  # lamp 15.6,12
    (0.500, 0.235, 0.022, 0.055),  # ygg_tree 5.5,5.5
    (0.810, 0.510, 0.018, 0.025),  # rock 30.5,5.5
    (0.413, 0.301, 0.022, 0.055),  # ygg_tree 5,12
    (0.736, 0.588, 0.03, 0.04),  # sacred_arch 31,12
    (0.264, 0.433, 0.006, 0.018),  # lamp 5,24
    (0.587, 0.720, 0.018, 0.025),  # rock 31,24
    (0.190, 0.510, 0.022, 0.055),  # ygg_tree 5.5,30.5
    (0.264, 0.588, 0.03, 0.04),  # sacred_arch 12,31
    (0.413, 0.720, 0.006, 0.018),  # lamp 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# r_svartalfheim (v3791): dwarf realm; horizon + cottage, ruin pillars,
# ruin arches, pillar, lamps and rocks solid. Authored size 15 upgraded
# to 36 (k=2.4): props below are scaled grid coords (4 authored solids
# + 11 biome ring props; ring spot 12,5 skipped, within 3.5 of authored
# cottage), ellipses via iso->backdrop mapping, size 36. NPC Brock
# (10.8,13.2), portal (3.4,19.2), entry (7.4,19.2), centre and Sindri
# boss arena walkable.
R_SVARTALFHEIM_HORIZON_V = 0.16
R_SVARTALFHEIM_SOLIDS = [
    (0.536, 0.293, 0.03, 0.045),  # cottage 9.6,6.7
    (0.723, 0.524, 0.018, 0.025),  # rock 27.6,9.6
    (0.545, 0.444, 0.006, 0.018),  # lamp 16.8,13.2
    (0.500, 0.696, 0.014, 0.04),  # pillar 26.4,26.4
    (0.500, 0.235, 0.014, 0.04),  # ruin_pillar 5.5,5.5
    (0.736, 0.433, 0.006, 0.018),  # lamp 24,5
    (0.810, 0.510, 0.018, 0.025),  # rock 30.5,5.5
    (0.413, 0.301, 0.014, 0.04),  # ruin_pillar 5,12
    (0.736, 0.588, 0.03, 0.04),  # ruin_arch 31,12
    (0.264, 0.433, 0.006, 0.018),  # lamp 5,24
    (0.587, 0.720, 0.018, 0.025),  # rock 31,24
    (0.190, 0.510, 0.014, 0.04),  # ruin_pillar 5.5,30.5
    (0.264, 0.588, 0.03, 0.04),  # ruin_arch 12,31
    (0.413, 0.720, 0.006, 0.018),  # lamp 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# r_jotunheim (v3792): giant realm; horizon + pillars, snow pines,
# ice crystals, ruin pillars, lamp and rocks solid. Authored size 15
# upgraded to 36 (k=2.4): props below are scaled grid coords (4 authored
# solids + 11 biome ring props; ring spot 30.5,5.5 skipped, within 3.5
# of authored pillar), ellipses via iso->backdrop mapping, size 36.
# NPC Skadi (10.8,13.2), portal (3.4,19.2), entry (7.4,19.2), centre
# and Ymir boss arena walkable.
R_JOTUNHEIM_HORIZON_V = 0.16
R_JOTUNHEIM_SOLIDS = [
    (0.500, 0.299, 0.014, 0.04),  # pillar 8.4,8.4
    (0.753, 0.524, 0.014, 0.04),  # pillar 28.8,8.4
    (0.530, 0.669, 0.018, 0.025),  # rock 26.4,24
    (0.545, 0.418, 0.006, 0.018),  # lamp 15.6,12
    (0.500, 0.235, 0.014, 0.04),  # pine_snow 5.5,5.5
    (0.587, 0.301, 0.016, 0.028),  # ice_crystal 12,5
    (0.736, 0.433, 0.014, 0.04),  # ruin_pillar 24,5
    (0.413, 0.301, 0.014, 0.04),  # pine_snow 5,12
    (0.736, 0.588, 0.016, 0.028),  # ice_crystal 31,12
    (0.264, 0.433, 0.014, 0.04),  # ruin_pillar 5,24
    (0.587, 0.720, 0.018, 0.025),  # rock 31,24
    (0.190, 0.510, 0.014, 0.04),  # pine_snow 5.5,30.5
    (0.264, 0.588, 0.016, 0.028),  # ice_crystal 12,31
    (0.413, 0.720, 0.014, 0.04),  # ruin_pillar 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# r_muspelheim (v3793): fire realm; horizon + pillars, volcano vents,
# fire braziers, lamp and rocks solid. Authored size 15 upgraded to 36
# (k=2.4): props below are scaled grid coords (4 authored solids + 10
# biome ring props; ring spots 5.5,5.5 and 30.5,5.5 skipped, within
# 3.5 of authored pillars), ellipses via iso->backdrop mapping, size
# 36. NPC Loki (10.8,13.2), portal (3.4,19.2), entry (7.4,19.2),
# centre and Surtr boss arena walkable.
R_MUSPELHEIM_HORIZON_V = 0.16
R_MUSPELHEIM_SOLIDS = [
    (0.515, 0.286, 0.014, 0.04),  # pillar 8.4,7.2
    (0.768, 0.510, 0.014, 0.04),  # pillar 28.8,7.2
    (0.545, 0.418, 0.006, 0.018),  # lamp 15.6,12
    (0.500, 0.696, 0.018, 0.025),  # rock 26.4,26.4
    (0.587, 0.301, 0.006, 0.018),  # fire_brazier 12,5
    (0.736, 0.433, 0.018, 0.025),  # rock 24,5
    (0.413, 0.301, 0.006, 0.018),  # fire_brazier 5,12
    (0.736, 0.588, 0.018, 0.025),  # rock 31,12
    (0.264, 0.433, 0.018, 0.028),  # volcano_vent 5,24
    (0.587, 0.720, 0.006, 0.018),  # fire_brazier 31,24
    (0.190, 0.510, 0.018, 0.025),  # rock 5.5,30.5
    (0.264, 0.588, 0.018, 0.028),  # volcano_vent 12,31
    (0.413, 0.720, 0.006, 0.018),  # fire_brazier 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# r_niflheim (v3794): mist realm; horizon + pillar, snow pines,
# ice crystals, lamps and rocks solid. Authored size 15 upgraded to 36
# (k=2.4): props below are scaled grid coords (4 authored solids + 11
# biome ring props; ring spot 12,5 skipped, within 3.5 of authored
# pillar), ellipses via iso->backdrop mapping, size 36. NPC Norn
# (10.8,13.2), portal (3.4,19.2), entry (7.4,19.2), centre and
# Nidhogg boss arena walkable.
R_NIFLHEIM_HORIZON_V = 0.16
R_NIFLHEIM_SOLIDS = [
    (0.530, 0.299, 0.014, 0.04),  # pillar 9.6,7.2
    (0.708, 0.510, 0.006, 0.018),  # lamp 26.4,9.6
    (0.530, 0.696, 0.018, 0.025),  # rock 27.6,25.2
    (0.530, 0.431, 0.006, 0.018),  # lamp 15.6,13.2
    (0.500, 0.235, 0.014, 0.04),  # pine_snow 5.5,5.5
    (0.736, 0.433, 0.018, 0.025),  # rock 24,5
    (0.810, 0.510, 0.014, 0.04),  # pine_snow 30.5,5.5
    (0.413, 0.301, 0.016, 0.028),  # ice_crystal 5,12
    (0.736, 0.588, 0.018, 0.025),  # rock 31,12
    (0.264, 0.433, 0.014, 0.04),  # pine_snow 5,24
    (0.587, 0.720, 0.016, 0.028),  # ice_crystal 31,24
    (0.190, 0.510, 0.018, 0.025),  # rock 5.5,30.5
    (0.264, 0.588, 0.014, 0.04),  # pine_snow 12,31
    (0.413, 0.720, 0.016, 0.028),  # ice_crystal 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]

# r_helheim (v3795): underworld; horizon + pillars, ruin pillars,
# ruin arches, fire braziers, lamp and rocks solid. Authored size 15
# upgraded to 36 (k=2.4): props below are scaled grid coords (4
# authored solids + 10 biome ring props; ring spots 5.5,5.5 and
# 30.5,5.5 skipped, within 3.5 of authored pillars), ellipses via
# iso->backdrop mapping, size 36. NPC Hel (10.8,13.2), portal
# (3.4,19.2), entry (7.4,19.2), centre and Garm boss arena walkable.
R_HELHEIM_HORIZON_V = 0.16
R_HELHEIM_SOLIDS = [
    (0.515, 0.286, 0.014, 0.04),  # pillar 8.4,7.2
    (0.768, 0.510, 0.014, 0.04),  # pillar 28.8,7.2
    (0.530, 0.431, 0.006, 0.018),  # lamp 15.6,13.2
    (0.500, 0.696, 0.014, 0.04),  # pillar 26.4,26.4
    (0.587, 0.301, 0.03, 0.04),  # ruin_arch 12,5
    (0.736, 0.433, 0.006, 0.018),  # fire_brazier 24,5
    (0.413, 0.301, 0.014, 0.04),  # ruin_pillar 5,12
    (0.736, 0.588, 0.03, 0.04),  # ruin_arch 31,12
    (0.264, 0.433, 0.006, 0.018),  # fire_brazier 5,24
    (0.587, 0.720, 0.018, 0.025),  # rock 31,24
    (0.190, 0.510, 0.014, 0.04),  # ruin_pillar 5.5,30.5
    (0.264, 0.588, 0.03, 0.04),  # ruin_arch 12,31
    (0.413, 0.720, 0.006, 0.018),  # fire_brazier 24,31
    (0.500, 0.786, 0.018, 0.025),  # rock 30.5,30.5
]


# r_asgard (v3796): realm of the gods; horizon + cottages, pillars,
# lamps, sacred arches, world-trees and ruin pillars solid. Authored
# size 15 upgraded to 36 (k=2.4): props below are scaled grid coords
# (5 authored solids + 10 biome ring props; ring spots 5.5,5.5 and
# 30.5,5.5 skipped, within 3.5 of authored cottages), ellipses via
# iso->backdrop mapping, size 36. NPC Odin (10.8,13.2), portal
# (18,32.4), entry (18,25.0), centre and Odin boss arena walkable.
R_ASGARD_HORIZON_V = 0.16
R_ASGARD_SOLIDS = [
    (0.521, 0.280, 0.03, 0.045),  # cottage 8.4,6.7
    (0.768, 0.499, 0.03, 0.045),  # cottage 28.3,6.7
    (0.530, 0.352, 0.014, 0.04),  # pillar 12,9.6
    (0.679, 0.484, 0.014, 0.04),  # pillar 24,9.6
    (0.628, 0.397, 0.006, 0.018),  # lamp 18,7.7
    (0.587, 0.301, 0.022, 0.055),  # ygg_tree 12,5
    (0.736, 0.433, 0.006, 0.018),  # lamp 24,5
    (0.413, 0.301, 0.03, 0.04),  # sacred_arch 5,12
    (0.736, 0.588, 0.022, 0.055),  # ygg_tree 31,12
    (0.264, 0.433, 0.006, 0.018),  # lamp 5,24
    (0.587, 0.720, 0.014, 0.04),  # ruin_pillar 31,24
    (0.190, 0.510, 0.03, 0.04),  # sacred_arch 5.5,30.5
    (0.264, 0.588, 0.022, 0.055),  # ygg_tree 12,31
    (0.413, 0.720, 0.006, 0.018),  # lamp 24,31
    (0.500, 0.786, 0.014, 0.04),  # ruin_pillar 30.5,30.5
]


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


def ruins_walk(u, v):
    cu, cv, ru, rv = RUINS_PLATFORM
    return ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0


def frost_walk(u, v):
    if v < FROST_HORIZON_V:
        return False
    for cu, cv, ru, rv in FROST_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def volcano_walk(u, v):
    if v < VOLCANO_HORIZON_V:
        return False
    for cu, cv, ru, rv in VOLCANO_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def skyforest_walk(u, v):
    if v < SKYFOREST_HORIZON_V:
        return False
    for cu, cv, ru, rv in SKYFOREST_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def stormpeak_walk(u, v):
    if v < STORMPEAK_HORIZON_V:
        return False
    for cu, cv, ru, rv in STORMPEAK_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def sandtomb_walk(u, v):
    if v < SANDTOMB_HORIZON_V:
        return False
    for cu, cv, ru, rv in SANDTOMB_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def voidrift_walk(u, v):
    if v < VOIDRIFT_HORIZON_V:
        return False
    for cu, cv, ru, rv in VOIDRIFT_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def starfall_walk(u, v):
    if v < STARFALL_HORIZON_V:
        return False
    for cu, cv, ru, rv in STARFALL_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def eternal_walk(u, v):
    if v < ETERNAL_HORIZON_V:
        return False
    for cu, cv, ru, rv in ETERNAL_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def dawncrest_walk(u, v):
    if v < DAWNCREST_HORIZON_V:
        return False
    for cu, cv, ru, rv in DAWNCREST_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def abysssea_walk(u, v):
    if v < ABYSSSEA_HORIZON_V:
        return False
    for cu, cv, ru, rv in ABYSSSEA_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def mirrorvale_walk(u, v):
    if v < MIRRORVALE_HORIZON_V:
        return False
    for cu, cv, ru, rv in MIRRORVALE_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def solarforge_walk(u, v):
    if v < SOLARFORGE_HORIZON_V:
        return False
    for cu, cv, ru, rv in SOLARFORGE_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def chaosrift_walk(u, v):
    if v < CHAOSRIFT_HORIZON_V:
        return False
    for cu, cv, ru, rv in CHAOSRIFT_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def genesis_walk(u, v):
    if v < GENESIS_HORIZON_V:
        return False
    for cu, cv, ru, rv in GENESIS_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def sanctum_walk(u, v):
    if v < SANCTUM_HORIZON_V:
        return False
    for cu, cv, ru, rv in SANCTUM_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_midgard_walk(u, v):
    if v < R_MIDGARD_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_MIDGARD_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_vanaheim_walk(u, v):
    if v < R_VANAHEIM_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_VANAHEIM_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_alfheim_walk(u, v):
    if v < R_ALFHEIM_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_ALFHEIM_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_svartalfheim_walk(u, v):
    if v < R_SVARTALFHEIM_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_SVARTALFHEIM_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_jotunheim_walk(u, v):
    if v < R_JOTUNHEIM_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_JOTUNHEIM_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_muspelheim_walk(u, v):
    if v < R_MUSPELHEIM_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_MUSPELHEIM_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_niflheim_walk(u, v):
    if v < R_NIFLHEIM_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_NIFLHEIM_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_helheim_walk(u, v):
    if v < R_HELHEIM_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_HELHEIM_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


def r_asgard_walk(u, v):
    if v < R_ASGARD_HORIZON_V:
        return False
    for cu, cv, ru, rv in R_ASGARD_SOLIDS:
        if ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1.0:
            return False
    return True


if __name__ == '__main__':
    print('const YGGDRASIL_HI_MASK_RLE = "%s";' % build(ygg_walk))
    print('const MEADOW_HI_MASK_RLE = "%s";' % build(meadow_walk))
    print('const RUINS_HI_MASK_RLE = "%s";' % build(ruins_walk))
    print('const FROST_HI_MASK_RLE = "%s";' % build(frost_walk))
    print('const VOLCANO_HI_MASK_RLE = "%s";' % build(volcano_walk))
    print('const SKYFOREST_HI_MASK_RLE = "%s";' % build(skyforest_walk))
    print('const STORMPEAK_HI_MASK_RLE = "%s";' % build(stormpeak_walk))
    print('const SANDTOMB_HI_MASK_RLE = "%s";' % build(sandtomb_walk))
    print('const VOIDRIFT_HI_MASK_RLE = "%s";' % build(voidrift_walk))
    print('const STARFALL_HI_MASK_RLE = "%s";' % build(starfall_walk))
    print('const ETERNAL_HI_MASK_RLE = "%s";' % build(eternal_walk))
    print('const DAWNCREST_HI_MASK_RLE = "%s";' % build(dawncrest_walk))
    print('const ABYSSSEA_HI_MASK_RLE = "%s";' % build(abysssea_walk))
    print('const MIRRORVALE_HI_MASK_RLE = "%s";' % build(mirrorvale_walk))
    print('const SOLARFORGE_HI_MASK_RLE = "%s";' % build(solarforge_walk))
    print('const CHAOSRIFT_HI_MASK_RLE = "%s";' % build(chaosrift_walk))
    print('const GENESIS_HI_MASK_RLE = "%s";' % build(genesis_walk))
    print('const SANCTUM_HI_MASK_RLE = "%s";' % build(sanctum_walk))
    print('const R_MIDGARD_HI_MASK_RLE = "%s";' % build(r_midgard_walk))
    print('const R_VANAHEIM_HI_MASK_RLE = "%s";' % build(r_vanaheim_walk))
    print('const R_ALFHEIM_HI_MASK_RLE = "%s";' % build(r_alfheim_walk))
    print('const R_SVARTALFHEIM_HI_MASK_RLE = "%s";' % build(r_svartalfheim_walk))
    print('const R_JOTUNHEIM_HI_MASK_RLE = "%s";' % build(r_jotunheim_walk))
    print('const R_MUSPELHEIM_HI_MASK_RLE = "%s";' % build(r_muspelheim_walk))
    print('const R_NIFLHEIM_HI_MASK_RLE = "%s";' % build(r_niflheim_walk))
    print('const R_HELHEIM_HI_MASK_RLE = "%s";' % build(r_helheim_walk))
    print('const R_ASGARD_HI_MASK_RLE = "%s";' % build(r_asgard_walk))
