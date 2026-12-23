import { doc, getDoc } from 'firebase/firestore';
import {
  MessageSquare,
  Phone,
  PhoneOff,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { db } from '../lib/firebase';
import type { CallRecord, UserPublicProfile } from '../lib/types';
import { Avatar } from './Avatar';

interface IncomingCallOverlayProps {
  call: CallRecord;
  onAccept: (call: CallRecord) => void;
  onDecline: (call: CallRecord) => void;
  onMessage?: (call: CallRecord) => void;
  soundEnabled?: boolean;
  vibrationEnabled?: boolean;
}

function playRingChime(ctx: AudioContext) {
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const tones: [number, number, number][] = [
      [523.25, 0.0, 0.22], // C5
      [659.25, 0.16, 0.26], // E5
      [783.99, 0.34, 0.42], // G5
    ];
    for (const [freq, start, dur] of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.14, now + start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    }
  } catch {
    // Autoplay or audio API unavailable; ignore gracefully
  }
}

export function IncomingCallOverlay({
  call,
  onAccept,
  onDecline,
  onMessage,
  soundEnabled = true,
  vibrationEnabled = true,
}: IncomingCallOverlayProps) {
  const [silenced, setSilenced] = useState(false);
  const [ringSeconds, setRingSeconds] = useState(0);
  const [callerPhotoURL, setCallerPhotoURL] = useState<string | undefined>(undefined);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const callerName = call.callerDisplayName || call.callerUsername;
  const isVideo = call.callType === 'video';

  // Fetch caller's public profile photo so the call screen looks real
  useEffect(() => {
    let active = true;
    setCallerPhotoURL(undefined);
    getDoc(doc(db, 'usersPublic', call.callerUid))
      .then((snap) => {
        if (!active || !snap.exists()) return;
        const data = snap.data() as UserPublicProfile;
        setCallerPhotoURL(data.photoURL);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [call.callerUid]);

  // Live ring timer
  useEffect(() => {
    setRingSeconds(0);
    const id = window.setInterval(() => setRingSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [call.callId]);

  // Synthesized ringtone + vibration loop (zero external assets)
  useEffect(() => {
    if (silenced) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(0);
        } catch {
          // ignore
        }
      }
      return;
    }

    const triggerRing = () => {
      if (soundEnabled && typeof window !== 'undefined') {
        try {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
              audioCtxRef.current = new AudioCtx();
            }
            playRingChime(audioCtxRef.current);
          }
        } catch {
          // ignore blocked autoplay
        }
      }
      if (vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([450, 220, 450]);
        } catch {
          // ignore
        }
      }
    };

    triggerRing();
    const interval = window.setInterval(triggerRing, 2800);

    return () => {
      window.clearInterval(interval);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(0);
        } catch {
          // ignore
        }
      }
    };
  }, [call.callId, silenced, soundEnabled, vibrationEnabled]);

  useEffect(() => {
    return () => {
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  // Keyboard Escape silences ringtone without abruptly rejecting
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSilenced(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const mm = String(Math.floor(ringSeconds / 60)).padStart(2, '0');
  const ss = String(ringSeconds % 60).padStart(2, '0');

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#040907]/90 p-0 backdrop-blur-md sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Incoming ${call.callType} call from ${callerName}`}
    >
      <div className="relative flex h-full w-full flex-col items-center justify-between overflow-hidden bg-gradient-to-b from-[#0D1E17] via-[#07110D] to-[#040806] px-6 py-12 text-white shadow-2xl sm:h-auto sm:max-h-[680px] sm:w-full sm:max-w-sm sm:rounded-[2rem] sm:border sm:border-emerald-400/20 sm:py-10">
        {/* Ambient radial glow */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -top-24 left-1/2 h-72 w-72 -translate-x-1/2 rounded-full blur-3xl ${
            isVideo ? 'bg-cyan-500/20' : 'bg-[#39E879]/20'
          }`}
        />

        {/* Top Call Type Label */}
        <div className="relative z-10 flex flex-col items-center gap-2 text-center">
          <div
            className={`inline-flex items-center gap-2 text-xs font-semibold tracking-wide ${
              isVideo ? 'text-cyan-300' : 'text-[#39E879]'
            }`}
          >
            {isVideo ? <Video className="h-4 w-4 animate-pulse" /> : <Phone className="h-4 w-4 animate-pulse" />}
            <span>Incoming {isVideo ? 'Video' : 'Voice'} Call</span>
          </div>
          <p className="text-[11px] font-medium tracking-wider text-white/50 uppercase">
            HAXCHAT · by HackifyPro
          </p>
        </div>

        {/* Center Pulsing Caller Avatar & Identity */}
        <div className="relative z-10 my-6 flex flex-col items-center text-center">
          <div className="relative flex h-40 w-40 items-center justify-center">
            {!silenced && (
              <>
                <span
                  aria-hidden="true"
                  className={`absolute inset-0 rounded-full border opacity-60 animate-ping ${
                    isVideo ? 'border-cyan-400/50' : 'border-[#39E879]/50'
                  }`}
                  style={{ animationDuration: '2.2s' }}
                />
                <span
                  aria-hidden="true"
                  className={`absolute inset-4 rounded-full border opacity-70 animate-pulse ${
                    isVideo ? 'border-cyan-400/40 bg-cyan-400/10' : 'border-[#39E879]/40 bg-[#39E879]/10'
                  }`}
                />
              </>
            )}
            <div
              className={`relative z-10 rounded-full p-1.5 ring-2 ${
                isVideo ? 'ring-cyan-400/60' : 'ring-[#39E879]/60'
              }`}
            >
              <Avatar
                name={callerName}
                photoURL={callerPhotoURL}
                size="xl"
              />
            </div>
          </div>

          <h2 className="mt-6 max-w-[280px] truncate font-display text-2xl font-bold tracking-tight text-white">
            {callerName}
          </h2>
          <p className="mt-1 text-sm text-white/65">@{call.callerUsername}</p>
          <p className="mt-2 font-mono-tabular text-xs font-medium text-[#39E879]">
            {silenced ? 'Ring silenced' : 'Ringing…'} · {mm}:{ss}
          </p>
        </div>

        {/* Bottom Real-Call Controls */}
        <div className="relative z-10 w-full space-y-6">
          {/* Quick Utility Actions */}
          <div className="flex items-center justify-center gap-6">
            <button
              type="button"
              onClick={() => setSilenced((v) => !v)}
              aria-label={silenced ? 'Unmute ringtone' : 'Silence ringtone'}
              className="flex flex-col items-center gap-1.5 text-white/75 transition hover:text-white"
            >
              <span
                className={`flex h-11 w-11 items-center justify-center rounded-full border ${
                  silenced
                    ? 'border-white/40 bg-white text-[#07110D]'
                    : 'border-white/15 bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {silenced ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </span>
              <span className="text-[11px] font-medium">{silenced ? 'Muted' : 'Silence'}</span>
            </button>

            {onMessage && (
              <button
                type="button"
                onClick={() => onMessage(call)}
                aria-label={`Message @${call.callerUsername} instead`}
                className="flex flex-col items-center gap-1.5 text-white/75 transition hover:text-white"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20">
                  <MessageSquare className="h-4 w-4" />
                </span>
                <span className="text-[11px] font-medium">Message</span>
              </button>
            )}
          </div>

          {/* Primary Decline / Accept Circular Call Buttons */}
          <div className="flex items-center justify-around px-4">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => onDecline(call)}
                aria-label="Decline call"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-[#E5484D] text-white shadow-lg shadow-red-900/50 transition hover:scale-105 hover:bg-[#F2555A] active:scale-95"
              >
                <PhoneOff className="h-7 w-7" aria-hidden="true" />
              </button>
              <span className="text-xs font-semibold text-white/85">Decline</span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => onAccept(call)}
                aria-label="Accept call"
                className="relative flex h-16 w-16 items-center justify-center rounded-full bg-[#22C55E] text-[#04120A] shadow-lg shadow-emerald-900/50 transition hover:scale-105 hover:bg-[#39E879] active:scale-95"
              >
                {!silenced && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-[#39E879]/40 animate-ping"
                    style={{ animationDuration: '1.8s' }}
                  />
                )}
                <span className="relative z-10">
                  {isVideo ? <Video className="h-7 w-7" aria-hidden="true" /> : <Phone className="h-7 w-7" aria-hidden="true" />}
                </span>
              </button>
              <span className="text-xs font-semibold text-white/85">Accept</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
