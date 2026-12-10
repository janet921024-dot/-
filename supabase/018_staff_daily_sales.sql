-- 副管理員「每日登記」：只能登記「今天」的飲料與羽球用品。
-- 副管理員看不到財務報表，也看不到、改不到暢打人數與其他天的帳；主管理員仍在「財務報表」登記全部項目。
-- 在 SQL Editor 執行這份一次即可（需要先執行過 011_goods_items.sql、012_drinks.sql）。

-- 讀取今天已登記的飲料、用品（加上飲料最近的單價、近半年賣過的商品，方便輸入）
create function public.get_today_sales() returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  d date := public.taipei_now()::date;
begin
  if not public.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'date', d,
    'today', (select jsonb_build_object(
                'big_water_qty', big_water_qty, 'big_water_price', big_water_price,
                'small_water_qty', small_water_qty, 'small_water_price', small_water_price,
                'other_drink_qty', other_drink_qty, 'other_drink_price', other_drink_price,
                'updated_at', updated_at)
              from public.daily_income where date = d),
    'last_prices', (select jsonb_build_object(
                'big_water_price', big_water_price, 'small_water_price', small_water_price,
                'other_drink_price', other_drink_price)
              from public.daily_income where date <= d order by date desc limit 1),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                'category', category, 'item_name', item_name, 'quantity', quantity, 'unit_price', unit_price) order by id)
              from public.goods_items where date = d), '[]'::jsonb),
    'known_items', coalesce((select jsonb_agg(jsonb_build_object(
                'category', category, 'item_name', item_name, 'unit_price', unit_price))
              from (select distinct on (item_name) item_name, category, unit_price
                    from public.goods_items where date >= d - 180
                    order by item_name, date desc, id desc limit 300) k), '[]'::jsonb)
  );
end
$$;

-- 儲存今天的飲料與用品；不會動到暢打人數、單價與備註
create function public.save_today_sales(
  p_items jsonb,
  p_big_water_qty int, p_big_water_price int, p_small_water_qty int, p_small_water_price int,
  p_other_drink_qty int, p_other_drink_price int
) returns timestamptz
language plpgsql volatile security definer set search_path = public
as $$
declare
  d date := public.taipei_now()::date;
  last public.daily_income;
  saved_at timestamptz;
begin
  if not public.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 100 then
    raise exception 'INVALID_ITEMS';
  end if;

  -- 今天還沒有紀錄：暢打單價沿用最近一次登記的金額，人數為 0（留給主管理員登記）
  select * into last from public.daily_income where date <= d order by date desc limit 1;
  insert into public.daily_income (date, student_price, adult_price,
    big_water_qty, big_water_price, small_water_qty, small_water_price, other_drink_qty, other_drink_price, updated_at)
  values (d, coalesce(last.student_price, 130), coalesce(last.adult_price, 160),
    p_big_water_qty, p_big_water_price, p_small_water_qty, p_small_water_price, p_other_drink_qty, p_other_drink_price, now())
  on conflict (date) do update set
    big_water_qty = excluded.big_water_qty, big_water_price = excluded.big_water_price,
    small_water_qty = excluded.small_water_qty, small_water_price = excluded.small_water_price,
    other_drink_qty = excluded.other_drink_qty, other_drink_price = excluded.other_drink_price,
    updated_at = now()
  returning updated_at into saved_at;

  delete from public.goods_items where date = d;
  insert into public.goods_items (date, category, item_name, quantity, unit_price)
  select d, i->>'category', btrim(i->>'item_name'), (i->>'quantity')::int, (i->>'unit_price')::int
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as i;
  return saved_at;
end
$$;

revoke execute on function public.get_today_sales() from public, anon, authenticated;
grant execute on function public.get_today_sales() to authenticated;
revoke execute on function public.save_today_sales(jsonb, int, int, int, int, int, int) from public, anon, authenticated;
grant execute on function public.save_today_sales(jsonb, int, int, int, int, int, int) to authenticated;
