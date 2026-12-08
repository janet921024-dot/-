-- 後台「移動」預約：主管理員把一筆預約改到別的日期、時段或場地（客人資料、匯款後五碼、確認狀態都不變）。
-- 新位置被別人訂走或是暢打保留就整筆不移動，原本的位置保持不變。
-- 場地數量要跟原本一樣（訂一個場就只能換到另一個場，不會變成兩個場）。
-- 在 SQL Editor 執行這份一次即可。

create or replace function public.move_booking(p_id bigint, p_date date, p_times text[], p_courts text[]) returns void
language plpgsql volatile security definer set search_path = public
as $$
declare
  t text;
  c text;
  old_courts int;
begin
  if not public.is_main_admin() then raise exception 'NOT_ALLOWED'; end if;
  if p_date is null or p_date < public.taipei_now()::date then raise exception 'INVALID_DATE'; end if;
  select cardinality(court) into old_courts from public.bookings where id = p_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if coalesce(cardinality(p_courts), 0) <> old_courts then raise exception 'COURT_COUNT'; end if;

  perform public.check_slots(p_date, p_times, p_courts);

  delete from public.booking_slots where booking_id = p_id;
  begin
    foreach t in array p_times loop
      foreach c in array p_courts loop
        insert into public.booking_slots (booking_id, date, time, court) values (p_id, p_date, t, c);
      end loop;
    end loop;
  exception when unique_violation then
    raise exception 'SLOT_TAKEN';
  end;

  update public.bookings set
    date = p_date,
    times = (select array_agg(x order by x) from unnest(p_times) x),
    court = (select array_agg(x order by x) from unnest(p_courts) x)
  where id = p_id;
end
$$;

revoke execute on function public.move_booking(bigint, date, text[], text[]) from public, anon, authenticated;
grant execute on function public.move_booking(bigint, date, text[], text[]) to authenticated;
