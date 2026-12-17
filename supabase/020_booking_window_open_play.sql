-- 臨打預約開放天數改成今天起 14 天內；平日暢打時段改成 13:00～17:00（假日 18:00～22:00 不變）。
-- 網頁上的對應設定在 src/app.jsx 的 BOOKING_DAYS 與 getOpenPlayTimes。
-- 在 SQL Editor 執行這份一次即可（已經執行過 006_rate_limits.sql）。

create or replace function public.open_play_times(d date) returns text[]
language sql immutable
as $$
  select case when extract(isodow from d) between 1 and 5
    then array['13:00', '14:00', '15:00', '16:00']  -- 平日 13:00-17:00
    else array['18:00', '19:00', '20:00', '21:00']  -- 假日 18:00-22:00
  end
$$;

-- 客人預約：與 006_rate_limits.sql 相同，只把可預約的日期改成今天起 14 天內
create or replace function public.create_booking(
  p_date date, p_times text[], p_courts text[], p_name text, p_phone text, p_code text
) returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  today date := public.taipei_now()::date;
  now_hour int := extract(hour from public.taipei_now());
  open_hour int := case when extract(isodow from p_date) between 1 and 5 then 9 else 7 end;
  t text;
  c text;
  h int;
  b public.bookings;
begin
  p_name := btrim(coalesce(p_name, ''));
  if p_name = '' or char_length(p_name) > 30 then raise exception 'INVALID_NAME'; end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then raise exception 'INVALID_PHONE'; end if;
  if coalesce(p_code, '') !~ '^[0-9]{5}$' then raise exception 'INVALID_CODE'; end if;
  if p_date is null or p_date < today or p_date > today + 14 then raise exception 'INVALID_DATE'; end if;

  perform public.check_slots(p_date, p_times, p_courts);
  foreach t in array p_times loop
    h := split_part(t, ':', 1)::int;
    if h < open_hour or h > 21 or (p_date = today and h <= now_hour) then
      raise exception 'INVALID_SLOT';
    end if;
  end loop;

  perform public.enforce_rate_limit('booking', 15, interval '1 hour');

  insert into public.bookings (date, times, court, name, user_phone, transfer_code)
  values (
    p_date,
    (select array_agg(x order by x) from unnest(p_times) x),
    (select array_agg(x order by x) from unnest(p_courts) x),
    p_name, p_phone, p_code
  )
  returning * into b;

  begin
    foreach t in array p_times loop
      foreach c in array p_courts loop
        insert into public.booking_slots (booking_id, date, time, court) values (b.id, p_date, t, c);
      end loop;
    end loop;
  exception when unique_violation then
    raise exception 'SLOT_TAKEN';
  end;

  return jsonb_build_object(
    'id', b.id, 'date', b.date, 'times', b.times, 'court', b.court, 'name', b.name,
    'user_phone', b.user_phone, 'transfer_code', b.transfer_code,
    'is_confirmed', b.is_confirmed, 'created_at', b.created_at
  );
end
$$;
