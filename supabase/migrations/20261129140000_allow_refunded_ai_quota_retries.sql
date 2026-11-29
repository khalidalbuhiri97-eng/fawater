create or replace function public.reserve_user_ai_quota(
  p_user_id uuid,
  p_invoice_id uuid,
  p_fingerprint text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $reserve$
declare
  v_quota public.user_ai_quotas%rowtype;
  v_existing public.user_ai_usage%rowtype;
  v_reserved integer;
begin
  if p_user_id is null or p_fingerprint is null or length(p_fingerprint) < 32 then
    raise exception 'invalid quota reservation input';
  end if;

  insert into public.user_ai_quotas(user_id) values (p_user_id)
  on conflict (user_id) do nothing;

  select * into v_quota from public.user_ai_quotas where user_id = p_user_id for update;
  if v_quota.period_ends_at <= now() then
    update public.user_ai_quotas
      set monthly_used = 0, period_started_at = date_trunc('month', now()),
          period_ends_at = date_trunc('month', now()) + interval '1 month', updated_at = now()
      where user_id = p_user_id returning * into v_quota;
  end if;

  select * into v_existing from public.user_ai_usage
  where user_id = p_user_id and fingerprint = p_fingerprint for update;

  if found and v_existing.status <> 'refunded' then
    return jsonb_build_object('allowed', false, 'duplicate', true, 'status', v_existing.status,
      'monthly_limit', v_quota.monthly_limit, 'monthly_used', v_quota.monthly_used);
  end if;

  select count(*)::integer into v_reserved
  from public.user_ai_usage
  where user_id = p_user_id and status = 'reserved' and created_at >= v_quota.period_started_at;

  if v_quota.monthly_used + v_reserved >= v_quota.monthly_limit then
    return jsonb_build_object('allowed', false, 'duplicate', false, 'reason', 'quota_exceeded',
      'monthly_limit', v_quota.monthly_limit, 'monthly_used', v_quota.monthly_used,
      'remaining', greatest(v_quota.monthly_limit - v_quota.monthly_used - v_reserved, 0));
  end if;

  if found then
    update public.user_ai_usage set status = 'reserved', created_at = now(), completed_at = null,
      invoice_id = p_invoice_id, model_name = null where id = v_existing.id;
  else
    insert into public.user_ai_usage(user_id, invoice_id, fingerprint, status)
    values (p_user_id, p_invoice_id, p_fingerprint, 'reserved');
  end if;

  return jsonb_build_object('allowed', true, 'duplicate', false,
    'monthly_limit', v_quota.monthly_limit, 'monthly_used', v_quota.monthly_used,
    'remaining', greatest(v_quota.monthly_limit - v_quota.monthly_used - v_reserved - 1, 0));
end;
$reserve$;

comment on function public.reserve_user_ai_quota(uuid, uuid, text) is
  'Atomically reserves one user-specific extraction credit; previously refunded fingerprints may be retried.';
