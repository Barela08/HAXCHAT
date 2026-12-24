import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeUpdateTimestamps,
  executeDualWrite,
  executeFailoverRead,
  filterActiveUpdates,
  isFailoverError,
  sanitizeMediaPath,
  UPDATE_TTL_MS,
  type SyncQueueItem,
} from './hybridCore.ts';

test('isFailoverError detects outage, network, timeout, and quota errors', () => {
  assert.equal(isFailoverError(new Error('Failed to fetch')), true);
  assert.equal(isFailoverError(new Error('Firebase quota exceeded')), true);
  assert.equal(isFailoverError(new Error('resource-exhausted')), true);
  assert.equal(isFailoverError(new Error('HTTP 503 unavailable')), true);
  assert.equal(isFailoverError(new Error('Rate limit reached 429')), true);
  assert.equal(isFailoverError(new Error('Invalid username format')), false);
});

test('computeUpdateTimestamps sets expires_at to exactly +24 hours', () => {
  const base = '2026-12-24T10:00:00.000Z';
  const result = computeUpdateTimestamps(base);
  assert.equal(result.created_at, base);
  assert.equal(Date.parse(result.expires_at) - Date.parse(result.created_at), UPDATE_TTL_MS);
});

test('filterActiveUpdates keeps only updates with expires_at > now()', () => {
  const now = Date.parse('2026-12-24T12:00:00.000Z');
  const items = [
    { id: 'active', expires_at: '2026-12-25T11:59:59.000Z' },
    { id: 'expired_exact', expires_at: '2026-12-24T12:00:00.000Z' },
    { id: 'expired_old', expires_at: '2026-12-23T12:00:00.000Z' },
    { id: 'missing', expires_at: null },
  ];
  const filtered = filterActiveUpdates(items, now);
  assert.deepEqual(
    filtered.map((x) => x.id),
    ['active'],
  );
});

test('sanitizeMediaPath blocks path traversal and unsafe characters', () => {
  assert.equal(sanitizeMediaPath('updates/user1/photo.jpg'), 'updates/user1/photo.jpg');
  assert.equal(sanitizeMediaPath('/messages/user1/vid.mp4'), 'messages/user1/vid.mp4');
  assert.equal(sanitizeMediaPath('../secret.env'), null);
  assert.equal(sanitizeMediaPath('updates/../admin/x.png'), null);
  assert.equal(sanitizeMediaPath('updates\\user1\\x.png'), null);
  assert.equal(sanitizeMediaPath('updates/user1/bad file.jpg'), null);
});

test('executeDualWrite fails over to Supabase and queues Firebase sync when Firebase is down', async () => {
  const queued: SyncQueueItem[] = [];
  const res = await executeDualWrite({
    table: 'messages',
    recordId: 'msg_1',
    chatId: 'chat_1',
    payload: { id: 'msg_1', text: 'hello' },
    firebaseConfigured: true,
    supabaseConfigured: true,
    writeFirebase: async () => {
      throw new Error('Firebase quota exceeded');
    },
    writeSupabase: async () => {},
    enqueueSync: (item) => queued.push(item),
    now: 1000,
  });

  assert.equal(res.ok, true);
  assert.equal(res.firebaseOk, false);
  assert.equal(res.supabaseOk, true);
  assert.equal(res.usedFailover, true);
  assert.equal(res.primarySource, 'supabase');
  assert.equal(queued.length, 1);
  assert.equal(queued[0].target, 'firebase');
});

test('executeDualWrite fails over to Firebase and queues Supabase sync when Supabase is down', async () => {
  const queued: SyncQueueItem[] = [];
  const res = await executeDualWrite({
    table: 'updates',
    recordId: 'upd_1',
    payload: { id: 'upd_1', text: 'status' },
    firebaseConfigured: true,
    supabaseConfigured: true,
    writeFirebase: async () => {},
    writeSupabase: async () => {
      throw new Error('503 Service Unavailable');
    },
    enqueueSync: (item) => queued.push(item),
    now: 2000,
  });

  assert.equal(res.ok, true);
  assert.equal(res.firebaseOk, true);
  assert.equal(res.supabaseOk, false);
  assert.equal(res.usedFailover, true);
  assert.equal(res.primarySource, 'firebase');
  assert.equal(queued.length, 1);
  assert.equal(queued[0].target, 'supabase');
});

test('executeFailoverRead seamlessly reads from secondary when primary throws', async () => {
  const res = await executeFailoverRead({
    preferred: 'firebase',
    firebaseConfigured: true,
    supabaseConfigured: true,
    readFirebase: async () => {
      throw new Error('Network error');
    },
    readSupabase: async () => [{ id: 'msg_from_sb' }],
    fallbackValue: [],
  });

  assert.equal(res.source, 'supabase');
  assert.equal(res.usedFailover, true);
  assert.deepEqual(res.data, [{ id: 'msg_from_sb' }]);

  const reverse = await executeFailoverRead({
    preferred: 'supabase',
    firebaseConfigured: true,
    supabaseConfigured: true,
    readFirebase: async () => [{ id: 'msg_from_fb' }],
    readSupabase: async () => {
      throw new Error('Supabase offline');
    },
    fallbackValue: [],
  });

  assert.equal(reverse.source, 'firebase');
  assert.equal(reverse.usedFailover, true);
  assert.deepEqual(reverse.data, [{ id: 'msg_from_fb' }]);
});
