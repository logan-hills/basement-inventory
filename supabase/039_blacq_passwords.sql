-- 039: Email + password sign-in for the VIP Blacq portal (Logan, 2026-12-11).
--
-- Logan wants our VIP sign-in to work like GoDaddy's "Account sign in" screen (Email, Password, Sign in,
-- Reset password) but invite-only, with no "Create account". So:
--   * Logan approves an application and taps Send VIP invite in the app.
--   * The invite email's button opens the VIP page with a one-time key, where the member creates a password.
--   * After that they sign in with email + password. "Reset password" emails a fresh one-time key.
-- Passwords are stored only as salted PBKDF2-SHA256 hashes, made by the blacq-portal Edge Function.
-- Nobody but the service role (the Edge Function) can touch this table. Needs 037 + 038.

create table if not exists public.blacq_passwords (
  application_id uuid primary key references public.blacq_applications(id) on delete cascade,
  hash text not null,
  salt text not null,
  iterations int not null,
  failed_count int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.blacq_passwords enable row level security;
revoke all on public.blacq_passwords from anon, authenticated;
grant select, insert, update, delete on public.blacq_passwords to service_role;

-- Lets the member list in the app show who has finished setting up their sign-in (no hash is exposed).
alter table public.blacq_applications add column if not exists password_set_at timestamptz;
