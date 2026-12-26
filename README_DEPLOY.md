# 《星界紀元：蒼穹之約》多人伺服器 v4.2

新增：
- **全服排行榜**（`GET /api/leaderboard` ＋ WebSocket `leaderboard_get`）：整合線上玩家與雲端存檔，提供 **等級榜／戰力榜／富豪榜／討伐榜** Top 20。
- 完整保留 **第一～四階段、PostgreSQL／Supabase 自動連線與 JSON 備援、雙人安全交易、每 2 小時定時世界王＋傷害排行、離線拍賣行**。
