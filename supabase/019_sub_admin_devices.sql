-- 副管理員只能在主管理員授權過的電腦（例如店裡的公用電腦）使用後台。
-- 做法：後台網頁在每台裝置產生一組隨機的「裝置代碼」，每次連線都帶著它（x-device-token）；
-- 主管理員在那台電腦按「授權這台電腦」，代碼才會記到 admin_devices。
-- 副管理員從沒授權的裝置連線時，資料庫把他當成「不是管理員」：看不到、也改不到任何預約資料。
-- 主管理員不受限制。
-- 在 SQL Editor 執行這份一次即可。

create table public.admin_devices (
  token text primary key check (char_length(token) between 32 and 100),
  label text not null default '' check (char_length(label) <= 30),
  created_at timestamptz not null default now()
);

alter table public.admin_devices enable row level security;
create policy admin_devices_main_all on public.admin_devices
  for all to authenticated using (public.is_main_admin()) with check (public.is_main_admin());
revoke all on public.admin_devices from anon;
grant select, insert, update, delete on public.admin_devices to authenticated;

-- 這次連線帶來的裝置代碼（沒有就是 null）
create function public.request_device_token() returns text
language sql stable
as $$ select nullif(nullif(current_setting('request.headers', true), '')::json ->> 'x-device-token', '') $$;

create function public.device_approved() returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.admin_devices where token = public.request_device_token()) $$;

-- 管理員角色：副管理員在沒授權的裝置上視為沒有權限（所有用到 is_admin() 的規則都跟著生效）
create or replace function public.admin_role() returns text
language sql stable security definer set search_path = public
as $$
  select case when a.role = 'sub' and not public.device_approved() then null else a.role end
  from public.admins a where a.user_id = auth.uid()
$$;

-- 登入畫面用：分辨「不是管理員」和「副管理員但這台電腦沒授權」
create function public.admin_login_status() returns text
language sql stable security definer set search_path = public
as $$
  select case when a.role = 'sub' and not public.device_approved() then 'sub_unapproved' else a.role end
  from public.admins a where a.user_id = auth.uid()
$$;

revoke execute on function public.admin_login_status() from public, anon;
grant execute on function public.admin_login_status() to authenticated;
