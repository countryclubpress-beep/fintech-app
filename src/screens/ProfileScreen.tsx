import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  Copy,
  CreditCard,
  HelpCircle,
  Landmark,
  LogOut,
  MessageCircle,
  Pencil,
  Receipt,
  RotateCcw,
  ScanFace,
  ShieldCheck,
} from 'lucide-react';
import { copyText } from '../clipboard';
import { moneyAbs, portfolioValue } from '../data';
import { useStore } from '../store';
import { HelpSheet, SignOutSheet } from '../sheets';
import { Avatar, Toggle, cx } from '../ui';

interface ProfileScreenProps {
  onBack: () => void;
  onEditProfile: () => void;
  onOpenBank: () => void;
  onOpenActivity: () => void;
  onOpenNotifications: () => void;
  onOpenCash: () => void;
  onOpenInvestments: () => void;
  onOpenCard: () => void;
  onOpenSupport: () => void;
  onOpenAccountPortal: () => void;
}

function MenuRow({
  icon,
  label,
  value,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  value?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="menu-row" onClick={onClick}>
      <span className="menu-icon">{icon}</span>
      <span className="menu-row-label">{label}</span>
      {value && <span className="menu-value">{value}</span>}
      <ChevronRight size={18} className="chevron" />
    </button>
  );
}

function ToggleRow({
  icon,
  label,
  sub,
  checked,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  sub: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="menu-row static">
      <span className="menu-icon">{icon}</span>
      <span className="toggle-copy">
        <strong>{label}</strong>
        <span>{sub}</span>
      </span>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export function ProfileScreen({
  onBack,
  onEditProfile,
  onOpenBank,
  onOpenActivity,
  onOpenNotifications,
  onOpenCash,
  onOpenInvestments,
  onOpenCard,
  onOpenSupport,
  onOpenAccountPortal,
}: ProfileScreenProps) {
  const {
    profile,
    balance,
    holdings,
    cardFrozen,
    settings,
    notifications,
    paymentMethods,
    setSetting,
    notify,
  } = useStore();
  const primaryMethod = paymentMethods[0] || null;
  const unread = notifications.filter((item) => !item.read).length;
  const [sheet, setSheet] = useState<'help' | 'reset' | 'signout' | null>(null);

  useEffect(() => {
    if (!sheet) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSheet(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);

  const copyHandle = async () => {
    const ok = await copyText(`$${profile.cashtag}`);
    notify(ok ? 'Cashtag copied.' : 'Could not copy the cashtag.');
  };

  return (
    <div className="screen profile-screen">
      <header className="screen-top">
        <button type="button" className="round-btn" aria-label="Back to Money" onClick={onBack}>
          <ArrowLeft size={22} />
        </button>
        <h1>Profile</h1>
        <button type="button" className="round-btn" aria-label="Copy cashtag" onClick={copyHandle}>
          <Copy size={20} />
        </button>
      </header>

      <section className="profile-hero">
        <Avatar name={profile.name} color={profile.color} size={84} />
        <h2>{profile.name}</h2>
        <button type="button" className="cashtag-btn lg" onClick={copyHandle}>
          ${profile.cashtag} <Copy size={14} />
        </button>
        <p className="member-since">Member since {profile.joined}</p>
        <button type="button" className="btn btn-surface btn-sm" onClick={onEditProfile}>
          <Pencil size={15} /> Edit profile
        </button>
      </section>

      <div className="profile-stats">
        <button type="button" onClick={onOpenCash}>
          <span>Cash</span>
          <strong>{moneyAbs(balance)}</strong>
        </button>
        <button type="button" onClick={onOpenInvestments}>
          <span>Investments</span>
          <strong>{moneyAbs(portfolioValue(holdings))}</strong>
        </button>
      </div>

      <section className="menu-section">
        <h2 className="menu-label">Account</h2>
        <div className="menu-card">
          <MenuRow
            icon={<Landmark size={19} />}
            label="Linked accounts"
            value={primaryMethod ? `${primaryMethod.label} ••${primaryMethod.last4}` : 'Not linked'}
            onClick={onOpenBank}
          />
          <MenuRow
            icon={<CreditCard size={19} />}
            label="Cash Card"
            value={cardFrozen ? 'Frozen' : 'Active'}
            onClick={onOpenCard}
          />
          <MenuRow
            icon={<Receipt size={19} />}
            label="All activity"
            onClick={onOpenActivity}
          />
          <MenuRow
            icon={<Bell size={19} />}
            label="Notifications"
            value={unread > 0 ? `${unread} unread` : 'All read'}
            onClick={onOpenNotifications}
          />
        </div>
      </section>

      <section className="menu-section">
        <h2 className="menu-label">Account Administration</h2>
        <div className="menu-card">
          <MenuRow
            icon={<ShieldCheck size={19} />}
            label="Account Administration"
            onClick={onOpenAccountPortal}
          />
        </div>
      </section>

      <section className="menu-section">
        <h2 className="menu-label">Preferences</h2>
        <div className="menu-card">
          <ToggleRow
            icon={<Bell size={19} />}
            label="Push notifications"
            sub="Requests, deposits, and card alerts"
            checked={settings.pushNotifications}
            onChange={(value) => {
              setSetting('pushNotifications', value);
              notify(value ? 'Push notifications on.' : 'Push notifications off.');
            }}
          />
          <ToggleRow
            icon={<ScanFace size={19} />}
            label="Require Face ID"
            sub="Ask before sending money"
            checked={settings.faceId}
            onChange={(value) => {
              setSetting('faceId', value);
              notify(value ? 'Face ID required for sends.' : 'Face ID turned off.');
            }}
          />
        </div>
      </section>

      <section className="menu-section">
        <h2 className="menu-label">Support</h2>
        <div className="menu-card">
          <MenuRow
            icon={<HelpCircle size={19} />}
            label="Help & support"
            onClick={() => setSheet('help')}
          />
          <MenuRow
            icon={<MessageCircle size={19} />}
            label="Contact support"
            onClick={onOpenSupport}
          />
          <MenuRow
            icon={<ShieldCheck size={19} />}
            label="Security settings"
            onClick={onOpenAccountPortal}
          />
        </div>
      </section>

      <div className="profile-actions">
        <button type="button" className="btn btn-surface btn-block" onClick={() => setSheet('signout')}>
          <LogOut size={17} /> Sign out
        </button>
      </div>

      {sheet === 'help' && <HelpSheet onClose={() => setSheet(null)} onOpenSupport={onOpenSupport} />}
      {sheet === 'signout' && <SignOutSheet onClose={() => setSheet(null)} />}
    </div>
  );
}
