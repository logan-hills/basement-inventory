-- 048: Only slots that are still coming up or on air hold time on the shared calendar.
-- Before: a missed slot (nobody went live) or an ended one kept blocking the rest of its time,
-- so a seller couldn't book 5:00 even though nobody was live. Now that time is free right away.
-- Safe to run more than once.
alter table public.live_slots drop constraint if exists live_slots_no_overlap;
alter table public.live_slots add constraint live_slots_no_overlap exclude using gist
  (stage_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
  where (status in ('booked', 'preparing', 'ready', 'live'));
