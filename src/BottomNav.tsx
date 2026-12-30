import { Clock, Landmark } from 'lucide-react';
import { cx } from './ui';

export type Tab = 'money' | 'activity';
export type NavTone = 'light' | 'dark' | 'green';

/**
 * Floating three-control navigation used across the app:
 * Home (bank-like glyph), Pay ($), Activity (clock with unread badge).
 */
export function BottomNav({
  active,
  activePage,
  payMode = false,
  tone = 'light',
  onHome,
  onPay,
  onActivity,
  activityBadge = 0,
  payBadge = 0,
}: {
  active: Tab;
  activePage: string | null;
  payMode?: boolean;
  tone?: NavTone;
  onHome: () => void;
  onPay: () => void;
  onActivity: () => void;
  activityBadge?: number;
  payBadge?: number;
}) {
  const homeActive = !payMode && active === 'money' && !activePage;
  const activityActive = !payMode && active === 'activity' && !activePage;

  return (
    <nav className={cx('bottom-nav cash-nav', `cash-nav-${tone}`)} aria-label="Main navigation">
      <button
        type="button"
        className={cx('cash-nav-btn', homeActive && 'active')}
        aria-current={homeActive ? 'page' : undefined}
        aria-label="Home"
        onClick={onHome}
      >
        <Landmark size={24} strokeWidth={2} />
      </button>

      <button
        type="button"
        className={cx('cash-nav-btn', payMode && 'active')}
        aria-current={payMode ? 'page' : undefined}
        aria-label={payMode ? 'Pay' : payBadge > 0 ? `Pay, ${payBadge} requests to pay` : 'Pay'}
        onClick={onPay}
      >
        <span className="cash-nav-dollar" aria-hidden="true">
          $
        </span>
        {!payMode && payBadge > 0 && <span className="cash-nav-dot" aria-hidden="true" />}
      </button>

      <button
        type="button"
        className={cx('cash-nav-btn', activityActive && 'active')}
        aria-current={activityActive ? 'page' : undefined}
        aria-label={activityBadge > 0 ? `Activity, ${activityBadge} notifications` : 'Activity'}
        onClick={onActivity}
      >
        <Clock size={24} strokeWidth={2} />
        {activityBadge > 0 && <span className="nav-badge cash-nav-badge">{activityBadge}</span>}
      </button>
    </nav>
  );
}
