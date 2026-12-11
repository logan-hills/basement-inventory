-- Privacy recheck (Logan, 2026-12-11): every seller account stays private.
-- Checked on the live database with every account (owner and team member of each shop): no shop can
-- read another shop's stock, photos, bins, customers, orders, lives, claims, banners or REGISTER
-- sign-ups. This closes the few small gaps that were left. Nothing is deleted.
-- Run once in Supabase (before 028): SQL Editor -> New query -> paste all of this -> Run. Safe to run twice.

-- ---------- 1. Seller profiles: only people you actually share something with ----------
-- Before: every signed-in account could list every other account's display name (and any photo, bio,
-- email or phone they switched on), even team members who never join the calendar.
-- Now: you see yourself, your own shop's team, and sellers on a calendar (shared Page) you belong to.
create or replace function public.can_see_profile(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user = auth.uid()
      or exists (select 1 from public.shop_members a join public.shop_members b on b.shop_id = a.shop_id
                 where a.user_id = auth.uid() and b.user_id = p_user)
      or exists (select 1 from public.stage_members a join public.stage_members b on b.stage_id = a.stage_id
                 where a.user_id = auth.uid() and b.user_id = p_user);
$$;

create or replace view public.public_profiles as
  select user_id, display_name,
         case when show_photo then photo_path end as photo_path,
         case when show_bio then bio end as bio,
         case when show_email then email end as email,
         case when show_phone then phone end as phone
  from public.profiles
  where public.can_see_profile(user_id);
revoke all on public.public_profiles from anon;
grant select on public.public_profiles to authenticated;
grant select on public.public_profiles to service_role;

-- ---------- 2. Team seat count: your own shop only ----------
-- Before: any signed-in account could ask how many team seats another shop uses.
create or replace function public.team_seats_used(p_shop uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when not public.is_shop_member(p_shop) then 0 else
    (select count(*) from public.shop_members where shop_id = p_shop and role = 'staff')::int
  + (select count(*) from public.shop_invites where shop_id = p_shop and used_by is null and expires_at > now())::int end;
$$;

-- ---------- 3. Signed-out visitors can't call the app's database functions ----------
-- Postgres lets everyone run new functions unless told otherwise. Each function already checks who is
-- signed in, but signed-out visitors have no reason to call any of them. Only the three overlay
-- readers stay open, because Prism / OBS reads them with the seller's private 64-letter link.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
grant execute on function public.overlay_state(text), public.stream_state(text), public.giveaway_state(text) to anon;
-- Trigger-only helpers stay uncallable, as before.
revoke execute on function public.guard_same_shop(), public.photo_variant_matches_item() from authenticated;
-- Same rule for functions added later.
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- ---------- 4. Lesson progress could not be saved ----------
-- Found during the check: signed-in sellers had no permission on lesson_progress, so Academy progress
-- never reached the database. The privacy rule on it is unchanged (your shop only, you write your own).
grant select, insert, update, delete on public.lesson_progress to authenticated;
revoke all on public.lesson_progress from anon;

notify pgrst, 'reload schema';
