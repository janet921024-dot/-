-- 財務報表加上飲料銷售：大水、小水、其他（各自的數量與單價）。
-- 每一天的紀錄保留當天的單價，日後改價格不影響以前的帳。
-- 已經執行過 011_goods_items.sql 的專案，在 SQL Editor 執行這份一次即可。

alter table public.daily_income
  add column big_water_qty int not null default 0 check (big_water_qty between 0 and 1000),
  add column big_water_price int not null default 25 check (big_water_price between 0 and 10000),
  add column small_water_qty int not null default 0 check (small_water_qty between 0 and 1000),
  add column small_water_price int not null default 15 check (small_water_price between 0 and 10000),
  add column other_drink_qty int not null default 0 check (other_drink_qty between 0 and 1000),
  add column other_drink_price int not null default 25 check (other_drink_price between 0 and 10000);

-- 儲存一天的函式多了飲料的數量與單價，換成新版
drop function public.save_daily_income(date, int, int, int, int, text, jsonb);

create function public.save_daily_income(
  p_date date, p_student_people int, p_student_price int, p_adult_people int, p_adult_price int,
  p_note text, p_items jsonb,
  p_big_water_qty int, p_big_water_price int, p_small_water_qty int, p_small_water_price int,
  p_other_drink_qty int, p_other_drink_price int
) returns void
language plpgsql volatile security definer set search_path = public
as $$
begin
  if not public.is_main_admin() then raise exception 'NOT_ALLOWED'; end if;
  if p_date is null then raise exception 'INVALID_DATE'; end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 100 then
    raise exception 'INVALID_ITEMS';
  end if;

  insert into public.daily_income (date, student_people, student_price, adult_people, adult_price,
    big_water_qty, big_water_price, small_water_qty, small_water_price, other_drink_qty, other_drink_price, note, updated_at)
  values (p_date, p_student_people, p_student_price, p_adult_people, p_adult_price,
    p_big_water_qty, p_big_water_price, p_small_water_qty, p_small_water_price, p_other_drink_qty, p_other_drink_price,
    left(coalesce(p_note, ''), 200), now())
  on conflict (date) do update set
    student_people = excluded.student_people, student_price = excluded.student_price,
    adult_people = excluded.adult_people, adult_price = excluded.adult_price,
    big_water_qty = excluded.big_water_qty, big_water_price = excluded.big_water_price,
    small_water_qty = excluded.small_water_qty, small_water_price = excluded.small_water_price,
    other_drink_qty = excluded.other_drink_qty, other_drink_price = excluded.other_drink_price,
    note = excluded.note, updated_at = now();

  delete from public.goods_items where date = p_date;
  insert into public.goods_items (date, category, item_name, quantity, unit_price)
  select p_date, i->>'category', btrim(i->>'item_name'), (i->>'quantity')::int, (i->>'unit_price')::int
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as i;
end
$$;

revoke execute on function public.save_daily_income(date, int, int, int, int, text, jsonb, int, int, int, int, int, int) from public, anon, authenticated;
grant execute on function public.save_daily_income(date, int, int, int, int, text, jsonb, int, int, int, int, int, int) to authenticated;
