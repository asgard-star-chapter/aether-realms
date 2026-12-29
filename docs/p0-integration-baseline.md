# 《星界紀元／Aether Realms》P0 整合盤點基準（v3678）

- 基準版本：**v3678**（2026-12-29，分支 `m1-test`；本文件為 P0 盤點基準，後續每輪以此對照，不動 `main`、不切正式站、真實金流未開啟）
- 盤點方式：2026-12-29 直接解析 repo 程式與檔案實算（`index.html`、`server.js`、`assets/`、`tests/`、`docs/`），數字非抄狀態檔；未實際上線驗證的項目一律列入「未驗證清單」，不得標記完成。
- 本輪同時校正 v3677 跳序產生的 240 幀分配偏離：改回定案規格 **待機 4／移動 8／普攻 6／受傷 3／施法 3／死亡 6**（共 30 欄）。**240 素材尚未產出**，引擎僅支援版面與相位；**VFX Registry 尚未建立**，現況只有簽名法陣 profile 表（見下）。

## 1. 盤點總表（實算）

| 項目 | 實算結果 | 來源 |
|---|---|---|
| 前端主檔 | `index.html` 8,520,769 bytes、24,914 行；`APP_RES_VERSION = 3678` | `index.html`、`version.json`（totalBytes 同步） |
| GM 後台 | `admin.html` 40,061 bytes，標題 v3678 | `admin.html` |
| 伺服器 | `server.js` 165,428 bytes／2,626 行；`db.js` 85,077 bytes；`save-protection.js` 4,332 bytes | repo 根目錄 |
| 地圖 | **28 張**（`MAPS` 物件實算） | `index.html` `const MAPS` |
| 職業 | **9 職業**，各 6 招一般技能 | `const CLASSES` |
| 技能 | 一般 **54**（9×6）＋奧義 **72**（9×8，`MAGIC_SKILLS`）＝ **126 招** | `CLASSES`、`MAGIC_SKILLS` |
| 技能簽名法陣 | `SKILL_FX_PROFILES` **126 筆**，54＋72 全覆蓋；17 種圖騰（cross 16、note 13、star 12、shield 11、flame 10、moon 10、spear 9、axe 8、leaf 8、bolt 7、arrow 7、wave 6、claw 5、orb／hex／frost／diamond 各 1） | `const SKILL_FX_PROFILES` |
| 角色圖集（現行） | 9 職業各 1 張 3360×1280 WebP（21 欄×8 方向＝168 幀），合計 13,961,104 bytes | `*-atlas.webp`、`CLASS_ATLAS` |
| 角色圖集（目標） | 4800×1280（30 欄×8 方向＝240 幀、160px 格），引擎 `ATLAS_LAYOUTS[240]` 已支援、素材未產 | `assets/character/atlas-240.json` |
| 光環法陣資產 | 五分層 1024×1024 RGBA PNG 共 5 張、合計 1,056,362 bytes＋`aura-formation.json`＋8 秒預覽 | `assets/aura/` |
| 碰撞 | 晨曦廣場高解析遮罩 320×180（`TOWN_HI_MASK`）；一般行走遮罩 80×45 共 40 組鍵（含 12 神殿遮罩）；`MAP_OBSTACLES` 9 組（town 為空陣列，改由高解析遮罩負責）；`PROP_COLLIDERS` 16 種物件半徑 | `index.html` |
| 測試 | `m1-static` 374 個 test／1,779 assert；`save-protection` 8 個；`server-integration` 6 個；另有 `check.cjs` | `tests/` |
| 文件 | `docs/` 原有 5 檔（美術聖經、部署、M1 驗收、產品路線、atlas-manifest）＋本基準 | `docs/` |

## 2. 地圖（28 張，依 `MAPS` 順序）

- 尺寸 36（6 張）：晨曦廣場 `town`（安全區）、翠綠原野 `meadow`（Lv.1–4）、幽光遺蹟 `ruins`（Lv.4–8）、霜雪冰原 `frost`（Lv.8–11）、烈焰熔窟 `volcano`（Lv.11–14）、世界樹・Yggdrasil `yggdrasil`（安全樞紐）。
- 尺寸 15（21 張）：翡翠天空林 `skyforest`、雷鳴斷崖 `stormpeak`、黃金古墓 `sandtomb`、虛空裂隙 `voidrift`、星殞聖域 `starfall`、永恆龍淵 `eternal`、曙光之巔 `dawncrest`、深淵歸墟 `abysssea`、鏡影仙谷 `mirrorvale`、耀陽神爐 `solarforge`、混沌星淵 `chaosrift`、米德加爾特 `r_midgard`、華納海姆 `r_vanaheim`、亞爾夫海姆 `r_alfheim`、斯瓦塔爾法海姆 `r_svartalfheim`、約頓海姆 `r_jotunheim`、穆斯貝爾海姆 `r_muspelheim`、尼福爾海姆 `r_niflheim`、赫爾海姆 `r_helheim`、阿斯嘉特 `r_asgard`、創世天穹 `genesis`。
- 尺寸 14（1 張）：蒼穹神殿 `sanctum`（頭目區域）。
- 霜燈迴廊：repo 內尚無此地圖（`MAPS` 無對應鍵），屬後續真副本工作，未開始。

## 3. 九職業與圖集規格

| 職業 | id | 圖集檔 | 尺寸／幀數 |
|---|---|---|---|
| 聖盾戰士 | vanguard | vanguard-atlas.webp | 3360×1280／168 |
| 星辰法師 | mage | mage-atlas.webp | 3360×1280／168 |
| 疾風遊俠 | ranger | ranger-atlas.webp | 3360×1280／168 |
| 光輝牧師 | cleric | cleric-atlas.webp | 3360×1280／168 |
| 暗影刺客 | assassin | assassin-atlas.webp | 3360×1280／168 |
| 龍魂槍師 | lancer | lancer-atlas.webp | 3360×1280／168 |
| 狂雷斧士 | berserker | berserker-atlas.webp | 3360×1280／168 |
| 詩韻吟遊者 | bard | bard-atlas.webp | 3360×1280／168 |
| 德魯伊 | druid | druid-atlas.webp | 3360×1280／168 |

- 168 版面（現行，21 欄）：待機 [0,4]、移動 [4,6]、普攻 [10,6]、受傷 [16,2]、施法 [18,3]、死亡折疊至受傷段 [16,2]。
- 240 版面（目標，30 欄，v3678 校正）：待機 [0,4]、移動 [4,8]、普攻 [12,6]、受傷 [18,3]、施法 [21,3]、死亡 [24,6]；起訖欄 0–3／4–11／12–17／18–20／21–23／24–29，總和 30 欄×8 方向＝240 幀。
- 動畫相位（v3678）：普攻 6 段、施法 3 段（聚氣／蓄力／釋放）、待機 4 幀、受傷 3 段、移動 8 步；168 圖集自動折疊（移動 8→6、受傷 3→2），其餘同段。死亡 6 幀目前僅版面預留——現行死亡演出為墓碑＋幽靈，圖集死亡段待 240 素材落地時接線，不得宣稱已完成。
- 紙娃娃分層規格已寫在 `assets/character/atlas-240.json`（body／face／hair／helm／armor／cape／weapon／shield 8 層），素材未產。

## 4. 技能與 VFX 現況

- 一般技能 54 招（每職業 6 招，`CLASSES[].skills`）＋奧義 72 招（每職業 8 招，`MAGIC_SKILLS`，Lv.10／25／50／80／120／150／180／220）＝126 招。
- `SKILL_FX_PROFILES` 126 筆全覆蓋（每招圖騰／顏色／輻條／旋轉／層數／縮放），多人同步傳送 skillId 重播簽名法陣；伺服器有 skillId 白名單驗證。
- **VFX Registry 尚未建立**：現況是簽名法陣 profile 表，不是完整的 126 招 VFX Registry（每招獨立特效定義、職業對照表、驗收清單皆待下一階段）。

## 5. 光環五分層資產

`assets/aura/`：01 六芒星核心、02 內圈符文環、03 外圈符文環、04 外圍發光帶、05 金色星塵，皆 1024×1024 RGBA；`aura-formation.json` 定義 8 秒循環、squashY 0.4、各層轉速／透明度與高／中／低品質層數（512／384／256px 預渲染）；另有 `preview-composite.png` 與 `preview-8s-loop.webp`。引擎 `AURA_FORMATION` 與資產 JSON 一致，技能簽名法陣共用分層法陣依技能顏色與範圍縮放。

## 6. 已完成項（程式層面，附驗證狀態）

- 碰撞：晨曦廣場 320×180 高解析遮罩＋半徑取樣／細格 A*（v3654–v3656）、空氣牆圓形障礙移除；一般地圖 80×45 行走遮罩＋物件圓形碰撞。
- 存檔：雲端存檔＋`save-protection.js` 護欄（無伺服器 revision 的名冊拒絕）、重要事件即時存檔、斷線／凍結 flush（v3664）；`check.cjs` 覆蓋登入名冊回應。
- HUD：手機橫式 HUD 多輪疏密與限流（v3662、v3666、v3668、v3669），桌面版不受影響（程式層面；真機待驗，見未驗證清單）。
- 多人：WebSocket 同步、遠端玩家名牌／受傷／死亡／施法（含 skillId）同步、伺服器權威外觀同步（程式層面；真人雙開待驗）。
- 光環／法陣：金色六芒星五分層（v3676）＋126 招簽名法陣（v3674–v3675）。
- 角色圖集：九職業 168 幀上線；240 版面引擎支援＋168 折疊（v3677，分配 v3678 校正）。

## 7. 未驗證清單（不得標記完成）

1. 光環本體：缺真機／錄影複驗（五分層旋轉、呼吸、地面貼合、技能法陣淡出）。
2. 手機橫式 HUD：缺真機橫式實測（任務卡、技能列、浮字限流、名牌距離）。
3. 夜間亮度：缺各圖夜間實玩截圖確認可讀性。
4. 多人同步：缺雙帳號／雙裝置實測（移動、施法法陣、受傷／死亡、名牌）。
5. 240 素材未產：九職業仍為 168；紙娃娃 8 層素材未產；死亡 6 幀未接線。
6. VFX Registry 未做：只有簽名法陣 profile 表。
7. 地圖樣板未擴展：28 圖為既有手作定義，無樣板化擴展管線。
8. 霜燈迴廊真副本未開始。
9. PG（PostgreSQL）壓測未做：無壓測報告；部署為單 instance（多人狀態在記憶體）。

## 8. 後續順序與驗收方式（一輪一項，不跳步）

1. **P0 整合盤點**（本文件，v3678）：驗收＝數字可由程式重算、未驗證清單明確、240 分配校正且測試通過；上線後實玩確認版本徽章與更新日誌。
2. **126 招完整 VFX Registry 與職業對照**：驗收＝126 招逐招定義齊全、職業對照表入庫、自動化測試覆蓋每招 id、上線實玩抽驗每職業一般＋奧義法陣（含多人重播）。
3. **紙娃娃 240 幀**：驗收＝九職業 4800×1280 圖集產出、每格非重複、錨點一致、死亡段接線、上線實玩八方向移動／普攻／施法／受傷／死亡錄影。
4. **地圖樣板擴展**：驗收＝樣板定義與碰撞遮罩產生流程入庫、新圖實玩邊界與傳送門。
5. **霜燈迴廊真副本**：驗收＝副本流程（進入／戰鬥／結算／離開）實玩全程、多人組隊驗證。
6. **PG 壓測**：驗收＝壓測腳本與報告入庫（併發數、延遲、錯誤率）、不碰正式環境。

每輪固定流程：推 `m1-test` 部署試玩站→實際上線實玩驗證（移動、戰鬥、地圖邊界、相關面板）→回報版本／commit／實玩證據／測試結果／未完成事項。付費、真實金流、正式上線切換須先問使用者。
