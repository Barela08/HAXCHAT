import { Mic, MicOff, PhoneOff, Send, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import { HaxAssistantBadge } from './HaxAssistantBadge';
import { executeCharlieAction, type CharlieClientAction } from '../lib/charlieActions';
import type { SupportMessage, UserPublicProfile } from '../lib/types';

const MAX_CALL_SECONDS = 300; // 5 minutes auto thank-you & hangup
const WARN_CALL_SECONDS = 270; // 4m 30s subtle warning

type VoicePhase =
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'wrapping_up'
  | 'muted';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function formatCallDuration(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isHinglishText(text: string): boolean {
  return /[\u0900-\u097f]|\b(hai|nahi|nhi|kaise|kya|mera|meri|mujhe|bhai|karo|kar|darj|shikayat|gaya|thik|theek|batao|haan|han|shukriya|dhanyawad|accha|achha|bol|rahi|raha|hun|hoon|namaste|band|kardo|karna)\b/i.test(
    text,
  );
}

function isGoodbyeUtterance(text: string): boolean {
  const clean = text.trim().toLowerCase();
  if (!clean || clean.length > 65) return false;
  return /\b(bye|goodbye|good\s*bye|call\s*(cut|end|band)|band\s*kar|rakhta\s*h|rakhti\s*h|chalta\s*h|alvida|ok\s*bye|thanks?\s*bye|thank\s*you\s*bye|hang\s*up)\b/i.test(
    clean,
  );
}

function pickBestVoice(preferHindi: boolean): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const lang = (v.lang || '').toLowerCase();
    const name = (v.name || '').toLowerCase();
    let score = 0;

    if (preferHindi) {
      if (lang.startsWith('hi-in')) score += 60;
      else if (lang.startsWith('hi')) score += 50;
      else if (lang.startsWith('en-in')) score += 45;
      else if (lang.startsWith('en-gb')) score += 20;
      else if (lang.startsWith('en')) score += 15;
    } else {
      if (lang.startsWith('en-in')) score += 60;
      else if (lang.startsWith('hi-in')) score += 42;
      else if (lang.startsWith('en-gb')) score += 35;
      else if (lang.startsWith('en-us')) score += 32;
      else if (lang.startsWith('en')) score += 20;
    }

    // Prefer modern neural / natural human voices over legacy robotic voices
    if (/natural|neural|wavenet|online|google/i.test(name)) score += 30;
    if (/samantha|aria|neerja|prabhat|aditi|raveena|heera|rishi|lekha|swara|madhur/i.test(name)) score += 18;
    if (/espeak|festival|compact/i.test(name)) score -= 35;
    return score;
  };

  return [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0] || null;
}

interface CharlieVoiceCallModalProps {
  open: boolean;
  user: User | null;
  profile: UserPublicProfile | null;
  recentMessages: SupportMessage[];
  onClose: () => void;
  onLogSummary: (summaryText: string, durationSeconds: number) => void;
  onNavigateHint?: (action: { route: string; label: string }) => void;
}

export function CharlieVoiceCallModal({
  open,
  user,
  profile,
  recentMessages,
  onClose,
  onLogSummary,
  onNavigateHint,
}: CharlieVoiceCallModalProps) {
  const [phase, setPhase] = useState<VoicePhase>('connecting');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [userCaption, setUserCaption] = useState('');
  const [charlieCaption, setCharlieCaption] = useState('');
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [speechSupported, setSpeechSupported] = useState(true);

  const activeRef = useRef(false);
  const closingRef = useRef(false);
  const mutedRef = useRef(false);
  const speakerOnRef = useRef(true);
  const elapsedRef = useRef(0);
  const preferHindiRef = useRef(true);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const historyRef = useRef<Array<{ role: 'user' | 'ai' | 'admin'; text: string }>>([]);
  const restartTimerRef = useRef<number | null>(null);
  const turnCountRef = useRef(0);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    speakerOnRef.current = speakerOn;
    if (!speakerOn && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [speakerOn]);

  const stopRecognition = useCallback(() => {
    if (restartTimerRef.current) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopSpeech = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  const speakHuman = useCallback(
    async (text: string, forceHindi?: boolean): Promise<void> => {
      const clean = text.trim();
      if (!clean) return;
      setCharlieCaption(clean);

      if (!speakerOnRef.current || typeof window === 'undefined' || !('speechSynthesis' in window)) {
        // Brief natural reading pause when speaker is muted
        await new Promise((r) => window.setTimeout(r, Math.min(2600, Math.max(900, clean.length * 35))));
        return;
      }

      stopSpeech();
      const useHindi = typeof forceHindi === 'boolean' ? forceHindi : preferHindiRef.current;
      const chosenVoice = pickBestVoice(useHindi);

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(safetyTimer);
          resolve();
        };

        const safetyMs = Math.min(14_000, Math.max(4500, clean.length * 95));
        const safetyTimer = window.setTimeout(finish, safetyMs);

        try {
          const utterance = new SpeechSynthesisUtterance(clean);
          if (chosenVoice) {
            utterance.voice = chosenVoice;
            utterance.lang = chosenVoice.lang;
          } else {
            utterance.lang = useHindi ? 'hi-IN' : 'en-IN';
          }
          utterance.rate = 0.98;
          utterance.pitch = 1.02;
          utterance.volume = 1;
          utterance.onend = finish;
          utterance.onerror = finish;
          window.speechSynthesis.speak(utterance);
        } catch {
          finish();
        }
      });
    },
    [stopSpeech],
  );

  const finishCall = useCallback(
    async (reason: 'timeout' | 'user' | 'goodbye') => {
      if (closingRef.current) return;
      closingRef.current = true;
      activeRef.current = false;
      stopRecognition();
      setPhase('wrapping_up');

      const duration = elapsedRef.current;
      const isHi = preferHindiRef.current;

      const byeLine =
        reason === 'timeout'
          ? isHi
            ? 'Thank you so much for calling HAXCHAT support! Humare 5 minutes poore ho gaye hain, to main ab call band kar raha hoon. Koi bhi aur madad chahiye ho to wapas call ya message kar dena. Bye!'
            : 'Thank you so much for calling HAXCHAT support! Our 5-minute call is up, so I am ending the call now. Feel free to call or message back anytime. Have a great day, bye!'
          : isHi
            ? 'Thank you so much for calling! Koi bhi aur help chahiye to bas message ya call kar dena. Take care, bye!'
            : 'Thank you so much for calling HAXCHAT support! Feel free to reach out anytime. Take care, bye!';

      setStatusNote(
        reason === 'timeout' ? '5 minutes complete — ending call…' : 'Ending call…',
      );
      await speakHuman(byeLine, isHi);
      stopSpeech();

      if (turnCountRef.current > 0 || duration >= 5) {
        onLogSummary(
          `Voice call with Charlie ended (${formatCallDuration(duration)})${reason === 'timeout' ? ' · 5-min limit reached' : ''}.`,
          duration,
        );
      }
      onClose();
    },
    [onClose, onLogSummary, speakHuman, stopRecognition, stopSpeech],
  );

  const startListeningRef = useRef<() => void>(() => {});

  const processUserUtterance = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || !activeRef.current || closingRef.current) return;

      stopRecognition();
      setUserCaption(clean);
      setStatusNote(null);
      turnCountRef.current += 1;

      const isHi = isHinglishText(clean);
      preferHindiRef.current = isHi;

      if (isGoodbyeUtterance(clean)) {
        await finishCall('goodbye');
        return;
      }

      setPhase('thinking');
      historyRef.current = [...historyRef.current.slice(-10), { role: 'user', text: clean }];

      try {
        if (!user) {
          throw new Error('Sign in required');
        }
        const token = await user.getIdToken();
        const res = await fetch('/api/support/ai-reply', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            mode: 'user_auto',
            voiceMode: true,
            message: clean,
            history: historyRef.current,
          }),
        });

        if (!activeRef.current || closingRef.current) return;

        const data = (await res.json().catch(() => ({}))) as {
          reply?: string | null;
          action?: CharlieClientAction;
          code?: string;
        };

        if (data.code === 'disabled_by_admin') {
          const msg = isHi
            ? 'Abhi Admin ne Charlie AI pause kiya hua hai. Aap support chat me message chhod sakte hain.'
            : 'Charlie AI is currently paused by the Admin. Please leave a message in the support chat.';
          setPhase('speaking');
          await speakHuman(msg, isHi);
          if (activeRef.current && !closingRef.current) {
            startListeningRef.current();
          }
          return;
        }

        let finalReply = (data.reply || '').trim();
        if (data.action && profile) {
          try {
            const outcome = await executeCharlieAction(data.action, user, profile, {
              isHinglish: isHi,
            });
            finalReply = outcome.summaryLine
              .replace(/https?:\/\/\S+/g, '')
              .replace(/[`*_~#>]/g, '')
              .trim();
            if (outcome.navAction) {
              onNavigateHint?.(outcome.navAction);
            }
          } catch {
            finalReply = isHi
              ? 'Abhi ye action complete nahi ho paya, thodi der baad try kar lena.'
              : "I couldn't complete that action right now, please try again in a moment.";
          }
        }

        if (!finalReply) {
          finalReply = isHi
            ? 'Haan, main sun raha hoon — thoda aur detail me bataiye na.'
            : "I'm listening — could you tell me a bit more about that?";
        }

        historyRef.current = [...historyRef.current.slice(-10), { role: 'ai', text: finalReply }];
        if (!activeRef.current || closingRef.current) return;

        setPhase('speaking');
        await speakHuman(finalReply, isHi);
      } catch {
        if (!activeRef.current || closingRef.current) return;
        const fallback = isHi
          ? 'Thoda network issue lag raha hai, ek baar phir se bol sakte hain?'
          : 'Sorry, there was a quick network hiccup. Could you say that again?';
        setPhase('speaking');
        await speakHuman(fallback, isHi);
      }

      if (activeRef.current && !closingRef.current) {
        if (mutedRef.current) {
          setPhase('muted');
        } else {
          startListeningRef.current();
        }
      }
    },
    [finishCall, onNavigateHint, profile, speakHuman, stopRecognition, user],
  );

  const startListening = useCallback(() => {
    if (!activeRef.current || closingRef.current) return;
    if (mutedRef.current) {
      setPhase('muted');
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setSpeechSupported(false);
      setPhase('listening');
      setStatusNote('Voice input is not supported on this browser — type below and Charlie will speak back!');
      return;
    }

    stopRecognition();
    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      let finalCaptured = '';

      rec.onresult = (ev) => {
        if (!activeRef.current || closingRef.current) return;
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const piece = ev.results[i]?.[0]?.transcript || '';
          if (ev.results[i].isFinal) {
            finalCaptured += ` ${piece}`;
          } else {
            interim += piece;
          }
        }
        const combined = `${finalCaptured} ${interim}`.trim();
        if (combined) setUserCaption(combined);
        if (finalCaptured.trim()) {
          const captured = finalCaptured.trim();
          finalCaptured = '';
          void processUserUtterance(captured);
        }
      };

      rec.onerror = (ev) => {
        const code = ev?.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setSpeechSupported(false);
          setStatusNote('Microphone permission blocked. Allow mic access or type below to talk to Charlie.');
          setPhase('muted');
          return;
        }
        if (code === 'no-speech' || code === 'aborted') {
          return;
        }
      };

      rec.onend = () => {
        if (recognitionRef.current !== rec) return;
        recognitionRef.current = null;
        if (activeRef.current && !closingRef.current && !mutedRef.current) {
          restartTimerRef.current = window.setTimeout(() => {
            if (activeRef.current && !closingRef.current && !mutedRef.current) {
              startListeningRef.current();
            }
          }, 260);
        }
      };

      recognitionRef.current = rec;
      setPhase('listening');
      rec.start();
    } catch {
      setSpeechSupported(false);
      setStatusNote('Tap below or type to talk with Charlie.');
    }
  }, [processUserUtterance, stopRecognition]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Call lifecycle & 5-minute auto hangup timer
  useEffect(() => {
    if (!open) return;

    activeRef.current = true;
    closingRef.current = false;
    mutedRef.current = false;
    speakerOnRef.current = true;
    elapsedRef.current = 0;
    turnCountRef.current = 0;
    setMuted(false);
    setSpeakerOn(true);
    setElapsedSec(0);
    setUserCaption('');
    setCharlieCaption('');
    setStatusNote(null);
    setManualText('');
    setPhase('connecting');
    setSpeechSupported(Boolean(getSpeechRecognitionCtor()));

    historyRef.current = recentMessages.slice(-8).map((m) => ({
      role: m.senderRole,
      text: m.text.slice(0, 400),
    }));

    // Warm up voices list on browsers that load asynchronously
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }

    const firstName = (profile?.displayName || profile?.username || '').trim().split(/\s+/)[0] || '';
    const greeting = firstName
      ? `Hey ${firstName}! Main Charlie bol raha hoon, HAXCHAT support se. Bataiye, kaise help karoon?`
      : 'Hello! Main Charlie bol raha hoon, HAXCHAT support se. Bataiye, kya help chahiye?';

    const timerId = window.setInterval(() => {
      if (!activeRef.current || closingRef.current) return;
      elapsedRef.current += 1;
      const secs = elapsedRef.current;
      setElapsedSec(secs);
      if (secs === WARN_CALL_SECONDS) {
        setStatusNote('30 seconds remaining — call will wrap up politely at 5:00.');
      }
      if (secs >= MAX_CALL_SECONDS) {
        void finishCall('timeout');
      }
    }, 1000);

    void (async () => {
      // Request mic permission briefly so browser prompts clearly once at call start
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((t) => t.stop());
        } catch {
          setStatusNote('Mic unavailable — you can still type below and Charlie will speak back.');
        }
      }
      if (!activeRef.current || closingRef.current) return;
      setPhase('speaking');
      await speakHuman(greeting, true);
      if (activeRef.current && !closingRef.current && !mutedRef.current) {
        startListeningRef.current();
      }
    })();

    return () => {
      window.clearInterval(timerId);
      activeRef.current = false;
      closingRef.current = true;
      stopRecognition();
      stopSpeech();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const remainingSec = Math.max(0, MAX_CALL_SECONDS - elapsedSec);
  const phaseLabel =
    phase === 'connecting'
      ? 'Connecting to Charlie…'
      : phase === 'listening'
        ? 'Listening… speak naturally'
        : phase === 'thinking'
          ? 'Charlie is thinking…'
          : phase === 'speaking'
            ? 'Charlie is speaking…'
            : phase === 'wrapping_up'
              ? 'Saying goodbye…'
              : 'Microphone muted';

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    if (next) {
      stopRecognition();
      setPhase('muted');
    } else if (phase !== 'speaking' && phase !== 'thinking' && phase !== 'wrapping_up') {
      startListening();
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = manualText.trim();
    if (!clean || phase === 'thinking' || phase === 'wrapping_up') return;
    setManualText('');
    void processUserUtterance(clean);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Charlie AI Voice Call"
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-[#07110D]/95 p-6 text-white backdrop-blur-md"
    >
      {/* Top call bar */}
      <div className="flex w-full max-w-md items-center justify-between">
        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
          Charlie Voice AI
        </div>
        <span
          className={`font-mono-tabular rounded-full px-3 py-1 text-xs font-semibold ${
            remainingSec <= 30
              ? 'bg-amber-500/20 text-amber-300'
              : 'bg-white/10 text-white/85'
          }`}
        >
          {formatCallDuration(elapsedSec)} / 05:00
        </span>
      </div>

      {/* Center pulsing avatar & live captions */}
      <div className="flex w-full max-w-md flex-col items-center text-center">
        <div className="relative flex h-36 w-36 items-center justify-center">
          {(phase === 'speaking' || phase === 'listening') && (
            <>
              <span
                className={`absolute inset-0 animate-ping rounded-full opacity-20 ${
                  phase === 'speaking' ? 'bg-[#1CD8AD]' : 'bg-emerald-400'
                }`}
              />
              <span
                className={`absolute inset-3 animate-pulse rounded-full opacity-25 ${
                  phase === 'speaking' ? 'bg-[#1CD8AD]' : 'bg-emerald-400'
                }`}
              />
            </>
          )}
          <div className="relative flex h-24 w-24 items-center justify-center rounded-full border-2 border-[#1CD8AD]/60 bg-gradient-to-br from-[#0F2C22] to-[#081A1D] shadow-xl">
            <HaxAssistantBadge size={54} />
          </div>
        </div>

        <h2 className="mt-5 font-display text-2xl font-bold tracking-tight">Charlie</h2>
        <p className="mt-1 text-sm font-medium text-[#1CD8AD]">{phaseLabel}</p>

        {statusNote && (
          <p className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            {statusNote}
          </p>
        )}

        <div className="mt-6 w-full space-y-2.5 text-left">
          {userCaption && (
            <div className="rounded-2xl bg-white/8 px-4 py-2.5 text-xs text-white/85">
              <span className="font-semibold text-white/60">You: </span>
              {userCaption}
            </div>
          )}
          {charlieCaption && (
            <div className="rounded-2xl border border-[#1CD8AD]/25 bg-[#0F241C]/90 px-4 py-3 text-sm leading-relaxed text-white">
              <span className="font-semibold text-[#1CD8AD]">Charlie: </span>
              {charlieCaption}
            </div>
          )}
        </div>

        {/* Fallback text-to-voice input */}
        {!speechSupported && phase !== 'wrapping_up' && (
          <form onSubmit={handleManualSubmit} className="mt-4 flex w-full gap-2">
            <input
              type="text"
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder="Type to speak with Charlie…"
              className="min-h-[42px] flex-1 rounded-xl border border-white/15 bg-white/10 px-3.5 text-sm text-white placeholder:text-white/50 focus:border-[#1CD8AD] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!manualText.trim()}
              aria-label="Send message to Charlie voice"
              className="flex h-[42px] w-[42px] items-center justify-center rounded-xl bg-[#1CD8AD] text-[#051812] disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        )}
      </div>

      {/* Bottom call controls */}
      <div className="flex w-full max-w-md flex-col items-center gap-3">
        <div className="flex items-center justify-center gap-5">
          <button
            type="button"
            disabled={phase === 'wrapping_up'}
            onClick={handleToggleMute}
            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
            className={`flex h-14 w-14 items-center justify-center rounded-full border transition ${
              muted
                ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                : 'border-white/20 bg-white/10 text-white hover:bg-white/20'
            } disabled:opacity-40`}
          >
            {muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
          </button>

          <button
            type="button"
            disabled={phase === 'wrapping_up'}
            onClick={() => void finishCall('user')}
            aria-label="End Charlie voice call"
            className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-500 text-white shadow-lg shadow-rose-900/40 transition hover:bg-rose-600 disabled:opacity-50"
          >
            <PhoneOff className="h-7 w-7" />
          </button>

          <button
            type="button"
            disabled={phase === 'wrapping_up'}
            onClick={() => setSpeakerOn((s) => !s)}
            aria-label={speakerOn ? 'Mute speaker' : 'Unmute speaker'}
            className={`flex h-14 w-14 items-center justify-center rounded-full border transition ${
              !speakerOn
                ? 'border-white/15 bg-white/5 text-white/50'
                : 'border-white/20 bg-white/10 text-white hover:bg-white/20'
            } disabled:opacity-40`}
          >
            {speakerOn ? <Volume2 className="h-6 w-6" /> : <VolumeX className="h-6 w-6" />}
          </button>
        </div>
        <p className="text-[11px] text-white/50">
          Say &ldquo;bye&rdquo; anytime or tap the red button · Auto wraps up after 5 min
        </p>
      </div>
    </div>
  );
}
