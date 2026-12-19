import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { NOTIFICATIONS_CHANGED, notificationsApi } from '../../api/notifications.api';
import { Icon } from '../ui/Icon';
import { useWhenChanged } from '../../hooks/useLiveUpdates';

const CHECK_EVERY_MS = 5 * 60 * 1000;

/** Bell with the number of unread notifications. Checked on every page change and every 5 minutes. */
export function NotificationBell() {
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let open = true;
    const check = () =>
      notificationsApi
        .list()
        .then((d) => open && setUnread(d.unreadCount))
        .catch(() => {});
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    window.addEventListener(NOTIFICATIONS_CHANGED, check);
    return () => {
      open = false;
      clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_CHANGED, check);
    };
  }, [pathname]);

  useWhenChanged(['tasks', 'notes', 'health', 'circle', 'sos'], () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED)));

  return (
    <Link
      to="/notifications"
      aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}
      className="relative p-2 rounded-xl text-on-surface-variant hover:bg-surface-container"
    >
      <Icon name="notifications" size={24} />
      {unread > 0 && (
        <span className="absolute top-0 right-0 min-w-5 h-5 px-1 rounded-full bg-error text-on-error text-xs font-bold flex items-center justify-center">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </Link>
  );
}
