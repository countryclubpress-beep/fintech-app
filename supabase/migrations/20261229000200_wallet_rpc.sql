-- Wallet and ledger operations for Supabase.
-- These functions run atomically inside one database transaction. They are
-- SECURITY DEFINER with a locked search_path and EXECUTE is granted ONLY to
-- service_role (see the revoke/grant block at the end). The server verifies the
-- caller's Supabase Auth token and passes the trusted user id as p_user.
-- Authenticated clients cannot call them directly and cannot write to ledger
-- tables (see RLS migration).

create or replace function public.wallet_error(p_status integer, p_code text, p_message text)
returns jsonb
language sql
immutable
as $$ select jsonb_build_object('ok', false, 'status', p_status, 'code', p_code, 'error', p_message) $$;

create or replace function public.money_text(p_cents bigint)
returns text
language sql
immutable
as $$ select '$' || to_char(p_cents / 100.0, 'FM999999999990.00') $$;

-- ---------------------------------------------------------------------------
-- Read helpers (used by the server and RLS ownership checks)
-- ---------------------------------------------------------------------------
create or replace function public.owns_account(p_account_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.accounts a
    where a.id = p_account_id and a.user_id = auth.uid()
  )
$$;

create or replace function public.tx_visible(p_tx_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.ledger_transactions t
    where t.id = p_tx_id
      and (
        t.user_id = auth.uid()
        or exists (
          select 1 from public.ledger_entries e
          join public.accounts a on a.id = e.account_id
          where e.transaction_id = t.id and a.user_id = auth.uid()
        )
      )
  )
$$;

create or replace function public.withdrawal_visible(p_withdrawal_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.withdrawals w
    where w.id = p_withdrawal_id and w.user_id = auth.uid()
  )
$$;

create or replace function public.conversation_visible(p_conversation_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.support_conversations c
    where c.id = p_conversation_id and c.user_id = auth.uid()
  )
$$;

create or replace function public.withdrawal_json(p_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', w.id,
    'reference', w.reference,
    'amountCents', w.amount_cents,
    'status', w.status,
    'destinationLabel', w.destination_label,
    'paymentMethodId', w.payment_method_id,
    'provider', w.provider,
    'providerRef', w.provider_ref,
    'failureReason', w.failure_reason,
    'ledgerTxId', w.ledger_tx_id,
    'createdAt', w.created_at,
    'updatedAt', w.updated_at,
    'completedAt', w.completed_at,
    'reversedAt', w.reversed_at,
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('at', ev.created_at, 'status', ev.status, 'message', ev.message) order by ev.id)
      from public.withdrawal_events ev where ev.withdrawal_id = w.id
    ), '[]'::jsonb)
  )
  from public.withdrawals w
  where w.id = p_id
$$;

create or replace function public.wallet_balance(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'availableCents', coalesce((
      select sum(e.amount_cents)
      from public.ledger_entries e
      join public.ledger_transactions t on t.id = e.transaction_id
      join public.accounts a on a.id = e.account_id
      where a.user_id = p_user and a.type = 'user_cash' and t.status = 'posted'
    ), 0),
    'holdCents', coalesce((
      select sum(e.amount_cents)
      from public.ledger_entries e
      join public.accounts a on a.id = e.account_id
      where a.user_id = p_user and a.type = 'user_hold'
    ), 0),
    'pendingCents', coalesce((
      select sum(d.amount_cents) from public.deposits d
      where d.user_id = p_user and d.status = 'pending'
    ), 0),
    'sandboxCashCents', coalesce((
      select s.cash_cents from public.sandbox_accounts s where s.user_id = p_user
    ), 0)
  )
$$;

create or replace function public.wallet_list_transactions(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'kind', x.kind,
    'amountCents', x.amount_cents,
    'reference', x.reference,
    'description', coalesce(x.description, ''),
    'metadata', x.metadata,
    'createdAt', x.created_at,
    'status', x.status
  ) order by x.created_at desc, x.id desc), '[]'::jsonb)
  from (
    select t.id, t.kind, t.reference, t.description, t.metadata, t.created_at, t.status,
           sum(e.amount_cents) as amount_cents
    from public.ledger_transactions t
    join public.ledger_entries e on e.transaction_id = t.id
    join public.accounts a on a.id = e.account_id and a.user_id = p_user
    where t.status = 'posted'
      and t.kind not in ('withdrawal_hold', 'withdrawal_release')
    group by t.id
    order by t.created_at desc, t.id desc
    limit 300
  ) x
$$;

create or replace function public.withdrawal_list(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(public.withdrawal_json(w.id) order by w.created_at desc), '[]'::jsonb)
  from (
    select w.id, w.created_at from public.withdrawals w
    where w.user_id = p_user
    order by w.created_at desc
    limit 100
  ) w
$$;

-- ---------------------------------------------------------------------------
-- Internal transfer (double entry, atomic, idempotent)
-- ---------------------------------------------------------------------------
create or replace function public.wallet_transfer(
  p_sender uuid,
  p_to_cashtag text,
  p_amount_cents bigint,
  p_note text default '',
  p_idempotency_key text default null,
  p_request_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tag text := lower(regexp_replace(trim(coalesce(p_to_cashtag, '')), '^\$', ''));
  v_note text := left(coalesce(p_note, ''), 200);
  v_sender public.profiles;
  v_recipient public.profiles;
  v_sc public.account_controls;
  v_rc public.account_controls;
  v_key text;
  v_existing public.ledger_transactions;
  v_balance bigint;
  v_cash_from text;
  v_cash_to text;
  v_tx_id text;
  v_ref text;
  v_now timestamptz := now();
  v_meta jsonb;
begin
  if v_tag !~ '^[a-z0-9_]{2,20}$' then
    return public.wallet_error(400, 'invalid_cashtag', 'Enter a valid $Cashtag.');
  end if;

  select * into v_sender from public.profiles where id = p_sender;
  if not found then
    return public.wallet_error(401, 'unauthenticated', 'Sign in to continue.');
  end if;

  select * into v_recipient from public.profiles where cashtag = v_tag;
  if not found then
    return public.wallet_error(404, 'recipient_not_found', 'No account was found for $' || v_tag || '.');
  end if;
  if v_recipient.id = p_sender then
    return public.wallet_error(400, 'self_transfer', 'You cannot send money to yourself.');
  end if;

  select * into v_sc from public.account_controls where user_id = p_sender;
  if v_sender.status <> 'active' then
    return public.wallet_error(403, 'account_inactive', 'This account is not active. Contact support.');
  end if;
  if coalesce(v_sc.locked, false) then
    return public.wallet_error(403, 'account_locked', 'Your account is locked. Unlock it to send money.');
  end if;
  if not coalesce(v_sc.outgoing_enabled, true) then
    return public.wallet_error(403, 'outgoing_disabled', 'Outgoing transfers are turned off in your account controls.');
  end if;

  select * into v_rc from public.account_controls where user_id = v_recipient.id;
  if v_recipient.status <> 'active' then
    return public.wallet_error(403, 'recipient_inactive', '$' || v_tag || ' cannot receive money right now.');
  end if;
  if coalesce(v_rc.locked, false) or not coalesce(v_rc.incoming_enabled, true) then
    return public.wallet_error(403, 'recipient_incoming_disabled', '$' || v_tag || ' cannot receive money right now.');
  end if;

  if p_idempotency_key is not null and p_idempotency_key <> '' then
    v_key := p_sender::text || ':' || left(p_idempotency_key, 120);
    select * into v_existing from public.ledger_transactions where idempotency_key = v_key;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'transactionId', v_existing.id, 'reference', v_existing.reference);
    end if;
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 then
    return public.wallet_error(400, 'invalid_amount', 'Enter an amount greater than $0.00.');
  end if;
  if p_amount_cents > 5000000 then
    return public.wallet_error(400, 'amount_too_large', 'This amount is above the single transfer limit.');
  end if;

  -- Serialize balance checks for this sender.
  perform pg_advisory_xact_lock(hashtext('user_cash:' || p_sender::text));

  v_cash_from := public.user_acct(p_sender, 'cash');
  v_cash_to := public.user_acct(v_recipient.id, 'cash');
  if v_cash_from is null or v_cash_to is null then
    return public.wallet_error(500, 'account_missing', 'The account ledger is not ready. Try again.');
  end if;

  select coalesce(sum(e.amount_cents), 0) into v_balance
  from public.ledger_entries e
  join public.ledger_transactions t on t.id = e.transaction_id
  where e.account_id = v_cash_from and t.status = 'posted';

  if v_balance < p_amount_cents then
    return public.wallet_error(400, 'insufficient_funds', 'Not enough cash. You have ' || public.money_text(v_balance) || '.');
  end if;

  v_tx_id := 'ltx_' || replace(gen_random_uuid()::text, '-', '');
  v_ref := 'TR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  v_meta := jsonb_build_object(
    'from_user_id', p_sender,
    'from_tag', v_sender.cashtag,
    'from_name', v_sender.full_name,
    'to_user_id', v_recipient.id,
    'to_tag', v_recipient.cashtag,
    'to_name', v_recipient.full_name,
    'note', v_note
  );

  begin
    insert into public.ledger_transactions
      (id, user_id, kind, status, reference, description, metadata, idempotency_key, created_at)
    values
      (v_tx_id, p_sender, 'transfer', 'posted', v_ref, v_note, v_meta, v_key, v_now);
  exception when unique_violation then
    select * into v_existing from public.ledger_transactions where idempotency_key = v_key;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'transactionId', v_existing.id, 'reference', v_existing.reference);
    end if;
    raise;
  end;

  insert into public.ledger_entries (transaction_id, account_id, amount_cents, created_at) values
    (v_tx_id, v_cash_from, -p_amount_cents, v_now),
    (v_tx_id, v_cash_to, p_amount_cents, v_now);

  if p_request_id is not null then
    update public.transfer_requests
       set status = 'paid', ledger_tx_id = v_tx_id, updated_at = v_now
     where id = p_request_id
       and payer_id = p_sender
       and requester_id = v_recipient.id
       and status = 'pending';
  end if;

  insert into public.notifications (id, user_id, kind, title, body, created_at)
  values (
    'ntf_' || replace(gen_random_uuid()::text, '-', ''),
    v_recipient.id,
    'request',
    'You received ' || public.money_text(p_amount_cents),
    v_sender.full_name || ' ($' || v_sender.cashtag || ') sent you money.' || case when v_note <> '' then ' Note: ' || v_note else '' end,
    v_now
  );

  if p_request_id is not null then
    insert into public.notifications (id, user_id, kind, title, body, created_at)
    select 'ntf_' || replace(gen_random_uuid()::text, '-', ''), v_recipient.id, 'request',
           'Request paid',
           v_sender.full_name || ' paid your request of ' || public.money_text(p_amount_cents) || '.',
           v_now
     where exists (select 1 from public.transfer_requests r where r.id = p_request_id and r.ledger_tx_id = v_tx_id);
  end if;

  insert into public.app_events (user_id, kind, created_at) values
    (v_recipient.id, 'transfer', v_now),
    (p_sender, 'transfer', v_now);

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'transactionId', v_tx_id,
    'reference', v_ref,
    'amountCents', p_amount_cents,
    'to', jsonb_build_object('id', v_recipient.id, 'name', v_recipient.full_name, 'cashtag', v_recipient.cashtag),
    'createdAt', v_now
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Internal test credit (Add Money without an external payment provider).
-- Clearly recorded as a test_credit / simulated deposit.
-- ---------------------------------------------------------------------------
create or replace function public.wallet_test_credit(
  p_user uuid,
  p_amount_cents bigint,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_controls public.account_controls;
  v_key text;
  v_existing public.ledger_transactions;
  v_cash text;
  v_tx_id text;
  v_ref text;
  v_sim_id text;
  v_now timestamptz := now();
begin
  select * into v_profile from public.profiles where id = p_user;
  if not found then
    return public.wallet_error(401, 'unauthenticated', 'Sign in to continue.');
  end if;
  select * into v_controls from public.account_controls where user_id = p_user;
  if v_profile.status <> 'active' then
    return public.wallet_error(403, 'account_inactive', 'This account is not active. Contact support.');
  end if;
  if coalesce(v_controls.locked, false) then
    return public.wallet_error(403, 'account_locked', 'Your account is locked. Unlock it to add test money.');
  end if;
  if p_amount_cents is null or p_amount_cents < 1 then
    return public.wallet_error(400, 'invalid_amount', 'Enter a test credit between $0.01 and $50,000.00.');
  end if;
  if p_amount_cents > 5000000 then
    return public.wallet_error(400, 'invalid_amount', 'Enter a test credit between $0.01 and $50,000.00.');
  end if;

  if p_idempotency_key is not null and p_idempotency_key <> '' then
    v_key := p_user::text || ':' || left(p_idempotency_key, 120);
    select * into v_existing from public.ledger_transactions where idempotency_key = v_key;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'transactionId', v_existing.id);
    end if;
  end if;

  v_cash := public.user_acct(p_user, 'cash');
  if v_cash is null then
    return public.wallet_error(500, 'account_missing', 'The account ledger is not ready. Try again.');
  end if;

  v_tx_id := 'ltx_' || replace(gen_random_uuid()::text, '-', '');
  v_ref := 'TC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  v_sim_id := 'simtx_' || replace(gen_random_uuid()::text, '-', '');

  begin
    insert into public.ledger_transactions
      (id, user_id, kind, status, reference, description, metadata, idempotency_key, created_at)
    values
      (v_tx_id, p_user, 'test_credit', 'posted', v_ref, 'Money added',
       jsonb_build_object('test', true, 'amountCents', p_amount_cents), v_key, v_now);
  exception when unique_violation then
    select * into v_existing from public.ledger_transactions where idempotency_key = v_key;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'transactionId', v_existing.id);
    end if;
    raise;
  end;

  insert into public.ledger_entries (transaction_id, account_id, amount_cents, created_at) values
    (v_tx_id, v_cash, p_amount_cents, v_now),
    (v_tx_id, 'platform:clearing', -p_amount_cents, v_now);

  insert into public.test_wallet_balances (user_id, balance_cents, updated_at)
  values (p_user, p_amount_cents, v_now)
  on conflict (user_id) do update
    set balance_cents = public.test_wallet_balances.balance_cents + excluded.balance_cents,
        updated_at = excluded.updated_at;

  insert into public.simulated_transactions
    (id, user_id, title, type, amount_cents, status, decline_reason, created_at, updated_at)
  values (v_sim_id, p_user, 'Money added', 'test_deposit', p_amount_cents, 'completed', null, v_now, v_now);

  insert into public.notifications (id, user_id, kind, title, body, created_at)
  values (
    'ntf_' || replace(gen_random_uuid()::text, '-', ''),
    p_user, 'deposit', 'Money added',
    public.money_text(p_amount_cents) || ' was added to your demo wallet. This is simulated money, not a real bank deposit.',
    v_now
  );

  insert into public.security_events (id, user_id, kind, detail, ip, created_at)
  values ('sec_' || replace(gen_random_uuid()::text, '-', ''), p_user, 'test_credit_added',
          v_ref || ' ' || public.money_text(p_amount_cents), null, v_now);

  insert into public.app_events (user_id, kind, created_at) values (p_user, 'test_credit', v_now);

  return jsonb_build_object('ok', true, 'duplicate', false, 'transactionId', v_tx_id,
                            'reference', v_ref, 'amountCents', p_amount_cents);
end
$$;

-- ---------------------------------------------------------------------------
-- Internal withdrawal request (no external payout provider connected).
-- Reserves funds from user_cash to user_hold; can be cancelled to release them.
-- ---------------------------------------------------------------------------
create or replace function public.wallet_withdrawal_request(
  p_user uuid,
  p_amount_cents bigint,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_controls public.account_controls;
  v_key text;
  v_existing public.withdrawals;
  v_cash text;
  v_hold text;
  v_balance bigint;
  v_wd_id text;
  v_ref text;
  v_tx_id text;
  v_now timestamptz := now();
begin
  select * into v_profile from public.profiles where id = p_user;
  if not found then
    return public.wallet_error(401, 'unauthenticated', 'Sign in to continue.');
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 then
    return public.wallet_error(400, 'invalid_amount', 'Enter a withdrawal amount greater than $0.00.');
  end if;
  if p_amount_cents > 5000000 then
    return public.wallet_error(400, 'amount_too_large', 'This amount is above the single withdrawal limit.');
  end if;

  v_key := nullif(left(coalesce(p_idempotency_key, ''), 120), '');
  if v_key is not null then
    select * into v_existing from public.withdrawals where user_id = p_user and idempotency_key = v_key;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'withdrawal', public.withdrawal_json(v_existing.id));
    end if;
  end if;

  select * into v_controls from public.account_controls where user_id = p_user;
  if v_profile.status <> 'active' then
    return public.wallet_error(403, 'account_inactive', 'This account is not active. Contact support.');
  end if;
  if coalesce(v_controls.locked, false) then
    return public.wallet_error(403, 'account_locked', 'Your account is locked. Unlock it to withdraw money.');
  end if;
  if not coalesce(v_controls.outgoing_enabled, true) then
    return public.wallet_error(403, 'outgoing_disabled', 'Outgoing transfers are turned off in your account controls.');
  end if;

  perform pg_advisory_xact_lock(hashtext('user_cash:' || p_user::text));

  v_cash := public.user_acct(p_user, 'cash');
  v_hold := public.user_acct(p_user, 'hold');
  if v_cash is null or v_hold is null then
    return public.wallet_error(500, 'account_missing', 'The account ledger is not ready. Try again.');
  end if;

  select coalesce(sum(e.amount_cents), 0) into v_balance
  from public.ledger_entries e
  join public.ledger_transactions t on t.id = e.transaction_id
  where e.account_id = v_cash and t.status = 'posted';

  if v_balance < p_amount_cents then
    return public.wallet_error(400, 'insufficient_funds', 'Not enough cash. You have ' || public.money_text(v_balance) || '.');
  end if;

  v_wd_id := 'wd_' || replace(gen_random_uuid()::text, '-', '');
  v_ref := 'WR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  v_tx_id := 'ltx_' || replace(gen_random_uuid()::text, '-', '');

  begin
    insert into public.withdrawals
      (id, user_id, amount_cents, reference, status, destination_label, payment_method_id, provider, idempotency_key, ledger_tx_id, created_at, updated_at)
    values
      (v_wd_id, p_user, p_amount_cents, v_ref, 'pending', 'Internal withdrawal request', null, 'internal_request', v_key, v_tx_id, v_now, v_now);
  exception when unique_violation then
    select * into v_existing from public.withdrawals where user_id = p_user and idempotency_key = v_key;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'withdrawal', public.withdrawal_json(v_existing.id));
    end if;
    raise;
  end;

  insert into public.ledger_transactions
    (id, user_id, kind, status, reference, description, metadata, created_at)
  values
    (v_tx_id, p_user, 'withdrawal_hold', 'posted', 'wd-hold:' || v_wd_id,
     'Funds reserved for internal withdrawal request',
     jsonb_build_object('withdrawal_id', v_wd_id, 'internal_request', true), v_now);

  insert into public.ledger_entries (transaction_id, account_id, amount_cents, created_at) values
    (v_tx_id, v_cash, -p_amount_cents, v_now),
    (v_tx_id, v_hold, p_amount_cents, v_now);

  insert into public.withdrawal_events (withdrawal_id, status, message, created_at)
  values (v_wd_id, 'pending', 'Withdrawal request submitted. Funds are reserved pending review. No external bank transfer has been sent.', v_now);

  insert into public.security_events (id, user_id, kind, detail, ip, created_at)
  values ('sec_' || replace(gen_random_uuid()::text, '-', ''), p_user, 'withdrawal_requested',
          v_ref || ' ' || public.money_text(p_amount_cents), null, v_now);

  insert into public.app_events (user_id, kind, created_at) values (p_user, 'withdrawal', v_now);

  return jsonb_build_object('ok', true, 'duplicate', false, 'withdrawal', public.withdrawal_json(v_wd_id));
end
$$;

-- ---------------------------------------------------------------------------
-- Cancel an internal withdrawal request and release the hold atomically.
-- ---------------------------------------------------------------------------
create or replace function public.wallet_cancel_withdrawal(p_user uuid, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_w public.withdrawals;
  v_cash text;
  v_hold text;
  v_tx_id text;
  v_ref text;
  v_now timestamptz := now();
begin
  select * into v_w from public.withdrawals where id = p_id and user_id = p_user for update;
  if not found then
    return public.wallet_error(404, 'not_found', 'Withdrawal request not found.');
  end if;
  if v_w.provider <> 'internal_request' then
    return public.wallet_error(400, 'not_cancellable', 'Only internal withdrawal requests can be cancelled here.');
  end if;
  if v_w.status <> 'pending' then
    return public.wallet_error(409, 'not_pending', 'This withdrawal request is no longer pending.');
  end if;

  v_cash := public.user_acct(p_user, 'cash');
  v_hold := public.user_acct(p_user, 'hold');
  v_tx_id := 'ltx_' || replace(gen_random_uuid()::text, '-', '');
  v_ref := 'wd-cancel:' || v_w.id;

  update public.withdrawals
     set status = 'cancelled', failure_reason = 'Cancelled by user', updated_at = v_now
   where id = v_w.id and status = 'pending';

  insert into public.ledger_transactions
    (id, user_id, kind, status, reference, description, metadata, created_at)
  values
    (v_tx_id, p_user, 'withdrawal_release', 'posted', v_ref,
     'Withdrawal request cancelled, funds released',
     jsonb_build_object('withdrawal_id', v_w.id, 'internal_request', true), v_now);

  insert into public.ledger_entries (transaction_id, account_id, amount_cents, created_at) values
    (v_tx_id, v_hold, -v_w.amount_cents, v_now),
    (v_tx_id, v_cash, v_w.amount_cents, v_now);

  insert into public.withdrawal_events (withdrawal_id, status, message, created_at)
  values (v_w.id, 'cancelled', 'Withdrawal request cancelled. Funds returned to your available balance.', v_now);

  insert into public.notifications (id, user_id, kind, title, body, created_at)
  values (
    'ntf_' || replace(gen_random_uuid()::text, '-', ''),
    p_user, 'withdrawal', 'Withdrawal request cancelled',
    'Your internal withdrawal request for ' || public.money_text(v_w.amount_cents) || ' was cancelled. The funds are back in your available balance.',
    v_now
  );

  insert into public.security_events (id, user_id, kind, detail, ip, created_at)
  values ('sec_' || replace(gen_random_uuid()::text, '-', ''), p_user, 'withdrawal_cancelled',
          v_w.reference || ' ' || public.money_text(v_w.amount_cents), null, v_now);

  insert into public.app_events (user_id, kind, created_at) values (p_user, 'withdrawal', v_now);

  return jsonb_build_object('ok', true, 'withdrawal', public.withdrawal_json(v_w.id));
end
$$;

-- ---------------------------------------------------------------------------
-- Sandbox trading (isolated play balance, never touches the real cash ledger)
-- ---------------------------------------------------------------------------
create or replace function public.wallet_sandbox_trade(
  p_user uuid,
  p_symbol text,
  p_side text,
  p_amount_cents bigint,
  p_price_cents bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cash bigint;
  v_units numeric;
  v_basis bigint;
  v_units_sold numeric;
  v_value bigint;
  v_max bigint;
  v_sell_all boolean;
  v_new_units numeric;
  v_new_basis bigint;
  v_order_id text;
  v_now timestamptz := now();
begin
  if p_side not in ('buy', 'sell') then
    return public.wallet_error(400, 'invalid_side', 'Choose buy or sell.');
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then
    return public.wallet_error(400, 'invalid_amount', 'Enter an amount greater than $0.00.');
  end if;
  if p_price_cents is null or p_price_cents <= 0 then
    return public.wallet_error(503, 'market_unavailable', 'The market price is not available right now. Try again shortly.');
  end if;

  insert into public.sandbox_accounts (user_id, cash_cents) values (p_user, 0)
  on conflict (user_id) do nothing;
  select cash_cents into v_cash from public.sandbox_accounts where user_id = p_user for update;

  v_order_id := 'sbo_' || replace(gen_random_uuid()::text, '-', '');

  if p_side = 'buy' then
    if v_cash < p_amount_cents then
      return public.wallet_error(400, 'insufficient_sandbox_cash', 'Not enough sandbox cash for this order.');
    end if;
    v_units := p_amount_cents::numeric / p_price_cents::numeric;
    update public.sandbox_accounts
       set cash_cents = cash_cents - p_amount_cents, updated_at = v_now
     where user_id = p_user;
    insert into public.sandbox_holdings (user_id, symbol, units, cost_basis_cents, updated_at)
    values (p_user, p_symbol, v_units, p_amount_cents, v_now)
    on conflict (user_id, symbol) do update
      set units = public.sandbox_holdings.units + excluded.units,
          cost_basis_cents = public.sandbox_holdings.cost_basis_cents + excluded.cost_basis_cents,
          updated_at = excluded.updated_at;
    insert into public.sandbox_orders (id, user_id, symbol, side, amount_cents, units, price_cents, created_at)
    values (v_order_id, p_user, p_symbol, 'buy', p_amount_cents, v_units, p_price_cents, v_now);
    insert into public.app_events (user_id, kind, created_at) values (p_user, 'sandbox', v_now);
    return jsonb_build_object('ok', true, 'side', 'buy', 'symbol', p_symbol, 'amountCents', p_amount_cents,
                              'units', v_units::double precision, 'priceCents', p_price_cents, 'sandbox', true);
  end if;

  select units, cost_basis_cents into v_units, v_basis
  from public.sandbox_holdings
  where user_id = p_user and symbol = p_symbol
  for update;
  if not found or v_units <= 0 then
    return public.wallet_error(400, 'no_holding', 'You do not hold this asset in the sandbox.');
  end if;

  v_max := floor(v_units * p_price_cents + 0.000001)::bigint;
  v_sell_all := p_amount_cents >= v_max - 1;
  v_value := case when v_sell_all then v_max else p_amount_cents end;
  v_units_sold := case when v_sell_all then v_units else p_amount_cents::numeric / p_price_cents::numeric end;
  if v_units_sold <= 0 or v_value <= 0 then
    return public.wallet_error(400, 'invalid_amount', 'Enter an amount to sell.');
  end if;

  v_new_units := case when v_sell_all then 0 else v_units - v_units_sold end;
  v_new_basis := case when v_sell_all then 0 else round(v_basis * (1 - v_units_sold / v_units))::bigint end;

  update public.sandbox_holdings
     set units = v_new_units, cost_basis_cents = v_new_basis, updated_at = v_now
   where user_id = p_user and symbol = p_symbol;
  update public.sandbox_accounts
     set cash_cents = cash_cents + v_value, updated_at = v_now
   where user_id = p_user;
  insert into public.sandbox_orders (id, user_id, symbol, side, amount_cents, units, price_cents, created_at)
  values (v_order_id, p_user, p_symbol, 'sell', v_value, v_units_sold, p_price_cents, v_now);
  insert into public.app_events (user_id, kind, created_at) values (p_user, 'sandbox', v_now);

  return jsonb_build_object('ok', true, 'side', 'sell', 'symbol', p_symbol, 'amountCents', v_value,
                            'units', v_units_sold::double precision, 'priceCents', p_price_cents, 'sandbox', true);
end
$$;

-- ---------------------------------------------------------------------------
-- Admin ledger adjustment (service role only; admin role checked in database)
-- ---------------------------------------------------------------------------
create or replace function public.wallet_admin_adjustment(
  p_admin uuid,
  p_user uuid,
  p_amount_cents bigint,
  p_reason text,
  p_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin public.profiles;
  v_target public.profiles;
  v_reason text := left(coalesce(p_reason, ''), 300);
  v_reference text := left(coalesce(p_reference, ''), 60);
  v_cash text;
  v_balance bigint;
  v_tx_id text;
  v_abs bigint := abs(p_amount_cents);
  v_now timestamptz := now();
begin
  select * into v_admin from public.profiles where id = p_admin;
  if not found or v_admin.role <> 'admin' or v_admin.status <> 'active' then
    return public.wallet_error(403, 'forbidden', 'Administrator access is required.');
  end if;
  select * into v_target from public.profiles where id = p_user;
  if not found then
    return public.wallet_error(404, 'not_found', 'User not found.');
  end if;
  if p_amount_cents is null or p_amount_cents = 0 then
    return public.wallet_error(400, 'invalid_amount', 'Enter a non-zero adjustment amount.');
  end if;
  if length(v_reason) < 3 then
    return public.wallet_error(400, 'reason_required', 'Enter a reason for this adjustment.');
  end if;
  if v_reference !~ '^[A-Za-z0-9:_-]{4,60}$' then
    return public.wallet_error(400, 'invalid_reference', 'Enter a unique reference (4-60 letters, numbers, : _ -).');
  end if;
  if exists (select 1 from public.ledger_transactions where reference = v_reference) then
    return public.wallet_error(409, 'reference_exists', 'That reference was already used.');
  end if;

  perform pg_advisory_xact_lock(hashtext('user_cash:' || p_user::text));
  v_cash := public.user_acct(p_user, 'cash');

  if p_amount_cents < 0 then
    select coalesce(sum(e.amount_cents), 0) into v_balance
    from public.ledger_entries e
    join public.ledger_transactions t on t.id = e.transaction_id
    where e.account_id = v_cash and t.status = 'posted';
    if v_balance < v_abs then
      return public.wallet_error(400, 'insufficient_funds', 'The user does not have enough available cash for this debit.');
    end if;
  end if;

  v_tx_id := 'ltx_' || replace(gen_random_uuid()::text, '-', '');
  insert into public.ledger_transactions
    (id, user_id, kind, status, reference, description, metadata, created_by, created_at)
  values
    (v_tx_id, p_user, 'adjustment', 'posted', v_reference, v_reason,
     jsonb_build_object('reason', v_reason, 'reference', v_reference, 'admin_id', p_admin, 'admin_email', v_admin.email),
     p_admin, v_now);

  insert into public.ledger_entries (transaction_id, account_id, amount_cents, created_at) values
    (v_tx_id, v_cash, p_amount_cents, v_now),
    (v_tx_id, 'platform:adjustments', -p_amount_cents, v_now);

  insert into public.notifications (id, user_id, kind, title, body, created_at)
  values (
    'ntf_' || replace(gen_random_uuid()::text, '-', ''),
    p_user, 'deposit',
    case when p_amount_cents > 0 then 'Account credit applied' else 'Account debit applied' end,
    'A ' || case when p_amount_cents > 0 then 'credit' else 'debit' end || ' of ' || public.money_text(v_abs) ||
      ' was applied to your account. Reference ' || v_reference || '. ' || v_reason,
    v_now
  );

  insert into public.app_events (user_id, kind, created_at) values (p_user, 'adjustment', v_now);
  insert into public.security_events (id, user_id, kind, detail, ip, created_at)
  values ('sec_' || replace(gen_random_uuid()::text, '-', ''), p_user, 'ledger_adjustment',
          left(v_reference || ' ' || case when p_amount_cents > 0 then '+' else '-' end || public.money_text(v_abs) || ' ' || v_reason, 250),
          null, v_now);
  insert into public.admin_audit_logs (id, admin_user_id, action, target_type, target_id, details, created_at)
  values ('aud_' || replace(gen_random_uuid()::text, '-', ''), p_admin, 'ledger.adjustment', 'user', p_user::text,
          jsonb_build_object('amountCents', p_amount_cents, 'reason', v_reason, 'reference', v_reference, 'transactionId', v_tx_id), v_now);

  return jsonb_build_object('ok', true, 'transactionId', v_tx_id, 'reference', v_reference, 'amountCents', p_amount_cents);
end
$$;

-- Only the server (service_role) may execute the privileged wallet functions.
revoke all on function public.wallet_transfer(uuid, text, bigint, text, text, text) from public, anon, authenticated;
revoke all on function public.wallet_test_credit(uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.wallet_withdrawal_request(uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.wallet_cancel_withdrawal(uuid, text) from public, anon, authenticated;
revoke all on function public.wallet_sandbox_trade(uuid, text, text, bigint, bigint) from public, anon, authenticated;
revoke all on function public.wallet_admin_adjustment(uuid, uuid, bigint, text, text) from public, anon, authenticated;
grant execute on function public.wallet_transfer(uuid, text, bigint, text, text, text) to service_role;
grant execute on function public.wallet_test_credit(uuid, bigint, text) to service_role;
grant execute on function public.wallet_withdrawal_request(uuid, bigint, text) to service_role;
grant execute on function public.wallet_cancel_withdrawal(uuid, text) to service_role;
grant execute on function public.wallet_sandbox_trade(uuid, text, text, bigint, bigint) to service_role;
grant execute on function public.wallet_admin_adjustment(uuid, uuid, bigint, text, text) to service_role;
