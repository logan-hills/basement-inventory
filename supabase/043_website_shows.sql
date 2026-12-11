-- Website "Current Shows" (dynamicdazzle.com): let the website-shows Edge Function read planned lives.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- The function runs as service_role and only ever returns a live's title, start time and length, plus the
-- shop's name. Browsers still cannot read anyone's lives (row level security is unchanged).
grant select on public.lives to service_role;
