import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indianMobile, invitedName, showMobile } from './phone.js';

test('Indian mobile numbers in any usual form', () => {
  for (const typed of ['9876543210', '98765 43210', '09876543210', '919876543210', '+91 98765-43210']) {
    assert.equal(indianMobile(typed), '+919876543210', typed);
  }
  for (const typed of ['', undefined, '12345', '5876543210', '+12025550123', '98765432101']) {
    assert.equal(indianMobile(typed), null, String(typed));
  }
});

test('shown in the usual way, also for invites', () => {
  assert.equal(showMobile('+919876543210'), '98765 43210');
  assert.equal(invitedName({ email: '', phone: '+919876543210' }), '98765 43210');
  assert.equal(invitedName({ email: 'a@example.com', phone: null }), 'a@example.com');
});
