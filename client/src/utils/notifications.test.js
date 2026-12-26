import test from 'node:test';
import assert from 'node:assert/strict';
import { describeNotification } from './notifications.js';

const data = {
  actorName: 'Asha',
  patientName: 'Ramesh',
  vitalType: 'BLOOD_PRESSURE',
  role: 'FAMILY_MEMBER',
  time: '20:30',
  medicines: 'Metformin 500mg',
};

test('each kind of alert has words and a page', () => {
  for (const type of ['TASK_ASSIGNED', 'NOTE_URGENT', 'VITAL_ABNORMAL', 'MEMBER_JOINED', 'DOSE_MISSED', 'STOCK_LOW', 'VISIT_SOON']) {
    const d = describeNotification({ type, data });
    assert.ok(d.title.includes('Ramesh') && d.path.startsWith('/') && !d.title.includes('undefined'), type);
  }
  assert.equal(
    describeNotification({ type: 'DOSE_MISSED', data }).title,
    "Ramesh's 8:30 PM medicine was not marked as given"
  );
});

test('a doctor visit says the day, and the time only if there is one', () => {
  const visit = (extra) => describeNotification({ type: 'VISIT_SOON', data: { patientName: 'Ramesh', actorName: 'Dr. Verma', ...extra } });
  assert.equal(visit({ when: 'TODAY', time: '11:00' }).title, 'Ramesh has a doctor visit today at 11:00 AM');
  assert.equal(visit({ when: 'TOMORROW' }).title, 'Ramesh has a doctor visit tomorrow');
});

test('a medicine changed by the patient says what they did, and which one', () => {
  const d = describeNotification({ type: 'MEDICINE_CHANGED', data: { actorName: 'Ramesh', change: 'STOPPED', medicines: 'Metformin 500mg' } });
  assert.equal(d.title, 'Ramesh stopped a medicine');
  assert.equal(d.detail, 'Metformin 500mg');
});

test('an unknown kind from a newer server is skipped, not a crash', () => {
  assert.equal(describeNotification({ type: 'SOMETHING_NEW' }), null);
});
