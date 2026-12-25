import { Loader2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HaxAssistantBadge } from '../HaxAssistantBadge';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

interface AiStatusPayload {
  assistantName?: string;
  fallbackEnabled?: boolean;
  configured: boolean;
  keyPresent?: boolean;
  envKeyName?: string | null;
  model: string;
  defaultModel?: string;
  isCustomModel?: boolean;
  source?: 'env' | 'none';
  modelWarning?: string | null;
}

interface GeminiAiStatusCardProps {
  showSupportLink?: boolean;
}

export function GeminiAiStatusCard({ showSupportLink = false }: GeminiAiStatusCardProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<AiStatusPayload | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    text: string;
    durationMs?: number;
  } | null>(null);

  const loadStatus = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setStatusError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/support/ai-status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setStatus(null);
        setStatusError(
          'Charlie status route is not live on this server yet. Restart the server or redeploy the latest build.',
        );
        return;
      }
      const data = (await res.json()) as AiStatusPayload & { error?: string };
      if (!res.ok) {
        setStatus(null);
        setStatusError(data.error || `Unable to check Charlie status (HTTP ${res.status}).`);
        return;
      }
      setStatus(data);
    } catch {
      setStatus(null);
      setStatusError('Could not reach /api/support/ai-status. Check your connection or server.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleTestAi = async () => {
    if (!user) return;
    setTesting(true);
    setTestResult(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/support/ai-reply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ mode: 'admin_test' }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const msg = 'Charlie reply API route is not live on this host yet. Restart or redeploy.';
        setTestResult({ ok: false, text: msg });
        showToast(msg, 'error');
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        error?: string;
        durationMs?: number;
      };
      if (res.ok && data.reply) {
        setTestResult({ ok: true, text: data.reply, durationMs: data.durationMs });
        showToast('Charlie (Gemini AI) responded successfully.', 'success');
      } else {
        const msg = data.error || `Charlie Gemini test failed (HTTP ${res.status}).`;
        setTestResult({ ok: false, text: msg });
        showToast(msg, 'error');
      }
    } catch {
      const msg = 'Could not reach Charlie right now.';
      setTestResult({ ok: false, text: msg });
      showToast(msg, 'error');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <HaxAssistantBadge
          size={42}
          variant="tile"
          active={Boolean(status?.configured || status?.fallbackEnabled)}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-bold text-[var(--text)]">Charlie — AI Support Assistant</p>
            {loading ? (
              <span className="text-xs text-[var(--text-muted)]">Checking…</span>
            ) : statusError ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--danger)]">
                Unavailable
              </span>
            ) : status?.configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Live (Gemini)
              </span>
            ) : status?.modelWarning ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                Built-in Active · Model Warning
              </span>
            ) : status?.fallbackEnabled ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#1CD8AD]/35 bg-[#0F241C] px-2 py-0.5 text-[11px] font-semibold text-[#1CD8AD]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#1CD8AD]" />
                Built-in Active
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                Not Configured
              </span>
            )}
            {status?.model && (
              <span className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                {status.configured ? status.model : 'charlie-knowledge'}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            {statusError
              ? statusError
              : status?.modelWarning
                ? `${status.modelWarning} Charlie is still replying using built-in HAXCHAT knowledge.`
                : status?.configured
                  ? `Charlie is active via Gemini (${status.envKeyName || 'GEMINI_API_KEY'}) with built-in HAXCHAT knowledge fallback. Admins can reply manually anytime.`
                  : "Charlie is replying automatically to every user message using built-in HAXCHAT knowledge. Add GEMINI_API_KEY (or GOOGLE_API_KEY) in Vercel Environment Variables and redeploy for full Gemini AI replies."}
          </p>
          {testResult && (
            <p
              className={`mt-1.5 text-xs ${
                testResult.ok ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {testResult.ok ? 'Test OK' : 'Test failed'}
              {testResult.durationMs ? ` (${testResult.durationMs}ms)` : ''}: {testResult.text}
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {showSupportLink && (
          <Link
            to="/admin/support"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
          >
            Support Chats →
          </Link>
        )}
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
        <button
          type="button"
          onClick={() => void handleTestAi()}
          disabled={testing}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#1CD8AD]/40 bg-[#0F241C] px-3 text-xs font-semibold text-[#1CD8AD] hover:bg-[#143026] disabled:opacity-50"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <HaxAssistantBadge size={16} />
          )}
          Test Reply
        </button>
      </div>
    </div>
  );
}
