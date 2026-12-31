import { assistantOrder } from '@/lib/assistant-search';
import { serverAddress } from '@/lib/assistants';
import { assistantRows } from '@/lib/site-assistant-pages';
import { assistantSample } from '@/lib/site-assistant-stories';
import { shownAssistants } from '@/lib/site-assistants';
import { liveNetworks } from '@/lib/site-claims';
import { readSiteSettings } from '@/lib/site-host';
import { pricingStatus } from '@/lib/site-pricing';
import { preferred } from '@/lib/site-story-drafts';
import { DraftSelection } from './draft-selection';
import { PairPreview } from './pair-preview';

type Guide = { id: string; name: string; href: string };

/** Both inputs come from the public registries. Never ship the full example library to the browser. */
export function sampleChoices(guides: Guide[]) {
  const available = liveNetworks();
  const networks = preferred.flatMap(id => {
    const match = available.find(entry => entry.network === id);
    return match ? [{ id, name: match.name }] : [];
  });
  const tested = new Set(shownAssistants().filter(one => one.lastTested).map(one => one.id));
  const clients = assistantOrder(guides).flatMap(guide => {
    const sample = assistantSample(guide.id);
    return sample ? [{ ...guide, sample, proposed: !tested.has(guide.id) }] : [];
  });
  return { clients, networks };
}

export function DraftPair({ network, home = false }: { network?: string; home?: boolean }) {
  const { appUrl } = readSiteSettings(process.env);
  const choices = sampleChoices(assistantRows(serverAddress(appUrl ?? '')));
  if (!choices.clients.length || !choices.networks.length || (network && !choices.networks.some(one => one.id === network))) return null;
  return (
    <DraftSelection {...choices} initialNetwork={network}>
      <PairPreview mode={home ? 'home' : 'network'} currentNetwork={network} paidAvailable={pricingStatus() === 'open'} />
    </DraftSelection>
  );
}
