-- 財務報表的手動登記：每天的暢打人數與每人費用、羽球用品銷售金額。
-- 與客人預約資料完全分開，只有主管理員可以查看與登記。
-- 已經執行過前面幾份 SQL 的專案，在 SQL Editor 執行這份一次即可。

create table public.daily_income (
  date date primary key,
  open_play_people int not null default 0 check (open_play_people between 0 and 1000),
  open_play_price int not null default 0 check (open_play_price between 0 and 10000),
  goods_sales int not null default 0 check (goods_sales between 0 and 10000000),
  note text not null default '' check (char_length(note) <= 200),
  updated_at timestamptz not null default now()
);

alter table public.daily_income enable row level security;
create policy daily_income_main_read on public.daily_income
  for select to authenticated using (public.is_main_admin());
create policy daily_income_main_write on public.daily_income
  for all to authenticated using (public.is_main_admin()) with check (public.is_main_admin());
revoke all on public.daily_income from anon;
grant select, insert, update, delete on public.daily_income to authenticated;
