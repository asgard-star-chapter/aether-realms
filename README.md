# 《星界紀元：蒼穹之約》Aether Realms

網頁 MMORPG：單檔 Canvas 前端（`index.html`）＋ Node 原生 http/WebSocket 後端（`server.js`），PostgreSQL／本機 JSON 雙模式儲存（`db.js`）。目前程式版本標記 4.2.1，M1 為接手後的部署與止血里程碑（見 `docs/M1_ACCEPTANCE.md`）。

來源與主版本紀錄見 `SOURCE.md`。

## 本機啟動

需求：Node.js ≥ 18。

```bash
npm install --ignore-scripts --no-audit --no-fund
npm start
```

開啟 <http://localhost:8080/> 即可遊玩；伺服器同時提供前端靜態檔、HTTP API 與 WebSocket（同網域，前端會自動推導網址）。健康檢查：<http://localhost:8080/health>。

本機未設定 `DATABASE_URL` 時使用 `data/` 下的 JSON 儲存，未設定 `AUTH_SECRET` 時自動產生本機開發用 secret 檔——**僅供本機開發**，公開部署必須設定正式環境變數（見 `docs/DEPLOYMENT.md` 與 `.env.example`，只列鍵名）。

## 檢查與測試

```bash
npm run check   # 前端雲端登入回應模擬檢查（check.cjs）
npm test        # 存檔保護單元測試 + M1 靜態回歸檢查
npm run test:integration  # 需已安裝 ws/pg；HTTP+WebSocket 整合測試
```

## 已知限制（M1 未處理）

- 公會目前只有聊天分頁，沒有公會系統。
- 交易／拍賣被伺服器主動凍結（唯讀維護），待伺服器權威化後才解凍。
- 移動為 4 方向；裝備外觀幾乎只有披風疊圖。
- 怪物由客戶端 seed、傷害由客戶端回報，伺服器未驗算；公開營運前需權威化。
- 多人狀態在單一 instance 記憶體，不能多開或 serverless。
