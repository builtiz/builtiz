'use client';

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AssistantStorySample } from '@/lib/site-assistant-stories';
import type { ExampleNetwork } from '@/lib/site-story-drafts';

export type SampleClient = {
  id: string;
  name: string;
  href: string;
  sample: AssistantStorySample;
  proposed: boolean;
};
export type SampleNetwork = { id: ExampleNetwork; name: string };
type Selection = {
  client?: SampleClient;
  network?: SampleNetwork;
  clients: SampleClient[];
  networks: SampleNetwork[];
  chooseClient: (id: string) => void;
  chooseNetwork: (id: ExampleNetwork) => void;
  interactive: boolean;
};

const Context = createContext<Selection | null>(null);
export const useDraftSelection = () => useContext(Context);

function subscribe(update: () => void) {
  window.addEventListener('hashchange', update);
  window.addEventListener('popstate', update);
  return () => {
    window.removeEventListener('hashchange', update);
    window.removeEventListener('popstate', update);
  };
}

/** Share only the sample choices on this page. The visitor's editor and comparison stay independent. */
export function DraftSelection({ clients, networks, initialNetwork, guide = false, children }: {
  clients: SampleClient[]; networks: SampleNetwork[]; initialNetwork?: string; guide?: boolean; children: ReactNode;
}) {
  const location = useSyncExternalStore(subscribe, () => window.location.href, () => '');
  const url = location ? new URL(location) : null;
  const [selected, chooseClient] = useState('');
  const [destination, setDestination] = useState('');
  const source = selected || url?.searchParams.get('assistant');
  const client = clients.find(item => item.id === source) ?? clients[0];
  const fragment = guide && networks.find(item => url?.hash === '#draft-' + item.id);
  const target = destination || initialNetwork || url?.searchParams.get('network');
  const network = fragment || networks.find(item => item.id === target) || networks[0];
  function chooseNetwork(id: ExampleNetwork) {
    setDestination(id);
    // Keep existing deep links in sync without jumping from the hero to the copy controls.
    if (fragment && fragment.id !== id) {
      window.history.replaceState(window.history.state, '', '#draft-' + id);
      window.dispatchEvent(new Event('hashchange'));
    }
  }
  return (
    <Context.Provider value={{ clients, networks, client, network, chooseClient, chooseNetwork, interactive: Boolean(url) }}>
      {children}
    </Context.Provider>
  );
}
