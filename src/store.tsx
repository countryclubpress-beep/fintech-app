import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, apiGet, apiSend, errorMessage } from './api';
import { cleanTag, colorForTag, round2, uid } from './data';
import { setBtcMarket, setBtcPrice, subscribeMarket, type MarketRange } from './market';
import type {
  AccountControls,
  AssetDef,
  DepositRecordInfo,
  Holding,
  Holdings,
  MoneyRequest,
  NotificationItem,
  PaymentMethodInfo,
  Profile,
  ProviderStatus,
  SecurityEventInfo,
  Settings,
  State,
  Transaction,
  WithdrawalRecord,
  WithdrawalStatus,
} from './types';

export interface SendInput {
  name: string;
  cashtag: string;
  amount: number;
  note?: string;
  requestId?: string;
  avatarColor?: string;
}

export interface RequestInput {
  name: string;
  cashtag: string;
  amount: number;
  note?: string;
}

export interface WithdrawalInput {
  amount: number;
  destinationId: string;
  idempotencyKey: string;
}

export type WithdrawalSubmitResult =
  | { ok: true; withdrawal: WithdrawalRecord; duplicate: boolean }
  | { ok: false; error: string };

export type ActionResult =
  | { ok: true; needsEmailVerification?: boolean; email?: string }
  | { ok: false; error: string; code?: string };

export type DepositResult =
  | { ok: true; checkoutUrl: string | null; depositId: string; duplicate: boolean }
  | { ok: false; error: string; code?: string };

export interface SignInInput {
  email: string;
  password: string;
}

export interface RegisterInput {
  fullName: string;
  email: string;
  password: string;
  cashtag?: string;
  phone?: string;
}

export interface Store extends State {
  sessionChecked: boolean;
  refreshing: boolean;
  marketTick: number;
  marketRange: MarketRange;
  toast: string | null;
  notify: (message: string) => void;
  refresh: () => Promise<void>;
  signIn: (input: SignInInput) => Promise<ActionResult>;
  register: (input: RegisterInput) => Promise<ActionResult>;
  signOut: () => Promise<void>;
  sendMoney: (input: SendInput) => Promise<Transaction | null>;
  requestMoney: (input: RequestInput) => Promise<MoneyRequest | null>;
  payRequest: (id: string) => Promise<boolean>;
  declineRequest: (id: string) => Promise<void>;
  cancelRequest: (id: string) => Promise<void>;
  addCash: (amount: number, idempotencyKey?: string) => Promise<DepositResult>;
  addTestCredit: (amount: number, idempotencyKey?: string) => Promise<ActionResult>;
  reconcileDeposit: (id: string) => Promise<void>;
  submitWithdrawal: (input: WithdrawalInput) => Promise<WithdrawalSubmitResult>;
  cancelWithdrawal: (id: string) => Promise<ActionResult>;
  toggleFreeze: () => Promise<void>;
  setSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => Promise<void>;
  editProfile: (input: {
    name: string;
    cashtag: string;
    phone?: string;
    avatarColor?: string;
  }) => Promise<boolean>;
  buyAsset: (asset: AssetDef, amount: number) => Promise<boolean>;
  sellAsset: (asset: AssetDef, amount: number) => Promise<boolean>;
  markNotificationsRead: () => Promise<void>;
  lockAccount: (password: string) => Promise<ActionResult>;
  unlockAccount: (password: string) => Promise<ActionResult>;
  setControls: (patch: { outgoingEnabled?: boolean; incomingEnabled?: boolean }) => Promise<ActionResult>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<ActionResult>;
  freezePaymentMethod: (id: string, frozen: boolean) => Promise<void>;
  refreshMarket: (range?: MarketRange) => Promise<void>;
}

const EMPTY_PROFILE: Profile = {
  name: '',
  cashtag: '',
  email: '',
  phone: '',
  color: '#00A86B',
  joined: '',
  avatarUrl: null,
};

const EMPTY_CONTROLS: AccountControls = {
  locked: false,
  lockReason: null,
  outgoingEnabled: true,
  incomingEnabled: true,
  cardFrozen: false,
};

const EMPTY_STATE: State = {
  signedIn: false,
  profile: EMPTY_PROFILE,
  balance: 0,
  pendingBalance: 0,
  sandboxCash: 0,
  transactions: [],
  holdings: { btc: { units: 0, costBasis: 0 }, stocks: {} },
  requests: [],
  settings: {
    pushNotifications: true,
    faceId: false,
    onlinePayments: true,
    contactless: true,
    roundUps: false,
    publicProfile: true,
  },
  cardFrozen: false,
  controls: EMPTY_CONTROLS,
  notifications: [],
  lastSynced: '',
  withdrawals: [],
  deposits: [],
  paymentMethods: [],
  provider: { name: 'none', deposits: false, withdrawals: false },
  supportUnread: 0,
  securityEvents: [],
  account: { id: '', createdAt: '' },
};

const StoreContext = createContext<Store | null>(null);

const WITHDRAWAL_STATUSES: WithdrawalStatus[] = ['pending', 'processing', 'completed', 'failed', 'reversed', 'cancelled'];

function mapNotificationKind(kind: string): NotificationItem['kind'] {
  if (kind === 'request' || kind === 'transfer') return 'request';
  if (kind === 'market') return 'market';
  if (kind === 'deposit') return 'deposit';
  if (kind === 'withdrawal' || kind === 'admin') return 'deposit';
  if (kind === 'card') return 'card';
  return 'system';
}

function mapTransactions(summary: any, userId: string): Transaction[] {
  const out: Transaction[] = [];
  for (const t of summary.transactions || []) {
    const amount = (t.amountCents || 0) / 100;
    const meta = t.metadata || {};
    const date = t.createdAt;
    const base = { id: t.id, date, status: 'completed' as const, method: 'Cash balance', meta: { reference: t.reference } };
    if (t.kind === 'deposit') {
      out.push({
        ...base,
        type: 'add',
        title: 'Added cash',
        subtitle: 'From payment provider',
        amount,
        method: 'Bank transfer',
        category: 'bank',
      });
    } else if (t.kind === 'deposit_reversal') {
      out.push({
        ...base,
        type: 'send',
        title: 'Deposit reversed',
        subtitle: 'Returned to payment provider',
        amount,
        method: 'Bank transfer',
        category: 'bank',
      });
    } else if (t.kind === 'test_credit') {
      out.push({
        ...base,
        type: 'add',
        title: 'Money added',
        subtitle: 'Demo wallet credit',
        amount,
        method: 'Demo wallet',
        category: 'bank',
      });
    } else if (t.kind === 'transfer') {
      const isSender = meta.from_user_id === userId;
      const tag = isSender ? meta.to_tag : meta.from_tag;
      out.push({
        ...base,
        type: isSender ? 'send' : 'receive',
        title: isSender ? meta.to_name || `$${tag}` : 'Payment received',
        subtitle: isSender ? `Sent to $${tag}` : `Received from $${tag}`,
        note: meta.note || t.description || undefined,
        amount,
        category: 'person',
        avatarColor: colorForTag(tag || 'cash'),
        meta: { ...base.meta, cashtag: tag },
      });
    } else if (t.kind === 'withdrawal_settle') {
      const subtitle = t.description || 'To linked bank';
      out.push({
        ...base,
        type: 'cashout',
        title: 'Cashed out',
        subtitle,
        amount,
        method: 'Bank transfer',
        category: 'bank',
        meta: { ...base.meta, withdrawalId: meta.withdrawal_id },
      });
    } else if (t.kind === 'withdrawal_reversal') {
      out.push({
        ...base,
        type: 'receive',
        title: 'Withdrawal reversed',
        subtitle: 'Your bank returned the transfer',
        amount,
        method: 'Bank transfer',
        category: 'bank',
        meta: { ...base.meta, withdrawalId: meta.withdrawal_id },
      });
    } else if (t.kind === 'adjustment') {
      out.push({
        ...base,
        type: amount >= 0 ? 'receive' : 'send',
        title: amount >= 0 ? 'Account credit' : 'Account debit',
        subtitle: meta.reason || 'Account adjustment',
        amount,
        method: 'Account adjustment',
        category: 'income',
      });
    }
  }
  // Show pending deposits so users see money that is waiting for provider confirmation.
  for (const d of summary.deposits || []) {
    if (d.status === 'pending') {
      out.push({
        id: `dep_${d.id}`,
        type: 'add',
        title: 'Adding cash',
        subtitle: 'Waiting for payment confirmation',
        amount: d.amountCents / 100,
        date: d.createdAt,
        status: 'pending',
        method: 'Payment provider',
        category: 'bank',
        meta: { reference: d.reference },
      });
    }
  }
  out.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return out;
}

function mapWithdrawals(summary: any, transactions: Transaction[]): WithdrawalRecord[] {
  return (summary.withdrawals || []).map((w: any) => {
    const settleTx = transactions.find((tx) => tx.meta?.withdrawalId === w.id && tx.type === 'cashout');
    return {
      id: w.id,
      reference: w.reference,
      amount: w.amountCents / 100,
      destinationId: w.paymentMethodId || '',
      destination: w.destinationLabel,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
      status: (WITHDRAWAL_STATUSES.includes(w.status) ? w.status : 'pending') as WithdrawalStatus,
      idempotencyKey: '',
      simulated: false as const,
      provider: w.provider || 'stripe',
      failureReason: w.failureReason || undefined,
      completedAt: w.completedAt || undefined,
      reversedAt: w.reversedAt || undefined,
      transactionId: settleTx?.id,
      events: (w.events || []).map((e: any) => ({
        at: e.at,
        status: e.status as WithdrawalStatus,
        message: e.message,
      })),
    };
  });
}

function applySummary(summary: any): State {
  const userId = summary.user.id;
  const transactions = mapTransactions(summary, userId);
  const withdrawals = mapWithdrawals(summary, transactions);
  const holdings: Holdings = {
    btc: {
      units: summary.holdings?.btc?.units || 0,
      costBasis: (summary.holdings?.btc?.costBasisCents || 0) / 100,
    },
    stocks: {},
  };
  for (const [symbol, h] of Object.entries<any>(summary.holdings?.stocks || {})) {
    holdings.stocks[symbol] = { units: h.units || 0, costBasis: (h.costBasisCents || 0) / 100 };
  }
  const joined = summary.profile?.joinedAt
    ? new Date(summary.profile.joinedAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : '';
  return {
    signedIn: true,
    profile: {
      name: summary.profile?.fullName || '',
      cashtag: summary.profile?.cashtag || '',
      email: summary.user.email,
      phone: summary.profile?.phone || '',
      color: summary.profile?.avatarColor || '#00A86B',
      joined,
      avatarUrl: summary.profile?.avatarUrl || null,
    },
    balance: (summary.balances?.availableCents || 0) / 100,
    pendingBalance: (summary.balances?.pendingCents || 0) / 100,
    sandboxCash: (summary.balances?.sandboxCashCents || 0) / 100,
    transactions,
    holdings,
    requests: (summary.requests || [])
      .filter((r: any) => r.status === 'pending')
      .map((r: any) => ({
        id: r.id,
        name: r.name,
        cashtag: r.cashtag,
        amount: r.amountCents / 100,
        note: r.note || undefined,
        direction: r.direction,
        date: r.createdAt,
        status: 'pending' as const,
        color: r.color || colorForTag(r.cashtag || 'cash'),
      })),
    settings: {
      pushNotifications: Boolean(summary.preferences?.pushNotifications),
      faceId: Boolean(summary.preferences?.faceId),
      onlinePayments: Boolean(summary.preferences?.onlinePayments),
      contactless: Boolean(summary.preferences?.contactless),
      roundUps: Boolean(summary.preferences?.roundUps),
      publicProfile: Boolean(summary.preferences?.publicProfile),
    },
    cardFrozen: Boolean(summary.controls?.cardFrozen),
    controls: {
      locked: Boolean(summary.controls?.locked),
      lockReason: summary.controls?.lockReason || null,
      outgoingEnabled: summary.controls?.outgoingEnabled !== false,
      incomingEnabled: summary.controls?.incomingEnabled !== false,
      cardFrozen: Boolean(summary.controls?.cardFrozen),
    },
    notifications: (summary.notifications || []).map((n: any) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      date: n.createdAt,
      read: Boolean(n.read),
      kind: mapNotificationKind(n.kind),
    })),
    lastSynced: new Date().toISOString(),
    withdrawals,
    deposits: (summary.deposits || []).map((d: any): DepositRecordInfo => ({
      id: d.id,
      amountCents: d.amountCents,
      reference: d.reference,
      status: d.status,
      provider: d.provider,
      failureReason: d.failureReason || undefined,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      creditedAt: d.creditedAt || undefined,
    })),
    paymentMethods: (summary.paymentMethods || []).map((m: any): PaymentMethodInfo => ({
      id: m.id,
      kind: m.kind,
      label: m.label,
      last4: m.last4,
      brand: m.brand,
      provider: m.provider,
      frozen: Boolean(m.frozen),
      isDefault: Boolean(m.isDefault),
      createdAt: m.createdAt,
    })),
    provider: {
      name: summary.provider?.name || 'none',
      deposits: Boolean(summary.provider?.deposits),
      withdrawals: Boolean(summary.provider?.withdrawals),
    },
    supportUnread: summary.supportUnread || 0,
    securityEvents: (summary.securityEvents || []).map((e: any): SecurityEventInfo => ({
      id: e.id,
      kind: e.kind,
      detail: e.detail,
      createdAt: e.createdAt,
    })),
    account: {
      id: userId,
      createdAt: summary.user.createdAt,
      lastLoginAt: summary.user.lastLoginAt,
      role: summary.user.role,
      status: summary.user.status,
    },
  };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(EMPTY_STATE);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [marketTick, setMarketTick] = useState(0);
  const [marketRange, setMarketRange] = useState<MarketRange>('1D');
  const stateRef = useRef(state);
  stateRef.current = state;
  const toastTimer = useRef<number | null>(null);
  const rangeRef = useRef<MarketRange>('1D');

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => subscribeMarket(() => setMarketTick((n) => n + 1)), []);

  const applyServerSummary = useCallback((summary: any) => {
    const next = applySummary(summary);
    stateRef.current = next;
    setState(next);
    if (summary.market?.priceCents) {
      setBtcPrice(summary.market.priceCents, summary.market.change24hPct || 0, summary.market.updatedAt || Date.now(), false);
    }
  }, []);

  const clearSession = useCallback(() => {
    stateRef.current = { ...EMPTY_STATE };
    setState({ ...EMPTY_STATE });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const summary = await apiGet('/api/summary');
      applyServerSummary(summary);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearSession();
      }
    } finally {
      setSessionChecked(true);
    }
  }, [applyServerSummary, clearSession]);

  const refreshMarket = useCallback(async (range?: MarketRange) => {
    const target = range || rangeRef.current;
    if (range) {
      rangeRef.current = range;
      setMarketRange(range);
    }
    try {
      const data = await apiGet(`/api/market/bitcoin?range=${encodeURIComponent(target)}`);
      if (data && typeof data.priceCents === 'number') {
        setBtcMarket(data);
      }
    } catch {
      // The market panel shows the last cached value when the provider is unreachable.
    }
  }, []);

  // Initial session check.
  useEffect(() => {
    refresh().then(() => {
      if (stateRef.current.signedIn) refreshMarket('1D');
    });
  }, [refresh, refreshMarket]);

  const signedIn = state.signedIn;

  // Realtime updates: one server-sent events stream. EventSource reconnects by
  // itself (server sends retry: 3000). On every (re)connect we also refetch, so
  // no update is lost while the connection was down.
  useEffect(() => {
    if (!signedIn) return;
    let disposed = false;
    let hadError = false;
    let pending: number | null = null;
    const trigger = () => {
      if (pending !== null) return;
      pending = window.setTimeout(() => {
        pending = null;
        if (!disposed) refresh();
      }, 250);
    };
    let source: EventSource | null = null;
    try {
      source = new EventSource('/api/events', { withCredentials: true });
      source.addEventListener('sync', trigger);
      source.onopen = () => {
        if (hadError) {
          hadError = false;
          trigger();
        }
      };
      source.onerror = () => {
        hadError = true;
        if (source && source.readyState === EventSource.CLOSED) {
          // Browser gave up: retry with backoff and refresh on success.
          window.setTimeout(() => {
            if (!disposed && stateRef.current.signedIn) refresh();
          }, 5000);
        }
      };
    } catch {
      source = null;
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        trigger();
        refreshMarket();
      }
    };
    const onOnline = () => trigger();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onVisible);
    window.addEventListener('online', onOnline);
    const marketTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshMarket();
    }, 45_000);
    return () => {
      disposed = true;
      if (pending !== null) window.clearTimeout(pending);
      source?.close();
      window.clearInterval(marketTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [signedIn, refresh, refreshMarket]);

  const signIn = useCallback(
    async (input: SignInInput): Promise<ActionResult> => {
      try {
        const summary = await apiSend('POST', '/api/auth/login', input);
        applyServerSummary(summary);
        refreshMarket('1D');
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: errorMessage(error, 'Could not sign in. Try again.'),
          code: error instanceof ApiError ? error.code : undefined,
        };
      }
    },
    [applyServerSummary, refreshMarket],
  );

  const register = useCallback(
    async (input: RegisterInput): Promise<ActionResult> => {
      try {
        const summary = await apiSend('POST', '/api/auth/register', input);
        if (summary?.needsEmailVerification) {
          return { ok: true, needsEmailVerification: true, email: summary.email || input.email };
        }
        applyServerSummary(summary);
        refreshMarket('1D');
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: errorMessage(error, 'Could not create the account. Try again.'),
          code: error instanceof ApiError ? error.code : undefined,
        };
      }
    },
    [applyServerSummary, refreshMarket],
  );

  const signOut = useCallback(async () => {
    try {
      await apiSend('POST', '/api/auth/logout');
    } catch {
      /* the local session is cleared either way */
    }
    clearSession();
  }, [clearSession]);

  const sendMoney = useCallback(
    async (input: SendInput): Promise<Transaction | null> => {
      const amount = round2(input.amount);
      const tag = cleanTag(input.cashtag);
      if (!(amount > 0) || !tag) {
        notify('Enter a valid amount and recipient.');
        return null;
      }
      try {
        const result = await apiSend('POST', '/api/transfers', {
          cashtag: tag,
          amountCents: Math.round(amount * 100),
          note: input.note || '',
          idempotencyKey: uid('tr'),
          requestId: input.requestId || undefined,
        });
        await refresh();
        return {
          id: result.transactionId,
          type: 'send',
          title: input.name || `$${tag}`,
          subtitle: `Sent to $${tag}`,
          note: input.note?.trim() || undefined,
          amount: -amount,
          date: result.createdAt || new Date().toISOString(),
          status: 'completed',
          method: 'Cash balance',
          category: 'person',
          avatarColor: input.avatarColor ?? colorForTag(tag),
          meta: { cashtag: tag, reference: result.reference, requestId: input.requestId },
        };
      } catch (error) {
        notify(errorMessage(error, 'Could not complete this payment.'));
        return null;
      }
    },
    [notify, refresh],
  );

  const requestMoney = useCallback(
    async (input: RequestInput): Promise<MoneyRequest | null> => {
      const amount = round2(input.amount);
      const tag = cleanTag(input.cashtag);
      if (!(amount > 0) || !tag) {
        notify('Enter a valid amount and recipient.');
        return null;
      }
      try {
        const result = await apiSend('POST', '/api/requests', {
          cashtag: tag,
          amountCents: Math.round(amount * 100),
          note: input.note || '',
        });
        await refresh();
        return {
          id: result.id,
          name: input.name || `$${tag}`,
          cashtag: tag,
          amount,
          note: input.note?.trim() || undefined,
          direction: 'outgoing',
          date: new Date().toISOString(),
          status: 'pending',
          color: colorForTag(tag),
        };
      } catch (error) {
        notify(errorMessage(error, 'Could not send this request.'));
        return null;
      }
    },
    [notify, refresh],
  );

  const payRequest = useCallback(
    async (id: string): Promise<boolean> => {
      const request = stateRef.current.requests.find((item) => item.id === id);
      if (!request) return false;
      const tx = await sendMoney({
        name: request.name,
        cashtag: request.cashtag,
        amount: request.amount,
        note: request.note,
        requestId: request.id,
        avatarColor: request.color,
      });
      return tx !== null;
    },
    [sendMoney],
  );

  const declineRequest = useCallback(
    async (id: string) => {
      try {
        await apiSend('POST', `/api/requests/${id}/decline`);
        await refresh();
      } catch (error) {
        notify(errorMessage(error, 'Could not decline this request.'));
      }
    },
    [notify, refresh],
  );

  const cancelRequest = useCallback(
    async (id: string) => {
      try {
        await apiSend('POST', `/api/requests/${id}/cancel`);
        await refresh();
      } catch (error) {
        notify(errorMessage(error, 'Could not cancel this request.'));
      }
    },
    [notify, refresh],
  );

  const addCash = useCallback(
    async (amount: number, idempotencyKey?: string): Promise<DepositResult> => {
      const value = round2(amount);
      if (!(value > 0)) return { ok: false, error: 'Enter an amount greater than $0.00.' };
      try {
        const result = await apiSend('POST', '/api/deposits', {
          amountCents: Math.round(value * 100),
          idempotencyKey: idempotencyKey || uid('dep'),
        });
        await refresh();
        return {
          ok: true,
          checkoutUrl: result.deposit?.checkoutUrl || null,
          depositId: result.deposit?.id,
          duplicate: Boolean(result.duplicate),
        };
      } catch (error) {
        return {
          ok: false,
          error: errorMessage(error, 'The deposit could not be started.'),
          code: error instanceof ApiError ? error.code : undefined,
        };
      }
    },
    [refresh],
  );

  const addTestCredit = useCallback(
    async (amount: number, idempotencyKey?: string): Promise<ActionResult> => {
      const value = round2(amount);
      if (!(value > 0)) return { ok: false, error: 'Enter an amount greater than $0.00.' };
      try {
        await apiSend('POST', '/api/test-credits', {
          amountCents: Math.round(value * 100),
          idempotencyKey: idempotencyKey || uid('tc'),
        });
        await refresh();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: errorMessage(error, 'The test credit could not be added.') };
      }
    },
    [refresh],
  );

  const reconcileDeposit = useCallback(
    async (id: string) => {
      try {
        await apiSend('POST', `/api/deposits/${id}/reconcile`);
      } catch {
        /* webhook will still settle the deposit */
      }
      await refresh();
    },
    [refresh],
  );

  const cancelWithdrawal = useCallback(
    async (id: string): Promise<ActionResult> => {
      try {
        await apiSend('POST', `/api/withdrawals/${id}/cancel`);
        await refresh();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: errorMessage(error, 'Could not cancel this withdrawal request.') };
      }
    },
    [refresh],
  );

  const submitWithdrawal = useCallback(
    async (input: WithdrawalInput): Promise<WithdrawalSubmitResult> => {
      const value = round2(input.amount);
      if (!Number.isFinite(value) || !(value > 0)) {
        return { ok: false, error: 'Enter a withdrawal amount greater than $0.00.' };
      }
      if (!input.idempotencyKey.trim()) {
        return { ok: false, error: 'Missing idempotency key. Reload and try again.' };
      }
      try {
        const result = await apiSend('POST', '/api/withdrawals', {
          amountCents: Math.round(value * 100),
          idempotencyKey: input.idempotencyKey.trim(),
          paymentMethodId: input.destinationId || undefined,
        });
        await refresh();
        const mapped = mapWithdrawals({ withdrawals: [result.withdrawal] }, []);
        return { ok: true, withdrawal: mapped[0], duplicate: Boolean(result.duplicate) };
      } catch (error) {
        return { ok: false, error: errorMessage(error, 'The withdrawal could not be submitted.') };
      }
    },
    [refresh],
  );

  const toggleFreeze = useCallback(async () => {
    const next = !stateRef.current.cardFrozen;
    try {
      await apiSend('POST', '/api/card/freeze', { frozen: next });
      await refresh();
    } catch (error) {
      notify(errorMessage(error, 'Could not update the card.'));
    }
  }, [notify, refresh]);

  const setSetting = useCallback(
    async <K extends keyof Settings>(key: K, value: Settings[K]) => {
      setState((prev) => ({ ...prev, settings: { ...prev.settings, [key]: value } }));
      try {
        await apiSend('PATCH', '/api/preferences', { [key]: value });
        await refresh();
      } catch (error) {
        notify(errorMessage(error, 'Could not save this preference.'));
        await refresh();
      }
    },
    [notify, refresh],
  );

  const editProfile = useCallback(
    async (input: { name: string; cashtag: string; phone?: string; avatarColor?: string }): Promise<boolean> => {
      const name = input.name.trim();
      const tag = cleanTag(input.cashtag);
      if (!name || !/^[a-z0-9_]{2,20}$/.test(tag)) return false;
      try {
        await apiSend('PATCH', '/api/profile', {
          fullName: name,
          cashtag: tag,
          phone: input.phone ?? stateRef.current.profile.phone,
          ...(input.avatarColor ? { avatarColor: input.avatarColor } : {}),
        });
        await refresh();
        return true;
      } catch (error) {
        notify(errorMessage(error, 'Could not save your profile.'));
        return false;
      }
    },
    [notify, refresh],
  );

  const tradeAsset = useCallback(
    async (asset: AssetDef, amount: number, side: 'buy' | 'sell'): Promise<boolean> => {
      const value = round2(amount);
      if (!(value > 0)) return false;
      try {
        await apiSend('POST', '/api/sandbox/trade', { symbol: asset.symbol, side, amountCents: Math.round(value * 100) });
        await refresh();
        return true;
      } catch (error) {
        notify(errorMessage(error, 'The order could not be completed.'));
        return false;
      }
    },
    [notify, refresh],
  );

  const buyAsset = useCallback((asset: AssetDef, amount: number) => tradeAsset(asset, amount, 'buy'), [tradeAsset]);
  const sellAsset = useCallback((asset: AssetDef, amount: number) => tradeAsset(asset, amount, 'sell'), [tradeAsset]);

  const markNotificationsRead = useCallback(async () => {
    try {
      await apiSend('POST', '/api/notifications/read-all');
      await refresh();
    } catch (error) {
      notify(errorMessage(error, 'Could not update notifications.'));
    }
  }, [notify, refresh]);

  const lockAccount = useCallback(
    async (password: string): Promise<ActionResult> => {
      try {
        await apiSend('PATCH', '/api/account/controls', { locked: true, password });
        await refresh();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: errorMessage(error, 'Could not lock the account.') };
      }
    },
    [refresh],
  );

  const unlockAccount = useCallback(
    async (password: string): Promise<ActionResult> => {
      try {
        await apiSend('PATCH', '/api/account/controls', { locked: false, password });
        await refresh();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: errorMessage(error, 'Could not unlock the account.') };
      }
    },
    [refresh],
  );

  const setControls = useCallback(
    async (patch: { outgoingEnabled?: boolean; incomingEnabled?: boolean }): Promise<ActionResult> => {
      try {
        await apiSend('PATCH', '/api/account/controls', patch);
        await refresh();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: errorMessage(error, 'Could not update account controls.') };
      }
    },
    [refresh],
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<ActionResult> => {
      try {
        await apiSend('POST', '/api/auth/password', { currentPassword, newPassword });
        await refresh();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: errorMessage(error, 'Could not change the password.') };
      }
    },
    [refresh],
  );

  const freezePaymentMethod = useCallback(
    async (id: string, frozen: boolean) => {
      try {
        await apiSend('POST', `/api/payment-methods/${id}/freeze`, { frozen });
        await refresh();
      } catch (error) {
        notify(errorMessage(error, 'Could not update this payment method.'));
      }
    },
    [notify, refresh],
  );

  const value = useMemo<Store>(
    () => ({
      ...state,
      sessionChecked,
      refreshing,
      marketTick,
      marketRange,
      toast,
      notify,
      refresh,
      signIn,
      register,
      signOut,
      sendMoney,
      requestMoney,
      payRequest,
      declineRequest,
      cancelRequest,
      addCash,
      addTestCredit,
      reconcileDeposit,
      submitWithdrawal,
      cancelWithdrawal,
      toggleFreeze,
      setSetting,
      editProfile,
      buyAsset,
      sellAsset,
      markNotificationsRead,
      lockAccount,
      unlockAccount,
      setControls,
      changePassword,
      freezePaymentMethod,
      refreshMarket,
    }),
    [
      state,
      sessionChecked,
      refreshing,
      marketTick,
      marketRange,
      toast,
      notify,
      refresh,
      signIn,
      register,
      signOut,
      sendMoney,
      requestMoney,
      payRequest,
      declineRequest,
      cancelRequest,
      addCash,
      addTestCredit,
      reconcileDeposit,
      submitWithdrawal,
      cancelWithdrawal,
      toggleFreeze,
      setSetting,
      editProfile,
      buyAsset,
      sellAsset,
      markNotificationsRead,
      lockAccount,
      unlockAccount,
      setControls,
      changePassword,
      freezePaymentMethod,
      refreshMarket,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
