-- Photos for each variation (Logan, 2026-12-09): every scent, size or color of a product can have
-- its own picture. A photo row with a variant_id belongs to that one variation; a row without one is
-- a photo of the whole product, which every variation falls back to when it has no photo of its own.
-- "Use this photo for all variations" adds one row per variation pointing at the same stored file.
-- Safe to run more than once. Run in Supabase: SQL Editor -> New query -> paste all -> Run.

alter table public.item_photos
  add column if not exists variant_id uuid references public.variants(id) on delete cascade;
create index if not exists item_photos_variant_idx on public.item_photos (variant_id) where variant_id is not null;

-- The photo's variation must be in the same shop (and the same item) as the photo itself.
drop trigger if exists same_shop on public.item_photos;
create trigger same_shop before insert or update on public.item_photos for each row
  execute function public.guard_same_shop('item_id', 'items', 'variant_id', 'variants');

create or replace function public.photo_variant_matches_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.variant_id is not null and not exists (select 1 from public.variants v where v.id = new.variant_id and v.item_id = new.item_id) then
    raise exception 'That variation belongs to a different item';
  end if;
  return new;
end $$;
revoke execute on function public.photo_variant_matches_item() from public, anon, authenticated;
drop trigger if exists photo_variant_item on public.item_photos;
create trigger photo_variant_item before insert or update on public.item_photos for each row
  execute function public.photo_variant_matches_item();

notify pgrst, 'reload schema';
