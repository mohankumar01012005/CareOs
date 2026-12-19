import test from 'node:test';
import assert from 'node:assert/strict';
import { STANDARD, readRanges } from './ranges.js';

test('the standard ranges can be saved as they are', () => {
  assert.deepEqual(readRanges(STANDARD), { ranges: STANDARD });
});

test('typed text becomes numbers', () => {
  const { ranges } = readRanges({ ...STANDARD, bpSystolicMax: ' 160 ', temperatureMax: '99.9' });
  assert.equal(ranges.bpSystolicMax, 160);
  assert.equal(ranges.temperatureMax, 99.9);
});

test('wrong numbers are named by box', () => {
  const wrong = (change) => Object.keys(readRanges({ ...STANDARD, ...change }).errors ?? {});
  assert.deepEqual(wrong({ bpSystolicMax: '' }), ['bpSystolicMax']);
  assert.deepEqual(wrong({ bpSystolicMax: '180' }), ['bpSystolicMax']); // danger limit
  assert.deepEqual(wrong({ bpSystolicMax: '150.5' }), ['bpSystolicMax']);
  assert.deepEqual(wrong({ spO2Min: '88' }), ['spO2Min']);
  assert.deepEqual(wrong({ bpDiastolicMin: '95' }), ['bpDiastolicMax']); // lowest above highest
  assert.deepEqual(wrong({ heartRateMin: 'abc' }), ['heartRateMin']);
});
