import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BatteryFull,
  CreditCard,
  Landmark,
  Signal,
  TrendingUp,
  Wifi,
} from 'lucide-react';
import { BottomNav, type Tab } from './BottomNav';
import { ResetPassword } from './ResetPassword';
import { SignIn } from './SignIn';
import { colorForTag } from './data';
import { ActivityScreen } from './flows/ActivityFlow';
import { CashFlow } from './flows/CashFlow';
import { EditProfileFlow } from './flows/EditProfileFlow';
import { NotificationsFlow } from './flows/NotificationsFlow';
import { SupportFlow } from './flows/SupportFlow';
import { AccountPortalFlow } from './flows/AccountPortalFlow';
import { PayFlow } from './flows/PayFlow';
import { SearchFlow } from './flows/SearchFlow';
import { AssetDetailFlow, TradeFlow } from './flows/TradeFlow';
import { WithdrawStatusFlow } from './flows/WithdrawStatusFlow';
import { CardScreen } from './screens/CardScreen';
import { CashierScreen } from './screens/CashierScreen';
import { HomeScreen } from './screens/HomeScreen';
import AdminApp from './admin/AdminApp';
import { InvestScreen } from './screens/InvestScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { BankSheet, TransactionSheet } from './sheets';
import { useStore } from './store';
import type { Contact, Transaction } from './types';
import { LogoMark, cx } from './ui';

type Page = 'card' | 'invest' | 'profile' | 'cashier';

type Flow =
  | {
      kind: 'pay';
      preset?: Contact;
      presetAmount?: number;
      presetNote?: string;
      requestId?: string;
      startQr?: boolean;
    }
  | { kind: 'cash'; cashKind: 'add' | 'out' }
  | { kind: 'withdrawStatus'; id: string }
  | { kind: 'trade'; symbol: string; side: 'buy' | 'sell' }
  | { kind: 'asset'; symbol: string }
  | { kind: 'notifications' }
  | { kind: 'editProfile' }
  | { kind: 'support' }
  | { kind: 'accountPortal' }
  | { kind: 'search' };

type SheetState = { kind: 'bank' } | { kind: 'transaction'; id: string };

function StatusBar({ tone }: { tone: 'light' | 'dark' }) {
  return (
    <div className={cx('status-bar', tone === 'light' && 'on-color')} aria-hidden="true">
      <span className="sb-time">9:41</span>
      <span className="sb-island" />
      <span className="sb-icons">
        <Signal size={15} />
        <Wifi size={15} />
        <BatteryFull size={21} />
      </span>
    </div>
  );
}

function DesktopIntro() {
  const features = [
    {
      Icon: ArrowUpRight,
      title: 'Send & request',
      copy: 'A keypad-first payment sheet with notes and receipts.',
    },
    {
      Icon: CreditCard,
      title: 'Cash Card controls',
      copy: 'Lock, reveal, and manage your card.',
    },
    {
      Icon: TrendingUp,
      title: 'Bitcoin & stocks',
      copy: 'Buy and sell with market charts.',
    },
    {
      Icon: Landmark,
      title: 'Bank transfers',
      copy: 'Add money and withdraw from your linked bank.',
    },
  ];

  return (
    <aside className="desktop-intro">
      <div className="intro-brand">
        <LogoMark size={40} />
        <span className="intro-brand-name">Cash App</span>
      </div>
      <h1>
        Money moves,
        <br />
        <span>beautifully.</span>
      </h1>
      <p className="intro-lead">
        The Cash App mobile experience — from the Money tab to your first Bitcoin.
      </p>
      <ul className="intro-list">
        {features.map(({ Icon, title, copy }) => (
          <li key={title}>
            <span className="intro-icon">
              <Icon size={19} />
            </span>
            <span className="intro-feature-copy">
              <strong>{title}</strong>
              <em>{copy}</em>
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function PhoneApp() {
  const store = useStore();
  const [tab, setTab] = useState<Tab>('money');
  const [page, setPage] = useState<Page | null>(null);
  const [investMode, setInvestMode] = useState<'bitcoin' | 'stocks'>('bitcoin');
  const [flow, setFlow] = useState<Flow | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (sheet) setSheet(null);
      else if (flow) setFlow(null);
      else if (page) setPage(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flow, sheet, page]);

  const isSignedIn = store.signedIn;
  useEffect(() => {
    if (!isSignedIn) return;
    // A fresh sign-in always lands on the Money tab.
    setTab('money');
    setPage(null);
    setFlow(null);
    setSheet(null);
  }, [isSignedIn]);

  // Home, Activity and the Virtual card screen use a black canvas. Match the
  // iOS status bar and the page background so no light strip shows above them.
  const darkScreen =
    isSignedIn &&
    !flow &&
    ((tab === 'money' && !page) || (tab === 'activity' && !page) || page === 'card');
  const statusTone: 'light' | 'dark' = darkScreen ? 'light' : 'dark';
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', darkScreen ? '#000000' : '#ffffff');
    document.documentElement.classList.toggle('dark-top', darkScreen);
  }, [darkScreen]);

  if (!store.signedIn) {
    return (
      <>
        <StatusBar tone="dark" />
        <SignIn />
      </>
    );
  }

  const goMoney = () => {
    setPage(null);
    setTab('money');
  };
  const goActivity = () => {
    setPage(null);
    setTab('activity');
  };
  const openPay = (options?: {
    preset?: Contact;
    presetAmount?: number;
    presetNote?: string;
    requestId?: string;
    startQr?: boolean;
  }) => setFlow({ kind: 'pay', ...(options ?? {}) });
  const openCash = (cashKind: 'add' | 'out') => setFlow({ kind: 'cash', cashKind });
  const openWithdrawal = (id: string) => setFlow({ kind: 'withdrawStatus', id });
  const openCard = () => setPage('card');
  const openInvest = (mode: 'bitcoin' | 'stocks') => {
    setInvestMode(mode);
    setPage('invest');
  };
  const openProfile = () => setPage('profile');
  const openSearch = () => setFlow({ kind: 'search' });
  const openNotifications = () => setFlow({ kind: 'notifications' });
  const openEditProfile = () => setFlow({ kind: 'editProfile' });
  const openSupport = () => setFlow({ kind: 'support' });
  const openAccountPortal = () => setFlow({ kind: 'accountPortal' });

  const closeFlow = () => setFlow(null);
  const closeSheet = () => setSheet(null);
  const openTx = (tx: Transaction) => setSheet({ kind: 'transaction', id: tx.id });
  const openReceipt = (txId: string) => {
    setFlow(null);
    setSheet({ kind: 'transaction', id: txId });
  };

  const sendAgain = (tx: Transaction) => {
    const tag = tx.meta?.cashtag;
    if (!tag) return;
    setSheet(null);
    openPay({
      preset: {
        id: `again_${tag}`,
        name: tx.title,
        cashtag: tag,
        color: tx.avatarColor ?? colorForTag(tag),
      },
    });
  };

  const payBadge = store.requests.filter(
    (request) => request.direction === 'incoming' && request.status === 'pending',
  ).length;
  const unread = store.notifications.filter((item) => !item.read).length;

  let content = null;
  if (page === 'card') {
    content = (
      <CardScreen
        onBack={goMoney}
        onOpenTx={openTx}
        onOpenAccountPortal={openAccountPortal}
        onWithdraw={() => openCash('out')}
      />
    );
  } else if (page === 'cashier') {
    content = (
      <CashierScreen
        onBack={goMoney}
        onAddMoney={() => openCash('add')}
        onWithdraw={() => openCash('out')}
        onOpenCard={openCard}
        onOpenInvest={openInvest}
        onOpenActivity={goActivity}
        onOpenWithdrawal={openWithdrawal}
        onOpenTx={openTx}
      />
    );
  } else if (page === 'invest') {
    content = (
      <InvestScreen
        mode={investMode}
        onModeChange={setInvestMode}
        onBack={goMoney}
        onTrade={(side) => setFlow({ kind: 'trade', symbol: 'BTC', side })}
        onOpenAsset={(symbol) => setFlow({ kind: 'asset', symbol })}
      />
    );
  } else if (page === 'profile') {
    content = (
      <ProfileScreen
        onBack={goMoney}
        onEditProfile={openEditProfile}
        onOpenBank={() => setSheet({ kind: 'bank' })}
        onOpenActivity={goActivity}
        onOpenNotifications={openNotifications}
        onOpenCash={() => setPage('cashier')}
        onOpenInvestments={() => setPage('invest')}
        onOpenCard={openCard}
        onOpenSupport={openSupport}
        onOpenAccountPortal={openAccountPortal}
      />
    );
  } else if (tab === 'activity') {
    content = (
      <ActivityScreen
        onOpenTx={openTx}
        onSearch={openSearch}
        onOpenWithdrawal={openWithdrawal}
        onOpenProfile={openProfile}
        onPay={() => openPay()}
        onPayContact={(contact) => openPay({ preset: contact })}
        onGetPaid={() => openPay({ startQr: true })}
      />
    );
  } else {
    content = (
      <HomeScreen
        onAddCash={() => openCash('add')}
        onCashOut={() => openCash('out')}
        onOpenBank={() => setSheet({ kind: 'bank' })}
        onOpenCard={openCard}
        onOpenInvest={openInvest}
        onPay={() => openPay()}
        onReceive={() => openPay({ startQr: true })}
        onOpenProfile={openProfile}
        onOpenSearch={openSearch}
        onOpenActivity={goActivity}
        onOpenTx={openTx}
        activeWithdrawal={store.withdrawals.find(
          (item) => item.status === 'pending' || item.status === 'processing',
        )}
        onOpenWithdrawal={openWithdrawal}
      />
    );
  }

  let flowNode = null;
  if (flow) {
    switch (flow.kind) {
      case 'pay':
        flowNode = (
          <PayFlow
            preset={flow.preset}
            presetAmount={flow.presetAmount}
            presetNote={flow.presetNote}
            requestId={flow.requestId}
            startQr={flow.startQr}
            onClose={closeFlow}
            onOpenTransaction={openReceipt}
            onExit={(target) => {
              closeFlow();
              if (target === 'home') goMoney();
              else goActivity();
            }}
            activityBadge={unread}
            payBadge={payBadge}
          />
        );
        break;
      case 'cash':
        flowNode = (
          <CashFlow
            kind={flow.cashKind}
            onClose={closeFlow}
            onWithdrawalSubmitted={openWithdrawal}
            onOpenTransaction={openReceipt}
          />
        );
        break;
      case 'withdrawStatus':
        flowNode = (
          <WithdrawStatusFlow
            id={flow.id}
            onClose={closeFlow}
            onViewReceipt={(txId) => {
              const tx = store.transactions.find((item) => item.id === txId);
              if (tx) setSheet({ kind: 'transaction', id: tx.id });
            }}
            onWithdrawAgain={() => openCash('out')}
          />
        );
        break;
      case 'trade':
        flowNode = <TradeFlow symbol={flow.symbol} side={flow.side} onClose={closeFlow} />;
        break;
      case 'asset':
        flowNode = <AssetDetailFlow symbol={flow.symbol} onClose={closeFlow} />;
        break;
      case 'notifications':
        flowNode = <NotificationsFlow onClose={closeFlow} />;
        break;
      case 'editProfile':
        flowNode = <EditProfileFlow onClose={closeFlow} />;
        break;
      case 'support':
        flowNode = <SupportFlow onClose={closeFlow} />;
        break;
      case 'accountPortal':
        flowNode = <AccountPortalFlow onClose={closeFlow} />;
        break;
      case 'search':
        flowNode = (
          <SearchFlow
            onClose={closeFlow}
            onOpenTx={openTx}
            onSend={(contact) => openPay({ preset: contact })}
          />
        );
        break;
    }
  }

  let sheetNode = null;
  if (sheet?.kind === 'bank') {
    sheetNode = (
      <BankSheet
        onClose={closeSheet}
        onAddCash={() => openCash('add')}
        onCashOut={() => openCash('out')}
      />
    );
  } else if (sheet?.kind === 'transaction') {
    const tx = store.transactions.find((item) => item.id === sheet.id);
    if (tx) {
      sheetNode = <TransactionSheet tx={tx} onClose={closeSheet} onSendAgain={sendAgain} />;
    }
  }

  return (
    <>
      <StatusBar tone={statusTone} />
      {content}
      {!flow && (
        <div className={cx('nav-dock', darkScreen && 'dark')}>
          <BottomNav
            active={tab}
            activePage={page}
            tone={darkScreen ? 'dark' : 'light'}
            onHome={goMoney}
            onActivity={goActivity}
            onPay={() => openPay()}
            activityBadge={unread}
            payBadge={payBadge}
          />
        </div>
      )}
      {flowNode}
      {sheetNode}
      {store.toast && (
        <div className="toast" role="status" aria-live="polite">
          {store.toast}
        </div>
      )}
    </>
  );
}

export default function App() {
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return <AdminApp />;
  }
  if (
    typeof window !== 'undefined' &&
    (window.location.pathname === '/reset-password' || window.location.pathname.startsWith('/auth/callback'))
  ) {
    return <ResetPassword />;
  }
  return (
    <div className="stage">
      <DesktopIntro />
      <div className="phone">
        <div className="app-shell" id="app-shell">
          <PhoneApp />
        </div>
      </div>
    </div>
  );
}
