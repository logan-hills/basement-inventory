-- Activate the comment bot from the On Air screen.
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run.
--
-- A seller can book a Shared Page slot without picking one of their lives. The comment bot lives on a live,
-- so when they tap Activate bot on the On Air screen, the app makes a live for the slot and links the two here.
-- Only the slot's own seller (or a host of that shared Page) can link it, and only to a live of a shop they belong to.

create or replace function public.link_slot_live(p_slot uuid, p_live uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.live_slots; l public.lives;
begin
  select * into s from public.live_slots where id = p_slot;
  if not found then raise exception 'Slot not found'; end if;
  if s.user_id <> auth.uid() and not public.is_stage_host(s.stage_id) then raise exception 'Only the seller of this slot can link it'; end if;
  select * into l from public.lives where id = p_live;
  if not found or not public.is_shop_member(l.shop_id) then raise exception 'That live is not one of yours'; end if;
  update public.live_slots set live_id = p_live where id = p_slot;
end $$;

grant execute on function public.link_slot_live(uuid, uuid) to authenticated;
