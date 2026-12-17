-- 047: A cancelled or deleted live frees its shared Page time right away.
-- Before: deleting a live (or cancelling it from a screen that didn't also cancel its slot) left the
-- shared calendar slot booked with no live behind it, so nobody else could take that time.
-- Now the database does it: the moment a live is cancelled or deleted, every not-yet-started slot
-- for it is cancelled, and other sellers see the time open (the calendar updates live).
-- Safe to run more than once.

create or replace function public.free_slots_for_live() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.live_slots set status = 'cancelled'
   where live_id = old.id and status in ('booked', 'preparing', 'ready');
  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists lives_free_slots_on_delete on public.lives;
create trigger lives_free_slots_on_delete before delete on public.lives
  for each row execute function public.free_slots_for_live();

drop trigger if exists lives_free_slots_on_cancel on public.lives;
create trigger lives_free_slots_on_cancel after update of status on public.lives
  for each row when (new.status = 'cancelled' and old.status is distinct from 'cancelled')
  execute function public.free_slots_for_live();

-- Clean up time already stuck: future slots still booked for a live that was cancelled.
update public.live_slots s set status = 'cancelled'
  from public.lives l
 where s.live_id = l.id and l.status = 'cancelled'
   and s.status in ('booked', 'preparing', 'ready') and s.starts_at > now();
