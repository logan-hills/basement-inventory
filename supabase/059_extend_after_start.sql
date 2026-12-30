-- Extend only once the live has started (Logan, 2026-12-30).
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice. Needs 050 first.
--
-- Before: a seller could extend a live hours or days ahead, so one booking could hold the Page for 6 hours.
-- Now all three must be true, whatever the live's length: the seller's video has reached Facebook (went_live_at is set),
-- the live is in its last 30 minutes (so extensions can't be stacked up at the start), and nobody has the added time booked. Slots already on the calendar are not changed.

create or replace function public.extend_slot(p_slot uuid, p_minutes int default 30) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  s public.live_slots;
  new_end timestamptz;
  clash public.live_slots;
begin
  if p_minutes is null or p_minutes < 5 or p_minutes > 30 then
    raise exception 'extend_minutes: extend by 5 to 30 minutes at a time';
  end if;
  select * into s from public.live_slots where id = p_slot for update;
  if not found then raise exception 'extend_missing: that live wasn''t found'; end if;
  if s.user_id is distinct from auth.uid() and not public.is_stage_host(s.stage_id) then
    raise exception 'extend_not_yours: only the seller on this live can extend it';
  end if;
  if s.status not in ('booked', 'preparing', 'ready', 'live') or s.ends_at <= now() then
    raise exception 'extend_over: this live has already ended';
  end if;
  if s.status <> 'live' or s.went_live_at is null or now() < s.starts_at then
    raise exception 'extend_not_started: you can extend once your live has started';
  end if;
  -- One extra minute of grace, for phones whose clocks run a little fast.
  if now() < s.ends_at - interval '31 minutes' then
    raise exception 'extend_early: you can extend in the last 30 minutes of your live';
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
