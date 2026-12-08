-- 教練分類（一般教練、駐館教練）只有主管理員可以設定；副管理員只能查看。
-- 已經執行過 007_customer_categories.sql 的專案，在 SQL Editor 執行這份一次即可。

drop policy customer_categories_admin_write on public.customer_categories;
create policy customer_categories_main_write on public.customer_categories
  for all to authenticated using (public.is_main_admin()) with check (public.is_main_admin());
