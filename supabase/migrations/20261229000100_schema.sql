-- Cash App clone - Supabase / PostgreSQL schema.
-- Migrated from the Cloudflare D1 (SQLite) schema in server/schema.js.
-- Identity comes from Supabase Auth (auth.users.id). All user-owned rows link
-- to public.profiles(id), which is a 1:1 extension of auth.users.
-- Money amounts are integer cents (bigint). Balances are derived from
-- ledger_entries, never stored on a mutable balance column.

-- ---------------------------------------------------------------------------
-- Profiles: identity profile for each Supabase Auth user.
-- `role` and `status` are authorization data. They live here (not in editable
-- auth user metadata) and authenticated users cannot change them (see RLS).
-- `legacy_user_id` keeps the old D1 user id (usr_...) for traceability.
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  legacy_user_id text unique,
  email text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  status text not null default 'active' check (status in ('active', 'suspended')),
  full_name text not null default '',
  cashtag text not null unique check (cashtag ~ '^[a-z0-9_]{2,20}$'),
  phone text not null default '',
  avatar_color text not null default '#00A86B',
  avatar_url text,
  last_login_at timestamptz,
  password_reset_required boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_profiles_status on public.profiles(status);

-- ---------------------------------------------------------------------------
-- Ledger accounts. Platform accounts have user_id = null.
-- ---------------------------------------------------------------------------
create table if not exists public.accounts (
  id text primary key,
  user_id uuid references public.profiles(id) on delete cascade,
  type text not null,
  name text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_accounts_user on public.accounts(user_id, type);

-- ---------------------------------------------------------------------------
-- Ledger transactions and double-entry ledger entries.
-- user_id is the transaction owner (sender for transfers, account holder for
-- deposits/withdrawals/adjustments). For incoming transfers the recipient is
-- linked through ledger_entries -> accounts.user_id.
-- ---------------------------------------------------------------------------
create table if not exists public.ledger_transactions (
  id text primary key,
  user_id uuid references public.profiles(id) on delete set null,
  kind text not null,
  status text not null default 'posted',
  reference text unique,
  description text,
  metadata jsonb not null default '{}'::jsonb,
  idempotency_key text,
  reverses_id text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists idx_ledger_idem
  on public.ledger_transactions(idempotency_key) where idempotency_key is not null;
create index if not exists idx_ledger_user on public.ledger_transactions(user_id, created_at);
create index if not exists idx_ledger_kind on public.ledger_transactions(kind, created_at);

create table if not exists public.ledger_entries (
  id bigint generated always as identity primary key,
  transaction_id text not null references public.ledger_transactions(id) on delete cascade,
  account_id text not null references public.accounts(id) on delete cascade,
  amount_cents bigint not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_entries_acct on public.ledger_entries(account_id);
create index if not exists idx_entries_tx on public.ledger_entries(transaction_id);

-- ---------------------------------------------------------------------------
-- Deposits and withdrawals
-- ---------------------------------------------------------------------------
create table if not exists public.deposits (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount_cents bigint not null check (amount_cents > 0),
  reference text not null unique,
  status text not null default 'pending',
  provider text not null default 'stripe',
  provider_ref text,
  provider_payment_ref text,
  checkout_url text,
  idempotency_key text,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  credited_at timestamptz,
  unique (user_id, idempotency_key)
);
create index if not exists idx_deposits_user on public.deposits(user_id, created_at);
create index if not exists idx_deposits_ref on public.deposits(provider_ref);

create table if not exists public.withdrawals (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount_cents bigint not null check (amount_cents > 0),
  reference text not null unique,
  status text not null default 'pending',
  destination_label text not null,
  payment_method_id text,
  provider text not null default 'stripe',
  provider_ref text,
  idempotency_key text,
  failure_reason text,
  ledger_tx_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  reversed_at timestamptz,
  unique (user_id, idempotency_key)
);
create index if not exists idx_withdrawals_user on public.withdrawals(user_id, created_at);
create index if not exists idx_withdrawals_ref on public.withdrawals(provider_ref);

create table if not exists public.withdrawal_events (
  id bigint generated always as identity primary key,
  withdrawal_id text not null references public.withdrawals(id) on delete cascade,
  status text not null,
  message text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_wdevents_wd on public.withdrawal_events(withdrawal_id);

-- ---------------------------------------------------------------------------
-- Payment requests
-- ---------------------------------------------------------------------------
create table if not exists public.transfer_requests (
  id text primary key,
  requester_id uuid not null references public.profiles(id) on delete cascade,
  payer_id uuid not null references public.profiles(id) on delete cascade,
  amount_cents bigint not null check (amount_cents > 0),
  note text,
  status text not null default 'pending',
  ledger_tx_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_requests_requester on public.transfer_requests(requester_id, created_at);
create index if not exists idx_requests_payer on public.transfer_requests(payer_id, created_at);

-- ---------------------------------------------------------------------------
-- Linked banks / cards (masked data only; never full PAN, CVV or PIN)
-- ---------------------------------------------------------------------------
create table if not exists public.payment_methods (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'bank',
  label text not null,
  last4 text not null default '',
  brand text not null default '',
  provider text not null default 'stripe',
  provider_ref text,
  provider_account text,
  frozen boolean not null default false,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_methods_user on public.payment_methods(user_id);

create table if not exists public.card_profiles (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  display_name text not null,
  network text not null default 'Visa',
  cardholder_name text not null default '',
  masked_number text not null default '',
  expiry_month integer,
  expiry_year integer,
  appearance text not null default 'default',
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_card_profiles_user on public.card_profiles(user_id, created_at);

-- ---------------------------------------------------------------------------
-- Notifications, preferences, controls
-- ---------------------------------------------------------------------------
create table if not exists public.notifications (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'system',
  title text not null,
  body text not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_notifications_user on public.notifications(user_id, created_at);

create table if not exists public.account_controls (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  locked boolean not null default false,
  lock_reason text,
  outgoing_enabled boolean not null default true,
  incoming_enabled boolean not null default true,
  card_frozen boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  push_notifications boolean not null default true,
  face_id boolean not null default false,
  online_payments boolean not null default true,
  contactless boolean not null default true,
  round_ups boolean not null default false,
  privacy_public_profile boolean not null default true,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Support chat
-- ---------------------------------------------------------------------------
create table if not exists public.support_conversations (
  id text primary key,
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  subject text not null default 'Support',
  status text not null default 'open',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.support_messages (
  id text primary key,
  conversation_id text not null references public.support_conversations(id) on delete cascade,
  sender_type text not null,
  sender_user_id uuid references public.profiles(id) on delete set null,
  body text not null,
  delivery_status text not null default 'delivered',
  read_by_user boolean not null default false,
  read_by_admin boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_support_msgs on public.support_messages(conversation_id, created_at);

-- ---------------------------------------------------------------------------
-- Audit, security, events
-- ---------------------------------------------------------------------------
create table if not exists public.admin_audit_logs (
  id text primary key,
  admin_user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_created on public.admin_audit_logs(created_at);

create table if not exists public.security_events (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  detail text not null default '',
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists idx_secevents_user on public.security_events(user_id, created_at);

create table if not exists public.app_events (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  kind text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_app_events_id on public.app_events(id);

create table if not exists public.webhook_events (
  provider text not null,
  event_id text not null,
  type text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

-- ---------------------------------------------------------------------------
-- Isolated sandbox trading (not part of the real cash ledger)
-- ---------------------------------------------------------------------------
create table if not exists public.sandbox_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  cash_cents bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.sandbox_holdings (
  user_id uuid not null references public.profiles(id) on delete cascade,
  symbol text not null,
  units numeric not null default 0,
  cost_basis_cents bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, symbol)
);

create table if not exists public.sandbox_orders (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  symbol text not null,
  side text not null,
  amount_cents bigint not null,
  units numeric not null,
  price_cents bigint not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_sandbox_orders_user on public.sandbox_orders(user_id, created_at);

-- ---------------------------------------------------------------------------
-- Market data cache (CoinGecko). Timestamps are epoch milliseconds.
-- ---------------------------------------------------------------------------
create table if not exists public.market_cache (
  key text primary key,
  value jsonb not null,
  updated_at bigint not null,
  expires_at bigint not null
);

-- ---------------------------------------------------------------------------
-- Personal Account Administration (per-user, test data kept separate)
-- ---------------------------------------------------------------------------
create table if not exists public.simulated_transactions (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  type text not null default 'test_payment',
  amount_cents bigint not null,
  status text not null default 'pending',
  decline_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_simulated_transactions_user on public.simulated_transactions(user_id, created_at);

create table if not exists public.transaction_test_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  default_outcome text not null default 'accepted',
  decline_reason text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.portal_account_states (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  preview_state text not null default 'active',
  updated_at timestamptz not null default now()
);

create table if not exists public.test_wallet_balances (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  balance_cents bigint not null default 0,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Account id helper (used by triggers and wallet functions for new users).
-- Existing migrated accounts keep their original `acct:usr_...` ids; wallet
-- functions look up accounts by (user_id, type) so both id styles work.
-- ---------------------------------------------------------------------------
create or replace function public.acct_id(p_user uuid, p_type text)
returns text
language sql
immutable
as $$ select 'acct:' || p_user::text || ':' || p_type $$;

create or replace function public.user_acct(p_user uuid, p_type text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select id from public.accounts
   where user_id = p_user and type = 'user_' || p_type
   order by created_at asc
   limit 1
$$;

create or replace function public.cashtag_base(p_full_name text, p_email text)
returns text
language sql
immutable
as $$
  select case
    when length(base) >= 2 then base
    else 'user' || base
  end
  from (
    select left(coalesce(nullif(regexp_replace(coalesce(p_full_name, ''), '[^a-zA-Z0-9_]', '', 'g'), ''), split_part(coalesce(p_email, 'user'), '@', 1), 'user'), 16) as base
  ) s
$$;

create or replace function public.generate_cashtag(p_full_name text, p_email text, p_wanted text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_candidate text;
  i integer;
begin
  if p_wanted is not null and p_wanted ~ '^[a-z0-9_]{2,20}$' then
    if not exists (select 1 from public.profiles where cashtag = p_wanted) then
      return p_wanted;
    end if;
  end if;
  v_base := lower(public.cashtag_base(p_full_name, p_email));
  v_candidate := v_base;
  for i in 0..30 loop
    if i > 0 then
      v_candidate := left(v_base || (100 + floor(random() * 900)::int)::text, 20);
    end if;
    if v_candidate ~ '^[a-z0-9_]{2,20}$'
       and not exists (select 1 from public.profiles where cashtag = v_candidate) then
      return v_candidate;
    end if;
  end loop;
  return 'user' || substr(md5(gen_random_uuid()::text), 1, 6);
end
$$;

-- ---------------------------------------------------------------------------
-- Bootstrap rows for every new Supabase Auth user.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_tag text;
  v_email text;
begin
  v_email := lower(coalesce(new.email, ''));
  v_name := left(coalesce(nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''), split_part(v_email, '@', 1), 'User'), 60);
  v_tag := public.generate_cashtag(v_name, v_email, nullif(new.raw_user_meta_data ->> 'cashtag', ''));

  insert into public.profiles (id, email, full_name, cashtag)
  values (new.id, v_email, v_name, v_tag)
  on conflict (id) do nothing;

  insert into public.accounts (id, user_id, type, name) values
    (public.acct_id(new.id, 'cash'), new.id, 'user_cash', 'Cash balance'),
    (public.acct_id(new.id, 'hold'), new.id, 'user_hold', 'Reserved for withdrawals')
  on conflict (id) do nothing;

  insert into public.account_controls (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.preferences (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.sandbox_accounts (user_id, cash_cents) values (new.id, 100000) on conflict (user_id) do nothing;
  insert into public.transaction_test_settings (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.portal_account_states (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.notifications (id, user_id, kind, title, body)
  values ('ntf_' || replace(gen_random_uuid()::text, '-', ''), new.id, 'account', 'Welcome to Cash App', 'Your account is ready. Add money to start using your balance.');

  return new;
end
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Platform ledger accounts.
insert into public.accounts (id, user_id, type, name) values
  ('platform:clearing', null, 'clearing', 'Clearing account for money moving in and out through the payment provider'),
  ('platform:adjustments', null, 'adjustments', 'Administrative adjustments'),
  ('platform:revenue', null, 'revenue', 'Revenue and fees')
on conflict (id) do nothing;
