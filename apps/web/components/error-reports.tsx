'use client';

import { useEffect } from 'react';
import { allowErrorReports, reportError } from '@/lib/error-reports';

/**
 * Allows error reports on the screens whose frame draws it (the app's and the sign-in screens), and reports errors
 * no screen caught. Draws nothing. Without `NEXT_PUBLIC_SENTRY_DSN` at build it does nothing at all.
 */
export function ErrorReports() {
  // While drawing, not in an effect: a screen that fails as it first draws never runs its frame's effects, and its
  // error page must still be able to report.
  allowErrorReports();
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
    // An image or a script that did not load also fires `error`, with no error in it: not reported.
    const onError = (event: ErrorEvent) => {
      if (event.error !== undefined && event.error !== null) reportError(event.error, 'page');
    };
    const onRejection = (event: PromiseRejectionEvent) => reportError(event.reason, 'promise');
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);
  return null;
}
