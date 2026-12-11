-- 034: The ambassador program (Logan, 2026-12-11).
--
-- Top sellers apply to be a Dynamic Dazzle ambassador. Applications close January 31, 2027 (11:59 PM Eastern).
-- Logan picks 5, they sign contracts, and each month they get free merchandise to show on their lives and
-- stories and tag the service.
--
-- PRIVACY: anyone can SEND an application (from the website, no sign-in), but nobody can read the pool
-- except the platform owner (Logan, public.platform_owner from 033). There are no table grants to anon or
-- authenticated at all: every access goes through the functions below.
-- Needs 033_orientation_code.sql (public.platform_owner, public.is_platform_owner()).

create table if not exists public.ambassador_applications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,      -- set when the seller applied signed in
  name text not null check (length(name) between 1 and 120),
  email text not null check (length(email) between 3 and 200),
  phone text check (phone is null or length(phone) <= 40),
  page_name text check (page_name is null or length(page_name) <= 160),
  city_state text check (city_state is null or length(city_state) <= 120),
  -- [{ "platform": "Facebook", "handle": "@me", "followers": 1200 }, ...]
  platforms jsonb not null default '[]'::jsonb check (jsonb_typeof(platforms) = 'array' and jsonb_array_length(platforms) <= 10),
  total_followers int not null default 0 check (total_followers >= 0),
  lives_per_week text check (lives_per_week is null or length(lives_per_week) <= 40),
  posts_per_week text check (posts_per_week is null or length(posts_per_week) <= 40),
  activity text check (activity is null or length(activity) <= 2000),
  why text not null check (length(why) between 1 and 3000),
  marketing_approach text not null check (length(marketing_approach) between 1 and 3000),
  vibe text not null check (length(vibe) between 1 and 2000),
  audience text not null check (length(audience) between 1 and 2000),
  sample_links text check (sample_links is null or length(sample_links) <= 1000),
  extra text check (extra is null or length(extra) <= 2000),
  -- Logan's side
  status text not null default 'new' check (status in ('new', 'shortlist', 'selected', 'declined')),
  notes text check (notes is null or length(notes) <= 4000)
);
create unique index if not exists ambassador_applications_email on public.ambassador_applications (email); -- always saved lowercase
create index if not exists ambassador_applications_created on public.ambassador_applications (created_at desc);
alter table public.ambassador_applications enable row level security;
revoke all on public.ambassador_applications from anon, authenticated;
grant all on public.ambassador_applications to service_role;

-- When the pool closes. One row; only the SQL editor changes it.
create table if not exists public.ambassador_settings (
  id int primary key default 1 check (id = 1),
  closes_at timestamptz not null default '2027-02-01 00:00:00-05',  -- end of Jan 31, 2027, Eastern
  max_ambassadors int not null default 5
);
alter table public.ambassador_settings enable row level security;
revoke all on public.ambassador_settings from anon, authenticated;
insert into public.ambassador_settings (id) values (1) on conflict (id) do nothing;

-- Public: is the pool open, and until when? (The form shows this; no applicant data.)
create or replace function public.ambassador_window()
returns table (closes_at timestamptz, open boolean, max_ambassadors int)
language sql stable security definer set search_path = public as $$
  select s.closes_at, now() < s.closes_at, s.max_ambassadors from public.ambassador_settings s where s.id = 1
$$;

-- Anyone sends an application. One per email: sending again before the close date updates it.
-- Returns 'sent', 'updated' or 'closed'.
create or replace function public.submit_ambassador_application(p jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  s public.ambassador_settings;
  v_email text := lower(trim(coalesce(p->>'email', '')));
  v_platforms jsonb := '[]'::jsonb;
  v_total int := 0;
  e jsonb; n int;
  existed boolean;
begin
  select * into s from public.ambassador_settings where id = 1;
  if now() >= s.closes_at then return 'closed'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Please enter a real email address'; end if;
  if coalesce(trim(p->>'name'), '') = '' then raise exception 'Please enter your name'; end if;
  -- A flood guard: the pool is for a handful of top sellers, so stop at 2,000 applications.
  if (select count(*) from public.ambassador_applications) >= 2000 then raise exception 'The application pool is full. Please message Dynamic Dazzle Bargain Basement on Messenger.'; end if;

  -- Clean the platform list: name, handle, follower count (whole number, 0 to 500 million).
  if jsonb_typeof(p->'platforms') = 'array' then
    for e in select * from jsonb_array_elements(p->'platforms') limit 10 loop
      continue when coalesce(trim(e->>'platform'), '') = '';
      n := least(greatest(coalesce(nullif(regexp_replace(coalesce(e->>'followers', ''), '[^0-9]', '', 'g'), '')::bigint, 0), 0), 500000000)::int;
      v_platforms := v_platforms || jsonb_build_object(
        'platform', left(trim(e->>'platform'), 40),
        'handle', left(trim(coalesce(e->>'handle', '')), 120),
        'followers', n);
      v_total := v_total + n;
    end loop;
  end if;
  if jsonb_array_length(v_platforms) = 0 then raise exception 'Please add at least one social media platform'; end if;

  select exists (select 1 from public.ambassador_applications where email = v_email) into existed;
  insert into public.ambassador_applications as a
    (user_id, name, email, phone, page_name, city_state, platforms, total_followers, lives_per_week, posts_per_week,
     activity, why, marketing_approach, vibe, audience, sample_links, extra)
  values (auth.uid(), left(trim(p->>'name'), 120), v_email, left(nullif(trim(p->>'phone'), ''), 40),
     left(nullif(trim(p->>'page_name'), ''), 160), left(nullif(trim(p->>'city_state'), ''), 120),
     v_platforms, v_total, left(nullif(trim(p->>'lives_per_week'), ''), 40), left(nullif(trim(p->>'posts_per_week'), ''), 40),
     left(nullif(trim(p->>'activity'), ''), 2000), left(trim(coalesce(p->>'why', '')), 3000),
     left(trim(coalesce(p->>'marketing_approach', '')), 3000), left(trim(coalesce(p->>'vibe', '')), 2000),
     left(trim(coalesce(p->>'audience', '')), 2000), left(nullif(trim(p->>'sample_links'), ''), 1000),
     left(nullif(trim(p->>'extra'), ''), 2000))
  on conflict (email) do update set
     user_id = coalesce(excluded.user_id, a.user_id), name = excluded.name, phone = excluded.phone,
     page_name = excluded.page_name, city_state = excluded.city_state, platforms = excluded.platforms,
     total_followers = excluded.total_followers, lives_per_week = excluded.lives_per_week,
     posts_per_week = excluded.posts_per_week, activity = excluded.activity, why = excluded.why,
     marketing_approach = excluded.marketing_approach, vibe = excluded.vibe, audience = excluded.audience,
     sample_links = excluded.sample_links, extra = excluded.extra, updated_at = now();
  return case when existed then 'updated' else 'sent' end;
end $$;

-- Logan only: the whole pool, biggest audience first.
create or replace function public.list_ambassador_applications()
returns setof public.ambassador_applications
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can see applications' using errcode = '42501'; end if;
  return query select * from public.ambassador_applications order by total_followers desc, created_at;
end $$;

-- Logan only: shortlist / select / decline, and private notes. At most max_ambassadors can be 'selected'.
create or replace function public.review_ambassador_application(p_id uuid, p_status text, p_notes text)
returns void language plpgsql security definer set search_path = public as $$
declare cap int;
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can review applications' using errcode = '42501'; end if;
  if p_status not in ('new', 'shortlist', 'selected', 'declined') then raise exception 'Unknown status'; end if;
  select max_ambassadors into cap from public.ambassador_settings where id = 1;
  if p_status = 'selected' and (select count(*) from public.ambassador_applications where status = 'selected' and id <> p_id) >= cap then
    raise exception 'You already picked % ambassadors. Move one back to the shortlist first.', cap;
  end if;
  update public.ambassador_applications set status = p_status, notes = left(nullif(trim(p_notes), ''), 4000), updated_at = now()
   where id = p_id;
end $$;

-- Logan only: remove an application (for example, if the applicant asks).
create or replace function public.delete_ambassador_application(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can delete applications' using errcode = '42501'; end if;
  delete from public.ambassador_applications where id = p_id;
end $$;

revoke execute on function public.ambassador_window() from public;
revoke execute on function public.submit_ambassador_application(jsonb) from public;
revoke execute on function public.list_ambassador_applications() from public, anon;
revoke execute on function public.review_ambassador_application(uuid, text, text) from public, anon;
revoke execute on function public.delete_ambassador_application(uuid) from public, anon;
grant execute on function public.ambassador_window() to anon, authenticated;
grant execute on function public.submit_ambassador_application(jsonb) to anon, authenticated;
grant execute on function public.list_ambassador_applications() to authenticated;
grant execute on function public.review_ambassador_application(uuid, text, text) to authenticated;
grant execute on function public.delete_ambassador_application(uuid) to authenticated;
