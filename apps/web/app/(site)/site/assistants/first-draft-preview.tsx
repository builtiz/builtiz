import { BlueskyMark, DiscordMark } from '@/components/network-mark';
import { TEXT_LINK } from '@/components/site/text-link';
import { CopyText } from '@/components/site/copy-text';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { networkPage } from '@/lib/site-networks';
import { draftChatInstruction } from '@/lib/assistant-step';
import { photoWalkComparisonHref } from '@/lib/site-comparison';
import { photoWalk, walkTime, setupTime } from '@/lib/site-demo-schedule';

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
  heading = 'One draft, two versions',
  copyPrompt = false,
  showChatGPT = false,
}: { linkToGuides?: boolean; assistant?: string; heading?: string; copyPrompt?: boolean; showChatGPT?: boolean } = {}) {
  const networks = firstDraftNetworks();
  if (!networks) return null;
  const guideHref = (href: string) => linkToGuides
    ? assistant ? `${href}?assistant=${encodeURIComponent(assistant)}` : href
    : undefined;

  const chat = draftChatInstruction(assistant);
  const comparison = linkToGuides ? photoWalkComparisonHref(assistant) : null;
  const prompt = `Save a draft in Builtiz for Saturday’s free photo walk. Invite people on Bluesky to meet at the library steps at ${walkTime} and bring a phone. Ask the Discord crew to arrive at ${setupTime} with spare badges.`;

  return (
    <section aria-labelledby="first-draft-title" className="grid min-w-0 items-center gap-4 rounded-3xl bg-card p-5 shadow-card sm:p-7">
      <div>
        <h2 id="first-draft-title" className="scroll-mt-2 text-step">{heading}</h2>
        {copyPrompt ? (
          <>
            <p className="mt-2 text-body text-ink-secondary">After connecting, {chat ? `${chat} and send this message.` : 'send this message to your assistant.'} {!assistant && showChatGPT ? 'In ChatGPT, select @Builtiz first.' : null}</p>
            <div className="mt-2">
              <CopyText inCard joined kind="message" what="the example draft request" text={`${prompt} Don’t schedule or post.`} />
            </div>
          </>
        ) : (
          <blockquote className="mt-1 text-lead leading-6 text-ink-secondary">“{prompt}”</blockquote>
        )}
        <p className="mt-2 text-body text-ink-secondary">Example only. In Builtiz, find saved drafts in Approvals.</p>
        {comparison ? <Link href={comparison} className={`mt-2 inline-flex min-h-6 items-center pointer-coarse:min-h-11 ${TEXT_LINK}`}>Compare this photo walk example</Link> : null}
      </div>
      <div className="grid items-start gap-3 rounded-2xl bg-[#e1e5ff] p-3 sm:grid-cols-2 sm:p-4">
        <div className="h-full rounded-xl bg-card p-3 shadow-card sm:p-4">
          <NetworkHeading href={guideHref(networks.bluesky.href)} label="Bluesky" mark={<BlueskyMark className="size-4 shrink-0" />} />
          <p className="mt-1 text-body font-semibold text-ink-secondary">Photo walk guests</p>
          <p className="mt-2 text-lead leading-6">{photoWalk.bluesky}</p>
        </div>
        <div className="h-full rounded-xl bg-card p-3 shadow-card sm:p-4">
          <NetworkHeading href={guideHref(networks.discord.href)} label="Discord" mark={<DiscordMark className="size-4 shrink-0" />} />
          <p className="mt-1 text-body font-semibold text-ink-secondary">Photo walk crew</p>
          <p className="mt-2 text-lead leading-6">{photoWalk.discord}</p>
        </div>
      </div>
    </section>
  );
}
