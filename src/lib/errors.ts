export function mapAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please double-check your credentials.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email address. Try logging in instead.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with letters and numbers.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact HackifyPro support for help.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Network connection failed. Check your internet connection and try again.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Allow pop-ups for this site and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Sign in with that method first.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is currently unavailable. Please try Continue with Google or contact support.';
    case 'auth/requires-recent-login':
      return 'For your security, please sign out and sign in again before completing this sensitive action.';
    case 'auth/timeout':
      return 'Authentication server timed out. Please check your connection and try again.';
    case 'auth/internal-error': {
      const msg = error instanceof Error ? error.message : '';
      if (/db_timeout|timeout/i.test(msg)) {
        return 'Authentication server timed out temporarily. Please wait a moment and try again.';
      }
      return 'Authentication service hit a temporary error. Please try again in a few seconds.';
    }
    default:
      if (error instanceof Error && error.message) {
        if (/db_timeout/i.test(error.message)) {
          return 'Authentication server timed out temporarily. Please wait a moment and try again.';
        }
        return error.message.length < 180 ? error.message : 'Something went wrong. Please try again.';
      }
      return 'Authentication failed. Please try again.';
  }
}
