import type { Metadata } from 'next';
import { NetworkIcon } from '@/components/network-mark';
import { liveNetworkNames, liveNetworks, networksSentence, phaseFrom } from '@/lib/site-claims';

/**
 * The home page of the public site, short and true until the landing page takes its place: what Builtiz is, where
 * it posts today, and whether it is open. Every claim comes from lib/site-claims.ts.
 */
export const metadata: Metadata = {
  title: { absolute: 'Builtiz' },
  description: 'Write a post once. Builtiz shapes it for each network and posts it at your time.',
  alternates: { canonical: '/' },
};

export default function SiteHome() {
  const phase = phaseFrom(process.env.SIGNUPS);
  const networks = liveNetworks();

  return (
    <>
      <section aria-labelledby="hero" className="py-16 sm:py-section">
        <h1 id="hero" className="max-w-[16ch] text-hero-phone font-bold sm:text-hero">
          Write once, shaped for each network.
        </h1>
        {networks.length > 0 ? (
          <p className="mt-5 max-w-column text-title text-ink-secondary">
            Builtiz posts it at your time, once, on {networksSentence(liveNetworkNames())}.
          </p>
        ) : null}
        {phase === 'prelaunch' ? <p className="mt-3 text-lead text-muted-foreground">Builtiz is not open to new accounts yet.</p> : null}
      </section>

      {networks.length > 0 ? (
        <section aria-labelledby="networks" className="pb-16 sm:pb-section">
          <h2 id="networks" className="text-display font-bold sm:text-heading">
            Where Builtiz posts
          </h2>
          <ul className="mt-6 grid gap-3 sm:grid-cols-2">
            {networks.map(({ network, name, line }) => (
              <li key={network} className="flex gap-3 rounded-2xl bg-card p-5 shadow-card">
                <NetworkIcon network={network} className="mt-0.5 size-6 shrink-0" />
                <div>
                  <h3 className="text-title font-semibold">{name}</h3>
                  <p className="mt-1 text-lead text-ink-secondary">{line}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-10 max-w-column text-title">
            Builtiz never posts without your yes. It posts each post once, or marks it Failed and tells you why.
          </p>
        </section>
      ) : null}
    </>
  );
}
