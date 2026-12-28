# 冠軍羽球館預約系統

客人線上預約場地、查看一週場地狀況與查詢預約；店家在後台確認預約、管理暢打與週期預約。資料存在 Supabase。

- 客人預約網頁：`index.html`
- 店家後台：`admin.html`（客人網頁上沒有後台入口）

## 修改網站

程式原始碼在 `src/`，修改後執行：

```bash
npm install
npm run build
```

會重新產生網站實際使用的 `index.html`、`admin.html` 與 `assets/`，一起提交。React、Supabase 與圖示字型也會複製到 `assets/vendor/`，網站不依賴外部 CDN。

## 資料庫

在 Supabase 的 SQL Editor 依序執行一次：

1. `supabase/schema.sql`：資料表、預約規則與權限
2. `supabase/002_shop_settings.sql`：匯款帳號與聯絡電話（後台「設定」可修改）
3. `supabase/003_admin_single_booking.sql`：後台「新增預約 → 單次」（例如電話預約）
4. `supabase/004_sub_admin_accounts.sql`：後台「設定 → 副管理員」直接建立帳號、改密碼
5. `supabase/005_system_health.sql`：每週自動檢查用，回報 Supabase 改版是否影響建立副管理員
6. `supabase/006_rate_limits.sql`：防止濫用，同一個 IP 每小時最多成功預約 15 次、查詢 30 次
7. `supabase/007_customer_categories.sql`：客人名單「教練」分類
8. `supabase/008_open_play_weekday_courts.sql`：平日預設暢打場地改為第 2、3 場
9. `supabase/009_daily_income.sql`：財務報表的每日暢打人數、費用與羽球用品銷售登記
10. `supabase/010_income_categories.sql`：暢打分學生、成人，羽球用品分球鞋、穿線、球拍、羽毛球、其他
11. `supabase/011_goods_items.sql`：羽球用品改成逐項登記（分類、商品名稱、數量、單價），儲存與刪除一次完成
12. `supabase/012_drinks.sql`：財務報表加上飲料（大水、小水、其他）的數量與單價
13. `supabase/013_database_usage.sql`：資料庫用量（每週自動檢查與後台「設定」顯示空間，快不夠時提醒）
14. `supabase/014_move_booking.sql`：後台「移動」預約（主管理員改日期、時段、場地）
15. `supabase/015_bulk_pay_per_visit.sql`：週期預約可建立成「未付」（一般教練每次前 3 天付訂金）
16. `supabase/016_coach_types.sql`：教練分成一般教練（要付訂金）與駐館教練（不用訂金）
17. `supabase/017_coach_main_only.sql`：教練分類只有主管理員可以設定
18. `supabase/018_staff_daily_sales.sql`：副管理員「每日登記」（只能登記今天的飲料與羽球用品）
19. `supabase/019_sub_admin_devices.sql`：副管理員只能在主管理員授權過的電腦使用後台
20. `supabase/020_booking_window_open_play.sql`：臨打預約開放兩週（今天起 14 天內）、平日暢打改為 13:00～17:00
21. `supabase/021_coach_deposit_main_only.sql`：一般教練的訂金只有主管理員可以確認；副管理員標記的爽約只有主管理員能取消
22. `supabase/022_editable_terms.sql`：預約系統使用條款可以在後台「設定」修改
23. `supabase/023_device_limit.sql`：副管理員可以使用的電腦最多 3 台
24. `supabase/024_open_play_times.sql`：暢打時段可以在後台「暢打管理」每天調整
