import { apiClient } from './client';

/** The bell listens for this to update its number. */
export const NOTIFICATIONS_CHANGED = 'careos:notifications_changed';

export const notificationsApi = {
  /** { notifications, unreadCount } */
  list: async () => (await apiClient('/api/notifications?all=1')).data,
  /** Without ids, everything is marked as read. */
  async markRead(ids) {
    await apiClient('/api/notifications/read', { method: 'PATCH', body: JSON.stringify(ids ? { ids } : {}) });
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED));
  },
};
