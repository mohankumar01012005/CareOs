import { ROLE_LABELS } from '../constants/roles.js';
import { VITALS } from './vitals.js';

const clock = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return '';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/** Text, icon and page for one entry of the bell list. Null for a type this version does not know. */
export function describeNotification({ type, data = {} }) {
  const who = data.actorName || 'Someone';
  const patient = data.patientName || 'the patient';
  switch (type) {
    case 'TASK_ASSIGNED':
      return { title: `${who} gave you a task for ${patient}`, detail: data.taskTitle, icon: 'check_box', path: '/tasks' };
    case 'NOTE_URGENT':
      return { title: `${who} wrote an urgent note about ${patient}`, detail: 'Open to read', icon: 'edit_note', path: '/notes' };
    case 'VITAL_ABNORMAL':
      return {
        title: `${patient}'s new reading needs attention`,
        detail: VITALS[data.vitalType]?.label,
        icon: 'vital_signs',
        path: '/health',
      };
    case 'MEMBER_JOINED':
      return { title: `${who} joined ${patient}'s family`, detail: ROLE_LABELS[data.role], icon: 'group_add', path: '/circle' };
    case 'DOSE_MISSED':
      return {
        title: `${patient}'s ${clock(data.time)} medicine was not marked as given`,
        detail: data.medicines,
        icon: 'medication',
        path: '/medicines',
      };
    case 'MEDICINE_CHANGED': {
      const did = { ADDED: 'added', STOPPED: 'stopped' }[data.change] || 'changed';
      return { title: `${who} ${did} a medicine`, detail: data.medicines, icon: 'medication', path: '/medicines' };
    }
    case 'CHECK_IN': {
      const text = {
        OK: 'is OK today',
        UNWELL: 'does not feel well',
        CALL_ME: 'asks for a call',
        COME: 'asks somebody to come',
        NEED_THINGS: 'needs something',
      }[data.feeling];
      return text ? { title: `${patient} ${text}`, detail: null, icon: data.feeling === 'OK' ? 'check_circle' : 'call', path: '/dashboard' } : null;
    }
    case 'CHECK_IN_MISSED':
      return { title: `${patient} has not said "I am OK" by ${clock(data.time)}`, detail: 'Please call', icon: 'call', path: '/dashboard' };
    case 'CHECK_IN_REMINDER':
      return { title: 'How are you today?', detail: 'Tap "I am OK today" in the phone app', icon: 'check_circle', path: '/dashboard' };
    case 'WITH_PATIENT_ASK':
      return { title: `${who} is with the patient and asks to mark the daily routine`, detail: 'Answer in the phone app', icon: 'groups', path: '/dashboard' };
    case 'WITH_PATIENT_ANSWER':
      return {
        title: data.mode === 'OFF' ? 'You can see the daily routine, but not mark it now' : `You can mark the daily routine${data.mode === 'TODAY' ? ' today' : ''}`,
        detail: 'See the phone app',
        icon: 'groups',
        path: '/dashboard',
      };
    case 'EXPENSE_ADDED': {
      const amount = `₹${((data.amount || 0) / 100).toLocaleString('en-IN')}`;
      return {
        title: data.receiverName ? `${who} wrote down that ${amount} was given back` : `${who} added an expense: ${amount}`,
        detail: data.receiverName ? `${data.payerName} → ${data.receiverName}` : `Paid by ${data.payerName || who}. See the phone app`,
        icon: 'payments',
        path: '/dashboard',
      };
    }
    case 'STOCK_LOW':
      return {
        title: `${patient}'s medicines need to be bought soon`,
        detail: data.medicines,
        icon: 'shopping_cart',
        path: '/medicines',
      };
    case 'VISIT_SOON': {
      const day = data.when === 'TODAY' ? 'today' : 'tomorrow';
      const time = clock(data.time);
      return {
        title: `${patient} has a doctor visit ${day}${time ? ` at ${time}` : ''}`,
        detail: [data.actorName, 'See the phone app for what to take'].filter(Boolean).join(' · '),
        icon: 'stethoscope',
        path: '/dashboard',
      };
    }
    case 'SOS':
      return { title: `SOS: ${who} needs help`, detail: patient, icon: 'emergency', path: '/dashboard' };
    case 'SOS_OVER':
      return { title: `${who} marked the SOS as over`, detail: patient, icon: 'check_circle', path: '/dashboard' };
    default:
      return null;
  }
}
