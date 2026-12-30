import {
  ArrowDownLeft,
  Banknote,
  Bell,
  CreditCard,
  TrendingUp,
} from 'lucide-react';
import { timeAgo } from '../data';
import { useStore } from '../store';
import type { NotificationItem } from '../types';
import { FlowHeader, cx } from '../ui';

function NotificationIcon({ item }: { item: NotificationItem }) {
  if (item.kind === 'request') return <ArrowDownLeft size={19} />;
  if (item.kind === 'market') return <TrendingUp size={19} />;
  if (item.kind === 'deposit') return <Banknote size={19} />;
  if (item.kind === 'card') return <CreditCard size={19} />;
  return <Bell size={19} />;
}

export function NotificationsFlow({ onClose }: { onClose: () => void }) {
  const { notifications, markNotificationsRead } = useStore();
  const sorted = [...notifications].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );
  const unread = sorted.filter((item) => !item.read).length;

  return (
    <div className="flow-screen">
      <FlowHeader title="Notifications" onBack={onClose} />
      <div className="flow-body notifications-flow">
        <div className="notif-top">
          <span>{unread > 0 ? `${unread} unread` : 'You are all caught up'}</span>
          {unread > 0 && (
            <button type="button" className="text-btn" onClick={markNotificationsRead}>
              Mark all read
            </button>
          )}
        </div>

        {sorted.length > 0 ? (
          <div className="notif-list">
            {sorted.map((item) => (
              <article className={cx('notif-row', !item.read && 'unread')} key={item.id}>
                <span className={cx('notif-icon', `kind-${item.kind}`)}>
                  <NotificationIcon item={item} />
                </span>
                <div className="notif-copy">
                  <strong>{item.title}</strong>
                  <p>{item.body}</p>
                  <span className="notif-time">{timeAgo(item.date)}</span>
                </div>
                {!item.read && <span className="notif-unread" aria-label="Unread" />}
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-card">
            <strong>No notifications</strong>
            <span>Updates about money and your card will show up here.</span>
          </div>
        )}
      </div>
    </div>
  );
}
