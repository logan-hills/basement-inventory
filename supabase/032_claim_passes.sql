-- Comment bot passes: "Pass 7384" (or "Pass7384") hands a piece to the next person in line, during the live or after
-- the show on the replay. This records WHO passed, WHEN and the comment they wrote, separate from claims the seller
-- took back by hand (state 'cancelled').
-- Safe to run more than once. Claims stay private to the shop's own team (live_claims RLS from 008 is unchanged).
alter table public.live_claims add column if not exists passed_at timestamptz;
alter table public.live_claims add column if not exists pass_text text;

alter table public.live_claims drop constraint if exists live_claims_state_check;
alter table public.live_claims add constraint live_claims_state_check check (state in ('active', 'cancelled', 'passed'));

notify pgrst, 'reload schema';
