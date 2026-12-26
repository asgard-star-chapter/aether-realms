# 部署說明（M1 單服務架構）

架構：Render Web Service 單一 instance 同時提供前端靜態檔、HTTP API 與 WebSocket（同網域，前端自動推導 API/WS 網址）；資料庫用 Neon／Supabase 等 PostgreSQL。多人狀態在記憶體，**只能開 1 個 instance**，不可多開或 serverless。

## 環境變數（只列鍵名，值在平台設定，勿寫入 repo）

必填（公開部署缺任一項伺服器會 fail-fast 拒絕啟動）：

- `NODE_ENV`：設為 `production`
- `DATABASE_URL`：PostgreSQL 連線字串
- `AUTH_SECRET`：固定長隨機字串；`render.yaml` 已設定由 Render 自動產生。**切換或遺失會使所有玩家 token 失效**

建議：`ADMIN_KEY`、`PG_SSL`、`PG_POOL_MAX`。可選調校：`CHANNELS`、`MAX_PER_CHANNEL`、`WORLD_BOSS_INTERVAL_MS`、`WORLD_BOSS_DURATION_MS`。`PORT` 由 Render 自動注入。`DATA_DIR` 僅本機 JSON 開發用，公開服不要用 JSON 儲存（檔案系統 ephemeral，重啟即遺失帳號存檔）。

## 授權步驟（需要使用者本人操作，逐項確認後再執行）

1. **GitHub**：建立或指定 repo，授權 push 本開發副本（`main` 分支）；確認 Actions 啟用。CI 的 PostgreSQL 密碼由 workflow 以 run id 產生，不需設定 secret。
2. **資料庫（Neon 或 Supabase）**：建立 PostgreSQL 資料庫，取得連線字串（值只填入 Render，不要貼到聊天或 repo）。
3. **Render**：以 Blueprint 匯入 `render.yaml` 或手動建立 Web Service（build：`npm install --ignore-scripts --no-audit --no-fund`；start：`npm start`；health check：`/health`），連結 GitHub repo，填入 `DATABASE_URL` 與 `ADMIN_KEY`，確認方案（免費／付費）。
4. **首次部署後**：開 `/health` 確認 `storage: "postgres"`，再依 `docs/M1_ACCEPTANCE.md` B 段逐項驗收，包含雙帳號與手機真機。
5. **正式站切換前**：若既有正式服務已有真實玩家存檔，先備份資料庫（pg_dump 或供應商備份）再切換，不可直接覆蓋。

## 免費方案風險

- Render 免費 Web Service 閒置休眠，喚醒約 50–90 秒，玩家首次登入會等很久；正式公開建議至少付費最低方案保持常駐（需使用者確認花費）。
- 免費 PostgreSQL 的容量、連線數與休眠／到期政策依供應商而變，上線前確認當期條款；務必排程備份，角色存檔是整包 JSON，遺失無法重建。
- 單機記憶體架構：重啟即清空線上狀態（玩家位置、房間怪物、世界王進度）；帳號與存檔在 PostgreSQL 不受影響。
- 安全債：匿名進場、客戶端自報傷害與存檔、CORS 全開。交易／拍賣維持凍結，直到伺服器權威化完成。
