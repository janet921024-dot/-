-- 副管理員的限制（資料庫這一層也擋住，不只是畫面）：
-- 1. 一般教練的訂金（週期訂場每一次的「已付訂金」打勾）只有主管理員可以確認或改回。
-- 2. 爽約標記：副管理員可以標記，但不能取消（標錯請主管理員取消）。
-- 副管理員改其他預約（客人的待確認、駐館教練）不受影響。
-- 在 SQL Editor 執行這份一次即可；重複執行也沒關係。

create or replace function public.guard_coach_deposit() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if public.is_main_admin() then
    return new;
  end if;
  if new.is_confirmed is distinct from old.is_confirmed
     and old.is_bulk
     and exists (
       select 1 from public.customer_categories
       where customer_key = 'bulk:' || btrim(old.name) and category = 'coach'
     ) then
    raise exception 'COACH_DEPOSIT_MAIN_ONLY';
  end if;
  if old.no_show and not coalesce(new.no_show, false) then
    raise exception 'NO_SHOW_MAIN_ONLY';
  end if;
  return new;
end
$$;

drop trigger if exists bookings_coach_deposit_guard on public.bookings;
create trigger bookings_coach_deposit_guard
  before update on public.bookings
  for each row execute function public.guard_coach_deposit();
