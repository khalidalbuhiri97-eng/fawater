alter table public.invoices
  add column if not exists prices_include_tax boolean not null default false,
  add column if not exists additional_fees jsonb not null default '[]'::jsonb,
  add column if not exists additional_fees_total numeric(14,2) not null default 0,
  add column if not exists line_discount_total numeric(14,2) not null default 0;

alter table public.invoice_items
  add column if not exists sku text,
  add column if not exists discount_percent numeric(9,4),
  add column if not exists discount_type text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoice_items_discount_type_check' and conrelid = 'public.invoice_items'::regclass) then
    alter table public.invoice_items add constraint invoice_items_discount_type_check
      check (discount_type is null or discount_type in ('amount', 'percent'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'invoice_items_discount_percent_check' and conrelid = 'public.invoice_items'::regclass) then
    alter table public.invoice_items add constraint invoice_items_discount_percent_check
      check (discount_percent is null or (discount_percent >= 0 and discount_percent <= 100));
  end if;
end $$;
