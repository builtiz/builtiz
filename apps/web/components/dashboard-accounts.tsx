'use client';

import type { PostPage, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { ArrowRight, CircleAlert, CircleCheck, Plus } from 'lucide-react';
import Link from 'next/link';
import { connectionClosed, openConnectForm } from '@/lib/connect-form';
import { currentAccount } from '@/lib/current-account';
import { legalLinks } from '@/lib/legal-links';
import { CONNECT_NOTE, endsSoon, INSTAGRAM_NOTE, leavingWords, privateOnlyNote } from '@/lib/network-sign-in';
import { useLeaving, useLeavingTo } from '@/lib/network-sign-in-go';
import { shownName } from '@/lib/shown-name';
import { connectedOf, rowWords, NOT_TURNED_ON } from '@/lib/social-accounts';
import { loadSocialAccounts, socialAccountsNow, type SocialAccountsState } from '@/lib/social-accounts-store';
import { NetworkIcon } from './network-mark';
import { OutLink } from './out-link';
import { Section, SectionBody, SectionHeader } from './section';
import { Button } from './ui/button';
import { upcomingForAccount } from '@/lib/dashboard-actions';

/** Only the signed-in account's latest offered networks may open a connect form. */
export function dashboardOffered(social: SocialAccountsState, owner: string): SocialNetwork[] {
  return social.owner === owner && social.status === 'ready' && social.turnedOn ? social.offered : [];
}

const types: Partial<Record<SocialNetwork, string>> = {
  linkedin: 'Personal profile',
  telegram: 'Channel or group',
  discord: 'Channel',
  youtube: 'Channel',
  instagram: 'Professional account',
};

export function DashboardNetworkTiles({ networks, privateOnly, knownNetworks, leavingTo, leaving, onConnect }: {
  networks: SocialNetwork[];
  privateOnly: SocialNetwork[];
  knownNetworks: SocialNetwork[];
  leavingTo: SocialNetwork | null;
  leaving: boolean;
  onConnect: (network: SocialNetwork) => void;
}) {
  const legal = legalLinks();
  if (!networks.length) return <p className="text-body text-ink-secondary">No social networks are available for this account.</p>;
  return (
    <>
      <div className="@container/dashboard-networks">
        <ul aria-label="Networks available to connect" className={`grid grid-cols-2 gap-2.5 ${networks.length === 4 ? '@min-[720px]/dashboard-networks:grid-cols-4' : '@min-[500px]/dashboard-networks:grid-cols-3'} ${networks.length > 6 ? '@min-[790px]/dashboard-networks:grid-cols-4' : ''}`}>
          {networks.map(network => {
            const { name, place } = RULES[network];
            const type = types[network] ?? (place ? place[0]!.toUpperCase() + place.slice(1) : 'Profile');
            const going = leavingTo === network;
            return (
              <li key={network} className="min-w-0">
                <button
                  type="button"
                  aria-disabled={leaving || undefined}
                  className="group relative flex min-h-18 sm:min-h-22 w-full items-center gap-2 rounded-xl border border-border bg-card px-3 py-3 text-left transition-colors hover:border-input hover:bg-muted aria-disabled:cursor-wait aria-disabled:opacity-60 max-[359px]:gap-1.5 max-[359px]:px-2 sm:gap-3 sm:px-3.5"
                  onClick={() => { if (!leaving) onConnect(network); }}
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted group-hover:bg-card sm:size-10">
                    <NetworkIcon network={network} className="size-6" />
                  </span>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="block text-body font-semibold leading-tight">
                      {!going && <span className="sr-only">{knownNetworks.includes(network) ? 'Add another ' : 'Connect '}</span>}
                      {going ? leavingWords(network) : name}
                    </span>
                    {!going && <>{' '}<span className="mt-1 block text-xs leading-tight text-ink-secondary">{type}</span></>}
                  </span>
                  {!going && <Plus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground max-[390px]:hidden" />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="text-xs text-ink-secondary">{CONNECT_NOTE}</p>
      {networks.includes('instagram') && <p className="text-xs text-ink-secondary">{INSTAGRAM_NOTE}</p>}
      {networks.includes('youtube') && <p className="text-xs text-ink-secondary">
        Connecting YouTube means you agree to the <OutLink href="https://www.youtube.com/t/terms">YouTube Terms of Service</OutLink>.
        {legal && <> What Builtiz keeps from YouTube is in Builtiz’s <OutLink href={`${legal.privacy}#youtube`}>privacy policy</OutLink>.</>}
      </p>}
      {privateOnly.filter(network => networks.includes(network)).map(network => <p key={network} className="text-xs text-ink-secondary">{privateOnlyNote(network)}</p>)}
    </>
  );
}

export function DashboardAccounts({ owner, social, upcoming, now }: { owner: string; social: SocialAccountsState; upcoming: PostPage | null; now: number }) {
  const leaving = useLeaving();
  const leavingTo = useLeavingTo();
  const ready = social.owner === owner && social.status === 'ready';
  const failed = social.owner === owner && social.status === 'failed';
  const connected = ready ? connectedOf(social.accounts) : [];
  return (
    <Section aria-labelledby="accounts-title">
      <SectionHeader title={ready && !connected.length && social.turnedOn ? 'Connect a social account' : 'Social accounts'} titleId="accounts-title">
        <Button asChild variant="ghost"><Link href="/social-accounts">{connected.length ? 'Manage' : 'All accounts'} <ArrowRight aria-hidden="true" /></Link></Button>
      </SectionHeader>
      <SectionBody className="py-4">
        {failed ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-body text-ink-secondary">Builtiz could not load your social accounts.</p>
            <Button variant="outline" onClick={() => loadSocialAccounts()}>Try again</Button>
          </div>
        ) : !ready ? <p role="status" className="text-body text-ink-secondary">Checking your social accounts…</p> :
          <>
            {social.accounts.length > 0 && <ul className="grid gap-2 min-[580px]:grid-cols-2" aria-label="Your social accounts">
              {social.accounts.map(item => {
                const warning = item.state !== 'connected' || endsSoon(item, now);
                const health = endsSoon(item, now) ? 'Reconnect soon' : rowWords(item).state;
                const next = upcomingForAccount(item, upcoming, now);
                const href = warning && social.turnedOn && !connectionClosed(item, social.offered) ? `/social-accounts?reconnect=${encodeURIComponent(item.id)}` : '/social-accounts';
                return <li key={item.id} className="min-w-0">
                  <Link href={href} className="group flex min-w-0 items-center gap-2.5 rounded-xl border border-border p-3 hover:bg-muted">
                    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted"><NetworkIcon network={item.network} className="size-6" /></span>
                    <span className="min-w-0 flex-1 text-body [overflow-wrap:anywhere]"><span className="block font-semibold">{shownName(item)}</span>
                      <span className="block text-xs text-ink-secondary">{RULES[item.network].name} · {health}</span>
                      {item.onHold > 0 && <span className="block text-xs font-medium">{item.onHold} {item.onHold === 1 ? 'post' : 'posts'} on hold</span>}
                      {next && <span className="block text-xs text-ink-secondary">{next.label}</span>}
                    </span>
                    {warning
                      ? <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-needs-you text-needs-you-foreground"><CircleAlert className="size-4" aria-hidden="true" /></span>
                      : <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-posted text-posted-foreground"><CircleCheck className="size-4" aria-hidden="true" /></span>}
                  </Link>
                </li>;
              })}
            </ul>}
            {!social.turnedOn ? <p className="text-body text-ink-secondary">{NOT_TURNED_ON}</p> : !connected.length && <>
              <DashboardNetworkTiles networks={dashboardOffered(social, owner)} privateOnly={social.privateOnly} knownNetworks={social.accounts.map(item => item.network)} leavingTo={leavingTo} leaving={leaving} onConnect={network => {
                if (currentAccount() === owner && dashboardOffered(socialAccountsNow(), owner).includes(network)) openConnectForm(null, network);
              }} />
            </>}
          </>}
      </SectionBody>
    </Section>
  );
}
