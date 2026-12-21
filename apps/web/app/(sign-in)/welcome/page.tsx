import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Section, SectionBody } from '@/components/section';
import { SitePages } from '@/components/sign-in/site-pages';
import { Button } from '@/components/ui/button';
import { CONTACT_EMAIL, HOME_WORDS } from '@/lib/site-claims';
import { siteAddress } from '@/lib/site-host';

export const metadata: Metadata = {
  title: 'Social media scheduling',
  robots: { index: false, follow: true },
};

export default async function WelcomePage() {
  // The app root alternates between this page and Write based on the session cookie.
  await connection();
  const productUrl = siteAddress(process.env);
  if (!productUrl) notFound();

  return (
    <>
      <Section>
        <SectionBody className="gap-4 py-6">
          <h1 className="text-title font-bold">{HOME_WORDS.headline}</h1>
          <p className="text-ink-secondary">
            Builtiz helps you write, preview and schedule posts across your social accounts.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button asChild size="hero">
              <a href="/sign-in">Sign in</a>
            </Button>
            <a className="text-link underline underline-offset-2" href={productUrl}>Explore Builtiz</a>
          </div>
        </SectionBody>
      </Section>
      <SitePages supportEmail={CONTACT_EMAIL} />
    </>
  );
}
