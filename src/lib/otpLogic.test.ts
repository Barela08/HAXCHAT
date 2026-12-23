import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOtpEmailHtml,
  buildOtpEmailText,
  generateOtpCode,
  maskEmail,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  OtpStore,
} from './otpLogic.ts';

const TEST_SECRET = 'unit-test-hmac-secret-value-12345';

test('generateOtpCode returns a 6-digit numeric string', () => {
  for (let i = 0; i < 20; i += 1) {
    const code = generateOtpCode();
    assert.match(code, /^\d{6}$/);
  }
});

test('maskEmail protects local part while preserving domain', () => {
  assert.equal(maskEmail('barelanilesh483@gmail.com'), 'ba****3@gmail.com');
  assert.equal(maskEmail('ab@example.com'), 'a***@example.com');
});

test('OtpStore accepts valid code once and rejects reuse', () => {
  const store = new OtpStore(TEST_SECRET);
  const t0 = 1_700_000_000_000;
  const { code } = store.createChallenge('uid-1', 'user@example.com', '127.0.0.1', t0);

  const ok = store.verify('uid-1', 'user@example.com', code, t0 + 1000);
  assert.equal(ok.ok, true);

  const reuse = store.verify('uid-1', 'user@example.com', code, t0 + 2000);
  assert.equal(reuse.ok, false);
  if (!reuse.ok) assert.equal(reuse.reason, 'already_used');
});

test('OtpStore rejects wrong OTP, counts attempts, and locks out after max attempts', () => {
  const store = new OtpStore(TEST_SECRET);
  const t0 = 1_700_000_000_000;
  store.createChallenge('uid-1', 'user@example.com', '127.0.0.1', t0, '654321');

  for (let i = 1; i < OTP_MAX_ATTEMPTS; i += 1) {
    const res = store.verify('uid-1', 'user@example.com', '000000', t0 + i * 1000);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.reason, 'mismatch');
      assert.equal(res.attemptsRemaining, OTP_MAX_ATTEMPTS - i);
    }
  }

  const locked = store.verify('uid-1', 'user@example.com', '000000', t0 + 10_000);
  assert.equal(locked.ok, false);
  if (!locked.ok) assert.equal(locked.reason, 'max_attempts');

  // Even the right code fails after lockout
  const afterLock = store.verify('uid-1', 'user@example.com', '654321', t0 + 11_000);
  assert.equal(afterLock.ok, false);
  if (!afterLock.ok) assert.equal(afterLock.reason, 'max_attempts');
});

test('OtpStore rejects expired OTP', () => {
  const store = new OtpStore(TEST_SECRET);
  const t0 = 1_700_000_000_000;
  const { code } = store.createChallenge('uid-1', 'user@example.com', '127.0.0.1', t0);

  const expired = store.verify('uid-1', 'user@example.com', code, t0 + OTP_TTL_MS + 1);
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.reason, 'expired');
});

test('OtpStore enforces resend cooldown and invalidates previous code on resend', () => {
  const store = new OtpStore(TEST_SECRET);
  const t0 = 1_700_000_000_000;
  const first = store.createChallenge('uid-1', 'user@example.com', '127.0.0.1', t0, '111111');

  const blocked = store.canSend('user@example.com', '127.0.0.1', t0 + 20_000);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.reason, 'cooldown');

  const allowed = store.canSend('user@example.com', '127.0.0.1', t0 + OTP_RESEND_COOLDOWN_MS + 1);
  assert.equal(allowed.ok, true);

  const second = store.createChallenge('uid-1', 'user@example.com', '127.0.0.1', t0 + OTP_RESEND_COOLDOWN_MS + 1, '222222');

  const oldCheck = store.verify('uid-1', 'user@example.com', first.code, t0 + OTP_RESEND_COOLDOWN_MS + 2000);
  assert.equal(oldCheck.ok, false);
  if (!oldCheck.ok) assert.equal(oldCheck.reason, 'mismatch');

  const newCheck = store.verify('uid-1', 'user@example.com', second.code, t0 + OTP_RESEND_COOLDOWN_MS + 3000);
  assert.equal(newCheck.ok, true);
});

test('OtpStore enforces per-email hourly rate limit', () => {
  const store = new OtpStore(TEST_SECRET);
  let now = 1_700_000_000_000;
  for (let i = 0; i < 5; i += 1) {
    assert.equal(store.canSend('limit@example.com', '10.0.0.1', now).ok, true);
    store.createChallenge('uid-9', 'limit@example.com', '10.0.0.1', now);
    now += OTP_RESEND_COOLDOWN_MS + 1000;
  }
  const limited = store.canSend('limit@example.com', '10.0.0.1', now);
  assert.equal(limited.ok, false);
  if (!limited.ok) assert.equal(limited.reason, 'rate_limited');
});

test('Email templates include HAXCHAT, HackifyPro, expiry, and code', () => {
  const text = buildOtpEmailText('948271', 5);
  const html = buildOtpEmailHtml('948271', 5);
  assert.match(text, /948271/);
  assert.match(text, /HackifyPro/);
  assert.match(text, /5 minutes/);
  assert.match(html, /HAXCHAT/);
  assert.match(html, /HackifyPro/);
  assert.match(html, /9 4 8 2 7 1/);
});
