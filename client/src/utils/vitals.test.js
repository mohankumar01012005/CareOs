import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReading, mainValue, medicinesTaken, normalBand, readMeasurements, readingStatus } from './vitals.js';

test('readings are shown with their unit', () => {
  assert.equal(formatReading('BLOOD_PRESSURE', { systolic: 160, diastolic: 100 }), '160/100 mmHg');
  assert.equal(formatReading('TEMPERATURE', { temperature: 98.64 }), '98.6°F');
  assert.equal(formatReading('OXYGEN_SATURATION', {}), '--%');
});

test('a temperature in °C is drawn in °F', () => {
  assert.equal(Math.round(mainValue('TEMPERATURE', { temperature: 37, temperatureUnit: 'C' }) * 10) / 10, 98.6);
  assert.equal(mainValue('WEIGHT', {}), null);
});

test('normal range comes from the patient; weight has none', () => {
  assert.deepEqual(normalBand('BLOOD_PRESSURE', { bpSystolicMin: 100, bpSystolicMax: 150 }), [100, 150]);
  assert.equal(normalBand('WEIGHT', {}), null);
  assert.equal(normalBand('BLOOD_SUGAR', null), null);
});

test('status words follow the server', () => {
  assert.equal(readingStatus({ alertSeverity: 'NORMAL' }).label, 'Normal');
  assert.equal(readingStatus({ alertSeverity: 'WARNING', abnormalReasons: ['HIGH_SYSTOLIC_BP'] }).label, 'High');
  assert.equal(
    readingStatus({ alertSeverity: 'CRITICAL', abnormalReasons: ['CRITICAL_HYPOGLYCEMIA'] }).label,
    'Critical, too low'
  );
  assert.equal(
    readingStatus({ alertSeverity: 'CRITICAL', abnormalReasons: ['CRITICAL_HYPERGLYCEMIA'] }).label,
    'Critical, too high'
  );
});

test('typed readings are checked before saving', () => {
  assert.deepEqual(readMeasurements('BLOOD_PRESSURE', { systolic: '128', diastolic: '82', pulse: '' }).measurements, {
    systolic: 128,
    diastolic: 82,
  });
  assert.equal(readMeasurements('BLOOD_PRESSURE', { systolic: '128' }).field, 'diastolic');
  assert.equal(readMeasurements('BLOOD_PRESSURE', { systolic: '80', diastolic: '120' }).field, 'systolic');
  assert.equal(readMeasurements('BLOOD_SUGAR', { sugarLevel: '5' }).field, 'sugarLevel');
  assert.equal(readMeasurements('OXYGEN_SATURATION', { spO2: '97.5' }).field, 'spO2');
  assert.deepEqual(readMeasurements('BLOOD_SUGAR', { sugarLevel: '110' }, 'FASTING').measurements, {
    sugarLevel: 110,
    mealContext: 'FASTING',
  });
});

test('medicines taken is not 100% when nothing was marked', () => {
  const brief = (totalScheduled, adherenceRate) => ({ medications: { adherenceRate, doseMetrics: { totalScheduled } } });
  assert.equal(medicinesTaken(brief(0, '100%')), '--');
  assert.equal(medicinesTaken(brief(5, '80%')), '80%');
});
