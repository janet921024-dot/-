-- 每日收入登記改成分類：暢打分學生、成人（各自的人數與單價），羽球用品分球鞋、穿線、球拍、羽毛球、其他。
-- 每一天的紀錄保留當天的單價，日後改價格不影響以前的帳。
-- 已經執行過 009_daily_income.sql 的專案，在 SQL Editor 執行這份一次即可。
-- 原本登記的暢打人數與單價轉為「成人」，用品金額轉為「其他」。

alter table public.daily_income
  add column student_people int not null default 0 check (student_people between 0 and 1000),
  add column student_price int not null default 130 check (student_price between 0 and 10000),
  add column adult_people int not null default 0 check (adult_people between 0 and 1000),
  add column adult_price int not null default 160 check (adult_price between 0 and 10000),
  add column shoes_sales int not null default 0 check (shoes_sales between 0 and 10000000),
  add column stringing_sales int not null default 0 check (stringing_sales between 0 and 10000000),
  add column racket_sales int not null default 0 check (racket_sales between 0 and 10000000),
  add column shuttle_sales int not null default 0 check (shuttle_sales between 0 and 10000000),
  add column other_sales int not null default 0 check (other_sales between 0 and 10000000);

update public.daily_income
  set adult_people = open_play_people,
      adult_price = case when open_play_people > 0 then open_play_price else adult_price end,
      other_sales = goods_sales;

alter table public.daily_income
  drop column open_play_people,
  drop column open_play_price,
  drop column goods_sales;
