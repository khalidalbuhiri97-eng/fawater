alter table public.invoices
  add column if not exists field_confidence jsonb not null default '{}'::jsonb;

comment on column public.invoices.field_confidence is
  'Gemini per-field confidence scores from 0 to 1; low-confidence fields are listed in unclear_fields.';
