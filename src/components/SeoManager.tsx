import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const SITE_URL = 'https://haxchat.nileshbarela.site';
const DEFAULT_TITLE = 'HAXCHAT by HackifyPro — Secure Messaging, Stories & HD Calling';
const DEFAULT_DESC =
  'HAXCHAT by HackifyPro (founded by Nilesh Barela) is a fast, privacy-focused messaging, 24-hour updates, communities, and WebRTC HD voice/video calling web app.';

interface RouteMeta {
  title: string;
  description: string;
  robots?: string;
}

const EXACT_ROUTE_META: Record<string, RouteMeta> = {
  '/': {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESC,
  },
  '/about': {
    title: 'About HAXCHAT & Nilesh Barela — HackifyPro',
    description:
      'Learn about HAXCHAT by HackifyPro and founder Nilesh Barela — building secure messaging, SaaS platforms, AI, cybersecurity, and business automation software.',
  },
  '/help': {
    title: 'Help & Support — HAXCHAT by HackifyPro',
    description:
      'Get help with HAXCHAT messaging, HD voice/video calls, groups, linked devices, and account recovery. Chat with Charlie AI or contact HackifyPro Support.',
  },
  '/haxchatinstall': {
    title: 'Install HAXCHAT App (PWA) — Android, iOS & Desktop',
    description:
      'Install HAXCHAT by HackifyPro on Android, iPhone, Windows, macOS, or Linux in seconds for fast messaging, calls, and push notifications.',
  },
  '/webhaxchat': {
    title: 'HAXCHAT Web — Link Device with QR or Pairing Code',
    description:
      'Pair your laptop or second browser with HAXCHAT securely using a QR code or 8-character linking code.',
  },
  '/brand': {
    title: 'Brand Identity & Design System — HAXCHAT by HackifyPro',
    description:
      'Official HAXCHAT brand guidelines, logo system, typography, and color palette by HackifyPro.',
  },
  '/privacy': {
    title: 'Privacy Policy — HAXCHAT by HackifyPro',
    description:
      'Read how HAXCHAT protects your privacy, handles messages and media, and supports DPDP data rights and grievance redressal.',
  },
  '/terms': {
    title: 'Terms of Service — HAXCHAT by HackifyPro',
    description:
      'Terms and conditions governing use of HAXCHAT messaging, calling, stories, and communities by HackifyPro.',
  },
  '/login': {
    title: 'Sign In — HAXCHAT by HackifyPro',
    description: 'Sign in to your HAXCHAT account for real-time messaging, stories, and HD calls.',
  },
  '/register': {
    title: 'Create Account — HAXCHAT by HackifyPro',
    description: 'Create your free HAXCHAT account and connect securely with friends and communities.',
  },
};

function upsertMeta(selector: string, attrs: Record<string, string>, content: string) {
  let el = document.head.querySelector(selector) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    Object.entries(attrs).forEach(([k, v]) => el!.setAttribute(k, v));
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string) {
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export function SeoManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    const cleanPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
    const isPrivate =
      cleanPath.startsWith('/app') ||
      cleanPath.startsWith('/admin') ||
      cleanPath.startsWith('/verify-') ||
      cleanPath === '/forgot-password' ||
      cleanPath.startsWith('/join/');

    const isProfile = cleanPath.startsWith('/u/') && cleanPath.length > 3;
    const profileHandle = isProfile ? cleanPath.slice(3) : '';

    const meta: RouteMeta = isProfile
      ? {
          title: `@${profileHandle} on HAXCHAT — Connect on HackifyPro`,
          description: `View @${profileHandle}'s public profile on HAXCHAT by HackifyPro and start chatting or calling securely.`,
        }
      : EXACT_ROUTE_META[cleanPath] || {
          title: DEFAULT_TITLE,
          description: DEFAULT_DESC,
        };

    const robots = isPrivate
      ? 'noindex, nofollow'
      : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
    const canonicalUrl = `${SITE_URL}${cleanPath}`;

    document.title = meta.title;
    upsertMeta('meta[name="description"]', { name: 'description' }, meta.description);
    upsertMeta('meta[name="robots"]', { name: 'robots' }, robots);
    upsertMeta('meta[property="og:title"]', { property: 'og:title' }, meta.title);
    upsertMeta('meta[property="og:description"]', { property: 'og:description' }, meta.description);
    upsertMeta('meta[property="og:url"]', { property: 'og:url' }, canonicalUrl);
    upsertMeta('meta[name="twitter:title"]', { name: 'twitter:title' }, meta.title);
    upsertMeta('meta[name="twitter:description"]', { name: 'twitter:description' }, meta.description);
    upsertCanonical(canonicalUrl);
  }, [pathname]);

  return null;
}
