import { BlueskyMark, DiscordMark } from '@/components/network-mark';
import { liveNetworks } from '@/lib/site-claims';

export function FirstDraftPreview() {
  const networks = liveNetworks();
  if (!networks.some(({ network }) => network === 'bluesky') ||
      !networks.some(({ network }) => network === 'discord')) return null;

  return (
    <section aria-labelledby="first-draft-title" className="mt-5 grid gap-4 rounded-3xl border border-input-edge/25 bg-card p-4 shadow-card sm:p-6 lg:grid-cols-[0.8fr_1.2fr]">
      <div>
        <h2 id="first-draft-title" className="text-step">One draft, two versions</h2>
        <blockquote className="mt-1 text-lead leading-6 text-ink-secondary">
          “Save a draft in Builtiz for Saturday’s photo walk. Write a Bluesky invite and a Discord reminder.”
        </blockquote>
        <p className="mt-2 text-body text-ink-secondary">Example only. In Builtiz, find saved drafts in Approvals.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-2xl bg-secondary p-3">
          <h3 className="flex items-center gap-2 text-body font-bold"><BlueskyMark className="size-4" />Bluesky</h3>
          <p className="mt-1 text-body leading-5">Join our free photo walk on Saturday morning. Meet us at the library steps. A phone is all you need.</p>
        </div>
        <div className="rounded-2xl bg-secondary p-3">
          <h3 className="flex items-center gap-2 text-body font-bold"><DiscordMark className="size-4" />Discord</h3>
          <p className="mt-1 text-body leading-5">Saturday crew 📷 Meet at the library steps this Saturday morning. Bring your phone and a friend. Who’s in?</p>
        </div>
      </div>
    </section>
  );
}
