-- 預約系統使用條款可以在後台「設定」修改：存在 shop_settings 的兩個新欄位。
-- terms_text 是空的時候，網頁使用程式內建的條款。只有主管理員可以修改，所有人都可以讀。
-- 在 SQL Editor 執行這份一次即可；重複執行也沒關係。

alter table public.shop_settings add column if not exists terms_text text;
alter table public.shop_settings add column if not exists terms_updated date;
grant update (terms_text, terms_updated) on public.shop_settings to authenticated;
