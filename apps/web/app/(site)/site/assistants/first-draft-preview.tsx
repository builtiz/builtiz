import { BlueskyMark, DiscordMark } from '@/components/network-mark';
import { TEXT_LINK } from '@/components/site/text-link';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { networkPage } from '@/lib/site-networks';
import type { Assistant } from '@/lib/site-assistants';

export function firstDraftNetworks() {
  const bluesky = networkPage('bluesky');
  const discord = networkPage('discord');
  return bluesky && !bluesky.inReview && discord && !discord.inReview ? { bluesky, discord } : null;
}

function NetworkHeading({ href, label, mark }: { href?: string; label: string; mark: ReactNode }) {
  const content = <>{mark}{label}</>;
  return (
    <h3 className="flex items-center gap-2 text-body font-bold">
      {href ? (
        <Link href={href} className={`inline-flex items-center gap-2 pointer-coarse:min-h-11 ${TEXT_LINK}`}>
          {content}
        </Link>
      ) : content}
    </h3>
  );
}

export function FirstDraftPreview({
  linkToGuides = false,
  assistant,
}: { linkToGuides?: boolean; assistant?: Assistant } = {}) {
  const networks = firstDraftNetworks();
  if (!networks) return null;
  const guideHref = (href: string) => linkToGuides
    ? assistant ? `${href}?assistant=${encodeURIComponent(assistant)}` : href
    : undefined;

  return (
    <section aria-labelledby="first-draft-title" className="mt-5 grid gap-4 rounded-3xl border border-input-edge/25 bg-card p-4 shadow-card sm:p-6 lg:grid-cols-[0.8fr_1.2fr]">
      <div>
        <h2 id="first-draft-title" className="scroll-mt-24 text-step">One draft, two versions</h2>
        <blockquote className="mt-1 text-lead leading-6 text-ink-secondary">
          “Save a draft in Builtiz for Saturday’s photo walk. Write a Bluesky invite and a Discord reminder.”
        </blockquote>
        <p className="mt-2 text-body text-ink-secondary">Example only. In Builtiz, find saved drafts in Approvals.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-2xl bg-secondary p-3">
          <NetworkHeading href={guideHref(networks.bluesky.href)} label="Bluesky" mark={<BlueskyMark className="size-4 shrink-0" />} />
          <p className="mt-1 text-body leading-5">Join our free photo walk on Saturday morning. Meet us at the library steps. A phone is all you need.</p>
        </div>
        <div className="rounded-2xl bg-secondary p-3">
          <NetworkHeading href={guideHref(networks.discord.href)} label="Discord" mark={<DiscordMark className="size-4 shrink-0" />} />
          <p className="mt-1 text-body leading-5">Saturday crew 📷 Meet at the library steps this Saturday morning. Bring your phone and a friend. Who’s in?</p>
        </div>
      </div>
    </section>
  );
}
