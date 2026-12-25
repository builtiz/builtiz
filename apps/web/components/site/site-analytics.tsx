'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { analyticsKey, hasWaitingSiteEvent, readBrowserPrivacy, scheduleAnalyticsStart, sitePageView, startAnalytics, type AnalyticsClient } from '@/lib/site-analytics';

/** Read at build: the key is public, as every page that loads it shows it. Unset, analytics is off. */
const KEY = analyticsKey(process.env.NEXT_PUBLIC_POSTHOG_KEY);

/**
 * Counts visits to the public pages without cookies, after page load and an idle window (lib/site-analytics.ts says
 * what and when), on `pages` only: the sitemap's addresses, read by the layout on the server. With no key,
 * PostHog's code is never fetched.
 */
export function SiteAnalytics({ pages }: { pages: readonly string[] }) {
  const pathname = usePathname();

  useEffect(() => {
    sitePageView();
  }, [pathname]);

  useEffect(() => scheduleAnalyticsStart(() => {
    void startAnalytics({
      pages,
      key: KEY,
      browser: readBrowserPrivacy(),
      load: () => import('posthog-js').then((module) => module.default as unknown as AnalyticsClient),
    });
  }, undefined, hasWaitingSiteEvent), [pages]);
  return null;
}
