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
  for (const type of ['TASK_ASSIGNED', 'NOTE_URGENT', 'VITAL_ABNORMAL', 'MEMBER_JOINED', 'DOSE_MISSED']) {
    const d = describeNotification({ type, data });
    assert.ok(d.title.includes('Ramesh') && d.path.startsWith('/') && !d.title.includes('undefined'), type);
  }
  assert.equal(
    describeNotification({ type: 'DOSE_MISSED', data }).title,
    "Ramesh's 8:30 PM medicine was not marked as given"
  );
});

test('an unknown kind from a newer server is skipped, not a crash', () => {
  assert.equal(describeNotification({ type: 'SOMETHING_NEW' }), null);
});
