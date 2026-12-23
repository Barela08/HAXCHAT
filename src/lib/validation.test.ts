import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytes,
  formatCallDuration,
  getConversationId,
  getInitials,
  getPasswordStrength,
  normalizeUsername,
  sanitizeUrl,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validateUsername,
} from './validation';

test('normalizeUsername strips leading @ and lowercases', () => {
  assert.equal(normalizeUsername('  @Hackify_Dev  '), 'hackify_dev');
});

test('validateUsername enforces format, length, and reserved names', () => {
  assert.equal(validateUsername('ab'), 'Username must be at least 3 characters.');
  assert.equal(validateUsername('a'.repeat(25)), 'Username must be 24 characters or fewer.');
  assert.equal(validateUsername('bad-name!'), 'Username can only contain letters, numbers, and underscores.');
  assert.equal(validateUsername('admin'), 'That username is reserved and unavailable.');
  assert.equal(validateUsername('HAXCHAT'), 'That username is reserved and unavailable.');
  assert.equal(validateUsername('nilesh_barela'), null);
});

test('validateDisplayName checks bounds', () => {
  assert.equal(validateDisplayName('   '), 'Full name is required.');
  assert.equal(validateDisplayName('x'.repeat(61)), 'Name must be 60 characters or fewer.');
  assert.equal(validateDisplayName('Nilesh Barela'), null);
});

test('validateEmail validates standard formats', () => {
  assert.notEqual(validateEmail('not-an-email'), null);
  assert.notEqual(validateEmail(''), null);
  assert.equal(validateEmail('user@example.com'), null);
});

test('validatePassword and getPasswordStrength work accurately', () => {
  assert.notEqual(validatePassword('short1'), null);
  assert.notEqual(validatePassword('allletters'), null);
  assert.equal(validatePassword('SecurePass9!'), null);
  assert.equal(getPasswordStrength('').score, 0);
  assert.equal(getPasswordStrength('SecurePass9!').score, 4);
});

test('getConversationId is deterministic regardless of participant order', () => {
  assert.equal(getConversationId('uid_b', 'uid_a'), 'uid_a_uid_b');
  assert.equal(getConversationId('uid_a', 'uid_b'), 'uid_a_uid_b');
});

test('sanitizeUrl rejects dangerous schemes', () => {
  assert.equal(sanitizeUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeUrl('https://haxchat.nileshbarela.site/u/alice'), 'https://haxchat.nileshbarela.site/u/alice');
  assert.equal(sanitizeUrl('/app/chats'), '/app/chats');
});

test('formatting helpers return accurate output', () => {
  assert.equal(formatCallDuration(0), '00:00');
  assert.equal(formatCallDuration(125), '02:05');
  assert.equal(formatCallDuration(3661), '1:01:01');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(getInitials('Nilesh Barela'), 'NB');
  assert.equal(getInitials('hax'), 'HA');
});
