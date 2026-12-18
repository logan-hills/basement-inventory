-- One customer label for life (Logan, 2026-12-18).
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice.
--
-- Every customer gets her own label ID (like CU-7K3P9Q) the moment she's added. It follows her for good:
-- every live she buys from, every upload, every box. An ID is never handed out twice, not even after a
-- customer is deleted, because every ID ever issued is kept in customer_label_codes.
-- label_printed_at remembers when her label was last printed, so "Print customer labels" can skip a
-- buyer whose open box already wears it.

create table if not exists public.customer_label_codes (
  code text primary key,
  issued_at timestamptz not null default now()
);
alter table public.customer_label_codes enable row level security;
-- No policies: only the function below (security definer) touches it.

-- A new, never-used ID. Same easy-to-read letters as order IDs (no 0/O or 1/I).
create or replace function public.new_customer_label_code() returns text
language plpgsql security definer set search_path = public as $$
declare alphabet text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; c text; i int; n int;
begin
  loop
    c := 'CU-';
    for i in 1..6 loop c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    insert into public.customer_label_codes(code) values (c) on conflict do nothing;
    get diagnostics n = row_count;
    exit when n = 1;
  end loop;
  return c;
end $$;

alter table public.customers add column if not exists label_code text;
alter table public.customers add column if not exists label_printed_at timestamptz;

-- Give everyone you already have their ID.
update public.customers set label_code = public.new_customer_label_code() where label_code is null;

alter table public.customers alter column label_code set default public.new_customer_label_code();
create unique index if not exists customers_label_code_key on public.customers(label_code);

-- Her ID is hers for life: nobody can change it or blank it out from the app.
create or replace function public.keep_customer_label_code() returns trigger
language plpgsql as $$
begin
  if old.label_code is not null and new.label_code is distinct from old.label_code then
    new.label_code := old.label_code;
  end if;
  return new;
end $$;
drop trigger if exists customers_keep_label_code on public.customers;
create trigger customers_keep_label_code before update on public.customers
  for each row execute function public.keep_customer_label_code();
