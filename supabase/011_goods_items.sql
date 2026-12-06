-- 羽球用品銷售改成逐項登記：分類、商品名稱、數量、單價。
-- 原本依分類登記的金額會轉成一筆「（舊資料）」商品，然後移除 daily_income 的分類金額欄位。
-- 儲存與刪除一天的登記用函式一次完成，不會只存到一半。
-- 已經執行過 009、010（或合併版的 daily_income）的專案，在 SQL Editor 執行這份一次即可。

create table public.goods_items (
  id bigint generated always as identity primary key,
  date date not null,
  category text not null check (category in ('shoes', 'stringing', 'racket', 'shuttle', 'other')),
  item_name text not null check (char_length(btrim(item_name)) between 1 and 60),
  quantity int not null default 1 check (quantity between 1 and 1000),
  unit_price int not null check (unit_price between 0 and 1000000),
  created_at timestamptz not null default now()
);
create index goods_items_date_idx on public.goods_items (date);

alter table public.goods_items enable row level security;
create policy goods_items_main_read on public.goods_items
  for select to authenticated using (public.is_main_admin());
create policy goods_items_main_write on public.goods_items
  for all to authenticated using (public.is_main_admin()) with check (public.is_main_admin());
revoke all on public.goods_items from anon;
grant select, insert, update, delete on public.goods_items to authenticated;

-- 舊資料：每個分類的金額轉成一筆商品
insert into public.goods_items (date, category, item_name, quantity, unit_price)
select d.date, c.category, c.label || '（舊資料）', 1, c.amount
from public.daily_income d
cross join lateral (values
  ('shoes', '球鞋', d.shoes_sales),
  ('stringing', '穿線', d.stringing_sales),
  ('racket', '球拍', d.racket_sales),
  ('shuttle', '羽毛球', d.shuttle_sales),
  ('other', '其他', d.other_sales)
) as c(category, label, amount)
where c.amount > 0;

alter table public.daily_income
  drop column shoes_sales,
  drop column stringing_sales,
  drop column racket_sales,
  drop column shuttle_sales,
  drop column other_sales;

-- 儲存一天：暢打人數與單價、備註，並以 p_items 取代當天所有商品
-- p_items 格式：[{"category": "racket", "item_name": "YONEX ARC 11", "quantity": 1, "unit_price": 3200}, ...]
create function public.save_daily_income(
  p_date date, p_student_people int, p_student_price int, p_adult_people int, p_adult_price int,
  p_note text, p_items jsonb
) returns void
language plpgsql volatile security definer set search_path = public
as $$
begin
  if not public.is_main_admin() then raise exception 'NOT_ALLOWED'; end if;
  if p_date is null then raise exception 'INVALID_DATE'; end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 100 then
    raise exception 'INVALID_ITEMS';
  end if;

  insert into public.daily_income (date, student_people, student_price, adult_people, adult_price, note, updated_at)
  values (p_date, p_student_people, p_student_price, p_adult_people, p_adult_price, left(coalesce(p_note, ''), 200), now())
  on conflict (date) do update set
    student_people = excluded.student_people, student_price = excluded.student_price,
    adult_people = excluded.adult_people, adult_price = excluded.adult_price,
    note = excluded.note, updated_at = now();

  delete from public.goods_items where date = p_date;
  insert into public.goods_items (date, category, item_name, quantity, unit_price)
  select p_date, i->>'category', btrim(i->>'item_name'), (i->>'quantity')::int, (i->>'unit_price')::int
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as i;
end
$$;

create function public.delete_daily_income(p_date date) returns void
language plpgsql volatile security definer set search_path = public
as $$
begin
  if not public.is_main_admin() then raise exception 'NOT_ALLOWED'; end if;
  delete from public.goods_items where date = p_date;
  delete from public.daily_income where date = p_date;
end
$$;

revoke execute on function public.save_daily_income(date, int, int, int, int, text, jsonb), public.delete_daily_income(date) from public, anon, authenticated;
grant execute on function public.save_daily_income(date, int, int, int, int, text, jsonb), public.delete_daily_income(date) to authenticated;
