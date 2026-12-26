星界紀元 REBORN 第一版 — V2.0-alpha.1
本版重點：登入與三角色存檔相容性修正，保留原有美術與玩法。

web/：完整前端，可另行部署至 Cloudflare 測試站。
backend/aether-mmo-server-main/：完整後端，版本 4.2.1。
tests/check.cjs：模擬雲端登入回應的測試，執行 node tests/check.cjs。

修正：登入與註冊等待上限 90 秒；讀取 character 欄位（兼容 data）；讀取失敗不當成空角色；防止重複雲端登入；存檔帳號比對；登出清理連線與憑證；手動與自動雲端存檔改為三角色清單；後端 GET 同時回傳 character 與 data。

驗證：6 段前端 script 與後端 server.js、db.js 通過 Node 語法檢查；模擬登入測試通過。未進行瀏覽器遊玩、真實資料庫、WebSocket 多人或部署測試。既有本機帳號登入、舊版其他入口、並行存檔及交易與角色清單相容性仍需整合驗證。尚未改造美術、地圖或戰鬥。

測試部署：先備份正式資料庫與現有版本。不要覆蓋正式站。另建測試 Render 服務與獨立測試資料庫，使用 backend 內檔案，npm install、npm start；設定獨立 AUTH_SECRET、DATABASE_URL（不包含在本包）。將 web/index.html 內原本的 https://aether-mmo-server.onrender.com 與 wss://aether-mmo-server.onrender.com 替換為測試服務網址後，再部署 web/ 至獨立測試站。使用全新測試帳號，驗證建立三角色、登出、跨瀏覽器登入、存檔、角色切換與多人連線。未修改正式網站。
