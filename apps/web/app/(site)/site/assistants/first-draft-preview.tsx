import { CopyText } from '@/components/site/copy-text';
import { BlueskyMark, DiscordMark } from '@/components/network-mark';
import { TEXT_LINK } from '@/components/site/text-link';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { photoWalk, setupTime, walkTime } from '@/lib/site-demo-schedule';
import { networkPage } from '@/lib/site-networks';

const DRAFT_PROMPT = `Save a draft in Builtiz for Saturday’s free photo walk at the library steps. Write a Bluesky invite and a Discord reminder. The walk starts at ${walkTime}. A phone is all you need. Only on Discord, ask the crew to arrive at ${setupTime} with spare badges. Keep both versions in one draft.`;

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
}: { linkToGuides?: boolean; assistant?: string } = {}) {
  const networks = firstDraftNetworks();
  if (!networks) return null;
  const guideHref = (href: string) => linkToGuides
    ? assistant ? `${href}?assistant=${encodeURIComponent(assistant)}` : href
    : undefined;

  return (
    <section aria-labelledby="first-draft-title" className="mt-5 grid gap-4 rounded-3xl border border-input-edge/25 bg-card p-4 shadow-card sm:p-6 lg:grid-cols-[0.8fr_1.2fr]">
      <div>
        <h2 id="first-draft-title" className="scroll-mt-24 text-step">One draft, two versions</h2>
        {assistant ? (
          <div className="mt-2">
            <CopyText inCard joined kind="message" text={DRAFT_PROMPT} what="the example prompt" />
          </div>
        ) : <blockquote className="mt-1 text-lead leading-6 text-ink-secondary">{DRAFT_PROMPT}</blockquote>}
        <p className="mt-2 text-body text-ink-secondary">Example only. In Builtiz, find saved drafts in Approvals.</p>
        {assistant ? (
          <Link
            href={`/?assistant=${encodeURIComponent(assistant)}&pair=bluesky,discord#write`}
            className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}
          >
            Try this example
          </Link>
        ) : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-2xl bg-secondary p-3">
          <NetworkHeading href={guideHref(networks.bluesky.href)} label="Bluesky" mark={<BlueskyMark className="size-4 shrink-0" />} />
          <p className="mt-1 text-body leading-5">{photoWalk.bluesky}</p>
        </div>
        <div className="rounded-2xl bg-secondary p-3">
          <NetworkHeading href={guideHref(networks.discord.href)} label="Discord" mark={<DiscordMark className="size-4 shrink-0" />} />
          <p className="mt-1 text-body leading-5">{photoWalk.discord}</p>
        </div>
      </div>
    </section>
  );
}
