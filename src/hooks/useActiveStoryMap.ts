import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../lib/firebase';
import type { Story } from '../lib/types';
import { toMillisSafe } from '../lib/validation';

/**
 * Subscribes to active (non-expired) stories visible to the signed-in user
 * and returns the latest active Story per author UID so profile avatars
 * can display a glowing status ring and open the update directly on tap.
 */
export function useActiveStoryMap(uid: string | null | undefined): Map<string, Story> {
  const [storyMap, setStoryMap] = useState<Map<string, Story>>(() => new Map());

  useEffect(() => {
    if (!uid) {
      setStoryMap(new Map());
      return;
    }

    const publicQ = query(
      collection(db, 'stories'),
      where('audience', '==', 'everyone'),
      limit(50),
    );
    const sharedQ = query(
      collection(db, 'stories'),
      where('allowedUids', 'array-contains', uid),
      limit(40),
    );
    const mineQ = query(
      collection(db, 'stories'),
      where('authorUid', '==', uid),
      limit(20),
    );

    let pubDocs: Story[] = [];
    let sharedDocs: Story[] = [];
    let myDocs: Story[] = [];

    const recompute = () => {
      const now = Date.now();
      const latestByUid = new Map<string, Story>();

      for (const s of [...pubDocs, ...sharedDocs, ...myDocs]) {
        if (!s?.storyId || !s?.authorUid) continue;
        const expMs = toMillisSafe(s.expiresAt) || now + 60_000;
        if (expMs <= now) continue;
        if (s.authorUid !== uid && Array.isArray(s.excludedUids) && s.excludedUids.includes(uid)) {
          continue;
        }
        const existing = latestByUid.get(s.authorUid);
        if (
          !existing ||
          (toMillisSafe(s.createdAt) || now + 1000) > (toMillisSafe(existing.createdAt) || 0)
        ) {
          latestByUid.set(s.authorUid, s);
        }
      }

      setStoryMap(latestByUid);
    };

    const unsubPub = onSnapshot(
      publicQ,
      (snap) => {
        pubDocs = snap.docs.map((d) => d.data() as Story);
        recompute();
      },
      () => {},
    );
    const unsubShared = onSnapshot(
      sharedQ,
      (snap) => {
        sharedDocs = snap.docs.map((d) => d.data() as Story);
        recompute();
      },
      () => {},
    );
    const unsubMine = onSnapshot(
      mineQ,
      (snap) => {
        myDocs = snap.docs.map((d) => d.data() as Story);
        recompute();
      },
      () => {},
    );

    return () => {
      unsubPub();
      unsubShared();
      unsubMine();
    };
  }, [uid]);

  return storyMap;
}
