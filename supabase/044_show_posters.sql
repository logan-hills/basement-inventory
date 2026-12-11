-- Show posters on the website (dynamicdazzle.com Current Shows).
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run.
--
-- When a seller downloads or shares a live's poster in the app, the app also saves that picture here so the
-- website can show it as the show's picture. A poster is made to be posted publicly on Facebook, so the bucket is
-- public; nothing else about the live (stock, notes, plan, customers, money) is ever copied here.
-- Only members of the live's own shop can put or replace a poster, inside their shop's folder.

alter table public.lives add column if not exists poster_url text;

insert into storage.buckets (id, name, public) values ('show-posters', 'show-posters', true) on conflict (id) do nothing;

drop policy if exists show_posters_write on storage.objects;
create policy show_posters_write on storage.objects for insert to authenticated
  with check (bucket_id = 'show-posters' and public.is_shop_member(((storage.foldername(name))[1])::uuid));
drop policy if exists show_posters_update on storage.objects;
create policy show_posters_update on storage.objects for update to authenticated
  using (bucket_id = 'show-posters' and public.is_shop_member(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'show-posters' and public.is_shop_member(((storage.foldername(name))[1])::uuid));
drop policy if exists show_posters_delete on storage.objects;
create policy show_posters_delete on storage.objects for delete to authenticated
  using (bucket_id = 'show-posters' and public.is_shop_member(((storage.foldername(name))[1])::uuid));
drop policy if exists show_posters_read on storage.objects;
create policy show_posters_read on storage.objects for select to authenticated
  using (bucket_id = 'show-posters' and public.is_shop_member(((storage.foldername(name))[1])::uuid));
