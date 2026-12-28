-- 暢打時段可以每天調整（例如當天暢打提早開始或延長）：open_play_overrides 加上 times 欄位。
-- times 是空的（null）時用預設時段：平日 13:00～17:00、假日 18:00～22:00。
-- 在 SQL Editor 執行這份一次即可；重複執行也沒關係。

alter table public.open_play_overrides add column if not exists times text[];

create or replace function public.open_play_times(d date) returns text[]
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select times from public.open_play_overrides where date = d and cardinality(times) > 0),
    case when extract(isodow from d) between 1 and 5
      then array['13:00', '14:00', '15:00', '16:00']  -- 平日 13:00-17:00
      else array['18:00', '19:00', '20:00', '21:00']  -- 假日 18:00-22:00
    end
  )
$$;
