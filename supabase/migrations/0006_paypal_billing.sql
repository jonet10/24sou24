-- STREAM24 — passage de Stripe à PayPal Subscriptions.
-- Les colonnes Stripe de la migration 0005 sont conservées (valeurs nulles) pour éviter
-- toute casse lors de la migration. Les nouveaux champs PayPal sont les seuls utilisés.

-- ---------------------------------------------------------------------------
-- Profils : identifiant payeur PayPal (non secret)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists paypal_customer_id text;

create index if not exists profiles_paypal_customer_idx
  on public.profiles (paypal_customer_id)
  where paypal_customer_id is not null;

-- ---------------------------------------------------------------------------
-- Plans : identifiants des plans PayPal (non secrets)
-- ---------------------------------------------------------------------------
alter table public.plans
  add column if not exists paypal_plan_id text;

-- ---------------------------------------------------------------------------
-- Abonnements PayPal
-- ---------------------------------------------------------------------------
alter table public.subscriptions
  add column if not exists paypal_subscription_id text unique,
  add column if not exists paypal_plan_id text,
  add column if not exists paypal_payer_id text;

create index if not exists subscriptions_paypal_subscription_idx
  on public.subscriptions (paypal_subscription_id)
  where paypal_subscription_id is not null;

-- ---------------------------------------------------------------------------
-- État de facturation effectif (abonnement PayPal actif ou profil administrateur)
-- ---------------------------------------------------------------------------
create or replace function public.get_billing_status(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_sub public.subscriptions%rowtype;
  v_plan public.plans%rowtype;
  v_has_plan boolean := false;
  v_use_plan_quota boolean := false;
  v_egress numeric;
  v_storage numeric;
  v_videos bigint;
  v_streams bigint;
begin
  select * into v_profile from public.profiles where id = p_user_id;
  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  select * into v_sub
  from public.subscriptions
  where user_id = p_user_id
    and status in ('active', 'trialing')
    and (current_period_end is null or current_period_end > now())
  order by current_period_end desc nulls last
  limit 1;

  if found and v_sub.plan_id is not null then
    select * into v_plan from public.plans where id = v_sub.plan_id and active;
    v_has_plan := found;
    v_use_plan_quota := found;
  end if;

  -- Sans abonnement payant actif, les quotas du profil restent appliqués (administrateurs inclus).
  -- L'offre « Gratuit » sert uniquement à l'affichage.
  if not v_has_plan then
    select * into v_plan from public.plans where code = 'free' and active limit 1;
    v_has_plan := found;
  end if;

  select coalesce(sum(quantity), 0) into v_egress
  from public.usage_records
  where user_id = p_user_id
    and kind = 'egress'
    and period_start >= date_trunc('month', now());

  select coalesce(sum(size_bytes), 0) into v_storage
  from public.videos
  where user_id = p_user_id and deleted_at is null;

  select count(*) into v_videos
  from public.videos
  where user_id = p_user_id and deleted_at is null;

  select count(*) into v_streams
  from public.streams
  where user_id = p_user_id and desired_status <> 'stopped';

  return jsonb_build_object(
    'provider', 'paypal',
    'plan', case
      when v_has_plan then jsonb_build_object(
        'code', v_plan.code,
        'name', v_plan.name,
        'description', v_plan.description,
        'source', case when v_use_plan_quota then 'subscription' else 'profile' end
      )
      else jsonb_build_object('code', 'profile', 'name', 'Quotas personnalisés', 'source', 'profile')
    end,
    'subscription', case
      when v_sub.user_id is null then null
      else jsonb_build_object(
        'status', v_sub.status,
        'paypalSubscriptionId', v_sub.paypal_subscription_id,
        'currentPeriodEnd', v_sub.current_period_end,
        'cancelAtPeriodEnd', v_sub.cancel_at_period_end
      )
    end,
    'quotas', jsonb_build_object(
      'max_videos', case when v_use_plan_quota then v_plan.max_videos else v_profile.max_videos end,
      'max_streams', case when v_use_plan_quota then v_plan.max_streams else v_profile.max_streams end,
      'max_concurrent_streams', case when v_use_plan_quota then v_plan.max_concurrent_streams else v_profile.max_concurrent_streams end,
      'max_storage_bytes', case when v_use_plan_quota then v_plan.max_storage_bytes else v_profile.max_storage_bytes end,
      'monthly_egress_gb', case when v_use_plan_quota then v_plan.monthly_egress_gb else v_profile.monthly_egress_gb end
    ),
    'usage', jsonb_build_object(
      'videos', v_videos,
      'storage_bytes', v_storage,
      'streams', v_streams,
      'egress_bytes', v_egress
    ),
    'profile', jsonb_build_object(
      'role', v_profile.role,
      'paypalCustomerId', v_profile.paypal_customer_id
    )
  );
end;
$$;

revoke all on function public.get_billing_status(uuid) from public, anon, authenticated;
grant execute on function public.get_billing_status(uuid) to service_role;
