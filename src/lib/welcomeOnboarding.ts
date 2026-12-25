import type { User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { sendAndLogEmail } from './emailService';
import { db } from './firebase';
import { validateUsername } from './validation';

const WELCOME_EMAIL_KEY = (uid: string) => `haxchat_welcome_email_v1:${uid}`;
const WELCOME_MSG_KEY = (uid: string) => `haxchat_welcome_msg_v1:${uid}`;

function hasLocalFlag(key: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function setLocalFlag(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, '1');
  } catch {
    // ignore storage errors
  }
}

/**
 * Send a personalized branded Welcome Email to a newly registered user once.
 * Non-blocking and safe against duplicate triggers.
 */
export async function sendWelcomeEmailOnce(
  firebaseUser: User,
  displayName?: string | null,
): Promise<void> {
  const uid = firebaseUser.uid;
  const email = (firebaseUser.email || '').trim();
  if (!uid || !email || hasLocalFlag(WELCOME_EMAIL_KEY(uid))) return;

  setLocalFlag(WELCOME_EMAIL_KEY(uid));
  const cleanName = (displayName || firebaseUser.displayName || '').trim() || 'there';

  try {
    await sendAndLogEmail(firebaseUser, {
      category: 'welcome',
      toEmail: email,
      recipientName: cleanName.slice(0, 80),
      subject: `Welcome to HAXCHAT, ${cleanName.split(/\s+/)[0] || cleanName}!`,
    });
  } catch {
    // Non-blocking: account creation always succeeds even if SMTP is temporarily unavailable
  }
}

/**
 * Create a one-time personalized Welcome message inside the user's Help & Support chat
 * (senderRole: 'ai', senderName: 'Charlie') once the user is email-verified.
 * Never overwrites an existing support thread.
 */
export async function ensureWelcomeSupportMessage(
  firebaseUser: User,
  profile: { uid: string; username: string; displayName: string; photoURL?: string },
): Promise<void> {
  if (!firebaseUser.emailVerified) return;
  const uid = profile.uid || firebaseUser.uid;
  if (!uid || hasLocalFlag(WELCOME_MSG_KEY(uid))) return;

  const cleanUsername = (profile.username || '').trim().replace(/^@+/, '');
  if (validateUsername(cleanUsername)) return;

  const threadRef = doc(db, 'supportChats', uid);
  try {
    const existing = await getDoc(threadRef);
    if (existing.exists()) {
      setLocalFlag(WELCOME_MSG_KEY(uid));
      return;
    }

    const safeDisplayName = (profile.displayName || cleanUsername || 'User').trim().slice(0, 60);
    const firstName = safeDisplayName.split(/\s+/)[0] || safeDisplayName;
    const welcomeText = `Hi ${firstName}! Welcome to HAXCHAT by HackifyPro 🎉 Search @username or sync your contacts to chat, call, and share updates. Reply right here anytime — I'm Charlie, and our Admin team is here too!`;
    const msgId = 'smsg_welcome_auto';

    const threadData: Record<string, unknown> = {
      ownerUid: uid,
      username: cleanUsername,
      displayName: safeDisplayName,
      status: 'open',
      lastMessageText: welcomeText.slice(0, 200),
      lastSenderRole: 'ai',
      adminUnreadCount: 0,
      userUnreadCount: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof profile.photoURL === 'string' && /^https:\/\//i.test(profile.photoURL.trim())) {
      threadData.photoURL = profile.photoURL.trim().slice(0, 500);
    }

    const batch = writeBatch(db);
    batch.set(threadRef, threadData);
    batch.set(doc(db, 'supportChats', uid, 'messages', msgId), {
      messageId: msgId,
      senderUid: uid,
      senderRole: 'ai',
      senderName: 'Charlie',
      text: welcomeText,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    setLocalFlag(WELCOME_MSG_KEY(uid));
  } catch {
    // Non-blocking: silently retry on next verified session if rules/network blocked
  }
}
