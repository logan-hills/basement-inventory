-- Website subscriptions through the Queen's Stan Store (LaVerne, 2026-12-11). The iPhone app uses Apple (041).
-- Zapier tells our stan-membership function when someone buys a NovaScan membership on stan.store/Thebasement
-- or when a cancelled one runs out. The function finds the NovaScan shop OWNED by that email and sets its plan,
-- marking plan_source = 'stan'. A Stan cancellation only moves a shop back to Basic if its plan came from Stan.
-- Founder shops and plans set by hand or by Apple are never touched by a Stan cancellation.
-- Nobody's plan changes when you run this.

alter table public.shops drop constraint if exists shops_plan_source_check;
alter table public.shops add constraint shops_plan_source_check check (plan_source in ('manual', 'apple', 'stan'));

-- Check
select plan_source, count(*) from public.shops group by 1;
