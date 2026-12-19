import { apiClient } from './client';

/** Sent on window after an SOS changed, so the red bar updates at once. */
export const SOS_CHANGED = 'careos:sos-changed';

const base = (circleId) => `/api/care-circles/${circleId}/sos`;

/** Ask the family for help, and see who answered. */
export const sosApi = {
  async listOpen(circleId) {
    return (await apiClient(base(circleId), { method: 'GET' })).data.alerts;
  },
  async send(circleId, location) {
    return (await apiClient(base(circleId), { method: 'POST', body: JSON.stringify({ location }) })).data.sos;
  },
  async setLocation(circleId, id, location) {
    const body = JSON.stringify({ location });
    return (await apiClient(`${base(circleId)}/${id}/location`, { method: 'PATCH', body })).data.sos;
  },
  async helping(circleId, id) {
    return (await apiClient(`${base(circleId)}/${id}/helping`, { method: 'POST' })).data.sos;
  },
  async resolve(circleId, id) {
    return (await apiClient(`${base(circleId)}/${id}/resolve`, { method: 'POST' })).data.sos;
  },
};
