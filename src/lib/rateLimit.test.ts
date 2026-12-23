import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkClientRateLimit,
  parseDeviceLabel,
  parseHaxchatQrPayload,
  resetClientRateLimit,
  SlidingWindowLimiter,
} from './rateLimit.ts';

test('SlidingWindowLimiter allows requests up to limit and blocks excess until window expires', () => {
  const limiter = new SlidingWindowLimiter(3, 10_000);
  const t0 = 1_000_000;

  assert.equal(limiter.consume('ip1', t0).allowed, true);
  assert.equal(limiter.consume('ip1', t0 + 100).remaining, 1);
  assert.equal(limiter.consume('ip1', t0 + 200).allowed, true);

  const blocked = limiter.consume('ip1', t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds >= 9 && blocked.retryAfterSeconds <= 10);

  // Separate key is unaffected
  assert.equal(limiter.consume('ip2', t0 + 300).allowed, true);

  // After window slides past t0, a slot frees up
  assert.equal(limiter.consume('ip1', t0 + 10_001).allowed, true);
});

test('SlidingWindowLimiter prunes expired buckets', () => {
  const limiter = new SlidingWindowLimiter(2, 5_000);
  limiter.consume('old', 1000);
  limiter.consume('fresh', 6500);
  limiter.prune(7000);
  assert.equal(limiter.size, 1);
});

test('checkClientRateLimit returns friendly error message when throttled', () => {
  resetClientRateLimit('community_create', 'u-test');
  assert.equal(checkClientRateLimit('community_create', 'u-test', 10_000).allowed, true);
  assert.equal(checkClientRateLimit('community_create', 'u-test', 10_100).allowed, true);
  assert.equal(checkClientRateLimit('community_create', 'u-test', 10_200).allowed, true);
  const blocked = checkClientRateLimit('community_create', 'u-test', 10_300);
  assert.equal(blocked.allowed, false);
  assert.match(blocked.message ?? '', /Rate limit reached/);
});

test('parseDeviceLabel detects browser and platform accurately', () => {
  const info = parseDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36');
  assert.equal(info.browser, 'Chrome');
  assert.equal(info.platform, 'Windows');
  assert.equal(info.deviceName, 'Chrome on Windows');
});

test('parseHaxchatQrPayload supports profile URLs, device link URIs, and manual pairing codes', () => {
  assert.deepEqual(parseHaxchatQrPayload('https://haxchat.nileshbarela.site/u/HackifyPro'), {
    kind: 'profile',
    username: 'hackifypro',
  });
  assert.deepEqual(parseHaxchatQrPayload('haxchat://link?pair=pair_123&code=ABCD-2345'), {
    kind: 'link_device',
    pairId: 'pair_123',
    code: 'ABCD-2345',
  });
  assert.deepEqual(parseHaxchatQrPayload('https://haxchat.nileshbarela.site/link-device?pair=pair_9&code=WXYZ-5678'), {
    kind: 'link_device',
    pairId: 'pair_9',
    code: 'WXYZ-5678',
  });
  assert.deepEqual(parseHaxchatQrPayload('abcd-2345'), {
    kind: 'link_device',
    code: 'ABCD-2345',
  });
  assert.equal(parseHaxchatQrPayload('https://example.com/random'), null);
});
