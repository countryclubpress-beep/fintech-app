-- Read helpers for the platform support admin dashboard (/admin).
-- These are service_role only. The worker verifies that the signed-in admin's
-- profile has role = 'admin' before calling them.

create or replace function public.admin_overview()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'activeUsers', (select count(*) from public.profiles where status = 'active' and role = 'user'),
    'suspendedUsers', (select count(*) from public.profiles where status = 'suspended'),
    'pendingDeposits', jsonb_build_object(
      'count', (select count(*) from public.deposits where status = 'pending'),
      'amountCents', coalesce((select sum(amount_cents) from public.deposits where status = 'pending'), 0)
    ),
    'activeWithdrawals', jsonb_build_object(
      'count', (select count(*) from public.withdrawals where status in ('pending', 'processing')),
      'amountCents', coalesce((select sum(amount_cents) from public.withdrawals where status in ('pending', 'processing')), 0)
    ),
    'supportUnread', (select count(*) from public.support_messages where sender_type = 'user' and read_by_admin = false),
    'ledgerTransactions', (select count(*) from public.ledger_transactions where status = 'posted'),
    'provider', jsonb_build_object('stripe', false)
  )
$$;

create or replace function public.admin_list_users(p_query text default '')
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id,
    'email', u.email,
    'role', u.role,
    'status', u.status,
    'fullName', u.full_name,
    'cashtag', u.cashtag,
    'createdAt', u.created_at,
    'lastLoginAt', u.last_login_at,
    'availableCents', coalesce((
      select sum(e.amount_cents)
      from public.ledger_entries e
      join public.ledger_transactions t on t.id = e.transaction_id
      join public.accounts a on a.id = e.account_id
      where a.user_id = u.id and a.type = 'user_cash' and t.status = 'posted'
    ), 0),
    'locked', coalesce(c.locked, false),
    'outgoingEnabled', coalesce(c.outgoing_enabled, true),
    'incomingEnabled', coalesce(c.incoming_enabled, true),
    'cardFrozen', coalesce(c.card_frozen, false)
  ) order by u.created_at desc), '[]'::jsonb)
  from (
    select p.*
    from public.profiles p
    where coalesce(p_query, '') = ''
       or p.email ilike '%' || p_query || '%'
       or p.full_name ilike '%' || p_query || '%'
       or p.cashtag ilike '%' || p_query || '%'
       or p.id::text ilike '%' || p_query || '%'
    order by p.created_at desc
    limit 200
  ) u
  left join public.account_controls c on c.user_id = u.id
$$;

create or replace function public.admin_user_ledger(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'kind', t.kind,
    'status', t.status,
    'reference', t.reference,
    'description', coalesce(t.description, ''),
    'createdAt', t.created_at,
    'userCents', coalesce((
      select sum(e.amount_cents)
      from public.ledger_entries e
      join public.accounts a on a.id = e.account_id
      where e.transaction_id = t.id and a.user_id = p_user
    ), 0)
  ) order by t.created_at desc), '[]'::jsonb)
  from (
    select tx.*
    from public.ledger_transactions tx
    where tx.user_id = p_user
       or exists (
         select 1 from public.ledger_entries e
         join public.accounts a on a.id = e.account_id
         where e.transaction_id = tx.id and a.user_id = p_user
       )
    order by tx.created_at desc
    limit 100
  ) t
$$;

create or replace function public.admin_transactions(
  p_query text default '',
  p_kind text default '',
  p_status text default ''
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'userId', t.user_id,
    'email', coalesce(p.email, ''),
    'fullName', coalesce(p.full_name, ''),
    'cashtag', coalesce(p.cashtag, ''),
    'kind', t.kind,
    'status', t.status,
    'reference', t.reference,
    'description', coalesce(t.description, ''),
    'metadata', t.metadata,
    'amountCents', coalesce((
      select sum(e.amount_cents)
      from public.ledger_entries e
      join public.accounts a on a.id = e.account_id
      where e.transaction_id = t.id and a.user_id = t.user_id
    ), 0),
    'createdAt', t.created_at
  ) order by t.created_at desc), '[]'::jsonb)
  from (
    select tx.*
    from public.ledger_transactions tx
    left join public.profiles pr on pr.id = tx.user_id
    where (coalesce(p_query, '') = ''
           or tx.reference ilike '%' || p_query || '%'
           or pr.full_name ilike '%' || p_query || '%'
           or pr.cashtag ilike '%' || p_query || '%'
           or pr.email ilike '%' || p_query || '%'
           or tx.id ilike '%' || p_query || '%')
      and (coalesce(p_kind, '') = '' or tx.kind = p_kind)
      and (coalesce(p_status, '') = '' or tx.status = p_status)
    order by tx.created_at desc
    limit 200
  ) t
  left join public.profiles p on p.id = t.user_id
$$;

revoke all on function public.admin_overview() from public, anon, authenticated;
revoke all on function public.admin_list_users(text) from public, anon, authenticated;
revoke all on function public.admin_user_ledger(uuid) from public, anon, authenticated;
revoke all on function public.admin_transactions(text, text, text) from public, anon, authenticated;
grant execute on function public.admin_overview() to service_role;
grant execute on function public.admin_list_users(text) to service_role;
grant execute on function public.admin_user_ledger(uuid) to service_role;
grant execute on function public.admin_transactions(text, text, text) to service_role;
