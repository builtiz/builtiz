import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Section, SectionBody } from '@/components/section';
import { SitePages } from '@/components/sign-in/site-pages';
import { Button } from '@/components/ui/button';
import { CLOSED_WORDS, HOME_WORDS, phaseFrom } from '@/lib/site-claims';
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
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';

  return (
    <>
      <Section aria-labelledby="welcome-title">
        <SectionBody className="gap-4 py-6">
          <h1 id="welcome-title" className="text-title font-bold">{HOME_WORDS.headline}</h1>
          <p className="text-ink-secondary">
            Builtiz helps you write, preview and schedule posts across your social accounts.
          </p>
          {prelaunch ? (
            <p id="welcome-access" className="text-body text-ink-secondary">
              <span className="font-semibold text-foreground">{CLOSED_WORDS}</span>{' '}Existing accounts can still sign in.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {prelaunch ? (
              <Button asChild size="hero">
                <a href="/sign-in" aria-describedby="welcome-access">Sign in</a>
              </Button>
            ) : (
              <>
                <Button asChild size="hero"><a href="/create-account">Create account</a></Button>
                <Button asChild variant="outline" size="hero"><a href="/sign-in">Sign in</a></Button>
              </>
            )}
            <a className="text-link underline underline-offset-2" href={productUrl}>Explore Builtiz</a>
          </div>
        </SectionBody>
      </Section>
      <SitePages supportHref={`${productUrl}/support`} />
    </>
  );
}
