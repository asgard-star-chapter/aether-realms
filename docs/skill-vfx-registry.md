# 126 招技能 VFX Registry（v3679）

完整登記 126 招（54 一般＋72 奧義）的特效表現：每招在程式 `SKILL_VFX_REGISTRY`
（index.html）登記 classId／kind／anchor（self/target/area）／duration／layers，
圖騰 motif、顏色、輻條、旋轉、環數、大小取自 `SKILL_FX_PROFILES`，126 組參數全不重複。
施放走 `spawnSkillSignature(skillId)` 依 layers 生成 sigil／ring／shockwave／pillar，
多人同步傳 skillId、遠端重播同一登記；不改傷害／冷卻／判定。
品質分級：high 全部 layers、medium sigil＋第一額外層、low（省電）僅 sigil；
hideSkillFx 與 effects 上限 90 保留。

## 代表強化（聖盾／法師／遊俠每職 2 招，representative）

| 職業 | skillId | motif | 顏色 | layers |
|---|---|---|---|---|
| 聖盾戰士 | cleave | axe | #3b82f6 | sigil + shockwave + ring |
| 聖盾戰士 | whirl | wave | #3b82f6 | sigil + ring + shockwave |
| 法師 | bolt | star | #7c3aed | sigil + pillar + ring |
| 法師 | frost | shield | #7c3aed | sigil + ring + pillar |
| 遊俠 | multi | arrow | #16a34a | sigil + shockwave + ring |
| 遊俠 | pierce | arrow | #16a34a | sigil + pillar + shockwave |

## 九職代表對照（每職首招）

| 職業 | skillId | motif | 顏色 | layers |
|---|---|---|---|---|
| 聖盾戰士 | cleave | axe | #3b82f6 | sigil + shockwave + ring |
| 法師 | bolt | star | #7c3aed | sigil + pillar + ring |
| 遊俠 | multi | arrow | #16a34a | sigil + shockwave + ring |
| 祭司 | smite | cross | #eab308 | sigil |
| 刺客 | shadow_strike | moon | #6d28d9 | sigil |
| 龍騎士 | gale_thrust | wave | #0284c7 | sigil |
| 狂戰士 | axe_spin | axe | #dc2626 | sigil |
| 吟遊詩人 | note_blade | note | #0d9488 | sigil |
| 德魯伊 | thorn_whip | leaf | #15803d | sigil |

## 126 招完整清冊

| skillId | 職業 | kind | anchor | motif | 顏色 | layers | duration(s) |
|---|---|---|---|---|---|---|---|
| cleave | 聖盾戰士 | normal | target | axe | #3b82f6 | sigil + shockwave + ring | 1.15 |
| bash | 聖盾戰士 | normal | target | shield | #3b82f6 | sigil | 0.95 |
| whirl | 聖盾戰士 | normal | area | wave | #3b82f6 | sigil + ring + shockwave | 1.15 |
| cry | 聖盾戰士 | normal | self | flame | #3b82f6 | sigil | 0.95 |
| aegis_leap | 聖盾戰士 | normal | target | cross | #3b82f6 | sigil | 0.95 |
| titan_bastion | 聖盾戰士 | normal | self | shield | #3b82f6 | sigil | 0.95 |
| bolt | 法師 | normal | target | star | #7c3aed | sigil + pillar + ring | 1.15 |
| frost | 法師 | normal | target | shield | #7c3aed | sigil + ring + pillar | 1.15 |
| meteor | 法師 | normal | area | flame | #7c3aed | sigil | 0.95 |
| starheal | 法師 | normal | self | star | #7c3aed | sigil | 0.95 |
| arcane_nova | 法師 | normal | area | star | #7c3aed | sigil | 0.95 |
| blink_surge | 法師 | normal | target | bolt | #7c3aed | sigil | 0.95 |
| multi | 遊俠 | normal | target | arrow | #16a34a | sigil + shockwave + ring | 1.15 |
| pierce | 遊俠 | normal | target | arrow | #16a34a | sigil + pillar + shockwave | 1.15 |
| trap | 遊俠 | normal | target | shield | #16a34a | sigil | 0.95 |
| gale | 遊俠 | normal | area | wave | #16a34a | sigil | 0.95 |
| arrow_rain | 遊俠 | normal | area | arrow | #16a34a | sigil | 0.95 |
| falcon_mark | 遊俠 | normal | target | cross | #16a34a | sigil | 0.95 |
| smite | 祭司 | normal | target | cross | #eab308 | sigil | 0.95 |
| heal | 祭司 | normal | self | cross | #eab308 | sigil | 0.95 |
| judge | 祭司 | normal | target | cross | #eab308 | sigil | 0.95 |
| sanctuary | 祭司 | normal | self | orb | #eab308 | sigil | 0.95 |
| radiant_wave | 祭司 | normal | area | cross | #eab308 | sigil | 0.95 |
| divine_revival | 祭司 | normal | self | cross | #eab308 | sigil | 0.95 |
| shadow_strike | 刺客 | normal | target | moon | #6d28d9 | sigil | 0.95 |
| venom_flurry | 刺客 | normal | area | axe | #6d28d9 | sigil | 0.95 |
| shadow_step | 刺客 | normal | self | bolt | #6d28d9 | sigil | 0.95 |
| phantom_exec | 刺客 | normal | target | moon | #6d28d9 | sigil | 0.95 |
| blade_dance | 刺客 | normal | area | moon | #6d28d9 | sigil | 0.95 |
| crimson_mark | 刺客 | normal | target | cross | #6d28d9 | sigil | 0.95 |
| gale_thrust | 龍騎士 | normal | target | wave | #0284c7 | sigil | 0.95 |
| dragon_sweep | 龍騎士 | normal | area | spear | #0284c7 | sigil | 0.95 |
| war_cry | 龍騎士 | normal | self | flame | #0284c7 | sigil | 0.95 |
| dragon_dive | 龍騎士 | normal | target | spear | #0284c7 | sigil | 0.95 |
| sky_lance | 龍騎士 | normal | target | spear | #0284c7 | sigil | 0.95 |
| dragon_guard | 龍騎士 | normal | self | spear | #0284c7 | sigil | 0.95 |
| axe_spin | 狂戰士 | normal | area | axe | #dc2626 | sigil | 0.95 |
| quake_slam | 狂戰士 | normal | area | bolt | #dc2626 | sigil | 0.95 |
| berserk_roar | 狂戰士 | normal | self | claw | #dc2626 | sigil | 0.95 |
| ragnarok_cleave | 狂戰士 | normal | target | axe | #dc2626 | sigil | 0.95 |
| storm_slam | 狂戰士 | normal | target | bolt | #dc2626 | sigil | 0.95 |
| blood_frenzy | 狂戰士 | normal | self | claw | #dc2626 | sigil | 0.95 |
| note_blade | 吟遊詩人 | normal | target | note | #0d9488 | sigil | 0.95 |
| serenade | 吟遊詩人 | normal | self | note | #0d9488 | sigil | 0.95 |
| valkyrie_hymn | 吟遊詩人 | normal | self | note | #0d9488 | sigil | 0.95 |
| symphony | 吟遊詩人 | normal | area | note | #0d9488 | sigil | 0.95 |
| echo_storm | 吟遊詩人 | normal | area | wave | #0d9488 | sigil | 0.95 |
| star_ballad | 吟遊詩人 | normal | self | star | #0d9488 | sigil | 0.95 |
| thorn_whip | 德魯伊 | normal | target | leaf | #15803d | sigil | 0.95 |
| ygg_dew | 德魯伊 | normal | self | leaf | #15803d | sigil | 0.95 |
| bear_slam | 德魯伊 | normal | area | hex | #15803d | sigil | 0.95 |
| nature_wrath | 德魯伊 | normal | area | wave | #15803d | sigil | 0.95 |
| elder_roots | 德魯伊 | normal | area | leaf | #15803d | sigil | 0.95 |
| world_bloom | 德魯伊 | normal | self | leaf | #15803d | sigil | 0.95 |
| v10 | 聖盾戰士 | magic | area | shield | #fbbf24 | sigil + ring | 1.25 |
| v25 | 聖盾戰士 | magic | area | flame | #f97316 | sigil + ring | 1.25 |
| v50 | 聖盾戰士 | magic | area | shield | #38bdf8 | sigil + ring | 1.25 |
| v80 | 聖盾戰士 | magic | area | wave | #fde047 | sigil + ring | 1.25 |
| v120 | 聖盾戰士 | magic | area | axe | #f43f5e | sigil + ring | 1.25 |
| v150 | 聖盾戰士 | magic | area | cross | #fbbf24 | sigil + ring | 1.25 |
| v180 | 聖盾戰士 | magic | area | shield | #38bdf8 | sigil + ring | 1.25 |
| v220 | 聖盾戰士 | magic | area | star | #fde047 | sigil + ring | 1.25 |
| m10 | 法師 | magic | area | frost | #38bdf8 | sigil + ring | 1.25 |
| m25 | 法師 | magic | area | flame | #ef4444 | sigil + ring | 1.25 |
| m50 | 法師 | magic | area | bolt | #a855f7 | sigil + ring | 1.25 |
| m80 | 法師 | magic | area | star | #818cf8 | sigil + ring | 1.25 |
| m120 | 法師 | magic | area | flame | #f472b6 | sigil + ring | 1.25 |
| m150 | 法師 | magic | area | star | #c084fc | sigil + ring | 1.25 |
| m180 | 法師 | magic | area | star | #818cf8 | sigil + ring | 1.25 |
| m220 | 法師 | magic | area | star | #f472b6 | sigil + ring | 1.25 |
| r10 | 遊俠 | magic | area | arrow | #4ade80 | sigil + ring | 1.25 |
| r25 | 遊俠 | magic | area | arrow | #10b981 | sigil + ring | 1.25 |
| r50 | 遊俠 | magic | area | bolt | #22d3ee | sigil + ring | 1.25 |
| r80 | 遊俠 | magic | area | arrow | #a3e635 | sigil + ring | 1.25 |
| r120 | 遊俠 | magic | area | note | #fde047 | sigil + ring | 1.25 |
| r150 | 遊俠 | magic | area | shield | #4ade80 | sigil + ring | 1.25 |
| r180 | 遊俠 | magic | area | arrow | #22d3ee | sigil + ring | 1.25 |
| r220 | 遊俠 | magic | area | cross | #fde047 | sigil + ring | 1.25 |
| c10 | 祭司 | magic | area | cross | #4ade80 | sigil + ring | 1.25 |
| c25 | 祭司 | magic | area | cross | #fef08a | sigil + ring | 1.25 |
| c50 | 祭司 | magic | area | cross | #fbbf24 | sigil + ring | 1.25 |
| c80 | 祭司 | magic | area | cross | #38bdf8 | sigil + ring | 1.25 |
| c120 | 祭司 | magic | area | note | #fde68a | sigil + ring | 1.25 |
| c150 | 祭司 | magic | area | note | #fef08a | sigil + ring | 1.25 |
| c180 | 祭司 | magic | area | star | #38bdf8 | sigil + ring | 1.25 |
| c220 | 祭司 | magic | area | cross | #fde68a | sigil + ring | 1.25 |
| a10 | 刺客 | magic | area | moon | #a855f7 | sigil + ring | 1.25 |
| a25 | 刺客 | magic | area | axe | #c084fc | sigil + ring | 1.25 |
| a50 | 刺客 | magic | area | moon | #818cf8 | sigil + ring | 1.25 |
| a80 | 刺客 | magic | area | moon | #e879f9 | sigil + ring | 1.25 |
| a120 | 刺客 | magic | area | claw | #fb7185 | sigil + ring | 1.25 |
| a150 | 刺客 | magic | area | moon | #c084fc | sigil + ring | 1.25 |
| a180 | 刺客 | magic | area | moon | #e879f9 | sigil + ring | 1.25 |
| a220 | 刺客 | magic | area | moon | #fb7185 | sigil + ring | 1.25 |
| l10 | 龍騎士 | magic | area | spear | #38bdf8 | sigil + ring | 1.25 |
| l25 | 龍騎士 | magic | area | flame | #f97316 | sigil + ring | 1.25 |
| l50 | 龍騎士 | magic | area | bolt | #22d3ee | sigil + ring | 1.25 |
| l80 | 龍騎士 | magic | area | spear | #fbbf24 | sigil + ring | 1.25 |
| l120 | 龍騎士 | magic | area | spear | #ef4444 | sigil + ring | 1.25 |
| l150 | 龍騎士 | magic | area | spear | #38bdf8 | sigil + ring | 1.25 |
| l180 | 龍騎士 | magic | area | shield | #fbbf24 | sigil + ring | 1.25 |
| l220 | 龍騎士 | magic | area | star | #ef4444 | sigil + ring | 1.25 |
| z10 | 狂戰士 | magic | area | axe | #f97316 | sigil + ring | 1.25 |
| z25 | 狂戰士 | magic | area | claw | #ef4444 | sigil + ring | 1.25 |
| z50 | 狂戰士 | magic | area | flame | #fb923c | sigil + ring | 1.25 |
| z80 | 狂戰士 | magic | area | axe | #f43f5e | sigil + ring | 1.25 |
| z120 | 狂戰士 | magic | area | claw | #dc2626 | sigil + ring | 1.25 |
| z150 | 狂戰士 | magic | area | spear | #f97316 | sigil + ring | 1.25 |
| z180 | 狂戰士 | magic | area | shield | #f43f5e | sigil + ring | 1.25 |
| z220 | 狂戰士 | magic | area | flame | #ef4444 | sigil + ring | 1.25 |
| b10 | 吟遊詩人 | magic | area | note | #2dd4bf | sigil + ring | 1.25 |
| b25 | 吟遊詩人 | magic | area | note | #fde047 | sigil + ring | 1.25 |
| b50 | 吟遊詩人 | magic | area | note | #38bdf8 | sigil + ring | 1.25 |
| b80 | 吟遊詩人 | magic | area | note | #fbbf24 | sigil + ring | 1.25 |
| b120 | 吟遊詩人 | magic | area | star | #c084fc | sigil + ring | 1.25 |
| b150 | 吟遊詩人 | magic | area | cross | #2dd4bf | sigil + ring | 1.25 |
| b180 | 吟遊詩人 | magic | area | note | #fde047 | sigil + ring | 1.25 |
| b220 | 吟遊詩人 | magic | area | note | #f472b6 | sigil + ring | 1.25 |
| d10 | 德魯伊 | magic | area | shield | #4ade80 | sigil + ring | 1.25 |
| d25 | 德魯伊 | magic | area | moon | #10b981 | sigil + ring | 1.25 |
| d50 | 德魯伊 | magic | area | leaf | #22c55e | sigil + ring | 1.25 |
| d80 | 德魯伊 | magic | area | diamond | #86efac | sigil + ring | 1.25 |
| d120 | 德魯伊 | magic | area | leaf | #4ade80 | sigil + ring | 1.25 |
| d150 | 德魯伊 | magic | area | leaf | #34d399 | sigil + ring | 1.25 |
| d180 | 德魯伊 | magic | area | flame | #2dd4bf | sigil + ring | 1.25 |
| d220 | 德魯伊 | magic | area | leaf | #86efac | sigil + ring | 1.25 |

未驗證：126 招逐招視覺與遠端重播需雙帳號／逐職實玩複驗；本表由程式登記生成，與 index.html 一致。
