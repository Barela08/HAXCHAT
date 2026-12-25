export type CharlieGrievanceCategory =
  | 'privacy_issue'
  | 'incorrect_data'
  | 'consent_problem'
  | 'deletion_request'
  | 'security_incident'
  | 'other';

export type CharlieFeedbackCategory =
  | 'general'
  | 'bug'
  | 'feature'
  | 'design'
  | 'performance'
  | 'other';

export type CharlieAction =
  | { type: 'file_complaint'; category: CharlieGrievanceCategory; subject: string; description: string }
  | { type: 'list_complaints' }
  | { type: 'resolve_support'; referenceId?: string }
  | { type: 'reopen_support' }
  | { type: 'submit_feedback'; category: CharlieFeedbackCategory; rating: number; message: string }
  | { type: 'update_display_name'; displayName: string }
  | { type: 'update_bio'; bio: string }
  | { type: 'navigate'; route: string; label: string }
  | { type: 'show_my_info' };

const ALLOWED_GRIEVANCE_CATEGORIES = new Set<CharlieGrievanceCategory>([
  'privacy_issue',
  'incorrect_data',
  'consent_problem',
  'deletion_request',
  'security_incident',
  'other',
]);

const ALLOWED_FEEDBACK_CATEGORIES = new Set<CharlieFeedbackCategory>([
  'general',
  'bug',
  'feature',
  'design',
  'performance',
  'other',
]);

const ALLOWED_NAV_ROUTES = new Map<string, string>([
  ['/app/chats', 'Chats'],
  ['/app/calls', 'Calls'],
  ['/app/updates', 'Updates'],
  ['/app/groups', 'Groups'],
  ['/app/communities', 'Communities'],
  ['/app/channels', 'Channels'],
  ['/app/contacts', 'Contacts'],
  ['/app/profile', 'Profile'],
  ['/app/settings', 'Settings'],
  ['/app/settings/data-rights', 'Data Rights'],
  ['/app/settings/privacy/grievance', 'Complaints'],
  ['/app/linked-devices', 'Linked Devices'],
  ['/app/blocked', 'Blocked Users'],
  ['/app/feedback', 'Feedback'],
  ['/haxchatinstall', 'Install App'],
  ['/webhaxchat', 'HAXCHAT Web'],
]);

function inferGrievanceCategory(text: string): CharlieGrievanceCategory {
  const q = text.toLowerCase();
  if (/(hack|security|spam|scam|phish|abuse|fraud|leak|unauthorized)/i.test(q)) return 'security_incident';
  if (/(delete|remove account|data delete|erase)/i.test(q)) return 'deletion_request';
  if (/(consent|permission|allow)/i.test(q)) return 'consent_problem';
  if (/(wrong data|incorrect|galat data|galat detail)/i.test(q)) return 'incorrect_data';
  if (/(privacy|block|report|unban|ban)/i.test(q)) return 'privacy_issue';
  return 'other';
}

function inferFeedbackCategory(text: string): CharlieFeedbackCategory {
  const q = text.toLowerCase();
  if (/(bug|crash|error|glitch|problem|kaam nahi|not working|fail)/i.test(q)) return 'bug';
  if (/(feature|add|chahiye|naya|option|suggest)/i.test(q)) return 'feature';
  if (/(design|ui|look|theme|color|layout)/i.test(q)) return 'design';
  if (/(slow|fast|lag|speed|hang|performance)/i.test(q)) return 'performance';
  return 'general';
}

function extractRating(text: string): number {
  const m = text.match(/\b([1-5])\s*(?:\/\s*5|star|stars|\*)/i);
  if (m) return Number(m[1]);
  if (/(best|awesome|mast|super|amazing|love|badhiya|bahut acha)/i.test(text)) return 5;
  if (/(good|nice|acha|accha|thik|theek)/i.test(text)) return 4;
  if (/(bad|bekar|worst|kharab|poor)/i.test(text)) return 2;
  return 4;
}

function buildValidComplaintFields(rawDetails: string): { subject: string; description: string } {
  const clean = rawDetails.trim().replace(/^[:\-\s,]+/, '').trim();
  const base = clean || 'Support complaint submitted via Charlie AI chat.';
  const subject = (base.split(/[.\n!?]/)[0] || base).trim().slice(0, 100);
  const safeSubject = subject.length >= 4 ? subject : `Support Issue: ${subject || 'General'}`.slice(0, 100);
  const description =
    base.length >= 15
      ? base.slice(0, 1900)
      : `Complaint submitted via Help & Support chat: ${base}`.slice(0, 1900);
  return { subject: safeSubject, description };
}

/**
 * Validate and sanitize an arbitrary action object (e.g. from Gemini JSON marker).
 */
export function sanitizeCharlieAction(raw: unknown): CharlieAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type.trim() : '';

  switch (type) {
    case 'file_complaint': {
      const catRaw = typeof obj.category === 'string' ? obj.category.trim() : 'other';
      const category = ALLOWED_GRIEVANCE_CATEGORIES.has(catRaw as CharlieGrievanceCategory)
        ? (catRaw as CharlieGrievanceCategory)
        : inferGrievanceCategory(`${String(obj.subject || '')} ${String(obj.description || '')}`);
      const rawDesc = typeof obj.description === 'string' ? obj.description : String(obj.subject || '');
      const built = buildValidComplaintFields(rawDesc);
      const customSub = typeof obj.subject === 'string' ? obj.subject.trim().slice(0, 120) : '';
      return {
        type: 'file_complaint',
        category,
        subject: customSub.length >= 4 ? customSub : built.subject,
        description: built.description,
      };
    }
    case 'list_complaints':
      return { type: 'list_complaints' };
    case 'resolve_support': {
      const refRaw = typeof obj.referenceId === 'string' ? obj.referenceId.trim().toUpperCase() : '';
      const validRef = /^HX-GRV-[A-Z0-9]+$/.test(refRaw) ? refRaw : undefined;
      return validRef ? { type: 'resolve_support', referenceId: validRef } : { type: 'resolve_support' };
    }
    case 'reopen_support':
      return { type: 'reopen_support' };
    case 'submit_feedback': {
      const catRaw = typeof obj.category === 'string' ? obj.category.trim() : 'general';
      const category = ALLOWED_FEEDBACK_CATEGORIES.has(catRaw as CharlieFeedbackCategory)
        ? (catRaw as CharlieFeedbackCategory)
        : inferFeedbackCategory(String(obj.message || ''));
      const rawRating = typeof obj.rating === 'number' && Number.isFinite(obj.rating) ? Math.round(obj.rating) : 4;
      const rating = Math.max(1, Math.min(5, rawRating));
      const msg = typeof obj.message === 'string' ? obj.message.trim().slice(0, 2000) : '';
      if (msg.length < 5) return null;
      return { type: 'submit_feedback', category, rating, message: msg };
    }
    case 'update_display_name': {
      const name = typeof obj.displayName === 'string' ? obj.displayName.trim().slice(0, 60) : '';
      if (name.length < 2) return null;
      return { type: 'update_display_name', displayName: name };
    }
    case 'update_bio': {
      const bio = typeof obj.bio === 'string' ? obj.bio.trim().slice(0, 200) : '';
      return { type: 'update_bio', bio };
    }
    case 'navigate': {
      const route = typeof obj.route === 'string' ? obj.route.trim() : '';
      const allowedLabel = ALLOWED_NAV_ROUTES.get(route);
      if (!allowedLabel) return null;
      return { type: 'navigate', route, label: allowedLabel };
    }
    case 'show_my_info':
      return { type: 'show_my_info' };
    default:
      return null;
  }
}

/**
 * Extract an optional `[[ACTION:{...}]]` marker appended by Gemini and strip it from visible text.
 */
export function extractActionMarker(rawText: string): { cleanText: string; action: CharlieAction | null } {
  const match = rawText.match(/\[\[ACTION:(\{[\s\S]*?\})\]\]/);
  if (!match) return { cleanText: rawText.trim(), action: null };
  const cleanText = rawText.replace(match[0], '').trim();
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    return { cleanText, action: sanitizeCharlieAction(parsed) };
  } catch {
    return { cleanText, action: null };
  }
}

/**
 * Deterministic built-in action detector for Charlie so complaints, resolve/close,
 * status checks, feedback, own profile edits, and navigation work even without GEMINI_API_KEY.
 */
export function detectCharlieAction(rawMessage: string): {
  action: CharlieAction;
  hinglishReply: string;
  englishReply: string;
} | null {
  const msg = (rawMessage || '').trim();
  if (!msg) return null;
  const q = msg.toLowerCase();

  // 1. Reopen support chat
  if (/(reopen|dobara khol|phir se open|fir se open|wapas open|open again)/i.test(q)) {
    return {
      action: { type: 'reopen_support' },
      hinglishReply: 'Chat wapas open kar raha hoon.',
      englishReply: 'Reopening your support chat now.',
    };
  }

  // 2. Mark issue / complaint solved / resolved / closed
  if (
    /(mark\s+.*(solved|resolved|closed)|issue\s*(is\s*)?(solved|resolved|fixed)|complaint\s*(is\s*)?(solved|resolved|close|closed|band)|solve\s*ho\s*gaya|solved\s*ho\s*gaya|resolve\s*ho\s*gaya|thik\s*ho\s*gaya|theek\s*ho\s*gaya|fix\s*ho\s*gaya|band\s*kar\s*do|close\s+.*(ticket|chat|complaint|hx-grv-)|solve\s+hx-grv-)/i.test(q)
  ) {
    const refMatch = msg.match(/\b(HX-GRV-[A-Z0-9]+)\b/i);
    return {
      action: {
        type: 'resolve_support',
        ...(refMatch ? { referenceId: refMatch[1].toUpperCase() } : {}),
      },
      hinglishReply: 'Badhiya! Main ise Solved mark kar raha hoon.',
      englishReply: 'Awesome! Marking this as resolved now.',
    };
  }

  // 3. Check complaint / grievance status
  if (
    /(complaint|complent|shikayat|grievance)/i.test(q) &&
    /(status|check|list|show|dikha|bata|kitn|track|history|my\s+complaint|meri\s+complaint)/i.test(q)
  ) {
    return {
      action: { type: 'list_complaints' },
      hinglishReply: 'Tumhari complaints check kar raha hoon…',
      englishReply: 'Checking your complaints now…',
    };
  }

  // 4. Open Complaints / Feedback / Settings / App pages
  if (/(open|khol|jao|le chal|show page|navigate)/i.test(q)) {
    const navMap: Array<[RegExp, string, string, string]> = [
      [/(complaint|grievance|shikayat)/i, '/app/settings/privacy/grievance', 'Complaints', 'Complaints page khol raha hoon.'],
      [/feedback/i, '/app/feedback', 'Feedback', 'Feedback page khol raha hoon.'],
      [/(data\s*rights|delete\s*account)/i, '/app/settings/data-rights', 'Data Rights', 'Data Rights page khol raha hoon.'],
      [/(linked\s*device|qr|webhaxchat)/i, '/app/linked-devices', 'Linked Devices', 'Linked Devices khol raha hoon.'],
      [/(blocked|block\s*list)/i, '/app/blocked', 'Blocked Users', 'Blocked Users page khol raha hoon.'],
      [/settings/i, '/app/settings', 'Settings', 'Settings page khol raha hoon.'],
      [/(profile|account)/i, '/app/profile', 'Profile', 'Tumhara profile khol raha hoon.'],
      [/(group|community|channel)/i, '/app/groups', 'Groups', 'Groups page khol raha hoon.'],
      [/(update|story|stories|status)/i, '/app/updates', 'Updates', 'Updates page khol raha hoon.'],
      [/call/i, '/app/calls', 'Calls', 'Calls page khol raha hoon.'],
      [/contact/i, '/app/contacts', 'Contacts', 'Contacts page khol raha hoon.'],
      [/chat/i, '/app/chats', 'Chats', 'Chats khol raha hoon.'],
    ];
    for (const [re, route, label, hiText] of navMap) {
      if (re.test(q)) {
        return {
          action: { type: 'navigate', route, label },
          hinglishReply: hiText,
          englishReply: `Here's the button to open ${label}.`,
        };
      }
    }
  }

  // 5. File a complaint / grievance directly
  if (/(complaint|complent|complain|shikayat|grievance|problem\s*darj|darj\s*kar|register\s*complaint|file\s*complaint)/i.test(q)) {
    const details = msg
      .replace(/^(please|pls|bhai|yaar|charlie|meri|mera|ek|new|file|register|submit|add|log|make|a|my|the)?\s*/gi, '')
      .replace(/(complaint|complent|complain|shikayat|grievance|darj\s*karo?|kar\s*do|likh\s*do|register|file|submit|about|regarding)/gi, ' ')
      .replace(/^[:\-\s,]+/, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (details.length < 4) {
      return {
        action: { type: 'navigate', route: '/app/settings/privacy/grievance', label: 'Complaints' },
        hinglishReply: 'Bilkul! Bas yahin likh do problem kya hai (jaise: "complaint: video call connect nahi ho raha"), main turant darj kar dunga.',
        englishReply: 'Sure! Just write the issue right here (e.g. "complaint: video call is not connecting") and I will register it for you right away.',
      };
    }

    const built = buildValidComplaintFields(details);
    return {
      action: {
        type: 'file_complaint',
        category: inferGrievanceCategory(details),
        subject: built.subject,
        description: built.description,
      },
      hinglishReply: 'Theek hai, tumhari complaint darj kar raha hoon…',
      englishReply: 'Got it, filing your complaint now…',
    };
  }

  // 6. Submit feedback
  if (/(feedback|suggestion|sujhav|bug\s*report)/i.test(q)) {
    const cleaned = msg
      .replace(/^(send|submit|give|mera|my|ek)?\s*(feedback|suggestion|sujhav|bug\s*report)[:\-\s,]*/i, '')
      .trim();
    if (cleaned.length >= 5) {
      return {
        action: {
          type: 'submit_feedback',
          category: inferFeedbackCategory(cleaned),
          rating: extractRating(cleaned),
          message: cleaned.slice(0, 2000),
        },
        hinglishReply: 'Shukriya! Tumhara feedback save kar raha hoon…',
        englishReply: 'Thanks! Submitting your feedback now…',
      };
    }
    return {
      action: { type: 'navigate', route: '/app/feedback', label: 'Feedback' },
      hinglishReply: 'Bilkul! Bas likh do "feedback: ..." ya neeche button se Feedback page khol lo.',
      englishReply: 'Sure! Just type "feedback: ..." here or open the Feedback page below.',
    };
  }

  // 7. Update user's own display name
  const nameMatch = msg.match(
    /(?:change my name to|set my name to|update my name to|mera naam|my name to)\s+["']?([A-Za-z0-9 _.-]{2,40}?)["']?(?:\s+(?:rakh\s*do|kar\s*do|set\s*karo|update\s*karo|kardo))?[.!?]*$/i,
  );
  if (nameMatch && /(change|set|update|rakh|kar\s*do|kardo)/i.test(q)) {
    const newName = nameMatch[1].trim();
    if (newName.length >= 2 && newName.length <= 60 && !/^(kya|kaun|what|who|hai)$/i.test(newName)) {
      return {
        action: { type: 'update_display_name', displayName: newName },
        hinglishReply: `Tumhara display name "${newName}" kar raha hoon…`,
        englishReply: `Updating your display name to "${newName}"…`,
      };
    }
  }

  // 8. Update user's own bio
  const bioMatch = msg.match(
    /(?:change my bio to|set my bio to|update my bio to|mera bio(?:\s+likh\s*do|\s+set\s*karo|\s+rakh\s*do)?[:\s]+)\s*["']?(.{2,160}?)["']?(?:\s+(?:rakh\s*do|kar\s*do|kardo))?[.!?]*$/i,
  );
  if (bioMatch && bioMatch[1].trim().length >= 2 && !/^(kya|what|kaise|how)$/i.test(bioMatch[1].trim())) {
    const newBio = bioMatch[1].trim().slice(0, 160);
    return {
      action: { type: 'update_bio', bio: newBio },
      hinglishReply: 'Tumhara bio update kar raha hoon…',
      englishReply: 'Updating your bio now…',
    };
  }

  // 9. Show user's own account details
  if (/(mera\s+(username|email|profile|account)|my\s+(username|email|account\s*info|profile\s*info))/i.test(q) && !/(change|update|reset|forgot|delete)/i.test(q)) {
    return {
      action: { type: 'show_my_info' },
      hinglishReply: 'Yeh rahi tumhari account details:',
      englishReply: 'Here are your account details:',
    };
  }

  return null;
}
