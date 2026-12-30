-- Row Level Security for every table exposed through the Supabase API.
-- Rules:
--  * Users can read their own private data and nothing else.
--  * Users can never write money, ledger rows, balances or role/status fields.
--    Only column-level self-service updates are allowed (profile fields,
--    notification read flag, own account controls and preferences).
--  * Financial writes happen through the server (service_role) and the atomic
--    wallet_* functions, which are not executable by anon/authenticated.
--  * Authorization uses auth.uid() and ownership checks. Role lives in
--    public.profiles.role (not editable auth metadata).

alter table public.profiles enable row level security;
alter table public.accounts enable row level security;
alter table public.ledger_transactions enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.deposits enable row level security;
alter table public.withdrawals enable row level security;
alter table public.withdrawal_events enable row level security;
alter table public.transfer_requests enable row level security;
alter table public.payment_methods enable row level security;
alter table public.card_profiles enable row level security;
alter table public.notifications enable row level security;
alter table public.account_controls enable row level security;
alter table public.preferences enable row level security;
alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
alter table public.admin_audit_logs enable row level security;
alter table public.security_events enable row level security;
alter table public.app_events enable row level security;
alter table public.webhook_events enable row level security;
alter table public.sandbox_accounts enable row level security;
alter table public.sandbox_holdings enable row level security;
alter table public.sandbox_orders enable row level security;
alter table public.market_cache enable row level security;
alter table public.simulated_transactions enable row level security;
alter table public.transaction_test_settings enable row level security;
alter table public.portal_account_states enable row level security;
alter table public.test_wallet_balances enable row level security;

-- profiles ----------------------------------------------------------------
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- accounts ----------------------------------------------------------------
drop policy if exists accounts_select_own on public.accounts;
create policy accounts_select_own on public.accounts
  for select to authenticated using (user_id = auth.uid());

-- ledger ------------------------------------------------------------------
drop policy if exists ledger_transactions_select_visible on public.ledger_transactions;
create policy ledger_transactions_select_visible on public.ledger_transactions
  for select to authenticated using (user_id = auth.uid() or public.tx_visible(id));

drop policy if exists ledger_entries_select_own on public.ledger_entries;
create policy ledger_entries_select_own on public.ledger_entries
  for select to authenticated using (public.owns_account(account_id));

-- deposits / withdrawals --------------------------------------------------
drop policy if exists deposits_select_own on public.deposits;
create policy deposits_select_own on public.deposits
  for select to authenticated using (user_id = auth.uid());

drop policy if exists withdrawals_select_own on public.withdrawals;
create policy withdrawals_select_own on public.withdrawals
  for select to authenticated using (user_id = auth.uid());

drop policy if exists withdrawal_events_select_own on public.withdrawal_events;
create policy withdrawal_events_select_own on public.withdrawal_events
  for select to authenticated using (public.withdrawal_visible(withdrawal_id));

-- payment requests --------------------------------------------------------
drop policy if exists transfer_requests_select_involved on public.transfer_requests;
create policy transfer_requests_select_involved on public.transfer_requests
  for select to authenticated using (requester_id = auth.uid() or payer_id = auth.uid());

-- payment methods / cards -------------------------------------------------
drop policy if exists payment_methods_select_own on public.payment_methods;
create policy payment_methods_select_own on public.payment_methods
  for select to authenticated using (user_id = auth.uid());

drop policy if exists card_profiles_select_own on public.card_profiles;
create policy card_profiles_select_own on public.card_profiles
  for select to authenticated using (user_id = auth.uid());

-- self-service settings ---------------------------------------------------
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications
  for select to authenticated using (user_id = auth.uid());
drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists account_controls_select_own on public.account_controls;
create policy account_controls_select_own on public.account_controls
  for select to authenticated using (user_id = auth.uid());
drop policy if exists account_controls_update_own on public.account_controls;
create policy account_controls_update_own on public.account_controls
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists preferences_select_own on public.preferences;
create policy preferences_select_own on public.preferences
  for select to authenticated using (user_id = auth.uid());
drop policy if exists preferences_update_own on public.preferences;
create policy preferences_update_own on public.preferences
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- support -----------------------------------------------------------------
drop policy if exists support_conversations_select_own on public.support_conversations;
create policy support_conversations_select_own on public.support_conversations
  for select to authenticated using (user_id = auth.uid());

drop policy if exists support_messages_select_own on public.support_messages;
create policy support_messages_select_own on public.support_messages
  for select to authenticated using (public.conversation_visible(conversation_id));

-- security log ------------------------------------------------------------
drop policy if exists security_events_select_own on public.security_events;
create policy security_events_select_own on public.security_events
  for select to authenticated using (user_id = auth.uid());

-- sandbox trading ---------------------------------------------------------
drop policy if exists sandbox_accounts_select_own on public.sandbox_accounts;
create policy sandbox_accounts_select_own on public.sandbox_accounts
  for select to authenticated using (user_id = auth.uid());
drop policy if exists sandbox_holdings_select_own on public.sandbox_holdings;
create policy sandbox_holdings_select_own on public.sandbox_holdings
  for select to authenticated using (user_id = auth.uid());
drop policy if exists sandbox_orders_select_own on public.sandbox_orders;
create policy sandbox_orders_select_own on public.sandbox_orders
  for select to authenticated using (user_id = auth.uid());

-- personal account administration ----------------------------------------
drop policy if exists simulated_transactions_select_own on public.simulated_transactions;
create policy simulated_transactions_select_own on public.simulated_transactions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists transaction_test_settings_select_own on public.transaction_test_settings;
create policy transaction_test_settings_select_own on public.transaction_test_settings
  for select to authenticated using (user_id = auth.uid());
drop policy if exists portal_account_states_select_own on public.portal_account_states;
create policy portal_account_states_select_own on public.portal_account_states
  for select to authenticated using (user_id = auth.uid());
drop policy if exists test_wallet_balances_select_own on public.test_wallet_balances;
create policy test_wallet_balances_select_own on public.test_wallet_balances
  for select to authenticated using (user_id = auth.uid());

-- Tables intentionally without user-facing policies (service role only):
-- admin_audit_logs, app_events, webhook_events, market_cache.

-- Public directory view: exposes only non-private profile fields to signed-in
-- users (used for contacts / recipient lookup). Direct reads of public.profiles
-- still return only the caller's own row.
create or replace view public.public_profiles as
  select id, full_name, cashtag, avatar_color
  from public.profiles
  where status = 'active';
alter view public.public_profiles set (security_invoker = false);

-- ---------------------------------------------------------------------------
-- Privileges: remove write access from anon/authenticated, allow narrow
-- self-service column updates only.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;

grant update (full_name, cashtag, phone, avatar_color, avatar_url, updated_at) on public.profiles to authenticated;
grant update (read) on public.notifications to authenticated;
grant update (locked, lock_reason, outgoing_enabled, incoming_enabled, card_frozen, updated_at) on public.account_controls to authenticated;
grant update (push_notifications, face_id, online_payments, contactless, round_ups, privacy_public_profile, updated_at) on public.preferences to authenticated;

revoke all on public.public_profiles from anon;
grant select on public.public_profiles to authenticated;

revoke all on all sequences in schema public from anon, authenticated;

grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Ownership helper functions are needed by RLS policies.
grant execute on function public.owns_account(text) to authenticated, service_role;
grant execute on function public.tx_visible(text) to authenticated, service_role;
grant execute on function public.withdrawal_visible(text) to authenticated, service_role;
grant execute on function public.conversation_visible(text) to authenticated, service_role;

-- Read helpers and internal functions: server (service_role) only.
revoke all on function public.wallet_balance(uuid) from public, anon, authenticated;
revoke all on function public.wallet_list_transactions(uuid) from public, anon, authenticated;
revoke all on function public.withdrawal_list(uuid) from public, anon, authenticated;
revoke all on function public.withdrawal_json(text) from public, anon, authenticated;
revoke all on function public.user_acct(uuid, text) from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.generate_cashtag(text, text, text) from public, anon, authenticated;
grant execute on function public.wallet_balance(uuid) to service_role;
grant execute on function public.wallet_list_transactions(uuid) to service_role;
grant execute on function public.withdrawal_list(uuid) to service_role;
grant execute on function public.withdrawal_json(text) to service_role;
grant execute on function public.user_acct(uuid, text) to service_role;
