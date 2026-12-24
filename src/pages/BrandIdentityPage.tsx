import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Copy, Download, Eye, EyeOff, Signal, Wifi } from 'lucide-react';
import {
  BrandMarkSvg,
  HaxchatNotificationBellSvg,
  buildBrandLogoSvgFile,
} from '../components/BrandMarkSvg';
import {
  BlockedShieldIcon,
  DeletedMessageIcon,
  UnblockedShieldIcon,
} from '../components/ChatEventIndicators';
import { MessageStatusIcon, type MessageDeliveryStatus } from '../components/MessageStatusIcon';

const REFERENCE_LOGO_SHEET = '/assets/aistudio/Gemini_Generated_Image_ae72e014adb19fef_487a5b07.png';

const COLOR_TOKENS = [
  { name: 'Electric Green', hex: '#39E879' },
  { name: 'Cyber Cyan', hex: '#00C8D7' },
  { name: 'Deep Black', hex: '#080C0B' },
  { name: 'Offline Amber', hex: '#FF8800' },
  { name: 'Alert Coral', hex: '#FF4A5A' },
];

const DELIVERY_SPECS: {
  num: string;
  status: MessageDeliveryStatus;
  title: string;
  subtitle: string;
  accent: string;
  sample: string;
  time: string;
}[] = [
  {
    num: '01',
    status: 'offline',
    title: 'OFFLINE',
    subtitle: 'Waiting for network...',
    accent: '#FF8800',
    sample: 'Is the server ready?',
    time: '20:42',
  },
  {
    num: '02',
    status: 'sent',
    title: 'SENT',
    subtitle: 'Transmitted to server',
    accent: '#39E879',
    sample: 'Pushing updates now',
    time: '20:42',
  },
  {
    num: '03',
    status: 'delivered',
    title: 'DELIVERED',
    subtitle: 'Arrived at device',
    accent: '#00C8D7',
    sample: 'Tests passed cleanly!',
    time: '20:42',
  },
  {
    num: '04',
    status: 'seen',
    title: 'SEEN / READ',
    subtitle: 'Recipient viewed message',
    accent: '#00C8D7',
    sample: 'Everything is live!',
    time: '20:42',
  },
];

function triggerSvgDownload(filename: string, svgMarkup: string) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function CardHeader({ code, label, rightSlot }: { code: string; label: string; rightSlot?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-[#00C8D7]/18 bg-[#0D1615]/95 px-3.5 py-2">
      <div className="flex items-center gap-1.5 font-mono-tabular text-[10px] font-medium tracking-[0.14em] text-[#D8E9E6] uppercase">
        <span className="text-[#39E879]">{code}</span>
        <span className="text-[#00C8D7]/55">•</span>
        <span>{label}</span>
      </div>
      {rightSlot}
    </div>
  );
}

export function BrandIdentityPage() {
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [showOriginalSheet, setShowOriginalSheet] = useState(false);
  const [notifAction, setNotifAction] = useState<'reply' | 'read' | null>(null);

  const handleCopyHex = (hex: string) => {
    void navigator.clipboard?.writeText(hex);
    setCopiedHex(hex);
    window.setTimeout(() => setCopiedHex((prev) => (prev === hex ? null : prev)), 1400);
  };

  return (
    <div className="min-h-screen bg-[#080C0B] text-white selection:bg-[#39E879]/30 selection:text-white">
      {/* Flat deep black canvas with subtle cyan orthographic tech grid lines */}
      <div className="relative min-h-screen bg-[#080C0B] bg-[linear-gradient(to_right,rgba(0,200,215,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(0,200,215,0.06)_1px,transparent_1px)] bg-[size:44px_44px]">
        <div className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {/* Subtle utility navigation strip */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[#00C8D7]/15 pb-4">
            <Link
              to="/about"
              className="inline-flex items-center gap-2 rounded-lg border border-[#00C8D7]/20 bg-[#0D1615] px-3 py-1.5 text-xs font-medium text-[#CBE3DF] transition hover:border-[#39E879]/50 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#39E879]" />
              Back to HAXCHAT
            </Link>

            <div className="flex flex-wrap items-center gap-2">
              {COLOR_TOKENS.slice(0, 3).map((token) => (
                <button
                  key={token.hex}
                  type="button"
                  onClick={() => handleCopyHex(token.hex)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0D1615] px-2.5 py-1 font-mono-tabular text-[11px] text-[#C8DBD8] transition hover:border-[#00C8D7]/45 hover:text-white"
                  title={`Copy ${token.name} (${token.hex})`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white/25"
                    style={{ backgroundColor: token.hex }}
                  />
                  <span>{token.hex}</span>
                  {copiedHex === token.hex ? (
                    <Check className="h-3 w-3 text-[#39E879]" />
                  ) : (
                    <Copy className="h-3 w-3 text-white/35" />
                  )}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowOriginalSheet((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#00C8D7]/30 bg-[#00C8D7]/10 px-3 py-1 text-[11px] font-medium text-[#7AEFF8] transition hover:bg-[#00C8D7]/18"
              >
                {showOriginalSheet ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showOriginalSheet ? 'Hide Reference Sheet' : 'Logo Sheet Reference'}
              </button>
            </div>
          </div>

          {/* Master Sheet Title Header */}
          <header className="mb-8 text-center">
            <h1 className="font-display text-2xl font-extrabold tracking-[0.04em] text-white uppercase sm:text-3xl lg:text-[34px]">
              HAXCHAT <span className="text-[#39E879]">•</span> COMPLETE BRAND IDENTITY &amp; NOTIFICATION SYSTEM
            </h1>
            <p className="mt-2 font-mono-tabular text-xs tracking-[0.08em] text-[#39E879] sm:text-[13px]">
              Official Design Guidelines &amp; Assets <span className="text-[#00C8D7]/70">•</span> Developed by HackifyPro
            </p>
          </header>

          {/* Optional original uploaded sheet reference preview */}
          {showOriginalSheet && (
            <div className="mb-8 overflow-hidden rounded-xl border border-[#00C8D7]/30 bg-[#0B1211]">
              <div className="flex items-center justify-between border-b border-[#00C8D7]/20 px-4 py-2 font-mono-tabular text-[10px] tracking-[0.14em] text-[#9BC6C2] uppercase">
                <span>ORIGINAL REFERENCE • 7-PART LOGO IDENTITY SUITE</span>
                <span>ATTACHED ASSET</span>
              </div>
              <div className="p-3">
                <img
                  src={REFERENCE_LOGO_SHEET}
                  alt="HAXCHAT Official 7-Part Logo Identity Suite reference sheet"
                  className="mx-auto block w-full max-w-5xl rounded-lg border border-white/10"
                />
              </div>
            </div>
          )}

          {/* =================================================================
              SECTION 1: BRAND LOGO VARIATIONS (THE 7 ESSENTIAL LOGO ASSETS)
             ================================================================= */}
          <section aria-labelledby="section-logos" className="mb-10">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-l-2 border-[#39E879] pl-3">
              <h2
                id="section-logos"
                className="font-mono-tabular text-xs font-semibold tracking-[0.16em] text-[#E6F4F2] uppercase sm:text-[13px]"
              >
                <span className="text-[#00C8D7]">SECTION 1:</span> BRAND LOGO VARIATIONS (THE 7 ESSENTIAL LOGO ASSETS)
              </h2>
              <span className="font-mono-tabular text-[10px] tracking-[0.12em] text-[#7D9B97] uppercase">
                2D ORTHOGRAPHIC VECTOR • #39E879 → #00C8D7
              </span>
            </div>

            {/* Row 1: 4 balanced logo cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* 01 • APP ICON (1:1 SQUARE) */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211]">
                <CardHeader
                  code="01"
                  label="APP ICON (1:1 SQUARE)"
                  rightSlot={
                    <button
                      type="button"
                      onClick={() => triggerSvgDownload('haxchat-app-icon.svg', buildBrandLogoSvgFile('icon'))}
                      title="Download SVG icon"
                      className="text-[#7D9B97] transition hover:text-[#39E879]"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  }
                />
                <div className="flex flex-1 items-center justify-center p-6">
                  <div className="flex h-36 w-36 items-center justify-center rounded-[30px] border-2 border-[#39E879]/75 bg-[#080C0B] shadow-[0_0_24px_rgba(57,232,121,0.18),inset_0_0_18px_rgba(0,200,215,0.12)]">
                    <BrandMarkSvg size={94} variant="gradient" glow />
                  </div>
                </div>
              </div>

              {/* 02 • PRIMARY LOGO (LIGHT MODE) */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-white">
                <CardHeader code="02" label="PRIMARY LOGO (LIGHT MODE)" />
                <div className="flex flex-1 flex-col items-center justify-center px-6 py-7 text-center">
                  <BrandMarkSvg size={74} variant="gradient" cutoutColor="#FFFFFF" />
                  <p className="mt-3 font-display text-[28px] leading-none font-extrabold tracking-tight text-[#080C0B]">
                    HAXCHAT
                  </p>
                  <p className="mt-1.5 text-xs font-medium text-[#3A4744]">by HackifyPro</p>
                </div>
              </div>

              {/* 03 • DARK MODE LOGO */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#080C0B]">
                <CardHeader
                  code="03"
                  label="DARK MODE LOGO"
                  rightSlot={
                    <button
                      type="button"
                      onClick={() => triggerSvgDownload('haxchat-logo-dark.svg', buildBrandLogoSvgFile('horizontal-dark'))}
                      title="Download dark logo SVG"
                      className="text-[#7D9B97] transition hover:text-[#39E879]"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  }
                />
                <div className="flex flex-1 flex-col items-center justify-center px-6 py-7 text-center">
                  <BrandMarkSvg size={74} variant="gradient" cutoutColor="#080C0B" glow />
                  <p className="mt-3 font-display text-[28px] leading-none font-extrabold tracking-tight text-white">
                    HAXCHAT
                  </p>
                  <p className="mt-1.5 text-xs font-medium text-[#9AB0AC]">by HackifyPro</p>
                </div>
              </div>

              {/* 04 • HORIZONTAL LOCKUP */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211]">
                <CardHeader
                  code="04"
                  label="HORIZONTAL LOCKUP"
                  rightSlot={
                    <button
                      type="button"
                      onClick={() => triggerSvgDownload('haxchat-horizontal.svg', buildBrandLogoSvgFile('horizontal-dark'))}
                      title="Download horizontal lockup SVG"
                      className="text-[#7D9B97] transition hover:text-[#39E879]"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  }
                />
                <div className="flex flex-1 items-center justify-center p-6">
                  <div className="flex items-center gap-3.5">
                    <BrandMarkSvg size={60} variant="gradient" cutoutColor="#0C1211" glow />
                    <div className="leading-none">
                      <p className="font-display text-[26px] font-extrabold tracking-tight text-white">
                        HAXCHAT
                      </p>
                      <p className="mt-1.5 text-xs font-medium text-[#9AB0AC]">by HackifyPro</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Row 2: 3 wider cards (05 Transparent, 06 Monochrome, 07 Micro-icon) */}
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* 05 • TRANSPARENT PNG VERSION */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211]">
                <CardHeader code="05" label="TRANSPARENT PNG VERSION" />
                <div className="relative flex flex-1 flex-col items-center justify-center gap-3 bg-[#101616] bg-[repeating-conic-gradient(#1F2829_0%_25%,#12191A_0%_50%)] bg-[size:18px_18px] px-6 py-8">
                  <div className="flex items-center gap-3.5">
                    <BrandMarkSvg size={60} variant="gradient" />
                    <div className="leading-none">
                      <p className="font-display text-[28px] font-extrabold tracking-tight text-white">
                        HAXCHAT
                      </p>
                      <p className="mt-1 text-xs font-medium text-[#CBDAD7]">by HackifyPro</p>
                    </div>
                  </div>
                  <span className="mt-2 font-mono-tabular text-[10px] tracking-[0.14em] text-[#98B2AE] uppercase">
                    TRANSPARENT PNG (.PNG)
                  </span>
                </div>
              </div>

              {/* 06 • MONOCHROME (B&W) */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211]">
                <CardHeader
                  code="06"
                  label="MONOCHROME (B&W)"
                  rightSlot={
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => triggerSvgDownload('haxchat-mono-white.svg', buildBrandLogoSvgFile('white'))}
                        title="Download white monochrome SVG"
                        className="font-mono-tabular text-[9px] text-[#7D9B97] transition hover:text-white"
                      >
                        W.SVG
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerSvgDownload('haxchat-mono-black.svg', buildBrandLogoSvgFile('black'))}
                        title="Download black monochrome SVG"
                        className="font-mono-tabular text-[9px] text-[#7D9B97] transition hover:text-[#39E879]"
                      >
                        B.SVG
                      </button>
                    </div>
                  }
                />
                <div className="grid flex-1 grid-cols-2 gap-3 p-4">
                  <div className="flex flex-col items-center justify-center rounded-xl border border-white/15 bg-[#080C0B] p-4">
                    <BrandMarkSvg size={66} variant="white" cutoutColor="#080C0B" />
                    <span className="mt-3 text-[11px] font-medium text-[#CFE0DD]">100% Solid White</span>
                  </div>
                  <div className="flex flex-col items-center justify-center rounded-xl border border-white/20 bg-white p-4">
                    <BrandMarkSvg size={66} variant="black" cutoutColor="#FFFFFF" />
                    <span className="mt-3 text-[11px] font-medium text-[#182220]">100% Solid Black</span>
                  </div>
                </div>
              </div>

              {/* 07 • MICRO-ICON / FAVICON */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211]">
                <CardHeader code="07" label="MICRO-ICON / FAVICON" />
                <div className="flex flex-1 items-center justify-around gap-4 px-5 py-6">
                  {/* 32x32px pixel-grid blueprint */}
                  <div className="flex flex-col items-center">
                    <div className="relative flex h-24 w-24 items-center justify-center rounded-xl border border-dashed border-[#00C8D7]/40 bg-[#080C0B] bg-[linear-gradient(to_right,rgba(0,200,215,0.12)_1px,transparent_1px),linear-gradient(to_bottom,rgba(0,200,215,0.12)_1px,transparent_1px)] bg-[size:12px_12px]">
                      <div className="relative">
                        <BrandMarkSvg size={50} variant="gradient" cutoutColor="#080C0B" />
                        {/* Tiny notification badge test */}
                        <span className="absolute -top-1 -right-1 h-3 w-3 rounded-full border-2 border-[#080C0B] bg-[#39E879]" />
                      </div>
                    </div>
                    <span className="mt-2 font-mono-tabular text-[11px] text-[#9BC0BC]">32x32px</span>
                  </div>

                  {/* 16x16px browser tab + status bar badge test */}
                  <div className="flex flex-col items-center">
                    <div className="w-36 overflow-hidden rounded-lg border border-white/15 bg-[#111918]">
                      <div className="flex items-center gap-1.5 border-b border-white/10 bg-[#192322] px-2.5 py-1.5">
                        <span className="h-2 w-2 rounded-full bg-[#FF5F56]" />
                        <span className="h-2 w-2 rounded-full bg-[#FFBD2E]" />
                        <span className="h-2 w-2 rounded-full bg-[#27C93F]" />
                        <div className="ml-2 flex items-center gap-1 rounded-t bg-[#0C1211] px-1.5 py-0.5">
                          <BrandMarkSvg size={12} variant="gradient" cutoutColor="#0C1211" />
                          <span className="font-mono-tabular text-[8px] text-white/75">HAXCHAT</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-center gap-3 py-4">
                        <div className="relative rounded border border-white/15 bg-[#080C0B] p-1.5">
                          <BrandMarkSvg size={16} variant="gradient" cutoutColor="#080C0B" />
                          <span className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-[#39E879]" />
                        </div>
                        <div className="rounded border border-[#00C8D7]/30 bg-[#080C0B] p-1.5">
                          <BrandMarkSvg size={16} variant="cyan" cutoutColor="#080C0B" glow />
                        </div>
                      </div>
                    </div>
                    <span className="mt-2 font-mono-tabular text-[11px] text-[#9BC0BC]">16x16px • Badge Test</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* =================================================================
              SECTION 2: NATIVE NOTIFICATION BADGES & PUSH ALERTS
             ================================================================= */}
          <section aria-labelledby="section-notifications" className="mb-10">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-l-2 border-[#00C8D7] pl-3">
              <h2
                id="section-notifications"
                className="font-mono-tabular text-xs font-semibold tracking-[0.16em] text-[#E6F4F2] uppercase sm:text-[13px]"
              >
                <span className="text-[#00C8D7]">SECTION 2:</span> NATIVE NOTIFICATION BADGES &amp; PUSH ALERTS (MOBILE STATUS BAR &amp; LOCK SCREEN)
              </h2>
              <span className="font-mono-tabular text-[10px] tracking-[0.12em] text-[#7D9B97] uppercase">
                OS-NATIVE DARK SURFACE • ZERO GENERIC SQUARES
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* 01 • SYSTEM STATUS BAR */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211] lg:col-span-4">
                <CardHeader code="01" label="SYSTEM STATUS BAR" />
                <div className="flex flex-1 flex-col items-center justify-center p-6">
                  {/* Flat mobile status bar strip */}
                  <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-[#00C8D7]/30 bg-[#050808]">
                    <div className="flex h-11 items-center justify-between px-4">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono-tabular text-xs font-semibold tracking-tight text-white">
                          10:42
                        </span>
                        {/* Tiny glowing cyan H-chat bubble notification icon */}
                        <span className="inline-flex h-5 w-5 items-center justify-center">
                          <BrandMarkSvg size={16} variant="cyan" cutoutColor="#050808" glow />
                        </span>
                        <span className="h-1.5 w-1.5 rounded-full bg-[#39E879]" />
                      </div>
                      <div className="flex items-center gap-2 text-white/85">
                        <Signal className="h-3.5 w-3.5" />
                        <Wifi className="h-3.5 w-3.5" />
                        {/* Flat crisp 2D battery glyph */}
                        <div className="flex items-center gap-0.5">
                          <div className="flex h-3 w-5.5 items-center rounded-[3px] border border-white/60 p-[1.5px]">
                            <div className="h-full w-[78%] rounded-[1.5px] bg-[#39E879]" />
                          </div>
                          <div className="h-1.5 w-[2px] rounded-r bg-white/60" />
                        </div>
                      </div>
                    </div>
                  </div>
                  <p className="mt-4 text-center font-mono-tabular text-[11px] text-[#8DA9A5]">
                    Monochrome OS bar with glowing cyan <span className="text-[#00C8D7]">#00C8D7</span> H-bubble icon
                  </p>
                </div>
              </div>

              {/* 02 • LOCK SCREEN PUSH NOTIFICATION */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211] lg:col-span-5">
                <CardHeader code="02" label="LOCK SCREEN PUSH NOTIFICATION" />
                <div className="flex flex-1 flex-col items-center justify-center p-6">
                  <div className="w-full rounded-2xl border border-[#00C8D7]/30 bg-[#101817] p-4 shadow-[0_0_24px_rgba(0,200,215,0.08)]">
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#39E879]/55 bg-[#080C0B] shadow-[0_0_12px_rgba(57,232,121,0.25)]">
                        <BrandMarkSvg size={26} variant="gradient" cutoutColor="#080C0B" glow />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-mono-tabular text-[10px] font-semibold tracking-[0.1em] text-[#7AEFF8] uppercase">
                            HAXCHAT <span className="text-white/35">•</span>{' '}
                            <span className="font-normal text-[#94B0AC] normal-case">2 min ago</span>
                          </p>
                          <span className="h-2 w-2 rounded-full bg-[#39E879]" />
                        </div>
                        <p className="mt-1 font-display text-sm font-bold text-white">Alex [DevTeam]</p>
                        <p className="mt-0.5 text-xs text-[#C7DBD8]">Hey, did you review the code?</p>
                      </div>
                    </div>

                    {/* Inline quick action buttons */}
                    <div className="mt-3.5 grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
                      <button
                        type="button"
                        onClick={() => setNotifAction('reply')}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          notifAction === 'reply'
                            ? 'border-[#39E879] bg-[#39E879]/20 text-[#39E879]'
                            : 'border-[#39E879]/35 bg-[#39E879]/10 text-[#39E879] hover:bg-[#39E879]/18'
                        }`}
                      >
                        {notifAction === 'reply' ? 'Reply Composer Ready' : 'Reply'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotifAction('read')}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          notifAction === 'read'
                            ? 'border-[#00C8D7] bg-[#00C8D7]/20 text-[#7AEFF8]'
                            : 'border-[#00C8D7]/30 bg-white/[0.03] text-[#C8DBD8] hover:border-[#00C8D7]/55 hover:text-white'
                        }`}
                      >
                        {notifAction === 'read' ? 'Marked as Read' : 'Mark Read'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* 03 • ACTIVE NOTIFICATION BELL ICON */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211] lg:col-span-3">
                <CardHeader code="03" label="ACTIVE NOTIFICATION BELL ICON" />
                <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
                  <div className="flex h-28 w-28 items-center justify-center rounded-2xl border border-[#00C8D7]/25 bg-[#080C0B] bg-[linear-gradient(to_right,rgba(0,200,215,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(0,200,215,0.06)_1px,transparent_1px)] bg-[size:14px_14px]">
                    <HaxchatNotificationBellSvg size={86} />
                  </div>
                  <p className="mt-3 font-mono-tabular text-[10px] leading-relaxed text-[#8DA9A5]">
                    Cyan H-core bell · <span className="text-[#39E879]">#39E879</span> active dot &amp; clapper
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* =================================================================
              SECTION 3: MESSAGE STATUS INDICATORS & CHAT EVENTS (CHAT THREAD)
             ================================================================= */}
          <section aria-labelledby="section-status" className="mb-10">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-l-2 border-[#39E879] pl-3">
              <h2
                id="section-status"
                className="font-mono-tabular text-xs font-semibold tracking-[0.16em] text-[#E6F4F2] uppercase sm:text-[13px]"
              >
                <span className="text-[#00C8D7]">SECTION 3:</span> MESSAGE STATUS INDICATORS &amp; CHAT EVENTS (CHAT THREAD)
              </h2>
              <span className="font-mono-tabular text-[10px] tracking-[0.12em] text-[#7D9B97] uppercase">
                REPLACES TRADITIONAL DOUBLE TICKS
              </span>
            </div>

            {/* 01 - 04: Message delivery states */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {DELIVERY_SPECS.map((item) => (
                <div
                  key={item.status}
                  className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211]"
                >
                  <CardHeader code={item.num} label={item.title} />
                  <div className="flex flex-1 flex-col items-center p-5 text-center">
                    <div className="my-2 flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-[#080C0B]">
                      <MessageStatusIcon status={item.status} size={38} />
                    </div>
                    <p
                      className="mt-1 font-display text-sm font-extrabold tracking-wide"
                      style={{ color: item.accent }}
                    >
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#9BB4B0]">{item.subtitle}</p>

                    {/* Thread chat bubble preview */}
                    <div className="mt-4 w-full rounded-xl rounded-tr-sm border border-white/12 bg-[#141F1E] px-3 py-2 text-left">
                      <p className="truncate text-xs text-white/92">{item.sample}</p>
                      <div className="mt-1.5 flex items-center justify-end gap-1.5">
                        <span className="font-mono-tabular text-[10px] text-white/55">{item.time}</span>
                        <MessageStatusIcon status={item.status} size={14} />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* 05 - 07: Chat events */}
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
              {/* 05 • DELETED MESSAGE */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#00C8D7]/22 bg-[#0C1211]">
                <CardHeader code="05" label="DELETED MESSAGE" />
                <div className="flex flex-1 flex-col items-center p-5 text-center">
                  <div className="my-2 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#00C8D7]/25 bg-[#00C8D7]/[0.06]">
                    <DeletedMessageIcon size={44} />
                  </div>
                  <p className="mt-1 font-display text-sm font-extrabold tracking-wide text-[#00E5F5]">
                    DELETED MESSAGE
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9BB4B0]">Cybernetic erasure state</p>
                  <div className="mt-4 flex w-full items-center gap-2 rounded-xl border border-dashed border-[#00C8D7]/45 bg-[#00C8D7]/[0.05] px-3 py-2.5 text-left text-xs italic text-[#CBEAEF]">
                    <DeletedMessageIcon size={18} />
                    <span>This message was deleted by the sender</span>
                  </div>
                </div>
              </div>

              {/* 06 • USER BLOCKED */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#FF4A5A]/28 bg-[#0C1211]">
                <CardHeader code="06" label="USER BLOCKED" />
                <div className="flex flex-1 flex-col items-center p-5 text-center">
                  <div className="my-2 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#FF4A5A]/28 bg-[#FF4A5A]/[0.07]">
                    <BlockedShieldIcon size={44} />
                  </div>
                  <p className="mt-1 font-display text-sm font-extrabold tracking-wide text-[#FF4A5A]">
                    USER BLOCKED
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9BB4B0]">Security shield barred</p>
                  <div className="mt-4 flex w-full items-center gap-2 rounded-xl border border-[#FF4A5A]/45 bg-[#FF4A5A]/12 px-3 py-2.5 text-left text-xs text-[#FFD6D2]">
                    <BlockedShieldIcon size={18} />
                    <span>You blocked this contact. Tap to unblock.</span>
                  </div>
                </div>
              </div>

              {/* 07 • USER UNBLOCKED */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-[#39E879]/28 bg-[#0C1211]">
                <CardHeader code="07" label="USER UNBLOCKED" />
                <div className="flex flex-1 flex-col items-center p-5 text-center">
                  <div className="my-2 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#39E879]/28 bg-[#39E879]/[0.07]">
                    <UnblockedShieldIcon size={44} />
                  </div>
                  <p className="mt-1 font-display text-sm font-extrabold tracking-wide text-[#39E879]">
                    USER UNBLOCKED
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9BB4B0]">Open gate &amp; live link</p>
                  <div className="mt-4 flex w-full items-center gap-2 rounded-xl border border-[#39E879]/45 bg-[#39E879]/12 px-3 py-2.5 text-left text-xs text-[#D7FFE6]">
                    <UnblockedShieldIcon size={18} />
                    <span>You unblocked this contact. Chat is now open.</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Clean Technical Metadata Footer */}
          <footer className="border-t border-[#00C8D7]/20 pt-5 text-center">
            <p className="font-mono-tabular text-[10px] leading-relaxed tracking-[0.14em] text-[#8FA8A4] uppercase sm:text-[11px]">
              HAXCHAT DESIGN SYSTEM <span className="text-[#00C8D7]">•</span> FORMATS: .SVG | .AI | .EPS | .PNG{' '}
              <span className="text-[#00C8D7]">•</span> COLORS:{' '}
              <span className="text-[#39E879]">ELECTRIC GREEN #39E879</span> |{' '}
              <span className="text-[#00C8D7]">CYAN #00C8D7</span> |{' '}
              <span className="text-white">DEEP BLACK #080C0B</span> <span className="text-[#00C8D7]">•</span>{' '}
              HACKIFYPRO ORIGINAL ARCHITECTURE
            </p>
          </footer>
        </div>
      </div>
    </div>
  );
}
