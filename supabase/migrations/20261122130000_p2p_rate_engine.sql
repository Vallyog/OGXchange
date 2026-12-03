alter table public.assets
  add column if not exists coingecko_id text,
  add column if not exists mark text not null default '◈',
  add column if not exists tone text not null default 'blue';

alter table public.exchange_settings
  add column if not exists automatic_rates_enabled boolean not null default true,
  add column if not exists customer_buy_fixed_margin_ngn numeric(24, 8) not null default 0,
  add column if not exists customer_buy_margin_bps integer not null default 290
    check (customer_buy_margin_bps between 0 and 10000),
  add column if not exists customer_sell_fixed_margin_ngn numeric(24, 8) not null default 0,
  add column if not exists customer_sell_margin_bps integer not null default 286
    check (customer_sell_margin_bps between 0 and 10000),
  add column if not exists manual_customer_buy_rate_ngn numeric(24, 8)
    check (manual_customer_buy_rate_ngn is null or manual_customer_buy_rate_ngn > 0),
  add column if not exists manual_customer_sell_rate_ngn numeric(24, 8)
    check (manual_customer_sell_rate_ngn is null or manual_customer_sell_rate_ngn > 0),
  add column if not exists customer_buy_rate_ngn numeric(24, 8)
    check (customer_buy_rate_ngn is null or customer_buy_rate_ngn > 0),
  add column if not exists customer_sell_rate_ngn numeric(24, 8)
    check (customer_sell_rate_ngn is null or customer_sell_rate_ngn > 0),
  add column if not exists quote_paused boolean not null default false,
  add column if not exists rate_status text not null default 'unavailable'
    check (rate_status in ('live', 'manual', 'unavailable', 'stale', 'paused'));

create table if not exists public.rate_provider_configs (
  provider text primary key check (provider in ('coingecko', 'bybit', 'bitget', 'okx')),
  enabled boolean not null default false,
  priority integer not null default 100 check (priority >= 0),
  health_status text not null default 'disconnected'
    check (health_status in ('healthy', 'disconnected', 'disabled', 'error')),
  health_message text not null default 'Not checked',
  last_checked_at timestamptz,
  updated_at timestamptz not null default now()
);

create trigger rate_provider_configs_set_updated_at
  before update on public.rate_provider_configs
  for each row execute function public.set_updated_at();

create table if not exists public.rate_engine_controls (
  id boolean primary key default true check (id),
  rates_frozen boolean not null default true,
  maximum_market_movement_bps integer not null default 1000
    check (maximum_market_movement_bps between 1 and 10000),
  stale_after_seconds integer not null default 180
    check (stale_after_seconds between 60 and 3600),
  minimum_p2p_liquidity_ngn numeric(24, 2) not null default 100000
    check (minimum_p2p_liquidity_ngn >= 0),
  minimum_p2p_listings integer not null default 3
    check (minimum_p2p_listings between 1 and 100),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

create trigger rate_engine_controls_set_updated_at
  before update on public.rate_engine_controls
  for each row execute function public.set_updated_at();

insert into public.rate_engine_controls (id)
values (true)
on conflict (id) do nothing;

create table if not exists public.market_rates (
  asset_id uuid primary key references public.assets (id) on delete cascade,
  reference_rate_ngn numeric(24, 8)
    check (reference_rate_ngn is null or reference_rate_ngn > 0),
  source text,
  status text not null default 'unavailable'
    check (status in ('live', 'unavailable', 'stale', 'paused')),
  provider_prices jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.rate_history (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.assets (id) on delete restrict,
  reference_rate_ngn numeric(24, 8),
  customer_buy_rate_ngn numeric(24, 8),
  customer_sell_rate_ngn numeric(24, 8),
  source text,
  status text not null check (status in ('live', 'manual', 'unavailable', 'stale', 'paused')),
  change_reason text not null,
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists rate_history_asset_created_idx
  on public.rate_history (asset_id, created_at desc);

alter table public.rate_provider_configs enable row level security;
alter table public.rate_engine_controls enable row level security;
alter table public.market_rates enable row level security;
alter table public.rate_history enable row level security;

create policy "Admins can read rate provider configuration"
  on public.rate_provider_configs for select to authenticated
  using ((select public.has_admin_role()));

create policy "Admins can manage rate provider configuration"
  on public.rate_provider_configs for all to authenticated
  using ((select public.has_admin_role()))
  with check ((select public.has_admin_role()));

create policy "Admins can read rate engine controls"
  on public.rate_engine_controls for select to authenticated
  using ((select public.has_admin_role()));

create policy "Admins can manage rate engine controls"
  on public.rate_engine_controls for all to authenticated
  using ((select public.has_admin_role()))
  with check ((select public.has_admin_role()));

create policy "Admins can read market rates"
  on public.market_rates for select to authenticated
  using ((select public.has_admin_role()));

create policy "Admins can read rate history"
  on public.rate_history for select to authenticated
  using ((select public.has_admin_role()));

create policy "Admins can record rate history"
  on public.rate_history for insert to authenticated
  with check ((select public.has_admin_role()));

create policy "Admins can write audit logs"
  on public.audit_logs for insert to authenticated
  with check ((select public.has_admin_role()));

create policy "Admins can read and manage assets"
  on public.assets for all to authenticated
  using ((select public.has_admin_role()))
  with check ((select public.has_admin_role()));

create policy "Admins can read and manage exchange settings"
  on public.exchange_settings for all to authenticated
  using ((select public.has_admin_role()))
  with check ((select public.has_admin_role()));

grant select, insert, update, delete on public.rate_provider_configs,
  public.rate_engine_controls, public.market_rates, public.rate_history
  to authenticated;
grant insert on public.audit_logs to authenticated;
grant select, insert, update, delete on public.assets, public.exchange_settings
  to authenticated;
grant select, insert, update, delete on public.rate_provider_configs,
  public.rate_engine_controls, public.market_rates, public.rate_history
  to service_role;

insert into public.assets (symbol, name, asset_type, decimals, enabled, coingecko_id, mark, tone)
values
  ('BTC', 'Bitcoin', 'crypto', 8, true, 'bitcoin', '₿', 'orange'),
  ('ETH', 'Ethereum', 'crypto', 18, true, 'ethereum', '◆', 'blue'),
  ('USDT', 'Tether', 'stablecoin', 6, true, 'tether', '₮', 'green'),
  ('BNB', 'BNB', 'crypto', 18, true, 'binancecoin', '◆', 'yellow'),
  ('XRP', 'XRP', 'crypto', 6, true, 'ripple', '✕', 'gray'),
  ('USDC', 'USDC', 'stablecoin', 6, true, 'usd-coin', '$', 'blue'),
  ('SOL', 'Solana', 'crypto', 9, true, 'solana', '◎', 'purple'),
  ('TRX', 'TRON', 'crypto', 6, true, 'tron', 'T', 'red'),
  ('DOGE', 'Dogecoin', 'crypto', 8, true, 'dogecoin', 'Ð', 'yellow'),
  ('ADA', 'Cardano', 'crypto', 6, true, 'cardano', '₳', 'blue')
on conflict (symbol) do update set
  name = excluded.name,
  enabled = true,
  coingecko_id = excluded.coingecko_id,
  mark = excluded.mark,
  tone = excluded.tone;

insert into public.exchange_settings (asset_id)
select id from public.assets where enabled
on conflict (asset_id) do nothing;

insert into public.rate_provider_configs (provider, enabled, priority, health_message)
values
  ('coingecko', true, 10, 'Global asset/USDT spot prices'),
  ('bybit', false, 20, 'Authorized P2P adapter not connected'),
  ('bitget', false, 30, 'Authorized P2P adapter not connected'),
  ('okx', false, 40, 'Authorized P2P adapter not connected')
on conflict (provider) do nothing;
