import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatDurationSeconds,
  isDangerousFile,
  sanitizeFileName,
  validateAttachmentBatch,
  validateAttachmentFile,
} from './mediaValidation';

test('blocks executable and script files across extensions and MIME types', () => {
  assert.equal(isDangerousFile('setup.exe'), true);
  assert.equal(isDangerousFile('script.sh'), true);
  assert.equal(isDangerousFile('drop.apk'), true);
  assert.equal(isDangerousFile('evil.html', 'text/html'), true);
  assert.equal(isDangerousFile('vector.svg', 'image/svg+xml'), true);
  assert.equal(isDangerousFile('report.pdf', 'application/pdf'), false);
});

test('validates allowed photos, videos, GIFs, audio, and documents', () => {
  assert.equal(validateAttachmentFile({ name: 'pic.jpg', size: 1024, type: 'image/jpeg' }, 'photo').valid, true);
  assert.equal(validateAttachmentFile({ name: 'clip.mp4', size: 1024 * 1024, type: 'video/mp4' }, 'video').valid, true);
  assert.equal(validateAttachmentFile({ name: 'fun.gif', size: 50000, type: 'image/gif' }, 'gif').valid, true);
  assert.equal(validateAttachmentFile({ name: 'track.mp3', size: 200000, type: 'audio/mpeg' }, 'audio').valid, true);
  assert.equal(validateAttachmentFile({ name: 'invoice.pdf', size: 40000, type: 'application/pdf' }, 'document').valid, true);
  assert.equal(validateAttachmentFile({ name: 'sheet.xlsx', size: 40000, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, 'document').valid, true);
});

test('rejects unsupported, dangerous, empty, and oversized files', () => {
  assert.equal(validateAttachmentFile({ name: 'empty.png', size: 0, type: 'image/png' }, 'photo').valid, false);
  assert.equal(validateAttachmentFile({ name: 'huge.png', size: 15 * 1024 * 1024, type: 'image/png' }, 'photo').valid, false);
  assert.equal(validateAttachmentFile({ name: 'malware.exe', size: 1024, type: 'application/octet-stream' }, 'document').valid, false);
  assert.equal(validateAttachmentFile({ name: 'photo.gif', size: 1024, type: 'image/gif' }, 'photo').valid, false);
});

test('enforces multi-file batch limits and filename sanitization', () => {
  const many = Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.jpg`, size: 1000, type: 'image/jpeg' }));
  assert.equal(validateAttachmentBatch(many).valid, false);
  assert.equal(sanitizeFileName('../../../bad name?.pdf'), 'bad_name_.pdf');
  assert.equal(formatDurationSeconds(125), '2:05');
});
