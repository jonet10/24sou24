-- STREAM24 — abonnements Stripe, plans et quota d'egress mensuel
-- Aucun secret Stripe n'est stocké ici : seuls les codes de plans et des valeurs fictives.

-- ---------------------------------------------------------------------------
-- Profils : identifiant client Stripe (non secret)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists stripe_customer_id text;

-- Les volumes Business dépassent la précision initiale (100 Gio) : on élargit le compteur.
alter table public.usage_records
  alter column quantity type numeric(20, 3);

create index if not exists profiles_stripe_customer_idx
  on public.profiles (stripe_customer_id)
  where stripe_customer_id is not null;

-- ---------------------------------------------------------------------------
-- Plans
-- ---------------------------------------------------------------------------
create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text,
  stripe_price_id text,
  max_videos integer not null check (max_videos >= 0),
  max_streams integer not null check (max_streams >= 0),
  max_concurrent_streams integer not null check (max_concurrent_streams >= 0),
  max_storage_bytes bigint not null check (max_storage_bytes >= 0),
  monthly_egress_gb integer not null check (monthly_egress_gb >= 0),
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists plans_updated_at on public.plans;
create trigger plans_updated_at before update on public.plans
for each row execute function public.set_updated_at();

alter table public.plans enable row level security;

drop policy if exists "plans_select_active" on public.plans;
create policy "plans_select_active" on public.plans
for select to authenticated
using (active);

revoke all on public.plans from anon, authenticated;
grant select on public.plans to authenticated;
grant all on public.plans to service_role;

-- Valeurs de départ volontairement sans prix Stripe réel.
insert into public.plans
  (code, name, description, stripe_price_id, max_videos, max_streams,
   max_concurrent_streams, max_storage_bytes, monthly_egress_gb, sort_order)
values
  ('free', 'Gratuit', 'Pour découvrir STREAM24.', null, 5, 2, 1,
   1073741824, 5, 0),
  ('pro', 'Pro', 'Pour les créateurs réguliers.', null, 30, 10, 3,
   10737418240, 100, 1),
  ('business', 'Business', 'Pour les chaînes 24/7.', null, 200, 50, 10,
   107374182400, 1000, 2)
on conflict (code) do update set
  name = excluded.name,
  description = excluded.description,
  max_videos = excluded.max_videos,
  max_streams = excluded.max_streams,
  max_concurrent_streams = excluded.max_concurrent_streams,
  max_storage_bytes = excluded.max_storage_bytes,
  monthly_egress_gb = excluded.monthly_egress_gb,
  sort_order = excluded.sort_order,
  active = true;

-- ---------------------------------------------------------------------------
-- Abonnements
-- ---------------------------------------------------------------------------
create table if not exists public.subscriptions (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  plan_id uuid references public.plans(id) on delete set null,
  stripe_customer_id text,
  stripe_subscription_id text unique,
  stripe_price_id text,
  status text not null,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists subscriptions_customer_idx
  on public.subscriptions (stripe_customer_id);
create index if not exists subscriptions_status_period_idx
  on public.subscriptions (status, current_period_end desc);

drop trigger if exists subscriptions_updated_at on public.subscriptions;
create trigger subscriptions_updated_at before update on public.subscriptions
for each row execute function public.set_updated_at();

alter table public.subscriptions enable row level security;

drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own" on public.subscriptions
for select to authenticated
using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
grant all on public.subscriptions to service_role;

-- ---------------------------------------------------------------------------
-- Événements Stripe : idempotence des webhooks
-- ---------------------------------------------------------------------------
create table if not exists public.payment_events (
  event_id text primary key,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

alter table public.payment_events enable row level security;
revoke all on public.payment_events from anon, authenticated;
grant all on public.payment_events to service_role;

-- ---------------------------------------------------------------------------
-- État de facturation effective (plan payant actif ou profil administrateur)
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
        'stripeSubscriptionId', v_sub.stripe_subscription_id,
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
      'stripeCustomerId', v_profile.stripe_customer_id
    )
  );
end;
$$;

revoke all on function public.get_billing_status(uuid) from public, anon, authenticated;
grant execute on function public.get_billing_status(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Réservation atomique d'egress : refuse et n'enregistre rien si le quota est dépassé.
-- ---------------------------------------------------------------------------
create or replace function public.reserve_egress(p_user_id uuid, p_bytes bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit bigint;
  v_used numeric;
begin
  if p_bytes is null or p_bytes <= 0 then
    return true;
  end if;

  -- Sérialise les réservations d'un même utilisateur : deux lectures concurrentes
  -- ne peuvent pas toutes deux passer le contrôle de quota.
  perform pg_advisory_xact_lock(hashtext(p_user_id::text));

  select (
    (public.get_billing_status(p_user_id)->'quotas'->>'monthly_egress_gb')::bigint
    * 1024 * 1024 * 1024
  ) into v_limit;

  if v_limit is null then
    return false;
  end if;

  select coalesce(sum(quantity), 0) into v_used
  from public.usage_records
  where user_id = p_user_id
    and kind = 'egress'
    and period_start >= date_trunc('month', now());

  if v_used + p_bytes > v_limit then
    return false;
  end if;

  insert into public.usage_records (user_id, kind, quantity, unit, period_start)
  values (p_user_id, 'egress', p_bytes, 'bytes', date_trunc('month', now()));

  return true;
end;
$$;

revoke all on function public.reserve_egress(uuid, bigint) from public, anon, authenticated;
grant execute on function public.reserve_egress(uuid, bigint) to service_role;
