-- Item discounts: take a percent or a dollar amount off a piece and it stays on sale,
-- while the regular price is never touched.
--
--   discount_kind  'pct' = percent off the regular price, 'off' = dollars off the regular price,
--                  null  = no automatic discount (a typed-in sale_price, if any, is used as is)
--   discount_value the percent (0 to 100) or the dollar amount
--
-- sale_price stays the one number the whole app reads. This trigger keeps it in step, so a
-- 20% off piece is still 20% off after the regular price changes.

alter table public.variants add column if not exists discount_kind text;
alter table public.variants add column if not exists discount_value numeric(10,2);

do $$ begin
  alter table public.variants add constraint variants_discount_kind_check check (discount_kind is null or discount_kind in ('pct', 'off'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.variants add constraint variants_discount_value_check check (discount_value is null or discount_value >= 0);
exception when duplicate_object then null; end $$;

create or replace function public.variants_apply_discount() returns trigger
language plpgsql as $$
begin
  if new.discount_kind is null or new.discount_value is null then
    -- No automatic discount: a typed-in sale_price (or none) is kept as is.
    if new.discount_kind is not null and new.discount_value is null then new.discount_kind := null; end if;
    return new;
  end if;
  if new.price is null then
    new.sale_price := null;
  elsif new.discount_kind = 'pct' then
    new.sale_price := greatest(0, round(new.price * (100 - least(new.discount_value, 100)) / 100, 2));
  else
    new.sale_price := greatest(0, new.price - new.discount_value);
  end if;
  return new;
end $$;

drop trigger if exists variants_apply_discount on public.variants;
create trigger variants_apply_discount
  before insert or update of price, sale_price, discount_kind, discount_value on public.variants
  for each row execute function public.variants_apply_discount();

notify pgrst, 'reload schema';
