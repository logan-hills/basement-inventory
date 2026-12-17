-- Extend a live that's going well (Logan, 2026-12-17).
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice. Needs 046 and 048 first.
--
-- A seller who is on (or about to be on) the shared Page can add 30 minutes at a time, as many times as they like,
-- as long as nobody else has that time booked. No maximum length. The only hard rule stays: never run into
-- another seller's booked time (live_slots_no_overlap still guards it).

-- 1. The length/past-time checks now skip a slot whose start stays put and whose end only moves later
--    (that's an extension, and a running live started in the past on purpose).
create or replace function public.live_slots_ninety_minutes() returns trigger
language plpgsql as $$
declare len interval;
begin
  if tg_op = 'UPDATE' and new.starts_at = old.starts_at and new.ends_at > old.ends_at then
    return new;
  end if;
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
    if new.starts_at > now() + interval '5 minutes'
       and (extract(epoch from new.starts_at)::bigint % 1800 <> 0 or extract(epoch from len)::bigint % 1800 <> 0) then
      raise exception 'live_slots_half_hour: booked lives start on the hour or the half hour';
    end if;
  end if;
  return new;
end $$;

-- 2. extend_slot: the seller (or a host) adds minutes to a slot that hasn't ended yet.
create or replace function public.extend_slot(p_slot uuid, p_minutes int default 30) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  s public.live_slots;
  new_end timestamptz;
  clash public.live_slots;
begin
  if p_minutes is null or p_minutes < 5 or p_minutes > 120 then
    raise exception 'extend_minutes: extend by 5 to 120 minutes at a time';
  end if;
  select * into s from public.live_slots where id = p_slot for update;
  if not found then raise exception 'extend_missing: that live wasn''t found'; end if;
  if s.user_id is distinct from auth.uid() and not public.is_stage_host(s.stage_id) then
    raise exception 'extend_not_yours: only the seller on this live can extend it';
  end if;
  if s.status not in ('booked', 'preparing', 'ready', 'live') or s.ends_at <= now() then
    raise exception 'extend_over: this live has already ended';
  end if;
  new_end := s.ends_at + make_interval(mins => p_minutes);
  select * into clash from public.live_slots
   where stage_id = s.stage_id and id <> s.id
     and status in ('booked', 'preparing', 'ready', 'live')
     and tstzrange(starts_at, ends_at, '[)') && tstzrange(s.ends_at, new_end, '[)')
   order by starts_at limit 1;
  if found then
    raise exception 'extend_clash: % has that time booked', coalesce(clash.seller_name, 'Another seller');
  end if;
  update public.live_slots set ends_at = new_end where id = s.id;
  return new_end;
end $$;

grant execute on function public.extend_slot(uuid, int) to authenticated;
