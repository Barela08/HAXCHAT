import { doc, getDoc } from 'firebase/firestore';
import {
  MessageSquare,
  Phone,
  PhoneOff,
  User,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  registerCallAudioContext,
  registerCallAudioElement,
  registerCallAudioTimer,
  registerCallBlobUrl,
  stopAllActiveRingtones,
} from '../lib/callAudio';
import { db } from '../lib/firebase';
import {
  getCustomRingtoneBlobUrl,
  getSelectedRingtone,
  playRingtonePattern,
  type RingtoneId,
} from '../lib/preferences';
import type { CallRecord, UserPublicProfile } from '../lib/types';
import { Avatar } from './Avatar';
import { UserProfileModal } from './UserProfileModal';

interface IncomingCallOverlayProps {
  call: CallRecord;
  onAccept: (call: CallRecord) => void;
  onDecline: (call: CallRecord) => void;
  onMessage?: (call: CallRecord) => void;
  soundEnabled?: boolean;
  vibrationEnabled?: boolean;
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
  const [showProfile, setShowProfile] = useState(false);
  const [ringtoneId, setRingtoneId] = useState<RingtoneId>(() => getSelectedRingtone());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const customAudioRef = useRef<HTMLAudioElement | null>(null);
  const customBlobUrlRef = useRef<string | null>(null);

  const callerName = call.callerDisplayName || call.callerUsername;
  const isVideo = call.callType === 'video';

  const forceStopRinging = () => {
    if (customAudioRef.current) {
      try {
        customAudioRef.current.pause();
        customAudioRef.current.currentTime = 0;
        customAudioRef.current.src = '';
      } catch {
        // ignore
      }
      customAudioRef.current = null;
    }
    if (customBlobUrlRef.current) {
      try {
        URL.revokeObjectURL(customBlobUrlRef.current);
      } catch {
        // ignore
      }
      customBlobUrlRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      try {
        void audioCtxRef.current.close().catch(() => {});
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    stopAllActiveRingtones();
  };

  // Listen for live ringtone preference changes
  useEffect(() => {
    const onPrefs = () => setRingtoneId(getSelectedRingtone());
    window.addEventListener('haxchat:prefs-updated', onPrefs);
    return () => window.removeEventListener('haxchat:prefs-updated', onPrefs);
  }, []);

  // Fetch caller's real profile photo from users/{uid}
  useEffect(() => {
    let active = true;
    setCallerPhotoURL(undefined);
    getDoc(doc(db, 'users', call.callerUid))
      .then((snap) => {
        if (!active || !snap.exists()) return;
        const data = snap.data() as UserPublicProfile;
        if (data.privacySettings?.photoVisibility !== 'nobody') {
          setCallerPhotoURL(data.photoURL);
        }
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

  // Play user's uploaded custom audio ringtone OR synthesized preset + vibration loop
  useEffect(() => {
    const unregisters: Array<() => void> = [];

    if (silenced || ringtoneId === 'silent') {
      forceStopRinging();
      if (silenced) return;
    }

    let cancelled = false;
    let synthInterval: number | null = null;

    const startSynthLoop = () => {
      const triggerRing = () => {
        if (cancelled) return;
        if (!silenced && soundEnabled && ringtoneId !== 'silent' && typeof window !== 'undefined') {
          try {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (AudioCtx) {
              if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
                const ctx = new AudioCtx();
                audioCtxRef.current = ctx;
                unregisters.push(registerCallAudioContext(ctx));
              }
              playRingtonePattern(
                audioCtxRef.current,
                ringtoneId === 'custom' ? 'emerald_pulse' : ringtoneId,
              );
            }
          } catch {
            // ignore blocked autoplay
          }
        }
        if (!silenced && vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate([450, 220, 450]);
          } catch {
            // ignore
          }
        }
      };

      triggerRing();
      synthInterval = window.setInterval(triggerRing, 2600);
      unregisters.push(registerCallAudioTimer(synthInterval));
    };

    if (ringtoneId === 'custom' && !silenced && soundEnabled) {
      void getCustomRingtoneBlobUrl().then((blobUrl) => {
        if (cancelled) {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
          return;
        }
        if (!blobUrl) {
          startSynthLoop();
          return;
        }
        customBlobUrlRef.current = blobUrl;
        unregisters.push(registerCallBlobUrl(blobUrl));
        const audio = new Audio(blobUrl);
        audio.loop = true;
        customAudioRef.current = audio;
        unregisters.push(registerCallAudioElement(audio));
        void audio.play().catch(() => {
          forceStopRinging();
          if (!cancelled) startSynthLoop();
        });
        if (vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          const vibe = () => {
            try {
              navigator.vibrate([450, 220, 450]);
            } catch {
              // ignore
            }
          };
          vibe();
          synthInterval = window.setInterval(vibe, 2600);
          unregisters.push(registerCallAudioTimer(synthInterval));
        }
      });
    } else {
      startSynthLoop();
    }

    return () => {
      cancelled = true;
      if (synthInterval !== null) window.clearInterval(synthInterval);
      unregisters.forEach((fn) => fn());
      forceStopRinging();
    };
  }, [call.callId, silenced, soundEnabled, vibrationEnabled, ringtoneId]);

  useEffect(() => {
    return () => {
      forceStopRinging();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showProfile) setShowProfile(false);
        else setSilenced(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showProfile]);

  const mm = String(Math.floor(ringSeconds / 60)).padStart(2, '0');
  const ss = String(ringSeconds % 60).padStart(2, '0');

  return (
    <div
      className="fixed inset-0 z-[105] flex h-[100dvh] w-full items-center justify-center bg-[#040907]/95 backdrop-blur-md sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Incoming ${call.callType} call from ${callerName}`}
      onPointerDown={() => {
        if (!silenced && soundEnabled && ringtoneId !== 'silent') {
          if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
            void audioCtxRef.current.resume().catch(() => {});
          }
          if (customAudioRef.current && customAudioRef.current.paused) {
            void customAudioRef.current.play().catch(() => {});
          }
        }
      }}
    >
      <div className="relative flex h-full w-full flex-col items-center justify-between overflow-hidden bg-gradient-to-b from-[#0D1E17] via-[#07110D] to-[#040806] px-6 py-10 text-white shadow-2xl pb-safe pt-safe sm:h-auto sm:max-h-[700px] sm:max-w-md sm:rounded-[2rem] sm:border sm:border-emerald-400/20">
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
            HAXCHAT · Secure Call
          </p>
        </div>

        {/* Center Pulsing Caller Avatar & Identity */}
        <div className="relative z-10 my-4 flex flex-col items-center text-center">
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            aria-label={`View ${callerName}'s profile`}
            className="relative flex h-40 w-40 items-center justify-center rounded-full focus:outline-none"
          >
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
              <Avatar name={callerName} photoURL={callerPhotoURL} size="xl" />
            </div>
          </button>

          <h2 className="mt-5 max-w-[290px] truncate font-display text-2xl font-bold tracking-tight text-white">
            {callerName}
          </h2>
          <p className="mt-0.5 text-sm text-white/65">@{call.callerUsername}</p>
          <p className="mt-2 font-mono-tabular text-xs font-medium text-[#39E879]">
            {silenced || ringtoneId === 'silent' ? 'Ring silenced' : 'Ringing…'} · {mm}:{ss}
          </p>
        </div>

        {/* Bottom Real-Call Controls */}
        <div className="relative z-10 w-full space-y-6">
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

            <button
              type="button"
              onClick={() => setShowProfile(true)}
              aria-label={`View @${call.callerUsername} profile`}
              className="flex flex-col items-center gap-1.5 text-white/75 transition hover:text-white"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20">
                <User className="h-4 w-4" />
              </span>
              <span className="text-[11px] font-medium">Profile</span>
            </button>

            {onMessage && (
              <button
                type="button"
                onClick={() => {
                  forceStopRinging();
                  onMessage(call);
                }}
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

          <div className="flex items-center justify-around px-4">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  forceStopRinging();
                  onDecline(call);
                }}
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
                onClick={() => {
                  forceStopRinging();
                  onAccept(call);
                }}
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

      {showProfile && (
        <UserProfileModal
          uid={call.callerUid}
          fallbackName={callerName}
          fallbackUsername={call.callerUsername}
          fallbackPhotoURL={callerPhotoURL}
          onClose={() => setShowProfile(false)}
        />
      )}
    </div>
  );
}
