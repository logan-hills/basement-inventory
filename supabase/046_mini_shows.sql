-- Mini shows and going live on the spot (Logan, 2026-12-15).
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice. Needs 019 first.
-- Nothing is deleted: bookings made before this keep their times.
--
-- The only hard rule left is the one that already lives in the table: nobody can book over another seller
-- (live_slots_no_overlap). On top of that, for NEW bookings (or bookings whose times change):
--   1. A shared Page live is 30 minutes to 1.5 hours long.
--   2. Booked ahead: it starts on the hour or the half hour and runs in 30-minute steps (7:00 to 8:00).
--   3. Going live now (an impromptu mini show): it can start this minute, if at least 30 minutes are open.
--   4. Nobody books a time that has already passed.

-- The old half-hour check would block "go live now", so the trigger below takes over that rule.
alter table public.live_slots drop constraint if exists live_slots_half_hour;

create or replace function public.live_slots_ninety_minutes() returns trigger
language plpgsql as $$
declare len interval;
begin
  if tg_op = 'INSERT' or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at then
    len := new.ends_at - new.starts_at;
    if len < interval '30 minutes' or len > interval '90 minutes' then
      raise exception 'live_slots_length: shared Page lives are 30 minutes to 1.5 hours';
    end if;
    if date_trunc('minute', new.starts_at) <> new.starts_at or date_trunc('minute', new.ends_at) <> new.ends_at then
      raise exception 'live_slots_minute: times are in whole minutes';
    end if;
    if new.starts_at < now() - interval '2 minutes' then
      raise exception 'live_slots_past: that time has already passed';
    end if;
    -- Booked ahead of time: on the hour or the half hour, in 30-minute steps.
    if new.starts_at > now() + interval '5 minutes'
       and (extract(epoch from new.starts_at)::bigint % 1800 <> 0 or extract(epoch from len)::bigint % 1800 <> 0) then
      raise exception 'live_slots_half_hour: booked lives start on the hour or the half hour';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists live_slots_ninety_minutes on public.live_slots;
create trigger live_slots_ninety_minutes before insert or update on public.live_slots
  for each row execute function public.live_slots_ninety_minutes();
