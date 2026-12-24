import type { Metadata } from 'next';
import { H2_REFERENCE } from '@/components/site/site-pieces';
import { TEXT_LINK } from '@/components/site/text-link';
import { CONTACT_EMAIL } from '@/lib/site-claims';
import { pageMetadata } from '@/lib/site-map';

export const metadata: Metadata = pageMetadata('/support');

export default function SupportPage() {
  return (
    <article className="mx-auto max-w-[42.5rem] pt-8 pb-20 sm:pt-12 lg:pb-28">
      <header>
        <h1 className="text-hero-phone font-extrabold sm:text-hero">Support</h1>
        <p className="mt-4 text-title leading-7 text-ink-secondary">
          Get help with your Builtiz account, an AI assistant, a social account or a post.
        </p>
      </header>

      <section aria-labelledby="contact-support" className="mt-10 rounded-panel bg-card px-6 py-6 shadow-card sm:px-8">
        <h2 id="contact-support" className="text-step font-bold">Email Builtiz</h2>
        <p className="mt-3 text-title leading-7">
          Write to <a className={TEXT_LINK} href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. Include what you were trying to do, the network or assistant involved, and any reference Builtiz showed.
        </p>
        <p className="mt-4 text-title leading-7">
          Do not send passwords, sign-in codes, secret account access or payment details.
        </p>
      </section>

      <section aria-labelledby="before-writing" className="mt-12">
        <h2 id="before-writing" className={H2_REFERENCE}>Before you write</h2>
        <ul className="mt-4 flex list-disc flex-col gap-3 pl-6 text-title leading-7 marker:text-muted-foreground">
          <li>Check the post or draft in Builtiz for its latest status and account-specific next step.</li>
          <li>If a delivery result is unclear, check the social network before trying again. Trying again without checking can create a duplicate.</li>
          <li>Share screenshots only after hiding names, email addresses, account handles and private post text.</li>
        </ul>
      </section>

      <section aria-labelledby="data-help" className="mt-12">
        <h2 id="data-help" className={H2_REFERENCE}>Privacy and data requests</h2>
        <p className="mt-4 text-title leading-7">
          The <a className={TEXT_LINK} href="/privacy">privacy policy</a> explains what Builtiz keeps. The <a className={TEXT_LINK} href="/data-deletion">data deletion page</a> explains how to remove your account and data.
        </p>
      </section>
    </article>
  );
}
