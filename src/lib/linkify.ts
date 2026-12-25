import { sanitizeUrl } from './validation';

export interface LinkSegment {
  type: 'text' | 'link';
  value: string;
  href?: string;
  /** Non-null when the link points inside this HAXCHAT app (SPA navigation). */
  internalPath?: string | null;
  /** Non-null when the link is a HAXCHAT group/community/channel invite. */
  invite?: HaxchatInviteTarget | null;
}

export interface HaxchatInviteTarget {
  /** Either a communityId (e.g. grp_...) or inviteCode when using /join/<code>. */
  communityId?: string;
  inviteCode?: string;
  internalPath: string;
  rawUrl: string;
}

const KNOWN_INTERNAL_HOSTS = new Set([
  'haxchat.nileshbarela.site',
  'haxchat.vercel.app',
  'haxchat.app',
  'www.haxchat.app',
]);

// Matches:
// 1. http(s)://...
// 2. www....
// 3. Bare domains with common TLDs (avoiding filenames like video.mp4 or @handles)
const URL_REGEX =
  /(https?:\/\/[^\s<>"'`]+|(?<![@\w/])www\.[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:\/[^\s<>"'`]*)?|(?<![@\w/.-])(?:[a-zA-Z0-9-]+\.)+(?:com|in|org|net|io|site|app|dev|co|me|xyz|edu|gov|ai|tv|ly|gg|info|biz|tech|cloud|live|online|store|me|uk|us)(?::\d{2,5})?(?:\/[^\s<>"'`]*)?)/gi;

function trimTrailingPunctuation(raw: string): { clean: string; trailing: string } {
  let clean = raw;
  let trailing = '';
  while (clean.length > 0) {
    const ch = clean[clean.length - 1];
    if ('.,!?;:\'"'.includes(ch)) {
      trailing = ch + trailing;
      clean = clean.slice(0, -1);
      continue;
    }
    if (ch === ')') {
      const openCount = (clean.match(/\(/g) || []).length;
      const closeCount = (clean.match(/\)/g) || []).length;
      if (closeCount > openCount) {
        trailing = ch + trailing;
        clean = clean.slice(0, -1);
        continue;
      }
    }
    if (ch === ']') {
      const openCount = (clean.match(/\[/g) || []).length;
      const closeCount = (clean.match(/\]/g) || []).length;
      if (closeCount > openCount) {
        trailing = ch + trailing;
        clean = clean.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { clean, trailing };
}

function getInternalPath(href: string, currentOrigin?: string): string | null {
  try {
    const parsed = new URL(href);
    const originHost = currentOrigin ? new URL(currentOrigin).host.toLowerCase() : '';
    const host = parsed.host.toLowerCase();
    const isSameApp =
      (originHost && host === originHost) ||
      KNOWN_INTERNAL_HOSTS.has(host);
    if (!isSameApp) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
  } catch {
    return null;
  }
}

export function extractHaxchatInviteFromPath(internalPath: string, rawUrl: string): HaxchatInviteTarget | null {
  try {
    const parsed = new URL(internalPath, 'https://haxchat.local');
    const path = parsed.pathname.replace(/\/+$/, '');
    const code = (parsed.searchParams.get('code') || '').trim().toUpperCase() || undefined;
    const joinParam = (parsed.searchParams.get('join') || '').trim() || undefined;

    const commMatch = path.match(/^\/app\/(?:communities|groups|channels)\/([a-zA-Z0-9_-]+)$/);
    if (commMatch) {
      const communityId = commMatch[1];
      return {
        communityId,
        inviteCode: code,
        internalPath: `/app/communities/${communityId}${code ? `?code=${encodeURIComponent(code)}` : ''}`,
        rawUrl,
      };
    }

    const joinMatch = path.match(/^\/(?:app\/)?join\/(?:g\/)?([a-zA-Z0-9_-]+)$/);
    if (joinMatch) {
      const token = joinMatch[1];
      // Distinguish community IDs (grp_/chn_/com_ prefixes) vs short invite codes
      const looksLikeId = /^(grp|chn|com)_/i.test(token);
      if (looksLikeId) {
        return {
          communityId: token,
          inviteCode: code,
          internalPath: `/app/communities/${token}${code ? `?code=${encodeURIComponent(code)}` : ''}`,
          rawUrl,
        };
      }
      return {
        inviteCode: token.toUpperCase(),
        internalPath: `/app/join/${encodeURIComponent(token.toUpperCase())}`,
        rawUrl,
      };
    }

    if (joinParam && (path === '/app/communities' || path === '/app/groups' || path === '/app/channels')) {
      return {
        communityId: joinParam,
        inviteCode: code,
        internalPath: `/app/communities/${joinParam}${code ? `?code=${encodeURIComponent(code)}` : ''}`,
        rawUrl,
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function extractHaxchatInvites(text: string, currentOrigin?: string): HaxchatInviteTarget[] {
  if (!text) return [];
  const origin =
    currentOrigin ??
    (typeof window !== 'undefined' && window.location ? window.location.origin : undefined);
  const seen = new Set<string>();
  const invites: HaxchatInviteTarget[] = [];
  for (const seg of parseLinkSegments(text, origin)) {
    if (seg.type === 'link' && seg.invite) {
      const key = `${seg.invite.communityId || ''}|${seg.invite.inviteCode || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        invites.push(seg.invite);
      }
    }
  }
  return invites;
}

export function parseLinkSegments(text: string, currentOrigin?: string): LinkSegment[] {
  if (!text) return [];
  const origin =
    currentOrigin ??
    (typeof window !== 'undefined' && window.location ? window.location.origin : undefined);

  const segments: LinkSegment[] = [];
  let lastIndex = 0;
  URL_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = URL_REGEX.exec(text)) !== null) {
    const start = match.index;
    const rawMatched = match[0];
    const { clean, trailing } = trimTrailingPunctuation(rawMatched);

    if (start > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, start) });
    }

    const candidateHref = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    const safeHref = sanitizeUrl(candidateHref);

    if (safeHref && /^https?:\/\//i.test(safeHref)) {
      const internalPath = getInternalPath(safeHref, origin);
      const invite = internalPath ? extractHaxchatInviteFromPath(internalPath, safeHref) : null;
      segments.push({
        type: 'link',
        value: clean,
        href: safeHref,
        internalPath,
        invite,
      });
    } else {
      segments.push({ type: 'text', value: clean });
    }

    if (trailing) {
      segments.push({ type: 'text', value: trailing });
    }
    lastIndex = start + rawMatched.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}
