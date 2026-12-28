-- 副管理員可以使用的電腦（admin_devices）最多 3 台。已授權的電腦改名字不受影響。
-- 已經執行過 019_sub_admin_devices.sql 的專案，在 SQL Editor 執行這份一次即可；重複執行也沒關係。

create or replace function public.limit_admin_devices() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.admin_devices where token = new.token)
     and (select count(*) from public.admin_devices) >= 3 then
    raise exception 'DEVICE_LIMIT';
  end if;
  return new;
end
$$;

drop trigger if exists admin_devices_limit on public.admin_devices;
create trigger admin_devices_limit
  before insert on public.admin_devices
  for each row execute function public.limit_admin_devices();
