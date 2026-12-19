import { apiClient } from './client';

const base = (circleId) => `/api/care-circles/${circleId}/health`;
const send = (method, url, body) => apiClient(url, { method, body: JSON.stringify(body) });

/** Health readings, symptoms, trends and the Doctor's Brief. These answers are not wrapped in `data`. */
export const healthApi = {
  /** { dataPoints, summary } */
  getTrends: (circleId, vitalType, days) =>
    apiClient(`${base(circleId)}/vitals/trends?vitalType=${vitalType}&days=${days}`),
  getRecent: async (circleId, vitalType) =>
    (await apiClient(`${base(circleId)}/vitals?vitalType=${vitalType}&limit=10`)).vitalReadings || [],
  getAlerts: async (circleId) => (await apiClient(`${base(circleId)}/vitals/alerts?limit=5`)).alerts || [],
  getBaseline: async (circleId) => (await apiClient(`${base(circleId)}/baseline`)).baseline,
  saveBaseline: (circleId, ranges) => send('PUT', `${base(circleId)}/baseline`, ranges),
  getActiveSymptoms: async (circleId) =>
    (await apiClient(`${base(circleId)}/symptoms?isOngoing=true&limit=50`)).symptomLogs || [],
  getDoctorsBrief: async (circleId, days = 30) =>
    (await apiClient(`${base(circleId)}/doctors-brief?days=${days}`)).doctorsBrief,
  recordVital: async (circleId, body) => (await send('POST', `${base(circleId)}/vitals`, body)).vitalReading,
  deleteVital: (circleId, id) => apiClient(`${base(circleId)}/vitals/${id}`, { method: 'DELETE' }),
  recordSymptom: async (circleId, body) => (await send('POST', `${base(circleId)}/symptoms`, body)).symptomLog,
  endSymptom: (circleId, id) => send('PATCH', `${base(circleId)}/symptoms/${id}`, { isOngoing: false }),
};
