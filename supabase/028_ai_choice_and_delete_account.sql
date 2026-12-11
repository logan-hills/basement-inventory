-- Clear AI terms: each member's "keep my data out of AI reviews" choice, and deleting your own
-- account from inside the app (Apple requires in-app account deletion).
-- Run once in the Supabase SQL editor. Safe to run again.

-- ---------- 1. The AI review choice ----------
-- On = when we use AI (Claude) to look into problems or check the database, we leave this
-- member's account and shop records out, and ask them first if a fix truly needs them.
alter table public.profiles add column if not exists ai_review_opt_out boolean not null default false;
alter table public.profiles add column if not exists ai_review_opt_out_at timestamptz;

-- ---------- 2. Delete my account ----------
-- Deletes the signed-in person's account for good:
--   * a shop owner: the whole shop (stock, bins, photos list, lives, orders, customers, team links)
--   * a team member: only their own account; the shop they helped stays with its owner
--   * their profile, calendar bookings, class sign-ups, lesson progress and sign-in
-- Someone who runs a shared Facebook Page (a host who created it) can't delete here, because the
-- Page and every seller booked on it would go too. They email us so we can hand it over first.
-- p_check_only = true runs the checks and stops, so the app can clear the shop's photo files
-- before the account (and its permission to reach them) is gone.
drop function if exists public.delete_my_account();
create or replace function public.delete_my_account(p_check_only boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Please sign in first';
  end if;

  if exists (select 1 from public.stages where created_by = v_uid) then
    raise exception 'You run a shared Facebook Page in the app. Please email us so we can hand the Page to someone else before your account is deleted.';
  end if;

  if p_check_only then
    return;
  end if;

  -- The Page connection they made stays (it belongs to the Page), just without their name on it.
  update public.stage_page_tokens set connected_by = null where connected_by = v_uid;

  -- Rows that point at the person without a cascading link.
  delete from public.lesson_progress where user_id = v_uid;
  update public.movements set user_id = null where user_id = v_uid;

  -- Shops they own: everything in them goes with the shop.
  delete from public.shops where created_by = v_uid;

  -- The sign-in itself. Profiles, team links, bookings, sign-ups and the rest cascade from here.
  delete from auth.users where id = v_uid;
end $$;

revoke all on function public.delete_my_account(boolean) from public, anon;
grant execute on function public.delete_my_account(boolean) to authenticated;
