import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONSENT_PURPOSES,
  createEmptyConsentSelection,
  hashPhoneSha256,
  normalizePhoneE164,
  normalizePickedPhone,
  validatePhoneNumber,
} from './privacy';
import { formatPermissionStateLabel } from './permissions';

test('all consent purposes default strictly unchecked (zero preselected consent)', () => {
  const initial = createEmptyConsentSelection();
  for (const purpose of CONSENT_PURPOSES) {
    assert.equal(purpose.defaultChecked, false, `${purpose.id} must have defaultChecked: false`);
    assert.equal(initial[purpose.id], false, `${purpose.id} must start unchecked`);
  }
  assert.equal(CONSENT_PURPOSES.filter((p) => !p.required).length, 4);
});

test('phone validation enforces valid Indian and international numbers', () => {
  assert.equal(validatePhoneNumber('+91', '9876543210'), null);
  assert.equal(validatePhoneNumber('+91', '98765 43210'), null);
  assert.ok(validatePhoneNumber('+91', '12345'));
  assert.ok(validatePhoneNumber('+91', '1234567890')); // Indian mobile starts 6-9
  assert.equal(validatePhoneNumber('+1', '4155550199'), null);
  assert.ok(validatePhoneNumber('91', '9876543210')); // missing +
});

test('normalizePhoneE164 and normalizePickedPhone return canonical E.164', () => {
  assert.equal(normalizePhoneE164('+91', '98765-43210'), '+919876543210');
  assert.equal(normalizePickedPhone('098765 43210', '+91'), '+919876543210');
  assert.equal(normalizePickedPhone('919876543210', '+91'), '+919876543210');
  assert.equal(normalizePickedPhone('+1 (415) 555-0199', '+91'), '+14155550199');
  assert.equal(normalizePickedPhone('abc', '+91'), null);
});

test('hashPhoneSha256 produces deterministic 64-char hex digest', async () => {
  const h1 = await hashPhoneSha256('+919876543210');
  const h2 = await hashPhoneSha256('+919876543210');
  const h3 = await hashPhoneSha256('+919876543211');
  assert.equal(h1.length, 64);
  assert.match(h1, /^[a-f0-9]{64}$/);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('permission state labels are clear plain English', () => {
  assert.equal(formatPermissionStateLabel('granted'), 'Allowed');
  assert.equal(formatPermissionStateLabel('denied'), 'Blocked');
  assert.equal(formatPermissionStateLabel('not_requested'), 'Not requested yet');
  assert.equal(formatPermissionStateLabel('unsupported'), 'Unsupported on this browser');
});
