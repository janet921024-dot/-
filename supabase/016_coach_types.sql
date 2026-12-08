-- 教練分成兩種：
--   coach    一般教練：週期訂場的每一次都要在使用日前 3 天付訂金，沒付後台會提醒、可以取消那一次
--   resident 駐館教練：不用付訂金，店家直接排場
-- 已經執行過 007_customer_categories.sql 的專案，在 SQL Editor 執行這份一次即可。

alter table public.customer_categories drop constraint customer_categories_category_check;
alter table public.customer_categories add constraint customer_categories_category_check
  check (category in ('coach', 'resident'));
