import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CardFallback } from '@/components/sign-in/card-fallback';
import { CreateAccountScreen } from '@/components/sign-in/screens';
import { readSiteSettings } from '@/lib/site-host';

export const metadata: Metadata = { title: 'Create account' };

/** The terms and the privacy policy, on the site's host, linked before an account is made. None without a site. */
const site = readSiteSettings(process.env);
const siteUrl = site.siteHost && site.appUrl ? `${new URL(site.appUrl).protocol}//${site.siteHost}` : null;
const legal = siteUrl ? { terms: `${siteUrl}/terms`, privacy: `${siteUrl}/privacy` } : null;

export default function Page() {
  // The screen reads the address (where to go next, a link's token), which is only known in the browser.
  return (
    <Suspense fallback={<CardFallback />}>
      <CreateAccountScreen legal={legal} />
    </Suspense>
  );
}
