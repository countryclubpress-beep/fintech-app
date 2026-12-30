export type TxCategory =
  | 'person'
  | 'card'
  | 'bitcoin'
  | 'stock'
  | 'bank'
  | 'income'
  | 'transfer';

export type TxType = 'send' | 'receive' | 'add' | 'cashout' | 'card' | 'buy' | 'sell';

export interface TransactionMeta {
  cashtag?: string;
  symbol?: string;
  units?: number;
  price?: number;
  requestId?: string;
  withdrawalId?: string;
  reference?: string;
  simulated?: boolean;
}

export interface Transaction {
  id: string;
  type: TxType;
  title: string;
  subtitle: string;
  /** Signed cash impact: negative for money out, positive for money in. */
  amount: number;
  date: string;
  status: 'completed' | 'pending' | 'declined';
  note?: string;
  method?: string;
  category: TxCategory;
  icon?: string;
  avatarColor?: string;
  meta?: TransactionMeta;
}

export interface Contact {
  id: string;
  name: string;
  cashtag: string;
  color: string;
}

export interface Profile {
  name: string;
  cashtag: string;
  email: string;
  phone: string;
  color: string;
  joined: string;
  avatarUrl?: string | null;
}

export interface Holding {
  units: number;
  /** Dollars put in, reduced proportionally when selling. */
  costBasis: number;
}

export interface Holdings {
  btc: Holding;
  stocks: Record<string, Holding>;
}

export interface MoneyRequest {
  id: string;
  name: string;
  cashtag: string;
  amount: number;
  note?: string;
  direction: 'incoming' | 'outgoing';
  date: string;
  status: 'pending';
  color: string;
}

export interface Settings {
  pushNotifications: boolean;
  faceId: boolean;
  onlinePayments: boolean;
  contactless: boolean;
  roundUps: boolean;
  publicProfile?: boolean;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  date: string;
  read: boolean;
  kind: 'request' | 'market' | 'deposit' | 'card' | 'system';
}

export type WithdrawalStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'reversed' | 'cancelled';

export interface WithdrawalEvent {
  at: string;
  status: WithdrawalStatus;
  message: string;
}

/** A bank withdrawal submitted to the payment provider. Funds are reserved when it is created. */
export interface WithdrawalRecord {
  id: string;
  reference: string;
  amount: number;
  destinationId: string;
  destination: string;
  createdAt: string;
  updatedAt: string;
  status: WithdrawalStatus;
  idempotencyKey: string;
  simulated: false;
  provider: string;
  failureReason?: string;
  completedAt?: string;
  reversedAt?: string;
  transactionId?: string;
  events: WithdrawalEvent[];
}

export interface AccountControls {
  locked: boolean;
  lockReason: string | null;
  outgoingEnabled: boolean;
  incomingEnabled: boolean;
  cardFrozen: boolean;
}

export interface PaymentMethodInfo {
  id: string;
  kind: string;
  label: string;
  last4: string;
  brand: string;
  provider: string;
  frozen: boolean;
  isDefault: boolean;
  createdAt: string;
}

export interface DepositRecordInfo {
  id: string;
  amountCents: number;
  reference: string;
  status: 'pending' | 'succeeded' | 'failed' | 'canceled' | 'reversed';
  provider: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
  creditedAt?: string;
}

export interface SecurityEventInfo {
  id: string;
  kind: string;
  detail: string;
  createdAt: string;
}

export interface ProviderStatus {
  name: string;
  deposits: boolean;
  withdrawals: boolean;
}

export interface AccountInfo {
  id: string;
  createdAt: string;
  lastLoginAt?: string | null;
  role?: string;
  status?: string;
}

export interface State {
  signedIn: boolean;
  profile: Profile;
  balance: number;
  pendingBalance: number;
  sandboxCash: number;
  transactions: Transaction[];
  holdings: Holdings;
  requests: MoneyRequest[];
  settings: Settings;
  cardFrozen: boolean;
  controls: AccountControls;
  notifications: NotificationItem[];
  lastSynced: string;
  withdrawals: WithdrawalRecord[];
  deposits: DepositRecordInfo[];
  paymentMethods: PaymentMethodInfo[];
  provider: ProviderStatus;
  supportUnread: number;
  securityEvents: SecurityEventInfo[];
  account: AccountInfo;
}

export interface AssetDef {
  symbol: string;
  name: string;
  price: number;
  change: number;
  kind: 'bitcoin' | 'stock';
  badge: string;
  bg: string;
  fg: string;
  about: string;
}

export interface BankAccount {
  name: string;
  type: string;
  last4: string;
  color: string;
}
