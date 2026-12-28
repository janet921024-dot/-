-- 一般教練的訂金（週期訂場每一次的「已付訂金」打勾）只有主管理員可以確認或改回。
-- 副管理員改其他預約（客人的待確認、爽約）不受影響。
-- 已經執行過 007_customer_categories.sql 與 016_coach_types.sql 的專案，在 SQL Editor 執行這份一次即可。

create or replace function public.guard_coach_deposit() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.is_confirmed is distinct from old.is_confirmed
     and old.is_bulk
     and not public.is_main_admin()
     and exists (
       select 1 from public.customer_categories
       where customer_key = 'bulk:' || btrim(old.name) and category = 'coach'
     ) then
    raise exception 'COACH_DEPOSIT_MAIN_ONLY';
  end if;
  return new;
end
$$;

drop trigger if exists bookings_coach_deposit_guard on public.bookings;
create trigger bookings_coach_deposit_guard
  before update on public.bookings
  for each row execute function public.guard_coach_deposit();
