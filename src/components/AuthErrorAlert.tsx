import { AlertCircle, ExternalLink } from 'lucide-react';

const FIREBASE_AUTH_PROVIDERS_URL =
  'https://console.firebase.google.com/project/haxchat-855fb/authentication/providers';

export function AuthErrorAlert({
  message,
  showConsoleLink = false,
}: {
  message: string;
  showConsoleLink?: boolean;
}) {
  const isProviderDisabled =
    showConsoleLink &&
    (message.includes('Email/Password sign-in is not yet enabled') ||
      message.includes('operation-not-allowed'));

  return (
    <div
      role="alert"
      className="mb-4 flex items-start gap-2.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3.5 text-sm text-[var(--danger)]"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="space-y-2">
        <p className="leading-relaxed">{message}</p>
        {isProviderDisabled && (
          <a
            href={FIREBASE_AUTH_PROVIDERS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-semibold underline decoration-[var(--danger)]/60 underline-offset-2 hover:decoration-[var(--danger)]"
          >
            Open Firebase Console (haxchat-855fb)
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  );
}
