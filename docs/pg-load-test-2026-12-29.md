# PostgreSQL 壓測報告（2026-12-29，v3703）

## 方法

- 隔離環境：本機 embedded PostgreSQL 19.0（127.0.0.1），**未打試玩站／Neon 正式資料**。
- 工具：`scripts/pg-load-test.cjs`（走 `db.js createStore` 真實路徑）。腳本硬擋
  Render／Neon／Supabase 等主機，非本機需 `PG_LOAD_ALLOW_REMOTE=1` 且庫名含
  `loadtest`／`test` 才可跑。
- 負載模型：240 人（3 頻道 × 80 滿載）、每人 roster 約 44.6KB（120 件背包＋裝備＋任務），
  pool max 10（現行預設）。持續負載存檔間隔 3–7 秒，約為真實雲端自動存檔（60 秒）
  的 12 倍速率；另測 240 人同瞬間爆發存檔（斷線重連風暴情境）。

## 結果（240 人、30 秒持續）

| 情境 | 結果 |
|---|---|
| 爆發存檔 240 同瞬間 | 全部成功、0 錯誤；牆鐘約 1.5–2.4 秒（約 98–159 saves/sec，視本機磁碟波動），p50 約 0.85–1.33 秒（pool 排隊） |
| 持續混合（約 38 saves/sec＋同量讀取＋排行榜） | 存檔 p50 43ms／p95 147ms；讀取 p50 1.2ms／p95 34ms；0 錯誤 |
| 同帳號 20 路同時存檔（同一 revision） | 恰 1 成功、19 個 `SAVE_CONFLICT`，無資料損壞 |
| 拍賣 20 人搶同一件 | 恰 1 成功，賣家待領金額正確（9,999） |
| 存檔歷史 | 每帳號上限 100 筆機制有效（本輪每人 ≤9，未觸頂） |
| 完整性 | 240/240 帳號存檔可讀、revision 正常推進 |

## 發現與本輪修復

1. **排行榜整包讀取**：`buildLeaderboard` 每次請求拉 150 份完整 roster（每份約
   44KB）且無快取，隔離量測 p50 約 145–179ms，是持續負載下最慢的查詢。
   v3703 改為 SQL 摘要投影（只取 name/classId/lv/gearScore/gold/killsTotal，
   先 LIMIT 再投影）、`characters(updated_at DESC)` 索引、server 端 15 秒
   single-flight 快取（在線玩家 overlay 仍逐請求即時）。順帶修正 roster 格式下
   排行榜讀不到角色名／等級的問題。
2. **存檔寫入放大**：每次存檔寫入當前 roster＋一份歷史快照（各約 44KB），
   爆發吞吐上限約 100–160 saves/sec（本機磁碟）。真實滿載穩態約 4 saves/sec
   （240 人／60 秒），餘裕約 25 倍以上；重要事件即時存檔的突發量遠低於此上限。
   歷史保留 100 筆 × 44KB ≈ 每帳號上限約 4.4MB，帳號數成長時需留意 Neon 容量。
3. **未測／待後續**：`isCharacterNameTaken` 為全表 JSONB 掃描（註冊／創角路徑，
   帳號數大時會變慢，建議之後加角色名索引表）；Neon 實際延遲與連線池上限未測
   （不打正式庫）；pool max 維持 10，未盲目調高（Neon 方案連線上限未知）。

## 重跑方式

```bash
DATABASE_URL=postgres://user:pass@127.0.0.1:5433/aether_loadtest \
  node scripts/pg-load-test.cjs --users 240 --seconds 30 --cleanup
```
