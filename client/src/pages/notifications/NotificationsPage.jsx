import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { notificationsApi } from '../../api/notifications.api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { useCareCircle } from '../../hooks/useCareCircle';
import { describeNotification } from '../../utils/notifications';

const dayTime = (d) =>
  new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Tasks given to me, urgent notes, readings that need attention, missed doses and new members. */
export function NotificationsPage() {
  const navigate = useNavigate();
  const { selectCircle } = useCareCircle();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setList(await notificationsApi.list());
    } catch (err) {
      setError(err.message || 'Could not load notifications.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const open = (item, path) => {
    if (!item.readAt) notificationsApi.markRead([item.id]).catch(() => {});
    selectCircle(item.careCircle);
    navigate(path);
  };
  const readAll = async () => {
    try {
      await notificationsApi.markRead();
      load();
    } catch (err) {
      setError(err.message || 'Could not save. Please try again.');
    }
  };

  const items = (list?.notifications || []).map((n) => ({ n, text: describeNotification(n) })).filter((x) => x.text);

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-3xl font-bold text-on-surface">Notifications</h1>
        {list?.unreadCount > 0 && (
          <Button variant="outline" size="lg" icon="done_all" onClick={readAll}>
            Mark all as read
          </Button>
        )}
      </div>

      {error && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
          <Button variant="outline" icon="refresh" onClick={load}>
            Try again
          </Button>
        </Card>
      )}
      {!list && !error && <LoadingSpinner size="lg" />}
      {list && items.length === 0 && (
        <EmptyState
          icon="notifications"
          title="Nothing new"
          description="New tasks, urgent notes and health alerts will show here."
        />
      )}

      <ul className="space-y-2">
        {items.map(({ n, text }) => (
          <li key={n.id}>
            <button
              type="button"
              onClick={() => open(n, text.path)}
              className={`w-full text-left flex items-center gap-4 p-4 rounded-2xl border bg-surface-container-lowest hover:bg-surface-container-low ${
                n.readAt ? 'border-outline-variant/40' : 'border-primary'
              }`}
            >
              <Icon name={text.icon} size={26} className="shrink-0 text-primary" />
              <span className="flex-1 min-w-0">
                <span className={`block text-base ${n.readAt ? '' : 'font-bold'}`}>{text.title}</span>
                {text.detail && <span className="block text-sm">{text.detail}</span>}
                <span className="block text-xs text-on-surface-variant">{dayTime(n.createdAt)}</span>
              </span>
              {!n.readAt && <span className="text-xs font-bold text-primary">New</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
