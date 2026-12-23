import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import {
  Eye,
  Image as ImageIcon,
  Plus,
  Send,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageToDataUrl } from '../lib/media';
import { checkClientRateLimit } from '../lib/rateLimit';
import type { Story, StoryReply, StoryView } from '../lib/types';
import { formatRelativeTime, generateSafeId, STORY_TEXT_MAX } from '../lib/validation';

const BG_SWATCHES = ['#111A14', '#103528', '#0C323B', '#1C2833', '#233022'];

export function UpdatesPage() {
  const { user, profile } = useAuth();
  const location = useLocation();
  const { storyId: paramStoryId } = useParams<{ storyId?: string }>();
  const [stories, setStories] = useState<Story[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(location.pathname.endsWith('/create'));

  useEffect(() => {
    if (location.pathname.endsWith('/create')) {
      setShowCreate(true);
    }
  }, [location.pathname]);

  // Create form
  const [storyType, setStoryType] = useState<'text' | 'image'>('text');
  const [text, setText] = useState('');
  const [bgColor, setBgColor] = useState(BG_SWATCHES[0]);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [audience, setAudience] = useState<'everyone' | 'private'>('everyone');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Viewer
  const [activeStory, setActiveStory] = useState<Story | null>(null);
  const [progress, setProgress] = useState(0);
  const [views, setViews] = useState<StoryView[]>([]);
  const [replies, setReplies] = useState<StoryReply[]>([]);
  const [replyText, setReplyText] = useState('');
  const [showAuthorDrawer, setShowAuthorDrawer] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const uid = user?.uid || '';

  // Subscribe to visible stories (public everyone + user's own private stories)
  useEffect(() => {
    if (!uid) return;
    const nowMs = Date.now();
    const publicQ = query(
      collection(db, 'stories'),
      where('audience', '==', 'everyone'),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const mineQ = query(
      collection(db, 'stories'),
      where('authorUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(20),
    );

    let pubDocs: Story[] = [];
    let myDocs: Story[] = [];
    const merge = () => {
      const map = new Map<string, Story>();
      [...pubDocs, ...myDocs].forEach((s) => {
        const expMs = s.expiresAt?.toMillis() ?? nowMs + 1000;
        if (expMs > Date.now()) {
          map.set(s.storyId, s);
        }
      });
      const sorted = Array.from(map.values()).sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      );
      setStories(sorted);
      setLoading(false);
    };

    const unsubPub = onSnapshot(
      publicQ,
      (snap) => {
        pubDocs = snap.docs.map((d) => d.data() as Story);
        merge();
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'stories');
      },
    );
    const unsubMine = onSnapshot(
      mineQ,
      (snap) => {
        myDocs = snap.docs.map((d) => d.data() as Story);
        merge();
      },
      () => {
        merge();
      },
    );
    return () => {
      unsubPub();
      unsubMine();
    };
  }, [uid]);

  useEffect(() => {
    if (!paramStoryId || stories.length === 0) return;
    const match = stories.find((s) => s.storyId === paramStoryId);
    if (match) setActiveStory(match);
  }, [paramStoryId, stories]);

  // Progress bar & view recording in viewer
  useEffect(() => {
    if (!activeStory || !uid || !profile) return;
    setProgress(0);
    setShowAuthorDrawer(false);
    setViews([]);
    setReplies([]);

    // Record view if not author
    if (activeStory.authorUid !== uid) {
      void setDoc(doc(db, 'stories', activeStory.storyId, 'views', uid), {
        viewerUid: uid,
        viewerUsername: profile.username,
        viewerDisplayName: profile.displayName,
        viewedAt: serverTimestamp(),
      }).catch(() => {});
    } else {
      // Load author view & reply lists
      void getDocs(query(collection(db, 'stories', activeStory.storyId, 'views'), limit(50))).then((snap) => {
        setViews(snap.docs.map((d) => d.data() as StoryView));
      });
      void getDocs(query(collection(db, 'stories', activeStory.storyId, 'replies'), limit(50))).then((snap) => {
        setReplies(snap.docs.map((d) => d.data() as StoryReply));
      });
    }

    const start = Date.now();
    const duration = 7000;
    const timer = setInterval(() => {
      const pct = Math.min(100, ((Date.now() - start) / duration) * 100);
      setProgress(pct);
      if (pct >= 100) clearInterval(timer);
    }, 80);
    return () => clearInterval(timer);
  }, [activeStory, uid, profile]);

  const handleImagePick = async (file: File | undefined) => {
    if (!file) return;
    setCreateError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, 960, 0.72, 380000);
      setImageDataUrl(dataUrl);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const handleCreateStory = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    setCreateError(null);
    const rl = checkClientRateLimit('story_create', uid);
    if (!rl.allowed) {
      return setCreateError(rl.message || 'Too many updates posted recently. Please wait.');
    }
    if (storyType === 'text' && !text.trim()) {
      return setCreateError('Enter text for your update.');
    }
    if (storyType === 'image' && !imageDataUrl) {
      return setCreateError('Select an image to upload.');
    }
    setCreating(true);
    const storyId = generateSafeId('sty');
    const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
    try {
      await setDoc(doc(db, 'stories', storyId), {
        storyId,
        authorUid: uid,
        authorUsername: profile.username,
        authorDisplayName: profile.displayName,
        authorPhotoURL: profile.photoURL || '',
        storyType,
        text: text.trim().slice(0, STORY_TEXT_MAX),
        backgroundColor: bgColor,
        imageDataUrl: storyType === 'image' ? imageDataUrl || '' : '',
        audience,
        expiresAt,
        createdAt: serverTimestamp(),
      });
      setShowCreate(false);
      setText('');
      setImageDataUrl(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `stories/${storyId}`);
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteStory = async (story: Story) => {
    if (story.authorUid !== uid) return;
    try {
      await deleteDoc(doc(db, 'stories', story.storyId));
      setActiveStory(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `stories/${story.storyId}`);
    }
  };

  const handleReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeStory || !uid || !profile || !replyText.trim()) return;
    const replyId = generateSafeId('srp');
    try {
      await setDoc(doc(db, 'stories', activeStory.storyId, 'replies', replyId), {
        replyId,
        storyId: activeStory.storyId,
        senderUid: uid,
        senderUsername: profile.username,
        text: replyText.trim().slice(0, 500),
        createdAt: serverTimestamp(),
      });
      setReplyText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `stories/${activeStory.storyId}/replies/${replyId}`);
    }
  };

  const myStories = stories.filter((s) => s.authorUid === uid);
  const otherStories = stories.filter((s) => s.authorUid !== uid);

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)]">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight">Updates</h1>
          <p className="text-xs text-[var(--text-muted)]">24-hour text and photo updates</p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Update
        </button>
      </header>

      <div className="mx-auto w-full max-w-4xl flex-1 space-y-8 p-4 sm:p-6">
        <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
          Updates hide automatically after 24 hours. Authors can delete an update permanently at any time. Automated server-side cleanup is pending free-tier backend scheduling.
        </p>

        {/* My Updates */}
        <section>
          <h2 className="mb-3 text-sm font-semibold text-[var(--text-muted)]">Your updates</h2>
          {myStories.length === 0 ? (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="flex w-full items-center gap-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]"
            >
              <Avatar name={profile?.displayName || 'You'} photoURL={profile?.photoURL} size="md" />
              <div>
                <p className="text-sm font-semibold">Add your first update</p>
                <p className="text-xs text-[var(--text-muted)]">Share text or a compressed image for 24 hours.</p>
              </div>
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {myStories.map((s) => (
                <button
                  key={s.storyId}
                  type="button"
                  onClick={() => setActiveStory(s)}
                  style={{ backgroundColor: s.storyType === 'text' ? s.backgroundColor || '#111A14' : undefined }}
                  className="group relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-2xl border border-[var(--border)] p-4 text-left text-white transition hover:border-[var(--accent)]"
                >
                  {s.storyType === 'image' && s.imageDataUrl && (
                    <img src={s.imageDataUrl} alt="Your update" className="absolute inset-0 h-full w-full object-cover" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/30" />
                  <span className="relative z-10 text-[11px] font-medium opacity-90">
                    {s.audience === 'private' ? 'Only you' : 'Everyone'}
                  </span>
                  <div className="relative z-10">
                    {s.text && <p className="line-clamp-3 text-sm font-semibold">{s.text}</p>}
                    <p className="mt-1 font-mono-tabular text-[10px] opacity-80">
                      {formatRelativeTime(s.createdAt?.toMillis())}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Recent Updates */}
        <section>
          <h2 className="mb-3 text-sm font-semibold text-[var(--text-muted)]">Recent updates</h2>
          {loading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="aspect-[3/4] animate-pulse rounded-2xl bg-[var(--surface)]" />
              ))}
            </div>
          ) : otherStories.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-10 text-center">
              <p className="font-display text-base font-semibold">No recent updates yet</p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Public updates posted by other verified HAXCHAT users will appear here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {otherStories.map((s) => (
                <button
                  key={s.storyId}
                  type="button"
                  onClick={() => setActiveStory(s)}
                  style={{ backgroundColor: s.storyType === 'text' ? s.backgroundColor || '#111A14' : undefined }}
                  className="relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-2xl border border-[var(--border)] p-4 text-left text-white transition hover:border-[var(--accent)]"
                >
                  {s.storyType === 'image' && s.imageDataUrl && (
                    <img src={s.imageDataUrl} alt={`${s.authorDisplayName}'s update`} className="absolute inset-0 h-full w-full object-cover" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/40" />
                  <div className="relative z-10 flex items-center gap-2">
                    <Avatar name={s.authorDisplayName} photoURL={s.authorPhotoURL} size="xs" />
                    <span className="truncate text-xs font-semibold">{s.authorDisplayName}</span>
                  </div>
                  <div className="relative z-10">
                    {s.text && <p className="line-clamp-3 text-sm font-medium">{s.text}</p>}
                    <p className="mt-1 font-mono-tabular text-[10px] opacity-80">
                      {formatRelativeTime(s.createdAt?.toMillis())}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Create Story Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <form onSubmit={handleCreateStory} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">New 24-Hour Update</h2>
              <button type="button" onClick={() => setShowCreate(false)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-1 rounded-xl bg-[var(--surface-2)] p-1">
              <button type="button" onClick={() => setStoryType('text')} className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold ${storyType === 'text' ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)]'}`}>
                <Type className="h-4 w-4" /> Text
              </button>
              <button type="button" onClick={() => setStoryType('image')} className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold ${storyType === 'image' ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)]'}`}>
                <ImageIcon className="h-4 w-4" /> Image
              </button>
            </div>

            {storyType === 'text' ? (
              <>
                <div style={{ backgroundColor: bgColor }} className="flex min-h-[160px] items-center justify-center rounded-2xl border border-[var(--border)] p-4">
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Share a quick status update…"
                    maxLength={STORY_TEXT_MAX}
                    rows={4}
                    className="w-full resize-none bg-transparent text-center text-lg font-semibold text-white placeholder:text-white/60 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  {BG_SWATCHES.map((sw) => (
                    <button
                      key={sw}
                      type="button"
                      onClick={() => setBgColor(sw)}
                      style={{ backgroundColor: sw }}
                      aria-label={`Select color ${sw}`}
                      className={`h-8 w-8 rounded-full border-2 ${bgColor === sw ? 'border-[var(--accent)]' : 'border-[var(--border)]'}`}
                    />
                  ))}
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void handleImagePick(e.target.files?.[0])} />
                {imageDataUrl ? (
                  <img src={imageDataUrl} alt="Selected preview" className="max-h-56 w-full rounded-xl object-cover" />
                ) : (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] text-sm text-[var(--text-muted)] hover:border-[var(--accent)]"
                  >
                    <ImageIcon className="h-6 w-6" />
                    Choose image (auto-compressed)
                  </button>
                )}
                <input
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Add an optional caption…"
                  maxLength={STORY_TEXT_MAX}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
                />
              </div>
            )}

            <div>
              <label htmlFor="story-audience" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Audience</label>
              <select
                id="story-audience"
                value={audience}
                onChange={(e) => setAudience(e.target.value as 'everyone' | 'private')}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              >
                <option value="everyone">All signed-in HAXCHAT users</option>
                <option value="private">Only me (private draft)</option>
              </select>
            </div>

            {createError && <p className="text-xs text-[var(--danger)]">{createError}</p>}

            <button
              type="submit"
              disabled={creating}
              className="min-h-[46px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              {creating ? 'Publishing…' : 'Publish Update'}
            </button>
          </form>
        </div>
      )}

      {/* Fullscreen Story Viewer */}
      {activeStory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4">
          <div
            style={{ backgroundColor: activeStory.storyType === 'text' ? activeStory.backgroundColor || '#111A14' : '#080D0B' }}
            className="relative flex h-full max-h-[680px] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-white/15"
          >
            {activeStory.storyType === 'image' && activeStory.imageDataUrl && (
              <img src={activeStory.imageDataUrl} alt="Update media" className="absolute inset-0 h-full w-full object-cover" />
            )}
            <div className="absolute inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/75" />

            <div className="relative z-10 p-4">
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/25">
                <div className="h-full bg-[#39E879]" style={{ width: `${progress}%` }} />
              </div>
              <div className="mt-3 flex items-center justify-between text-white">
                <div className="flex items-center gap-2.5">
                  <Avatar name={activeStory.authorDisplayName} photoURL={activeStory.authorPhotoURL} size="xs" />
                  <div>
                    <p className="text-xs font-semibold">{activeStory.authorDisplayName}</p>
                    <p className="text-[10px] opacity-80">@{activeStory.authorUsername} · {formatRelativeTime(activeStory.createdAt?.toMillis())}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {activeStory.authorUid === uid && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteStory(activeStory)}
                      aria-label="Delete update"
                      className="rounded-lg p-2 hover:bg-white/15"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveStory(null)}
                    aria-label="Close viewer"
                    className="rounded-lg p-2 hover:bg-white/15"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            <div className="relative z-10 flex flex-1 items-center justify-center px-6 text-center text-white">
              {activeStory.text && (
                <p className={activeStory.storyType === 'image' ? 'mt-auto pb-4 text-sm font-medium' : 'font-display text-2xl font-bold leading-snug'}>
                  {activeStory.text}
                </p>
              )}
            </div>

            <div className="relative z-10 p-4">
              {activeStory.authorUid === uid ? (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowAuthorDrawer((v) => !v)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-black/50 py-2.5 text-xs font-semibold text-white"
                  >
                    <Eye className="h-4 w-4" />
                    {views.length} views · {replies.length} replies
                  </button>
                  {showAuthorDrawer && (
                    <div className="mt-2 max-h-40 overflow-y-auto rounded-xl bg-black/80 p-3 text-xs text-white">
                      {views.map((v) => (
                        <p key={v.viewerUid} className="py-1">Viewed by @{v.viewerUsername}</p>
                      ))}
                      {replies.map((r) => (
                        <p key={r.replyId} className="py-1 text-[#39E879]">@{r.senderUsername}: {r.text}</p>
                      ))}
                      {views.length === 0 && replies.length === 0 && (
                        <p className="text-white/60">No views or replies yet.</p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handleReply} className="flex gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Reply to this update…"
                    className="min-h-[42px] flex-1 rounded-xl border border-white/25 bg-black/50 px-3.5 text-sm text-white placeholder:text-white/60 focus:outline-none"
                  />
                  <button type="submit" aria-label="Send reply" className="flex h-[42px] w-[42px] items-center justify-center rounded-xl bg-[#39E879] text-[#080D0B]">
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
