-- 資料庫用量：每週自動檢查與後台「設定」用來顯示、提醒空間是否快不夠。
-- 只回傳資料庫大小（數字），不含任何個人資料，所以不需要登入即可呼叫。
-- 免費方案的資料庫空間是 500 MB。
-- 在 SQL Editor 執行這份一次即可。

create function public.database_usage() returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'limit_bytes', 500 * 1024 * 1024,
    'percent', round(pg_database_size(current_database()) * 100.0 / (500 * 1024 * 1024), 1),
    'checked_at', now()
  )
$$;

revoke execute on function public.database_usage() from public;
grant execute on function public.database_usage() to anon, authenticated;
