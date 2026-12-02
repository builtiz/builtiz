'use client';

import { useEffect } from 'react';
import { analyticsKey, startAnalytics, type AnalyticsClient } from '@/lib/site-analytics';

/** Read at build: the key is public, as every page that loads it shows it. Unset, analytics is off. */
const KEY = analyticsKey(process.env.NEXT_PUBLIC_POSTHOG_KEY);

/**
 * Counts visits to the public pages without cookies, after the page has loaded (lib/site-analytics.ts says what
 * and when). Draws nothing. With no key, PostHog's code is never fetched.
 */
export function SiteAnalytics() {
  useEffect(() => {
    void startAnalytics({
      key: KEY,
      browser: typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { globalPrivacyControl?: boolean }),
      load: () => import('posthog-js').then((module) => module.default as unknown as AnalyticsClient),
    });
  }, []);
  return null;
}
