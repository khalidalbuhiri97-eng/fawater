-- Per-user AI invoice quota and extraction review metadata.
-- Additive migration: existing invoices and organization subscriptions remain intact.

create table if not exists public.user_ai_quotas (
  user_id uuid primary key references auth.users(id) on delete cascade,
  monthly_limit integer not null default 20 check (monthly_limit >= 0),
  monthly_used integer not null default 0 check (monthly_used >= 0),
  period_started_at timestamptz not null default date_trunc('month', now()),
  period_ends_at timestamptz not null default (date_trunc('month', now()) + interval '1 month'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_id uuid,
  fingerprint text not null,
  status text not null default 'reserved' check (status in ('reserved','consumed','refunded')),
  model_name text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, fingerprint)
);

create index if not exists user_ai_usage_user_period_idx
  on public.user_ai_usage (user_id, created_at desc);
create index if not exists user_ai_usage_invoice_idx
  on public.user_ai_usage (invoice_id) where invoice_id is not null;

alter table public.user_ai_quotas enable row level security;
alter table public.user_ai_usage enable row level security;

drop policy if exists user_ai_quotas_select_own on public.user_ai_quotas;
create policy user_ai_quotas_select_own on public.user_ai_quotas
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists user_ai_usage_select_own on public.user_ai_usage;
create policy user_ai_usage_select_own on public.user_ai_usage
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.user_ai_quotas from anon, authenticated;
grant select on public.user_ai_quotas to authenticated;
revoke all on public.user_ai_usage from anon, authenticated;
grant select on public.user_ai_usage to authenticated;

create or replace function public.reserve_user_ai_quota(
  p_user_id uuid,
  p_invoice_id uuid,
  p_fingerprint text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quota public.user_ai_quotas%rowtype;
  v_existing public.user_ai_usage%rowtype;
  v_reserved integer;
begin
  if p_user_id is null or p_fingerprint is null or length(p_fingerprint) < 32 then
    raise exception 'invalid quota reservation input';
  end if;

  insert into public.user_ai_quotas(user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select * into v_quota
  from public.user_ai_quotas
  where user_id = p_user_id
  for update;

  if v_quota.period_ends_at <= now() then
    update public.user_ai_quotas
      set monthly_used = 0,
          period_started_at = date_trunc('month', now()),
          period_ends_at = date_trunc('month', now()) + interval '1 month',
          updated_at = now()
    where user_id = p_user_id
    returning * into v_quota;
  end if;

  select * into v_existing
  from public.user_ai_usage
  where user_id = p_user_id and fingerprint = p_fingerprint;

  if found then
    return jsonb_build_object(
      'allowed', false,
      'duplicate', true,
      'status', v_existing.status,
      'monthly_limit', v_quota.monthly_limit,
      'monthly_used', v_quota.monthly_used
    );
  end if;

  select count(*)::integer into v_reserved
  from public.user_ai_usage
  where user_id = p_user_id
    and status = 'reserved'
    and created_at >= v_quota.period_started_at;

  if v_quota.monthly_used + v_reserved >= v_quota.monthly_limit then
    return jsonb_build_object(
      'allowed', false,
      'duplicate', false,
      'reason', 'quota_exceeded',
      'monthly_limit', v_quota.monthly_limit,
      'monthly_used', v_quota.monthly_used,
      'remaining', greatest(v_quota.monthly_limit - v_quota.monthly_used - v_reserved, 0)
    );
  end if;

  insert into public.user_ai_usage(user_id, invoice_id, fingerprint, status)
  values (p_user_id, p_invoice_id, p_fingerprint, 'reserved');

  return jsonb_build_object(
    'allowed', true,
    'duplicate', false,
    'monthly_limit', v_quota.monthly_limit,
    'monthly_used', v_quota.monthly_used,
    'remaining', greatest(v_quota.monthly_limit - v_quota.monthly_used - v_reserved - 1, 0)
  );
end;
$$;

create or replace function public.complete_user_ai_quota(
  p_user_id uuid,
  p_fingerprint text,
  p_model_name text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usage public.user_ai_usage%rowtype;
  v_quota public.user_ai_quotas%rowtype;
begin
  select * into v_usage
  from public.user_ai_usage
  where user_id = p_user_id and fingerprint = p_fingerprint
  for update;

  if not found then
    raise exception 'quota reservation not found';
  end if;

  if v_usage.status = 'consumed' then
    select * into v_quota from public.user_ai_quotas where user_id = p_user_id;
    return jsonb_build_object('completed', true, 'already_completed', true,
      'monthly_limit', v_quota.monthly_limit, 'monthly_used', v_quota.monthly_used);
  end if;

  if v_usage.status <> 'reserved' then
    raise exception 'quota reservation is not active';
  end if;

  update public.user_ai_usage
    set status = 'consumed', model_name = p_model_name, completed_at = now()
    where id = v_usage.id;

  update public.user_ai_quotas
    set monthly_used = monthly_used + 1, updated_at = now()
    where user_id = p_user_id
    returning * into v_quota;

  return jsonb_build_object('completed', true, 'monthly_limit', v_quota.monthly_limit,
    'monthly_used', v_quota.monthly_used,
    'remaining', greatest(v_quota.monthly_limit - v_quota.monthly_used, 0));
end;
$$;

create or replace function public.refund_user_ai_quota(
  p_user_id uuid,
  p_fingerprint text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.user_ai_usage
    set status = 'refunded', completed_at = now()
    where user_id = p_user_id and fingerprint = p_fingerprint and status = 'reserved';
  return found;
end;
$$;

revoke all on function public.reserve_user_ai_quota(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.complete_user_ai_quota(uuid, text, text) from public, anon, authenticated;
revoke all on function public.refund_user_ai_quota(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_user_ai_quota(uuid, uuid, text) to service_role;
grant execute on function public.complete_user_ai_quota(uuid, text, text) to service_role;
grant execute on function public.refund_user_ai_quota(uuid, text) to service_role;

alter table public.invoices
  add column if not exists overall_confidence numeric(5,4),
  add column if not exists needs_human_review boolean not null default false,
  add column if not exists audit_notes jsonb not null default '[]'::jsonb,
  add column if not exists unclear_fields jsonb not null default '[]'::jsonb;

alter table public.ai_processing_jobs
  add column if not exists fingerprint text,
  add column if not exists overall_confidence numeric(5,4),
  add column if not exists needs_human_review boolean not null default false,
  add column if not exists extraction_notes jsonb not null default '[]'::jsonb,
  add column if not exists unclear_fields jsonb not null default '[]'::jsonb;

create index if not exists ai_processing_jobs_user_fingerprint_idx
  on public.ai_processing_jobs (created_by, fingerprint)
  where fingerprint is not null;

-- Provision a configurable starter allowance for existing accounts.
insert into public.user_ai_quotas(user_id)
select id from auth.users
on conflict (user_id) do nothing;

create or replace function public.handle_new_user_ai_quota()
returns trigger
language plpgsql
security definer
set search_path = ''
as $func$
begin
  insert into public.user_ai_quotas(user_id) values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$func$;

drop trigger if exists on_auth_user_created_ai_quota on auth.users;
create trigger on_auth_user_created_ai_quota
  after insert on auth.users
  for each row execute function public.handle_new_user_ai_quota();

comment on table public.user_ai_quotas is
  'Independent monthly Gemini invoice extraction allowance per authenticated user; default allowance is 20 and may be changed by trusted administrators.';
