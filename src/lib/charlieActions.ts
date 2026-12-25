import { updateProfile, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { sendAndLogEmail } from './emailService';
import { db } from './firebase';
import type { GrievanceCategory, GrievanceRecord, FeedbackCategory, UserPublicProfile } from './types';
import { generateSafeId, toMillisSafe, validateDisplayName } from './validation';

export type CharlieClientAction =
  | { type: 'file_complaint'; category: GrievanceCategory; subject: string; description: string }
  | { type: 'list_complaints' }
  | { type: 'resolve_support'; referenceId?: string }
  | { type: 'reopen_support' }
  | { type: 'submit_feedback'; category: FeedbackCategory; rating: number; message: string }
  | { type: 'update_display_name'; displayName: string }
  | { type: 'update_bio'; bio: string }
  | { type: 'navigate'; route: string; label: string }
  | { type: 'show_my_info' };

export interface CharlieActionOutcome {
  summaryLine: string;
  navAction?: { route: string; label: string };
}

/**
 * Execute a Charlie user self-service action strictly on behalf of the signed-in user.
 * Never performs admin-only operations or modifies another user's data.
 */
export async function executeCharlieAction(
  action: CharlieClientAction,
  user: User,
  profile: UserPublicProfile,
  options?: { isHinglish?: boolean },
): Promise<CharlieActionOutcome> {
  const hi = Boolean(options?.isHinglish);
  const uid = user.uid;

  switch (action.type) {
    case 'file_complaint': {
      if (!user.emailVerified) {
        return {
          summaryLine: hi
            ? 'Complaint darj karne ke liye pehle apna email verify kar lo.'
            : 'Please verify your email before filing a formal complaint.',
          navAction: { route: '/app/settings/privacy/grievance', label: 'Complaints' },
        };
      }
      const grievanceId = generateSafeId('grv');
      const referenceId = `HX-GRV-${Date.now().toString(36).toUpperCase()}`;
      const cleanSubject = action.subject.trim().slice(0, 120);
      const safeSubject = cleanSubject.length >= 4 ? cleanSubject : `Support Issue: ${cleanSubject || 'General'}`;
      const cleanDesc = action.description.trim().slice(0, 2000);
      const safeDesc = cleanDesc.length >= 15 ? cleanDesc : `Complaint filed via Charlie support chat: ${cleanDesc}`;
      const contactEmail = (user.email || '').trim().slice(0, 254);

      await setDoc(doc(db, 'grievances', grievanceId), {
        grievanceId,
        referenceId,
        uid,
        username: profile.username,
        contactEmail,
        category: action.category,
        subject: safeSubject,
        description: safeDesc,
        status: 'open',
        responses: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (contactEmail) {
        void sendAndLogEmail(user, {
          category: 'complaint_ack',
          toEmail: contactEmail,
          recipientName: profile.displayName || profile.username,
          referenceId,
          subject: safeSubject,
          message: safeDesc.slice(0, 1200),
        }).catch(() => {});
      }

      return {
        summaryLine: hi
          ? `Complaint darj ho gayi! Reference ID: ${referenceId} (Status: Open). Issue solve ho jaye to bas "solve ho gaya" likh dena.`
          : `Complaint filed! Reference ID: ${referenceId} (Status: Open). Just say "mark solved" whenever it's resolved.`,
        navAction: { route: '/app/settings/privacy/grievance', label: 'Track Complaints' },
      };
    }

    case 'list_complaints': {
      const q = query(collection(db, 'grievances'), where('uid', '==', uid), limit(15));
      const snap = await getDocs(q);
      const items = snap.docs
        .map((d) => d.data() as GrievanceRecord)
        .sort((a, b) => toMillisSafe(b.createdAt) - toMillisSafe(a.createdAt));

      if (items.length === 0) {
        return {
          summaryLine: hi
            ? 'Abhi tumhari koi complaint darj nahi hai.'
            : "You don't have any complaints filed yet.",
        };
      }

      const lines = items.slice(0, 5).map((g) => `${g.referenceId} — ${g.subject.slice(0, 48)} (${g.status})`);
      return {
        summaryLine: (hi ? 'Tumhari complaints:\n' : 'Your complaints:\n') + lines.join('\n'),
        navAction: { route: '/app/settings/privacy/grievance', label: 'Open Complaints' },
      };
    }

    case 'resolve_support': {
      await updateDoc(doc(db, 'supportChats', uid), {
        status: 'resolved',
        updatedAt: serverTimestamp(),
      });

      let closedGrievanceRef: string | null = null;
      let grievancePermNote = false;
      try {
        const q = query(collection(db, 'grievances'), where('uid', '==', uid), limit(15));
        const snap = await getDocs(q);
        const list = snap.docs
          .map((d) => d.data() as GrievanceRecord)
          .filter((g) => g.status !== 'resolved' && g.status !== 'closed')
          .sort((a, b) => toMillisSafe(b.createdAt) - toMillisSafe(a.createdAt));
        const target = action.referenceId
          ? list.find((g) => g.referenceId.toUpperCase() === action.referenceId!.toUpperCase())
          : list[0];
        if (target) {
          try {
            await updateDoc(doc(db, 'grievances', target.grievanceId), {
              status: 'resolved',
              updatedAt: serverTimestamp(),
            });
            closedGrievanceRef = target.referenceId;
          } catch {
            grievancePermNote = true;
          }
        }
      } catch {
        // Non-blocking: support thread is already marked resolved
      }

      if (closedGrievanceRef) {
        return {
          summaryLine: hi
            ? `Done! Tumhari complaint (${closedGrievanceRef}) aur ye support chat dono Solved mark ho gaye.`
            : `Done! Complaint ${closedGrievanceRef} and this support chat are both marked resolved.`,
        };
      }
      if (grievancePermNote) {
        return {
          summaryLine: hi
            ? 'Ye support chat Solved mark ho gayi hai. Formal complaint record Admin final close kar dega.'
            : 'This support chat is marked resolved. Admin will finalize closing the formal complaint record.',
        };
      }
      return {
        summaryLine: hi
          ? 'Done! Ye support chat Solved mark ho gayi. Dobara help chahiye to bas message kar dena.'
          : 'Done! This support chat is marked resolved. Message anytime if you need help again.',
      };
    }

    case 'reopen_support': {
      await updateDoc(doc(db, 'supportChats', uid), {
        status: 'open',
        updatedAt: serverTimestamp(),
      });
      return {
        summaryLine: hi
          ? 'Chat wapas Open kar di hai. Batao kya issue hai?'
          : 'Support chat is reopened. What can I help you with?',
      };
    }

    case 'submit_feedback': {
      if (!user.emailVerified) {
        return {
          summaryLine: hi
            ? 'Feedback bhejne ke liye pehle email verify kar lo.'
            : 'Please verify your email before submitting feedback.',
          navAction: { route: '/app/feedback', label: 'Feedback' },
        };
      }
      const feedbackId = generateSafeId('fbk');
      const referenceId = `HX-FBK-${Date.now().toString(36).toUpperCase()}`;
      const contactEmail = (user.email || '').trim().slice(0, 254);
      const cleanMsg = action.message.trim().slice(0, 2000);

      await setDoc(doc(db, 'feedback', feedbackId), {
        feedbackId,
        referenceId,
        uid,
        username: profile.username,
        displayName: (profile.displayName || profile.username).slice(0, 60),
        contactEmail,
        category: action.category,
        rating: action.rating,
        message: cleanMsg,
        status: 'new',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (contactEmail) {
        void sendAndLogEmail(user, {
          category: 'feedback_ack',
          toEmail: contactEmail,
          recipientName: profile.displayName || profile.username,
          referenceId,
          rating: action.rating,
          message: cleanMsg.slice(0, 1500),
        }).catch(() => {});
      }

      return {
        summaryLine: hi
          ? `Shukriya! Tumhara feedback save ho gaya (ID: ${referenceId}).`
          : `Thanks! Your feedback has been saved (ID: ${referenceId}).`,
        navAction: { route: '/app/feedback', label: 'View Feedback' },
      };
    }

    case 'update_display_name': {
      const err = validateDisplayName(action.displayName);
      if (err) return { summaryLine: err };
      const cleanName = action.displayName.trim().slice(0, 60);
      await updateDoc(doc(db, 'users', uid), {
        displayName: cleanName,
        updatedAt: serverTimestamp(),
      });
      await updateProfile(user, { displayName: cleanName }).catch(() => {});
      return {
        summaryLine: hi
          ? `Done! Tumhara display name ab "${cleanName}" hai.`
          : `Done! Your display name is now "${cleanName}".`,
        navAction: { route: '/app/profile', label: 'Open Profile' },
      };
    }

    case 'update_bio': {
      const cleanBio = action.bio.trim().slice(0, 200);
      await updateDoc(doc(db, 'users', uid), {
        bio: cleanBio,
        updatedAt: serverTimestamp(),
      });
      return {
        summaryLine: hi
          ? `Done! Tumhara bio update ho gaya: "${cleanBio}"`
          : `Done! Your bio is updated to: "${cleanBio}"`,
        navAction: { route: '/app/profile', label: 'Open Profile' },
      };
    }

    case 'show_my_info': {
      return {
        summaryLine: hi
          ? `Name: ${profile.displayName} | Username: @${profile.username} | Email: ${user.email || '—'}`
          : `Name: ${profile.displayName} | Username: @${profile.username} | Email: ${user.email || '—'}`,
        navAction: { route: '/app/profile', label: 'Open Profile' },
      };
    }

    case 'navigate': {
      return {
        summaryLine: hi
          ? `Neeche tap karke ${action.label} khol sakte ho.`
          : `Tap below to open ${action.label}.`,
        navAction: { route: action.route, label: `Open ${action.label}` },
      };
    }
  }
}
