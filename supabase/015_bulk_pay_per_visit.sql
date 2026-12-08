-- 週期預約可以建立成「未付」：一般教練長期租同一時段，每一次要在使用日前 3 天付訂金，
-- 每一週先是未付訂金，付了那一次再到後台打勾（教練分類見 016_coach_types.sql）。
-- 「一般週期」（月繳、季繳…）與駐館教練跟以前一樣，建立後直接是已付。
-- 已經執行過 schema.sql 的專案，在 SQL Editor 執行這份一次即可。

drop function public.create_bulk_bookings(text, date[], text[], text[]);

create function public.create_bulk_bookings(p_name text, p_dates date[], p_times text[], p_courts text[], p_paid boolean default true)
returns int
language plpgsql volatile security definer set search_path = public
as $$
declare
  d date;
  t text;
  c text;
  b_id bigint;
  n int := 0;
begin
  if not public.is_main_admin() then raise exception 'NOT_ALLOWED'; end if;
  p_name := btrim(coalesce(p_name, ''));
  if p_name = '' then raise exception 'INVALID_NAME'; end if;
  if coalesce(cardinality(p_dates), 0) = 0 or cardinality(p_dates) > 60 then raise exception 'INVALID_DATE'; end if;

  foreach d in array p_dates loop
    perform public.check_slots(d, p_times, p_courts);
    insert into public.bookings (date, times, court, name, user_phone, transfer_code, is_confirmed, is_bulk)
    values (
      d,
      (select array_agg(x order by x) from unnest(p_times) x),
      (select array_agg(x order by x) from unnest(p_courts) x),
      p_name, '內部建立', null, coalesce(p_paid, true), true
    )
    returning id into b_id;
    begin
      foreach t in array p_times loop
        foreach c in array p_courts loop
          insert into public.booking_slots (booking_id, date, time, court) values (b_id, d, t, c);
        end loop;
      end loop;
    exception when unique_violation then
      raise exception 'SLOT_TAKEN';
    end;
    n := n + 1;
  end loop;
  return n;
end
$$;

revoke execute on function public.create_bulk_bookings(text, date[], text[], text[], boolean) from public, anon, authenticated;
grant execute on function public.create_bulk_bookings(text, date[], text[], text[], boolean) to authenticated;
