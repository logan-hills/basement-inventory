-- 036: How each person wants the app to greet them (optional).
-- woman = "Queen" greetings, man = "King", nonbinary / no_say / empty = neutral ("Good morning").
-- PRIVATE: lives on public.profiles, which only its owner can read (profiles_own policy).
-- It is NOT added to the public_profiles view, so other sellers never see it.
-- Safe to run more than once.

alter table public.profiles add column if not exists identity text;

alter table public.profiles drop constraint if exists profiles_identity_check;
alter table public.profiles add constraint profiles_identity_check
  check (identity is null or identity in ('woman', 'man', 'nonbinary', 'no_say'));

comment on column public.profiles.identity is
  'Optional, private: how the person wants to be greeted (woman/man/nonbinary/no_say). Owner-only; never in public_profiles.';
